// Builds the hub's MCP server from tool and resource definitions checked once at startup, listed in name order,
// keeping only hub_* and the definitions of providers the caller's org may see.
// The wrappers keep every reply safe: a per-tool, per-org rate limit, output re-checked against its schema, and errors that never leak internals.
// Each call and read gets a CallContext from the SDK's request context: its abort signal and progress notifications.

import { HUB_NAME, type CallContext, type RateLimiter } from "@hub/core";
import {
  McpServer,
  ProtocolError,
  ProtocolErrorCode,
  ResourceTemplate,
  type CallToolResult,
  type ReadResourceResult,
  type ServerContext,
  type Variables,
} from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import {
  HUB_ERROR_CODES,
  INTERNAL_ERROR_TEXT,
  neverThrows,
  rateLimitedText,
  toErrorResult,
  toResourceError,
  type LogError,
} from "./errors.js";
import { withPortableJsonSchema } from "./portable-schema.js";
import type { HubResourceTemplate } from "./resource.js";
import { toToolResult, UNTRUSTED_NOTICE, withoutUntrusted } from "./result.js";
import type { AnyObjectSchema, HubTool } from "./tool.js";

/** Private: the tool list will differ per tenant. One minute: toolsListChanged is the main signal, the TTL only limits lag. */
export const TOOLS_LIST_CACHE_HINT = { ttlMs: 60_000, cacheScope: "private" } as const;
/** snake_case with a provider prefix. */
export const TOOL_NAME_PATTERN =
  /^(hub|github|vercel|sentry|postgres)_[a-z][a-z0-9]*(_[a-z0-9]+)*$/;
const MAX_TOOL_NAME = 64;
/** The hub's own tools: always visible, whatever the org has connected. */
export const HUB_PROVIDER = "hub";

/** The provider a tool or resource belongs to: its name's prefix, which TOOL_NAME_PATTERN requires. */
export function providerOf(name: string): string {
  const end = name.indexOf("_");
  return end === -1 ? name : name.slice(0, end);
}
/** Resource reads and the template list differ per tenant too, and access to a repo can be revoked. */
export const RESOURCES_CACHE_HINT = TOOLS_LIST_CACHE_HINT;

/** A tool and resource set that passed checkDefinitions, sorted by name. Only checkDefinitions makes one. */
export interface HubDefinitions<Ctx> {
  readonly tools: readonly HubTool<Ctx>[];
  readonly resources: readonly HubResourceTemplate<Ctx>[];
}

/** Sets checkDefinitions returned; createHubServer refuses anything else, so no caller can skip the checks. */
const checked = new WeakSet<object>();

export interface HubServerOptions<Ctx> {
  /** From checkDefinitions, called once at startup. */
  definitions: HubDefinitions<Ctx>;
  /** Built per request by the server from the verified caller; tools get it as ctx. */
  context: Ctx;
  logError: LogError;
  /** Every tool call and resource read takes `${scope}:${name}` from the limiter. The server sets scope to the caller's org id. */
  rateLimit: { limiter: RateLimiter; scope: string };
  /** Providers the caller's org may see. Definitions of any other provider are not registered; hub_* always are. */
  providers: ReadonlySet<string>;
}

/**
 * Checks names, input and output schemas once, and returns the set createHubServer takes.
 * Throws on a bad definition, naming it. Call it at startup, not per request: it converts every schema to JSON Schema.
 */
export function checkDefinitions<Ctx>(set: {
  tools: readonly HubTool<Ctx>[];
  resources?: readonly HubResourceTemplate<Ctx>[];
}): HubDefinitions<Ctx> {
  const { tools, resources = [] } = set;
  runChecks(tools, resources);
  // Lists follow registration order, so sorting here makes them deterministic.
  // Frozen copies of each definition: what was checked is what gets served, even if the caller changes its objects later.
  const definitions: HubDefinitions<Ctx> = Object.freeze({
    tools: Object.freeze(byName(tools).map((tool) => Object.freeze({ ...tool }))),
    resources: Object.freeze(byName(resources).map((resource) => Object.freeze({ ...resource }))),
  });
  checked.add(definitions);
  return definitions;
}

/** A fresh McpServer for one request. Does no schema work: the definitions were checked at startup. */
export function createHubServer<Ctx>(options: HubServerOptions<Ctx>): McpServer {
  const { definitions, context, rateLimit, providers } = options;
  if (!checked.has(definitions)) {
    throw new Error("createHubServer needs definitions from checkDefinitions, called at startup");
  }
  const logError = neverThrows(options.logError);

  const server = new McpServer(
    { name: HUB_NAME, version: "0.0.0" },
    {
      cacheHints: {
        "tools/list": TOOLS_LIST_CACHE_HINT,
        "resources/templates/list": RESOURCES_CACHE_HINT,
        "resources/read": RESOURCES_CACHE_HINT,
      },
    },
  );
  const visible = (name: string) => {
    const provider = providerOf(name);
    return provider === HUB_PROVIDER || providers.has(provider);
  };
  // A hidden tool is not registered at all: listing omits it and a call gets the SDK's "Tool ... not found".
  for (const tool of definitions.tools.filter((t) => visible(t.name))) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        // Same zod validation; the listed JSON Schema has anyOf instead of type arrays, for single-type clients (#36).
        inputSchema: withPortableJsonSchema(tool.inputSchema),
        outputSchema: withPortableJsonSchema(tool.outputSchema),
        annotations: tool.annotations,
      },
      // The SDK has already validated input against inputSchema; a bad input never gets here.
      (input: Record<string, unknown>, ctx: ServerContext) =>
        runTool(
          tool,
          input,
          context,
          callContextFrom(ctx, tool.name, logError),
          logError,
          rateLimit,
        ),
    );
  }
  for (const resource of definitions.resources.filter((r) => visible(r.name))) {
    server.registerResource(
      resource.name,
      new ResourceTemplate(resource.uriTemplate, { list: undefined }),
      { title: resource.title, description: resource.description, mimeType: "application/json" },
      (uri, variables, ctx) =>
        readResource(
          resource,
          uri,
          variables,
          context,
          callContextFrom(ctx, resource.name, logError),
          logError,
          rateLimit,
        ),
    );
  }
  return server;
}

type RateLimit = HubServerOptions<unknown>["rateLimit"];

/**
 * The CallContext for one tool call or resource read. progress sends notifications/progress only when the request
 * carried a progressToken, with the token exactly as received. A failed send is logged, never thrown: progress is a
 * courtesy, so it must not fail the call (or reach the model through the SDK).
 */
export function callContextFrom(ctx: ServerContext, name: string, logError: LogError): CallContext {
  const token = ctx.mcpReq._meta?.progressToken;
  const safeLog = neverThrows(logError);
  return {
    signal: ctx.mcpReq.signal,
    progress: (done, total, message) => {
      if (token === undefined) return;
      const params = {
        progressToken: token,
        progress: done,
        ...(total === undefined ? {} : { total }),
        ...(message === undefined ? {} : { message }),
      };
      try {
        ctx.mcpReq
          .notify({ method: "notifications/progress", params })
          .catch((error: unknown) => safeLog(error, { tool: name }));
      } catch (error) {
        safeLog(error, { tool: name });
      }
    },
  };
}

/** Seconds to wait, or null when the call may go ahead. A limiter that throws is a hub bug and propagates. */
async function waitFor(rateLimit: RateLimit, name: string): Promise<number | null> {
  const decision = await rateLimit.limiter.take(`${rateLimit.scope}:${name}`);
  return decision === null ? null : decision.retryAfterSeconds;
}

/** Plain < instead of localeCompare: the order must not depend on the machine's locale. Names are unique. */
function byName<T extends { name: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** Never throws: the SDK would send a thrown message to the model as is. */
async function runTool<Ctx>(
  tool: HubTool<Ctx>,
  input: Record<string, unknown>,
  context: Ctx,
  call: CallContext,
  logError: LogError,
  rateLimit: RateLimit,
): Promise<CallToolResult> {
  try {
    const wait = await waitFor(rateLimit, tool.name);
    if (wait !== null) {
      return { content: [{ type: "text", text: rateLimitedText(wait) }], isError: true };
    }
    const output = await tool.run(input, context, call);
    const parsed = tool.outputSchema.safeParse(output);
    if (!parsed.success) {
      // A hub bug: log the details, show fixed text instead of the SDK's validation message.
      logError(parsed.error, { tool: tool.name });
      return { content: [{ type: "text", text: INTERNAL_ERROR_TEXT }], isError: true };
    }
    // The parsed value: keys the schema does not declare are stripped, so they never reach the client.
    const trusted = withoutUntrusted(parsed.data);
    return toToolResult(tool.summarize(trusted), parsed.data, tool.links?.(trusted));
  } catch (error) {
    return toErrorResult(error, tool.name, logError);
  }
}

/**
 * Only fixed-text ProtocolErrors leave a read: the SDK sends a thrown error's message and code as is.
 * Variables come from the URI, which the client wrote; the core checks them like tool arguments.
 */
async function readResource<Ctx>(
  resource: HubResourceTemplate<Ctx>,
  uri: URL,
  variables: Variables,
  context: Ctx,
  call: CallContext,
  logError: LogError,
  rateLimit: RateLimit,
): Promise<ReadResourceResult> {
  const single: Record<string, string> = {};
  for (const [key, value] of Object.entries(variables)) {
    if (typeof value !== "string") {
      throw new ProtocolError(
        ProtocolErrorCode.InvalidParams,
        "Each part of the resource URI must be a single value.",
      );
    }
    single[key] = value;
  }
  let wait: number | null;
  try {
    wait = await waitFor(rateLimit, resource.name);
  } catch (error) {
    throw toResourceError(error, uri.href, resource.name, logError);
  }
  if (wait !== null) {
    throw new ProtocolError(HUB_ERROR_CODES.rateLimited, rateLimitedText(wait), {
      retryAfterSeconds: wait,
    });
  }
  let output: unknown;
  try {
    output = await resource.read(single, context, call);
  } catch (error) {
    throw toResourceError(error, uri.href, resource.name, logError);
  }
  const parsed = resource.outputSchema.safeParse(output);
  if (!parsed.success) {
    // A hub bug: log the details, show fixed text.
    logError(parsed.error, { tool: resource.name });
    throw new ProtocolError(ProtocolErrorCode.InternalError, INTERNAL_ERROR_TEXT);
  }
  // The parsed value: keys the schema does not declare are stripped, so they never reach the client.
  const text = JSON.stringify({ notice: UNTRUSTED_NOTICE, ...parsed.data });
  return { contents: [{ uri: uri.href, mimeType: "application/json", text }] };
}

function runChecks<Ctx>(
  tools: readonly HubTool<Ctx>[],
  resources: readonly HubResourceTemplate<Ctx>[],
): void {
  const seen = new Set<string>();
  const checkName = (kind: string, name: string) => {
    if (!TOOL_NAME_PATTERN.test(name) || name.length > MAX_TOOL_NAME) {
      throw new Error(
        `${kind} name ${name} must be snake_case with a provider prefix and at most ${MAX_TOOL_NAME} characters`,
      );
    }
    if (seen.has(name)) throw new Error(`${kind} ${name} is defined twice`);
    seen.add(name);
  };
  for (const tool of tools) {
    checkName("Tool", tool.name);
    // Input mode: a plain z.object advertises no additionalProperties there, only z.strictObject says false.
    if (z.toJSONSchema(tool.inputSchema, { io: "input" }).additionalProperties !== false) {
      throw new Error(`Tool ${tool.name} must use z.strictObject for its input schema`);
    }
    checkOutput("Tool", tool.name, tool.outputSchema);
  }
  for (const resource of resources) {
    checkName("Resource", resource.name);
    checkOutput("Resource", resource.name, resource.outputSchema);
    // Reads are sent as { notice, ...output }: an output field named notice would replace the notice.
    if ("notice" in resource.outputSchema.shape) {
      throw new Error(`Resource ${resource.name} must not have a top-level notice field`);
    }
  }
}

/** Stripping undeclared output keys only works if no object in the schema lets them through. */
function checkOutput(kind: string, name: string, schema: AnyObjectSchema): void {
  if (allowsUndeclaredKeys(z.toJSONSchema(schema, { io: "output" }))) {
    throw new Error(
      `${kind} ${name} has an output schema that keeps undeclared keys: use z.object, not z.looseObject, catchall or z.record`,
    );
  }
}

/** True if any object in a JSON Schema accepts keys it does not declare (loose, catchall or record). */
function allowsUndeclaredKeys(node: unknown): boolean {
  if (typeof node !== "object" || node === null) return false;
  if (Array.isArray(node)) return node.some(allowsUndeclaredKeys);
  const schema = node as Record<string, unknown>;
  const isObject = schema.type === "object" || "properties" in schema;
  if (isObject && schema.additionalProperties !== false) return true;
  const children = [
    ...Object.values((schema.properties as Record<string, unknown> | undefined) ?? {}),
    ...Object.values((schema.$defs as Record<string, unknown> | undefined) ?? {}),
    schema.items,
    schema.prefixItems,
    schema.anyOf,
    schema.oneOf,
    schema.allOf,
  ];
  return children.some(allowsUndeclaredKeys);
}

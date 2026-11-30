// The /mcp endpoint as a Hono app: Host/Origin checks and a body limit first, then the caller, then a fresh hub MCP server
// per request showing only the org's visible providers. Listen streams hear only their own org's change events (spec 2026-07-28 only).

import type { RateLimiter } from "@hub/core";
import {
  createHubServer,
  INTERNAL_ERROR_TEXT,
  type HubDefinitions,
  type LogError,
  type ToolContext,
} from "@hub/mcp";
import { createMcpHonoApp } from "@modelcontextprotocol/hono";
import {
  createMcpHandler,
  MissingRequiredClientCapabilityError,
  UnsupportedProtocolVersionError,
  type McpRequestContext,
} from "@modelcontextprotocol/server";
import type { Hono } from "hono";
import type { Caller, McpAuthenticator } from "./auth.js";
import { createOrgEventBus } from "./org-bus.js";

/** 1 MiB. MCP requests are small; this is also the only length cap on free-text tool inputs such as repo. */
export const MCP_MAX_BODY_BYTES = 1_048_576;

export interface McpAppDeps {
  /** From checkDefinitions, called once at startup. */
  definitions: HubDefinitions<ToolContext>;
  /** Unset means no way to authenticate is configured: every request gets 401. */
  authenticator: McpAuthenticator | undefined;
  contextFor: (caller: Caller) => ToolContext;
  /** Providers whose tools the caller's org may see; hub_* tools are always shown. Rejecting fails the request. */
  providersFor: (caller: Caller) => Promise<ReadonlySet<string>>;
  limiter: RateLimiter;
  /** Hostnames accepted in Host and Origin. */
  allowedHosts: string[];
  logError: LogError;
  /** Requests the SDK refused (legacy era, wrong content type, header mismatch): client mistakes, logged as warnings. */
  logRejected: (error: Error) => void;
}

// The SDK reports refused requests as plain Errors with these message prefixes (checked in @modelcontextprotocol/server 2.4.0).
const REJECTION_PREFIXES = [
  "Rejected inbound request (",
  "Rejected 2025-era request",
  "Unsupported Media Type",
];

/**
 * True for a request the SDK refused because the client got something wrong. The SDK reports real server
 * failures (a throwing factory, a crashed exchange) through the same onerror, so anything unknown is a failure.
 */
export function isClientRejection(error: Error): boolean {
  return (
    error instanceof UnsupportedProtocolVersionError ||
    error instanceof MissingRequiredClientCapabilityError ||
    REJECTION_PREFIXES.some((prefix) => error.message.startsWith(prefix))
  );
}

export interface McpApp {
  app: Hono;
  close: () => Promise<void>;
  /** Tells the org's open listen streams that its tool and resource lists changed (e.g. a provider was connected). */
  providersChanged: (orgId: string) => void;
  /** Ends every open listen stream, and any opened later ends at once; calls in flight are left to finish. For shutdown. */
  endListenStreams: () => void;
}

/** A listen stream lives until its request's signal aborts; this ties that signal to shutdown too. */
function isListen(body: unknown): boolean {
  return (
    typeof body === "object" &&
    body !== null &&
    (body as { method?: unknown }).method === "subscriptions/listen"
  );
}

const UNAUTHENTICATED = { error: "unauthenticated" } as const;

/** The caller the route put in authInfo.extra. Anything else is a hub bug, so it fails closed. */
function callerFrom(ctx: McpRequestContext): Caller {
  const orgId = ctx.authInfo?.extra?.["orgId"];
  const userId = ctx.authInfo?.extra?.["userId"];
  if (typeof orgId !== "string" || typeof userId !== "string") {
    throw new Error("MCP request reached the server factory without a caller");
  }
  return { orgId, userId };
}

export function createMcpApp(deps: McpAppDeps): McpApp {
  const {
    definitions,
    authenticator,
    contextFor,
    providersFor,
    limiter,
    allowedHosts,
    logError,
    logRejected,
  } = deps;

  // The SDK's default bus would deliver one org's change events to every org's listen streams.
  const bus = createOrgEventBus((error) => logError(error, { tool: "mcp_listen" }));
  const shutdown = new AbortController();

  const handler = createMcpHandler(
    // Also runs for subscriptions/listen, where the SDK only reads the capabilities and closes the server.
    async (ctx) => {
      const caller = callerFrom(ctx);
      const providers = await providersFor(caller);
      return createHubServer({
        definitions,
        context: contextFor(caller),
        logError,
        rateLimit: { limiter, scope: caller.orgId },
        providers,
      });
    },
    // onerror only reports; tool and resource failures are logged by the registry's own logError.
    // Client mistakes are warnings; everything else is a server failure and must stay visible at error level.
    {
      legacy: "reject",
      bus,
      onerror: (error) => {
        if (isClientRejection(error)) logRejected(error);
        else logError(error, { tool: "mcp_transport" });
      },
    },
  );

  // host 0.0.0.0 turns off the localhost-only defaults; the explicit lists below are what protect the server.
  const app = createMcpHonoApp({
    host: "0.0.0.0",
    allowedHosts,
    allowedOrigins: allowedHosts,
    maxRequestBodySize: MCP_MAX_BODY_BYTES,
  });

  // Hono's default handler prints errors raw with console.error. Route them through logError (scrubbed, with
  // the trace id) and answer with fixed JSON-RPC text: an authenticator error can carry a token.
  app.onError((error, c) => {
    logError(error, { tool: "mcp_http" });
    return c.json(
      { jsonrpc: "2.0", error: { code: -32603, message: INTERNAL_ERROR_TEXT }, id: null },
      500,
    );
  });

  app.all("/mcp", async (c) => {
    const caller = authenticator === undefined ? null : await authenticator.authenticate(c.req.raw);
    if (caller === null) return c.json(UNAUTHENTICATED, 401);
    // createMcpHonoApp stores the parsed JSON body under "parsedBody"; its Hono type does not declare it.
    const parsedBody: unknown = (c.var as Record<string, unknown>)["parsedBody"];
    // The org in scope is what a listen stream opened by this request is filed under.
    // A copy without the body (the SDK uses parsedBody) whose signal also aborts on shutdown.
    const request = isListen(parsedBody)
      ? new Request(c.req.raw.url, {
          method: c.req.raw.method,
          headers: c.req.raw.headers,
          signal: AbortSignal.any([c.req.raw.signal, shutdown.signal]),
        })
      : c.req.raw;
    return bus.runAs(caller.orgId, () =>
      handler.fetch(request, {
        parsedBody,
        authInfo: {
          token: "",
          clientId: caller.userId,
          scopes: [],
          extra: { orgId: caller.orgId, userId: caller.userId },
        },
      }),
    );
  });

  return {
    app,
    close: () => handler.close(),
    providersChanged: (orgId) => {
      bus.publishTo(orgId, { kind: "tools_list_changed" });
      bus.publishTo(orgId, { kind: "resources_list_changed" });
    },
    endListenStreams: () => shutdown.abort(),
  };
}

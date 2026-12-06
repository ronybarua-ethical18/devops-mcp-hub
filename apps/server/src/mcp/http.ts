// The /mcp endpoint as a Hono app: Host/Origin checks and a body limit first, then the auth gate, then a fresh hub MCP server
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
import type { Caller, McpGate } from "./auth.js";
import { createOrgEventBus } from "./org-bus.js";

/** 1 MiB. MCP requests are small; this is also the only length cap on free-text tool inputs such as repo. */
export const MCP_MAX_BODY_BYTES = 1_048_576;

/**
 * Node's timer limit (2^31 - 1 ms, about 24.8 days). A longer AbortSignal.timeout fires after 1 ms (and past 2^32 - 1
 * throws), and Auth0 allows token lifetimes up to 30 days. Clamping only ends a stream earlier than its token, never later.
 */
const MAX_TIMER_MS = 2_147_483_647;

export interface McpAppDeps {
  /** From checkDefinitions, called once at startup. */
  definitions: HubDefinitions<ToolContext>;
  /** Unset means no way to authenticate is configured: every request gets 401. */
  gate: McpGate | undefined;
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
  /** How many listen requests are pinned (see below). For tests: must drop to 0 once their streams end. */
  pinnedListenCount: () => number;
}

/**
 * The same response, but `release` runs once its body has ended, failed or been cancelled. The body is passed through
 * as is; a response without a body is released at once.
 */
function releaseWhenDone(response: Response, release: () => void): Response {
  const body = response.body;
  if (body === null) {
    release();
    return response;
  }
  const reader = body.getReader();
  const passThrough = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          release();
          controller.close();
        } else {
          controller.enqueue(value);
        }
      } catch (error) {
        release();
        controller.error(error);
      }
    },
    cancel(reason) {
      release();
      return reader.cancel(reason);
    },
  });
  return new Response(passThrough, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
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
    gate,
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
  // The SDK keeps only a listen request's signal. The Request copy below owns the controller behind that signal, and the
  // listener undici puts on our combined signal reaches it only through a WeakRef. Once the copy is collected, shutdown
  // no longer reaches the stream and close() hangs. So each copy is pinned here (its body wrapper's release closure also
  // refers to it) until its response body ends, fails or is cancelled, or until shutdown.
  const pinnedListens = new Set<Request>();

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
  // the trace id) and answer with fixed JSON-RPC text: an auth error can carry a token.
  app.onError((error, c) => {
    logError(error, { tool: "mcp_http" });
    return c.json(
      { jsonrpc: "2.0", error: { code: -32603, message: INTERNAL_ERROR_TEXT }, id: null },
      500,
    );
  });

  app.all("/mcp", async (c) => {
    if (gate === undefined) return c.json(UNAUTHENTICATED, 401);
    const checked = await gate.check(c.req.raw);
    if (!checked.ok) return checked.response;
    const caller = checked.caller;
    // createMcpHonoApp stores the parsed JSON body under "parsedBody"; its Hono type does not declare it.
    const parsedBody: unknown = (c.var as Record<string, unknown>)["parsedBody"];
    // The org in scope is what a listen stream opened by this request is filed under.
    // A copy without the body (the SDK uses parsedBody) whose signal also aborts on shutdown, and when the token
    // expires: the request was checked once, so the stream must not outlive the token it was opened with.
    const signals = [c.req.raw.signal, shutdown.signal];
    if (checked.expiresAt !== undefined) {
      const untilExpiry = checked.expiresAt * 1000 - Date.now();
      signals.push(AbortSignal.timeout(Math.min(MAX_TIMER_MS, Math.max(0, untilExpiry))));
    }
    const listen = isListen(parsedBody)
      ? new Request(c.req.raw.url, {
          method: c.req.raw.method,
          headers: c.req.raw.headers,
          signal: AbortSignal.any(signals),
        })
      : undefined;
    const request = listen ?? c.req.raw;
    if (listen !== undefined && !shutdown.signal.aborted) pinnedListens.add(listen);
    const release = () => {
      if (listen !== undefined) pinnedListens.delete(listen);
    };
    let response: Response;
    try {
      response = await bus.runAs(caller.orgId, () =>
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
    } catch (error) {
      release();
      throw error;
    }
    return listen === undefined ? response : releaseWhenDone(response, release);
  });

  return {
    app,
    close: () => handler.close(),
    providersChanged: (orgId) => {
      bus.publishTo(orgId, { kind: "tools_list_changed" });
      bus.publishTo(orgId, { kind: "resources_list_changed" });
    },
    endListenStreams: () => {
      // Abort runs its listeners synchronously, so every open stream has been told to end before the pins go.
      shutdown.abort();
      pinnedListens.clear();
    },
    pinnedListenCount: () => pinnedListens.size,
  };
}

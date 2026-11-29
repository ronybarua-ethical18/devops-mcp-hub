// The /mcp endpoint as a Hono app: Host/Origin checks and a body limit first, then the caller, then a fresh hub MCP server per request.
// Spec 2026-07-28 only (legacy traffic is refused); the tool definitions were checked once at startup.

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

/** 1 MiB. MCP requests are small; this is also the only length cap on free-text tool inputs such as repo. */
export const MCP_MAX_BODY_BYTES = 1_048_576;

export interface McpAppDeps {
  /** From checkDefinitions, called once at startup. */
  definitions: HubDefinitions<ToolContext>;
  /** Unset means no way to authenticate is configured: every request gets 401. */
  authenticator: McpAuthenticator | undefined;
  contextFor: (caller: Caller) => ToolContext;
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
  const { definitions, authenticator, contextFor, limiter, allowedHosts, logError, logRejected } =
    deps;

  const handler = createMcpHandler(
    (ctx) => {
      const caller = callerFrom(ctx);
      return createHubServer({
        definitions,
        context: contextFor(caller),
        logError,
        rateLimit: { limiter, scope: caller.orgId },
      });
    },
    // onerror only reports; tool and resource failures are logged by the registry's own logError.
    // Client mistakes are warnings; everything else is a server failure and must stay visible at error level.
    {
      legacy: "reject",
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
    return handler.fetch(c.req.raw, {
      parsedBody,
      authInfo: {
        token: "",
        clientId: caller.userId,
        scopes: [],
        extra: { orgId: caller.orgId, userId: caller.userId },
      },
    });
  });

  return { app, close: () => handler.close() };
}

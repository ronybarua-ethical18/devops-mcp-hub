// Builds the Fastify app: the trace-id hook, /health, and /mcp forwarded untouched to the MCP Hono app.
// index.ts only loads the environment and passes real dependencies; tests pass fakes and listen on a random port.

import { randomUUID } from "node:crypto";
import { getRequestListener } from "@hono/node-server";
import { HUB_NAME } from "@hub/core";
import type { LogError } from "@hub/mcp";
import Fastify from "fastify";
import type { Logger } from "pino";
import { runWithTrace } from "./logger.js";
import { createMcpApp, type McpAppDeps } from "./mcp/http.js";

export interface AppDeps {
  logger: Logger;
  /** Everything /mcp needs except the log functions, which buildApp ties to the app's logger. */
  mcp: Omit<McpAppDeps, "logError" | "logRejected">;
  /** Runs after the MCP handler is closed, e.g. to disconnect Prisma. */
  onClose?: () => Promise<void>;
}

/** The Fastify app with the hub's pino logger type. */
export type App = ReturnType<typeof buildApp>;

export function buildApp(deps: AppDeps) {
  const app = Fastify({ loggerInstance: deps.logger, genReqId: () => randomUUID() });

  // Every log line emitted while handling a request carries the request's trace_id.
  app.addHook("onRequest", (request, _reply, done) => {
    runWithTrace(request.id, done);
  });

  app.get("/health", async () => ({ status: "ok", service: HUB_NAME }));

  // The logger scrubs token-shaped values, and the trace id comes from the active request.
  const logError: LogError = (error, details) => {
    app.log.error({ err: error, tool: details.tool }, "mcp handler error");
  };
  const logRejected = (error: Error) => {
    app.log.warn({ err: error }, "mcp request rejected");
  };
  const mcp = createMcpApp({ ...deps.mcp, logError, logRejected });
  // Keep Node's own Request/Response: the SDK checks for the real classes.
  const listener = getRequestListener(mcp.app.fetch, { overrideGlobalObjects: false });

  // Fastify must not read the /mcp body: the Hono app parses it under its own size limit.
  app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser("*", (_request, _payload, done) => done(null, undefined));
    scope.all("/mcp", async (request, reply) => {
      reply.hijack();
      await listener(request.raw, reply.raw);
    });
  });

  app.addHook("onClose", async () => {
    await mcp.close();
    await deps.onClose?.();
  });

  return app;
}

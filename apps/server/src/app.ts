// Builds the Fastify app: the trace-id hook, /health, the OAuth protected resource metadata, /mcp forwarded to the MCP Hono
// app, the dev-only GitHub install, Vercel and Sentry connect routes when their deps are given, and app.mcpProvidersChanged(orgId).

import { randomUUID } from "node:crypto";
import { getRequestListener } from "@hono/node-server";
import { HUB_NAME } from "@hub/core";
import type { LogError } from "@hub/mcp";
import Fastify from "fastify";
import type { Logger } from "pino";
import { githubInstallRoutes, type GithubInstallDeps } from "./github/routes.js";
import { runWithTrace } from "./logger.js";
import { createMcpApp, type McpAppDeps } from "./mcp/http.js";
import { sentryConnectRoutes, type SentryConnectDeps } from "./sentry/routes.js";
import { vercelConnectRoutes, type VercelConnectDeps } from "./vercel/routes.js";

export interface AppDeps {
  logger: Logger;
  /** Everything /mcp needs except the log functions, which buildApp ties to the app's logger. */
  mcp: Omit<McpAppDeps, "logError" | "logRejected">;
  /**
   * The GitHub App install routes, with their own authenticator. Unset unless a GitHub App AND dev auth are configured;
   * then neither /github/install nor /github/setup exists. Never falls back to `mcp.gate` (fail closed).
   */
  githubInstall?: GithubInstallDeps;
  /** POST /vercel/connect, with its own (dev) authenticator. Unset unless dev auth is configured; then it doesn't exist. */
  vercelConnect?: VercelConnectDeps;
  /** POST /sentry/connect, with its own (dev) authenticator. Unset unless dev auth is configured; then it doesn't exist. */
  sentryConnect?: SentryConnectDeps;
  /**
   * The RFC 9728 document, served (public, GET) at `url`'s path and at the root well-known path, so a client finds the
   * authorization server from a 401 alone. Set only when Auth0 is configured; built from config, never the request.
   */
  oauthMetadata?: { url: string; document: object };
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

  const metadata = deps.oauthMetadata;
  if (metadata !== undefined) {
    const paths = new Set([
      new URL(metadata.url).pathname,
      "/.well-known/oauth-protected-resource",
    ]);
    for (const path of paths) app.get(path, async () => metadata.document);
  }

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

  // Set in preClose. Fastify marks its own replies "Connection: close" while shutting down; hijacked /mcp replies are
  // not marked, so a socket that goes idle after shutdown began would stay open until the client's keep-alive timeout.
  let closing = false;

  // Fastify must not read the /mcp body: the Hono app parses it under its own size limit.
  app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser("*", (_request, _payload, done) => done(null, undefined));
    scope.all("/mcp", async (request, reply) => {
      reply.hijack();
      reply.raw.once("finish", () => {
        if (closing) setImmediate(() => app.server.closeIdleConnections());
      });
      await listener(request.raw, reply.raw);
    });
  });

  // preClose runs before Fastify waits for open connections to drain. A subscriptions/listen stream never drains by
  // itself, so it is ended here, or close() would hang while a client listens. Tool calls in flight are left to finish.
  app.addHook("preClose", (done) => {
    closing = true;
    mcp.endListenStreams();
    done();
  });
  app.addHook("onClose", async () => {
    await mcp.close();
    await deps.onClose?.();
  });

  // Sends toolsListChanged to the org's open subscriptions/listen streams only (the install flow calls it).
  // Typed by the FastifyInstance augmentation below: decorate() itself does not add the property to the type.
  app.decorate("mcpProvidersChanged", mcp.providersChanged);

  if (deps.githubInstall !== undefined) {
    app.register(
      githubInstallRoutes({
        // Carries its own authenticator: /mcp's OAuth gate must not open these routes by accident (#7 decides them).
        ...deps.githubInstall,
        // Through the decorator, so the install flow and other callers share one notice path.
        providersChanged: (orgId) => app.mcpProvidersChanged(orgId),
      }),
    );
  }
  if (deps.vercelConnect !== undefined) {
    app.register(
      vercelConnectRoutes({
        ...deps.vercelConnect,
        providersChanged: (orgId) => app.mcpProvidersChanged(orgId),
      }),
    );
  }
  if (deps.sentryConnect !== undefined) {
    app.register(
      sentryConnectRoutes({
        ...deps.sentryConnect,
        providersChanged: (orgId) => app.mcpProvidersChanged(orgId),
      }),
    );
  }
  return app;
}

declare module "fastify" {
  interface FastifyInstance {
    /** Tells the org's open subscriptions/listen streams that its tool and resource lists changed. */
    mcpProvidersChanged: (orgId: string) => void;
  }
}

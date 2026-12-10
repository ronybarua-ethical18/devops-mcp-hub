// The server's entry point: checks the environment and builds the shared dependencies once, then serves the hub over
// HTTP (Fastify: /mcp and the dev-only GitHub install, Vercel and Sentry connect routes) by default, or over stdin/stdout with --stdio for a local client.

import { createPrisma, warmUp } from "@hub/db";
import type { LogError } from "@hub/mcp";
import { pino } from "pino";
import { buildApp } from "./app.js";
import { buildHubDeps, mcpGateFor } from "./deps.js";
import { EnvError, loadEnv, type Env } from "./env.js";
import { createLogger } from "./logger.js";
import { metadataUrl, protectedResourceMetadata } from "./mcp/oauth.js";
import { createStdioShutdown, serveHubStdio } from "./mcp/stdio.js";

const stdio = process.argv.includes("--stdio");
/** Longest a stdio shutdown waits for the connection and Prisma to close before exiting anyway. */
const STDIO_SHUTDOWN_MS = 2000;

// Fail fast: nothing below runs, and nothing listens, with an invalid environment.
let env: Env;
try {
  env = loadEnv(process.env);
} catch (error) {
  if (error instanceof EnvError) {
    console.error(error.message);
    process.exit(1);
  }
  throw error;
}

// Stdio carries no token, so its caller is the dev caller; env.ts allows that only in development and test.
if (stdio && env.DEV_AUTH === undefined) {
  console.error("--stdio needs DEV_AUTH_ORG_ID and DEV_AUTH_USER_ID (values are never printed)");
  process.exit(1);
}

// On stdio, stdout belongs to the protocol: one log line there would break the client.
const logger = createLogger({ level: env.LOG_LEVEL }, stdio ? pino.destination(2) : undefined);
const prisma = createPrisma(env.DATABASE_URL);
// Open one pooled connection now, so a client's first request doesn't pay for it (Claude Code gives it 5 s).
// Not awaited: the server starts either way, and a failure logs only the driver's error code.
void warmUp(prisma, (code) => logger.warn({ code }, "database warm-up failed"));
const { githubInstall, vercelConnect, sentryConnect, ...deps } = buildHubDeps(env, prisma);

if (stdio && env.DEV_AUTH !== undefined) {
  const logError: LogError = (error, details) => {
    logger.error({ err: error, tool: details.tool }, "mcp handler error");
  };
  const logRejected = (error: Error) => {
    logger.warn({ err: error }, "mcp request rejected");
  };
  const handle = serveHubStdio({ ...deps, caller: env.DEV_AUTH, logError, logRejected });
  logger.info("hub ready on stdio");

  // The client leaving (stdin ends or closes, stdout breaks) or a signal ends the connection. Prisma would
  // otherwise keep the process alive; the wait is bounded so an unreachable database can't keep it running.
  const stop = createStdioShutdown({
    close: () => handle.close(),
    disconnect: () => prisma.$disconnect(),
    exit: (code) => process.exit(code),
    onerror: (error) => logger.error({ err: error }, "stdio shutdown failed"),
    timeoutMs: STDIO_SHUTDOWN_MS,
  });
  process.stdin.once("end", stop);
  process.stdin.once("close", stop);
  // on, not once: after the client vanishes every write fails with EPIPE, and an unhandled one would crash the exit.
  process.stdout.on("error", stop);
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
} else {
  const app = buildApp({
    logger,
    mcp: {
      ...deps,
      // Auth0 configured: tokens only (DEV_AUTH ignored). Otherwise dev auth in development and test, else 401.
      gate: mcpGateFor(env, prisma, (reason, details) => {
        logger.warn({ reason, ...details }, "mcp auth refused");
      }),
      allowedHosts: env.MCP_ALLOWED_HOSTS,
    },
    ...(env.OAUTH === undefined
      ? {}
      : {
          oauthMetadata: {
            url: metadataUrl(env.OAUTH),
            document: protectedResourceMetadata(env.OAUTH),
          },
        }),
    // /github/install and /github/setup exist only with a GitHub App AND dev auth (buildHubDeps decides).
    ...(githubInstall === undefined ? {} : { githubInstall }),
    // POST /vercel/connect exists only with dev auth.
    ...(vercelConnect === undefined ? {} : { vercelConnect }),
    // POST /sentry/connect exists only with dev auth.
    ...(sentryConnect === undefined ? {} : { sentryConnect }),
    onClose: () => prisma.$disconnect(),
  });

  await app.listen({ port: env.PORT, host: "0.0.0.0" });
}

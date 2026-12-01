// The server's entry point: checks the environment and builds the shared dependencies once, then serves the hub over
// HTTP (Fastify: /mcp and the GitHub install routes) by default, or over stdin/stdout with --stdio for a local client.

import { createPrisma } from "@hub/db";
import type { LogError } from "@hub/mcp";
import { pino } from "pino";
import { buildApp } from "./app.js";
import { buildHubDeps } from "./deps.js";
import { EnvError, loadEnv, type Env } from "./env.js";
import { createLogger } from "./logger.js";
import { createDevAuthenticator } from "./mcp/auth.js";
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
const { githubInstall, ...deps } = buildHubDeps(env, prisma);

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
      // Real token verification is issue #4. Until then /mcp works only with dev auth, and answers 401 otherwise.
      authenticator: env.DEV_AUTH === undefined ? undefined : createDevAuthenticator(env.DEV_AUTH),
      allowedHosts: env.MCP_ALLOWED_HOSTS,
    },
    // /github/install and /github/setup exist only with a GitHub App; /github/install also needs a caller (dev auth).
    ...(githubInstall === undefined ? {} : { github: githubInstall }),
    onClose: () => prisma.$disconnect(),
  });

  await app.listen({ port: env.PORT, host: "0.0.0.0" });
}

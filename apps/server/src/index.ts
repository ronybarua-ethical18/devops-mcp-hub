// The server's entry point: checks the environment, builds the real dependencies once, then starts the Fastify app.
// Tool definitions are checked here at startup; each /mcp request then gets a fresh MCP server scoped to the caller's org.

import { createRateLimiter } from "@hub/core";
import { createPrisma } from "@hub/db";
import { createGithubClient, createInstallationTokenProvider } from "@hub/integrations";
import { checkDefinitions, hubResources, hubTools } from "@hub/mcp";
import { buildApp } from "./app.js";
import { EnvError, loadEnv, type Env } from "./env.js";
import { createLogger } from "./logger.js";
import { createDevAuthenticator } from "./mcp/auth.js";
import { createContextFactory } from "./mcp/context.js";

/** Per tool, per org, per process. A client in a loop cannot use up the org's shared GitHub quota. */
const RATE_LIMIT = { limit: 60, windowMs: 60_000 };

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

const logger = createLogger({ level: env.LOG_LEVEL });
const prisma = createPrisma(env.DATABASE_URL);

const github =
  env.GITHUB_APP === undefined
    ? undefined
    : createGithubClient({ tokens: createInstallationTokenProvider(env.GITHUB_APP) });

// Without a GitHub App only the hub's own tools are served (per-tenant visibility comes in task 8).
const definitions =
  github === undefined
    ? checkDefinitions({ tools: hubTools.filter((tool) => tool.name.startsWith("hub_")) })
    : checkDefinitions({ tools: hubTools, resources: hubResources });

const app = buildApp({
  logger,
  mcp: {
    definitions,
    // Real token verification is issue #4. Until then /mcp works only with dev auth, and answers 401 otherwise.
    authenticator: env.DEV_AUTH === undefined ? undefined : createDevAuthenticator(env.DEV_AUTH),
    contextFor: createContextFactory({ prisma, master: env.HUB_MASTER_KEY, github }),
    limiter: createRateLimiter(RATE_LIMIT),
    allowedHosts: env.MCP_ALLOWED_HOSTS,
  },
  onClose: () => prisma.$disconnect(),
});

await app.listen({ port: env.PORT, host: "0.0.0.0" });

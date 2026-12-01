// Builds what both ways of serving the hub share (/mcp over HTTP and --stdio): checked tool definitions, the per-org
// tool context, the visible-provider lookup and the rate limiter. One place, so the two modes can't drift apart.

import { createRateLimiter, type RateLimiter } from "@hub/core";
import { forOrg, type PrismaClient, type ProviderName } from "@hub/db";
import { createGithubClient, createInstallationTokenProvider } from "@hub/integrations";
import {
  checkDefinitions,
  hubResources,
  hubTools,
  type HubDefinitions,
  type ToolContext,
} from "@hub/mcp";
import type { Env } from "./env.js";
import type { Caller } from "./mcp/auth.js";
import { createContextFactory, createProvidersLookup } from "./mcp/context.js";

/** Per tool, per org, per process. A client in a loop cannot use up the org's shared GitHub quota. */
const RATE_LIMIT = { limit: 60, windowMs: 60_000 };

export interface HubDeps {
  definitions: HubDefinitions<ToolContext>;
  contextFor: (caller: Caller) => ToolContext;
  providersFor: (caller: Caller) => Promise<ReadonlySet<ProviderName>>;
  limiter: RateLimiter;
}

/** Tool definitions are checked here, once at startup. */
export function buildHubDeps(env: Env, prisma: PrismaClient): HubDeps {
  const github =
    env.GITHUB_APP === undefined
      ? undefined
      : createGithubClient({ tokens: createInstallationTokenProvider(env.GITHUB_APP) });
  // Each caller sees hub_* plus the providers its org has connected and this server can reach.
  // Without a GitHub App, GitHub is unreachable, so its tools and the commit resource are never shown.
  const reachable: ReadonlySet<ProviderName> = new Set(github === undefined ? [] : ["github"]);

  return {
    definitions: checkDefinitions({ tools: hubTools, resources: hubResources }),
    contextFor: createContextFactory({ prisma, master: env.HUB_MASTER_KEY, github }),
    providersFor: createProvidersLookup({
      integrationsFor: (orgId) =>
        forOrg(prisma, orgId, { master: env.HUB_MASTER_KEY }).integrations,
      reachable,
    }),
    limiter: createRateLimiter(RATE_LIMIT),
  };
}

// Builds what both ways of serving the hub share (/mcp over HTTP and --stdio): checked tool definitions, the per-org
// tool context, the visible-provider lookup and the rate limiter; plus the GitHub install pieces the HTTP routes use.

import { createRateLimiter, linkGithubInstallation, type RateLimiter } from "@hub/core";
import { forOrg, type PrismaClient, type ProviderName } from "@hub/db";
import {
  createGithubApp,
  createGithubClient,
  createInstallationTokenProvider,
} from "@hub/integrations";
import {
  checkDefinitions,
  hubResources,
  hubTools,
  type HubDefinitions,
  type ToolContext,
} from "@hub/mcp";
import type { Env } from "./env.js";
import type { GithubInstallDeps } from "./github/routes.js";
import { createInstallStates } from "./github/state.js";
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

/** Tool definitions are checked here, once at startup. `githubInstall` is unset without a GitHub App. */
export function buildHubDeps(
  env: Env,
  prisma: PrismaClient,
): HubDeps & { githubInstall: GithubInstallDeps | undefined } {
  const config = env.GITHUB_APP;
  const github =
    config === undefined
      ? undefined
      : createGithubClient({ tokens: createInstallationTokenProvider(config) });
  const githubApp = config === undefined ? undefined : createGithubApp(config);
  // The install routes link an installation for the org in the signed state, through that org's own repositories.
  const githubInstall: GithubInstallDeps | undefined =
    config === undefined || github === undefined || githubApp === undefined
      ? undefined
      : {
          appSlug: config.slug,
          states: createInstallStates(env.HUB_MASTER_KEY),
          linkFor: (orgId) => (input) => {
            const repos = forOrg(prisma, orgId, { master: env.HUB_MASTER_KEY });
            const deps = { installs: repos.githubInstalls, audit: repos.audit };
            return linkGithubInstallation(
              { ...deps, app: githubApp, github, appId: config.appId },
              input,
            );
          },
        };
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
    githubInstall,
  };
}

// Builds what both ways of serving the hub share (/mcp over HTTP and --stdio): checked tool definitions, the per-org
// tool context, the visible-provider lookup and the rate limiter; plus the dev-only GitHub install pieces for HTTP.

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
import { createDevAuthenticator, type Caller } from "./mcp/auth.js";
import { createContextFactory, createProvidersLookup } from "./mcp/context.js";

/** Per tool, per org, per process. A client in a loop cannot use up the org's shared GitHub quota. */
const RATE_LIMIT = { limit: 60, windowMs: 60_000 };

export interface HubDeps {
  definitions: HubDefinitions<ToolContext>;
  contextFor: (caller: Caller) => ToolContext;
  providersFor: (caller: Caller) => Promise<ReadonlySet<ProviderName>>;
  limiter: RateLimiter;
}

/**
 * Tool definitions are checked here, once at startup. `githubInstall` is unset unless both a GitHub App and dev auth
 * are configured: the install routes are dev-only and fail closed (threat-model rows 5 and 12, revisited by #4).
 */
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
  // Their authenticator is the dev one, passed explicitly; without dev auth the routes don't exist at all.
  const devAuth = env.DEV_AUTH;
  const githubInstall: GithubInstallDeps | undefined =
    config === undefined || github === undefined || githubApp === undefined || devAuth === undefined
      ? undefined
      : {
          appSlug: config.slug,
          states: createInstallStates(env.HUB_MASTER_KEY),
          authenticator: createDevAuthenticator(devAuth),
          linkFor: (orgId) => (input) => {
            const { githubInstalls } = forOrg(prisma, orgId, { master: env.HUB_MASTER_KEY });
            return linkGithubInstallation(
              { installs: githubInstalls, app: githubApp, github, appId: config.appId },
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

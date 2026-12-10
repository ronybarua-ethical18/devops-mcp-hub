// Builds what both ways of serving the hub share (/mcp over HTTP and --stdio): checked tool definitions, the per-org
// tool context, the visible-provider lookup and the rate limiter; plus /mcp's auth gate and the dev-only GitHub and Vercel connect pieces.

import {
  connectSentry,
  connectVercel,
  createRateLimiter,
  linkGithubInstallation,
  type RateLimiter,
} from "@hub/core";
import { createIdentityRepo, forOrg, type PrismaClient, type ProviderName } from "@hub/db";
import {
  createGithubApp,
  createGithubClient,
  createInstallationTokenProvider,
  createSentryClient,
  createVercelClient,
} from "@hub/integrations";
import {
  checkDefinitions,
  hubResources,
  hubTools,
  type HubDefinitions,
  type ToolContext,
} from "@hub/mcp";
import { createRemoteJWKSet } from "jose";
import type { Env } from "./env.js";
import type { GithubInstallDeps } from "./github/routes.js";
import { createInstallStates } from "./github/state.js";
import {
  createDevAuthenticator,
  createOAuthGate,
  gateFrom,
  type Caller,
  type McpGate,
  type OAuthGateDeps,
} from "./mcp/auth.js";
import { createJwtVerifier } from "./mcp/oauth.js";
import { createContextFactory, createProvidersLookup } from "./mcp/context.js";
import type { SentryConnectDeps } from "./sentry/routes.js";
import type { VercelConnectDeps } from "./vercel/routes.js";

/** How long one fetch of Auth0's signing keys may take before /mcp answers 500 (not 401). */
const JWKS_TIMEOUT_MS = 5_000;

/**
 * /mcp's gate. Auth0 configured: the token gate, and DEV_AUTH is ignored. Otherwise DEV_AUTH (env.ts allows it only in
 * development and test). Neither: undefined, and every /mcp request gets 401.
 */
export function mcpGateFor(
  env: Env,
  prisma: PrismaClient,
  logAuthFailure: OAuthGateDeps["logAuthFailure"],
): McpGate | undefined {
  const oauth = env.OAUTH;
  if (oauth !== undefined) {
    const keys = createRemoteJWKSet(new URL(".well-known/jwks.json", oauth.issuer), {
      timeoutDuration: JWKS_TIMEOUT_MS,
    });
    return createOAuthGate({
      config: oauth,
      verifier: createJwtVerifier(oauth, keys),
      identity: createIdentityRepo(prisma),
      logAuthFailure,
    });
  }
  return env.DEV_AUTH === undefined ? undefined : gateFrom(createDevAuthenticator(env.DEV_AUTH));
}

/** Per tool, per org, per process. A client in a loop cannot use up the org's shared GitHub or Vercel quota. */
const RATE_LIMIT = { limit: 60, windowMs: 60_000 };

/** Vercel and Sentry need no server config, so they are always reachable; GitHub only with a GitHub App. */
export function reachableProviders(githubConfigured: boolean): ReadonlySet<ProviderName> {
  return new Set<ProviderName>(
    githubConfigured ? ["github", "sentry", "vercel"] : ["sentry", "vercel"],
  );
}

export interface HubDeps {
  definitions: HubDefinitions<ToolContext>;
  contextFor: (caller: Caller) => ToolContext;
  providersFor: (caller: Caller) => Promise<ReadonlySet<ProviderName>>;
  limiter: RateLimiter;
}

/**
 * Tool definitions are checked here, once at startup. `githubInstall` is unset unless both a GitHub App and dev auth
 * are configured, `vercelConnect` and `sentryConnect` unless dev auth is: those routes are dev-only and fail closed (threat-model rows 5
 * and 12, revisited by #7).
 */
export function buildHubDeps(
  env: Env,
  prisma: PrismaClient,
): HubDeps & {
  githubInstall: GithubInstallDeps | undefined;
  vercelConnect: VercelConnectDeps | undefined;
  sentryConnect: SentryConnectDeps | undefined;
} {
  const master = env.HUB_MASTER_KEY;
  const vercel = createVercelClient();
  const sentry = createSentryClient();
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
  // POST /vercel/connect saves through the caller's own org repositories; without dev auth the route doesn't exist.
  const vercelConnect: VercelConnectDeps | undefined =
    devAuth === undefined
      ? undefined
      : {
          authenticator: createDevAuthenticator(devAuth),
          connectFor: (orgId) => (input) =>
            connectVercel(
              { vercel, connects: forOrg(prisma, orgId, { master }).vercelConnects },
              input,
            ),
        };
  // POST /sentry/connect, the same way.
  const sentryConnect: SentryConnectDeps | undefined =
    devAuth === undefined
      ? undefined
      : {
          authenticator: createDevAuthenticator(devAuth),
          connectFor: (orgId) => (input) =>
            connectSentry(
              { sentry, connects: forOrg(prisma, orgId, { master }).sentryConnects },
              input,
            ),
        };
  // Each caller sees hub_* plus the providers its org has connected and this server can reach.
  // Without a GitHub App, GitHub is unreachable, so its tools and the commit resource are never shown.
  const reachable = reachableProviders(github !== undefined);

  return {
    definitions: checkDefinitions({ tools: hubTools, resources: hubResources }),
    contextFor: createContextFactory({
      reposFor: (orgId) => forOrg(prisma, orgId, { master }),
      github,
      vercel,
      sentry,
    }),
    providersFor: createProvidersLookup({
      integrationsFor: (orgId) => forOrg(prisma, orgId, { master }).integrations,
      reachable,
    }),
    limiter: createRateLimiter(RATE_LIMIT),
    githubInstall,
    vercelConnect,
    sentryConnect,
  };
}

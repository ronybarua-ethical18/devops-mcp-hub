// Builds the tool context for one /mcp request (the caller plus read services locked to the caller's org),
// and the lookup of which providers' tools that org may see. Without a GitHub App, GitHub is neither callable nor shown.

import { randomUUID } from "node:crypto";
import {
  createGithubReadService,
  createSentryReadService,
  createVercelReadService,
  GithubReadError,
  HINTS,
  listConnectedProviders,
  type GithubReadService,
} from "@hub/core";
import type { IntegrationsRepo, OrgRepositories, ProviderName } from "@hub/db";
import type { GithubClient, SentryClient, VercelClient } from "@hub/integrations";
import type { ToolContext } from "@hub/mcp";
import type { Caller } from "./auth.js";

const notConnected = () =>
  Promise.reject(new GithubReadError("not_connected", HINTS.not_connected));

/** Used when the server has no GitHub App: the hub cannot reach GitHub for any org. */
export const unconfiguredGithub: GithubReadService = Object.freeze({
  listRepos: notConnected,
  listPullRequests: notConnected,
  getCommit: notConnected,
});

/** The org repositories the read services use. */
export type ReadRepos = Pick<OrgRepositories, "integrations" | "connections" | "credentials">;

export interface ContextDeps {
  /** The caller's org repositories; deps.ts passes forOrg(prisma, orgId, { master }). */
  reposFor: (orgId: string) => ReadRepos;
  /** Unset when the server has no GitHub App configured. */
  github: GithubClient | undefined;
  /** Needs no server config: each org's token is stored sealed and revealed per call. */
  vercel: VercelClient;
  /** Needs no server config either: each org's token, region and organization are stored with its integration. */
  sentry: SentryClient;
}

/**
 * Returns a function that builds a fresh context per request, scoped to the caller's org. The caller's user is the
 * actor; each tool call or resource read gets its own trace id for its credential.reveal audit entries, also over
 * stdio, where one context serves the whole session.
 */
export function createContextFactory(deps: ContextDeps): (caller: Caller) => ToolContext {
  const { reposFor, github, vercel, sentry } = deps;
  return (caller) => {
    const auth = { orgId: caller.orgId, userId: caller.userId };
    const { integrations, connections, credentials } = reposFor(caller.orgId);
    const actor = { actorId: caller.userId, newTraceId: () => randomUUID() };
    return {
      auth,
      github:
        github === undefined
          ? unconfiguredGithub
          : createGithubReadService({ integrations, connections, github }),
      vercel: createVercelReadService({ integrations, connections, credentials, vercel, actor }),
      sentry: createSentryReadService({ integrations, connections, credentials, sentry, actor }),
    };
  };
}

export interface ProvidersLookupDeps {
  /** The org's integrations repo; index.ts passes forOrg(...).integrations. */
  integrationsFor: (orgId: string) => Pick<IntegrationsRepo, "listActive">;
  /** Providers this server can call at all (Vercel and Sentry always, GitHub only with a GitHub App). */
  reachable: ReadonlySet<ProviderName>;
}

/** Visible providers for a caller: connected by the org and reachable by the server. One query per call, no cache. */
export function createProvidersLookup(
  deps: ProvidersLookupDeps,
): (caller: Caller) => Promise<ReadonlySet<ProviderName>> {
  const { integrationsFor, reachable } = deps;
  return async (caller) => {
    if (reachable.size === 0) return new Set();
    const connected = await listConnectedProviders(integrationsFor(caller.orgId));
    return new Set([...connected].filter((provider) => reachable.has(provider)));
  };
}

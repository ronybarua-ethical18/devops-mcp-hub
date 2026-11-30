// Builds the tool context for one /mcp request (the caller plus a GitHub read service locked to the caller's org),
// and the lookup of which providers' tools that org may see. Without a GitHub App, GitHub is neither callable nor shown.

import {
  createGithubReadService,
  GithubReadError,
  HINTS,
  listConnectedProviders,
  type GithubReadService,
} from "@hub/core";
import {
  forOrg,
  type IntegrationsRepo,
  type MasterKey,
  type PrismaClient,
  type ProviderName,
} from "@hub/db";
import type { GithubClient } from "@hub/integrations";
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

export interface ContextDeps {
  prisma: PrismaClient;
  master: MasterKey;
  /** Unset when the server has no GitHub App configured. */
  github: GithubClient | undefined;
}

/** Returns a function that builds a fresh context per request, scoped to the caller's org through forOrg. */
export function createContextFactory(deps: ContextDeps): (caller: Caller) => ToolContext {
  const { prisma, master, github } = deps;
  return (caller) => {
    const auth = { orgId: caller.orgId, userId: caller.userId };
    if (github === undefined) return { auth, github: unconfiguredGithub };
    const { integrations, connections } = forOrg(prisma, caller.orgId, { master });
    return { auth, github: createGithubReadService({ integrations, connections, github }) };
  };
}

export interface ProvidersLookupDeps {
  /** The org's integrations repo; index.ts passes forOrg(...).integrations. */
  integrationsFor: (orgId: string) => Pick<IntegrationsRepo, "listActive">;
  /** Providers this server can call at all (GitHub only with a GitHub App configured). */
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

// Builds the tool context for one /mcp request: the caller plus a GitHub read service locked to the caller's org.
// Without a GitHub App configured, every GitHub call fails with "not connected" and never reaches Prisma or GitHub.

import { createGithubReadService, GithubReadError, HINTS, type GithubReadService } from "@hub/core";
import { forOrg, type MasterKey, type PrismaClient } from "@hub/db";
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

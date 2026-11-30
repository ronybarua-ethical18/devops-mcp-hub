// Tests for the /mcp caller, per-request tool context and visible-provider lookup: the dev stub returns its fixed caller,
// without a GitHub App every GitHub call fails with "not connected", and an org sees only connected, reachable providers.

import { randomBytes } from "node:crypto";
import { GithubReadError } from "@hub/core";
import {
  parseMasterKey,
  type ActiveIntegration,
  type PrismaClient,
  type ProviderName,
} from "@hub/db";
import { describe, expect, it, vi } from "vitest";
import { createDevAuthenticator } from "../src/mcp/auth.js";
import {
  createContextFactory,
  createProvidersLookup,
  unconfiguredGithub,
} from "../src/mcp/context.js";

const caller = { orgId: "11111111-1111-4111-8111-111111111111", userId: "user_1" };
const master = parseMasterKey(randomBytes(32).toString("base64"));

describe("createDevAuthenticator", () => {
  it("returns the fixed caller for any request", async () => {
    const auth = createDevAuthenticator(caller);
    await expect(auth.authenticate(new Request("http://x/mcp"))).resolves.toEqual(caller);
  });
});

describe("unconfiguredGithub", () => {
  const calls = [
    () => unconfiguredGithub.listRepos({}),
    () => unconfiguredGithub.listPullRequests({ repo: "acme/api" }),
    () => unconfiguredGithub.getCommit({ repo: "acme/api", sha: "abc1234" }),
  ];
  it.each(calls.map((call, i) => [i, call] as const))(
    "method %i rejects with not_connected",
    async (_i, call) => {
      const error: unknown = await call().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(GithubReadError);
      expect((error as GithubReadError).kind).toBe("not_connected");
    },
  );
});

describe("createContextFactory", () => {
  it("without a GitHub client uses the unconfigured service and never touches Prisma", () => {
    const prisma = new Proxy(
      {},
      {
        get: () => {
          throw new Error("Prisma must not be used without a GitHub client");
        },
      },
    ) as PrismaClient;
    const context = createContextFactory({ prisma, master, github: undefined })(caller);
    expect(context.github).toBe(unconfiguredGithub);
    expect(context.auth).toEqual(caller);
  });
});

describe("createProvidersLookup", () => {
  const orgWith = (providers: ProviderName[]) => {
    const rows: ActiveIntegration[] = providers.map((provider, i) => ({
      id: `i${i}`,
      provider,
      externalAccountId: "1",
    }));
    return vi.fn((_orgId: string) => ({ listActive: async () => rows }));
  };

  it("with nothing reachable returns no providers and never looks up the org", async () => {
    const integrationsFor = orgWith(["github"]);
    const lookup = createProvidersLookup({ integrationsFor, reachable: new Set() });
    await expect(lookup(caller)).resolves.toEqual(new Set());
    expect(integrationsFor).not.toHaveBeenCalled();
  });

  it("returns connected providers the server can reach, for the caller's org", async () => {
    const integrationsFor = orgWith(["github", "vercel"]);
    const lookup = createProvidersLookup({ integrationsFor, reachable: new Set(["github"]) });
    await expect(lookup(caller)).resolves.toEqual(new Set(["github"]));
    expect(integrationsFor).toHaveBeenCalledWith(caller.orgId);
  });

  it("an org with nothing connected sees no providers", async () => {
    const lookup = createProvidersLookup({
      integrationsFor: orgWith([]),
      reachable: new Set(["github"]),
    });
    await expect(lookup(caller)).resolves.toEqual(new Set());
  });
});

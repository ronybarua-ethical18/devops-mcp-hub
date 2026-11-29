// Tests for the /mcp caller and per-request tool context: the dev stub always returns its fixed caller,
// and without a GitHub App every GitHub call fails with "not connected" instead of reaching Prisma or GitHub.

import { randomBytes } from "node:crypto";
import { GithubReadError } from "@hub/core";
import { parseMasterKey, type PrismaClient } from "@hub/db";
import { describe, expect, it } from "vitest";
import { createDevAuthenticator } from "../src/mcp/auth.js";
import { createContextFactory, unconfiguredGithub } from "../src/mcp/context.js";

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

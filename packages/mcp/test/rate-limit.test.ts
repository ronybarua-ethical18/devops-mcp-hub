// Wire tests for the registry's per-tool, per-org rate limit: a limited call never reaches the tool or the service,
// gets fixed text (tools) or a -32091 error (resources) saying when to retry, and other tools and orgs are not affected.

import { createRateLimiter, type CommitDetail, type RateLimiter } from "@hub/core";
import { describe, expect, it, vi } from "vitest";
import type { ToolContext } from "../src/context.js";
import { HUB_ERROR_CODES, INTERNAL_ERROR_TEXT, rateLimitedText } from "../src/errors.js";
import { checkDefinitions, createHubServer } from "../src/registry.js";
import { commitResource } from "../src/resources/commit.js";
import { getCommitTool } from "../src/tools/get-commit.js";
import { whoamiTool } from "../src/tools/whoami.js";
import { connect } from "./helpers/connect.js";
import { fakeGithub, GITHUB, serveTools, textOf } from "./helpers/fake-github.js";
import { fakeSentry } from "./helpers/fake-sentry.js";
import { fakeVercel } from "./helpers/fake-vercel.js";

const detail: CommitDetail = {
  repo: "acme/api",
  sha: "abc1234def",
  url: "https://github.com/acme/api/commit/abc1234def",
  authorLogin: "dev",
  date: "2026-11-20T10:00:00Z",
  stats: { additions: 1, deletions: 0, total: 1 },
  files: [{ status: "added", additions: 1, deletions: 0 }],
  filesShown: 1,
  filesTotal: 1,
  truncated: false,
  untrusted_content: { message: "m", authorName: "Dev", fileNames: ["a.ts"] },
};

const frozenClock = () => 1_000_000;
const oneCall = () => createRateLimiter({ limit: 1, windowMs: 60_000, now: frozenClock });
const args = { repo: "acme/api", sha: "abc1234" };

describe("per-tool rate limit", () => {
  it("a limited tool call never runs and says when to retry", async () => {
    const getCommit = vi.fn(async () => detail);
    const { client } = await serveTools(
      [getCommitTool],
      fakeGithub({ getCommit }),
      vi.fn(),
      [],
      oneCall(),
    );
    await client.callTool({ name: "github_get_commit", arguments: args });
    const limited = await client.callTool({ name: "github_get_commit", arguments: args });

    expect(limited.isError).toBe(true);
    expect(textOf(limited)).toBe(rateLimitedText(60));
    expect(limited.structuredContent).toBeUndefined();
    expect(getCommit).toHaveBeenCalledTimes(1);
  });

  it("each tool has its own count", async () => {
    const { client } = await serveTools(
      [getCommitTool, whoamiTool],
      fakeGithub({ getCommit: vi.fn(async () => detail) }),
      vi.fn(),
      [],
      oneCall(),
    );
    await client.callTool({ name: "github_get_commit", arguments: args });
    const other = await client.callTool({ name: "hub_whoami", arguments: {} });
    expect(other.isError).toBeFalsy();
  });

  it("one org reaching its limit does not limit another org", async () => {
    const limiter = oneCall();
    const serveOrg = async (orgId: string) => {
      const context: ToolContext = {
        auth: { orgId, userId: "u" },
        github: fakeGithub(),
        vercel: fakeVercel(),
        sentry: fakeSentry(),
      };
      const definitions = checkDefinitions({ tools: [whoamiTool] });
      const rateLimit = { limiter, scope: orgId };
      return connect(() =>
        createHubServer({ definitions, context, logError: vi.fn(), rateLimit, providers: GITHUB }),
      );
    };
    const org1 = await serveOrg("org_1");
    const org2 = await serveOrg("org_2");
    await org1.client.callTool({ name: "hub_whoami", arguments: {} });
    const org1Again = await org1.client.callTool({ name: "hub_whoami", arguments: {} });
    const org2First = await org2.client.callTool({ name: "hub_whoami", arguments: {} });
    expect(org1Again.isError).toBe(true);
    expect(org2First.isError).toBeFalsy();
    await Promise.all([org1.client.close(), org2.client.close()]);
  });

  it("a limiter that throws is hidden and logged, and the tool never runs", async () => {
    const broken: RateLimiter = {
      take: () => {
        throw new Error("redis://u:pw@h refused");
      },
    };
    const logError = vi.fn();
    const getCommit = vi.fn(async () => detail);
    const { client, wire } = await serveTools(
      [getCommitTool],
      fakeGithub({ getCommit }),
      logError,
      [],
      broken,
    );
    const result = await client.callTool({ name: "github_get_commit", arguments: args });
    expect(textOf(result)).toBe(INTERNAL_ERROR_TEXT);
    expect(JSON.stringify(wire)).not.toContain("redis");
    expect(getCommit).not.toHaveBeenCalled();
    expect(logError).toHaveBeenCalledTimes(1);
  });

  it("a limiter that throws on a resource read is a fixed -32603 error, logged, and the read never runs", async () => {
    const broken: RateLimiter = {
      take: () => {
        throw new Error("redis://u:pw@h refused");
      },
    };
    const logError = vi.fn();
    const getCommit = vi.fn(async () => detail);
    const { client, wire } = await serveTools(
      [],
      fakeGithub({ getCommit }),
      logError,
      [commitResource],
      broken,
    );
    await client.readResource({ uri: "github://acme/api/commits/abc1234" }).catch(() => undefined);

    const last = wire.at(-1) as { error?: { code: number; message: string } };
    expect(last.error?.code).toBe(-32603);
    expect(last.error?.message).toBe(INTERNAL_ERROR_TEXT);
    expect(JSON.stringify(wire)).not.toContain("redis");
    expect(getCommit).not.toHaveBeenCalled();
    expect(logError).toHaveBeenCalledTimes(1);
  });

  it("a limited resource read is a -32091 error with retryAfterSeconds on the wire", async () => {
    const getCommit = vi.fn(async () => detail);
    const { client, wire } = await serveTools(
      [],
      fakeGithub({ getCommit }),
      vi.fn(),
      [commitResource],
      oneCall(),
    );
    // Two URIs: the client caches a read for the TTL hint, so a repeat of the same URI never reaches the server.
    await client.readResource({ uri: "github://acme/api/commits/abc1234" });
    await client.readResource({ uri: "github://acme/api/commits/def5678" }).catch(() => undefined);

    const last = wire.at(-1) as { error?: { code: number; message: string; data?: unknown } };
    expect(last.error?.code).toBe(HUB_ERROR_CODES.rateLimited);
    expect(last.error?.code).toBe(-32091);
    expect(last.error?.message).toBe(rateLimitedText(60));
    expect(last.error?.data).toEqual({ retryAfterSeconds: 60 });
    expect(getCommit).toHaveBeenCalledTimes(1);
  });
});

// Wire tests that an empty or over-long repo or sha gets the core's fix-it hint, not zod's generic text.
// They drive the real core service: its input checks run before any database or GitHub call, so the deps must never be touched.

import { createGithubReadService, type GithubReadDeps, HINTS } from "@hub/core";
import { describe, expect, it } from "vitest";
import { getCommitTool } from "../../src/tools/get-commit.js";
import { listPullRequestsTool } from "../../src/tools/list-pull-requests.js";
import { serveTools, textOf } from "../helpers/fake-github.js";

/** A dep that fails the test if the service reads anything from it. */
const untouchable = (name: string) =>
  new Proxy(
    {},
    {
      get: (_target, key) => {
        throw new Error(`${name}.${String(key)} must not be used for bad input`);
      },
    },
  );

const service = createGithubReadService({
  integrations: untouchable("integrations"),
  connections: untouchable("connections"),
  github: untouchable("github"),
} as unknown as GithubReadDeps);

const cases = [
  ["github_list_pull_requests", {}],
  ["github_get_commit", { sha: "abc1234" }],
] as const;

describe("repo hint for empty or over-long repo", () => {
  for (const [name, extra] of cases) {
    for (const [label, repo] of [
      ["empty", ""],
      ["201 characters", `acme/${"a".repeat(196)}`],
    ] as const) {
      it(`${name}: ${label} repo returns the repo hint`, async () => {
        const { client } = await serveTools([listPullRequestsTool, getCommitTool], service);
        const result = await client.callTool({ name, arguments: { repo, ...extra } });
        expect(result.isError).toBe(true);
        expect(textOf(result)).toBe(`Invalid input (invalid_input).\n${HINTS.repo}`);
      });
    }
  }
});

describe("sha hint for empty or over-long sha", () => {
  for (const [label, sha] of [
    ["empty", ""],
    ["65 characters", "a".repeat(65)],
  ] as const) {
    it(`github_get_commit: ${label} sha returns the sha hint`, async () => {
      const { client } = await serveTools([getCommitTool], service);
      const result = await client.callTool({
        name: "github_get_commit",
        arguments: { repo: "acme/api", sha },
      });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(`Invalid input (invalid_input).\n${HINTS.sha}`);
    });
  }
});

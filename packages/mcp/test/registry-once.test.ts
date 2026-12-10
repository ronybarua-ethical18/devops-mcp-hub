// Tests that tool definitions are checked once at startup, not on every request:
// createHubServer does no JSON Schema work and refuses a set that did not come from checkDefinitions.

import { describe, expect, it, vi } from "vitest";
import * as z from "zod/v4";
import { checkDefinitions, createHubServer, type HubDefinitions } from "../src/registry.js";
import { hubResources } from "../src/resources/index.js";
import type { ToolContext } from "../src/context.js";
import { hubTools } from "../src/tools/index.js";
import { fakeGithub, GITHUB, noLimit } from "./helpers/fake-github.js";
import { fakeSentry } from "./helpers/fake-sentry.js";
import { fakeVercel } from "./helpers/fake-vercel.js";

// Count calls to zod's JSON Schema conversion, which is the costly part of the checks.
vi.mock("zod/v4", async (importOriginal) => {
  const actual = await importOriginal<typeof import("zod/v4")>();
  return { ...actual, toJSONSchema: vi.fn(actual.toJSONSchema) };
});

const context: ToolContext = {
  auth: { orgId: "org_1", userId: "user_1" },
  github: fakeGithub(),
  vercel: fakeVercel(),
  sentry: fakeSentry(),
};
const options = (definitions: HubDefinitions<ToolContext>) => ({
  definitions,
  context,
  logError: vi.fn(),
  rateLimit: { limiter: noLimit, scope: "org_1" },
  providers: GITHUB,
});

describe("definition checks run once", () => {
  it("a second createHubServer with the same set does not re-check", () => {
    const toJSONSchema = vi.mocked(z.toJSONSchema);
    toJSONSchema.mockClear();
    const definitions = checkDefinitions({ tools: hubTools, resources: hubResources });
    expect(toJSONSchema.mock.calls.length).toBeGreaterThan(0);

    toJSONSchema.mockClear();
    createHubServer(options(definitions));
    createHubServer(options(definitions));
    expect(toJSONSchema).not.toHaveBeenCalled();
  });

  it("refuses a set that did not come from checkDefinitions", () => {
    const handMade: HubDefinitions<ToolContext> = { tools: hubTools, resources: [] };
    expect(() => createHubServer(options(handMade))).toThrow(/checkDefinitions/);
  });

  it("the checked set is sorted by name and frozen", () => {
    const definitions = checkDefinitions({ tools: [...hubTools].reverse() });
    expect(definitions.tools.map((t) => t.name)).toEqual([
      "github_get_commit",
      "github_list_pull_requests",
      "github_list_repos",
      "hub_whoami",
      "sentry_get_issue",
      "sentry_list_issues",
      "sentry_list_projects",
      "vercel_get_build_log",
      "vercel_list_deployments",
      "vercel_list_projects",
    ]);
    expect(Object.isFrozen(definitions)).toBe(true);
    expect(Object.isFrozen(definitions.tools)).toBe(true);
    for (const tool of definitions.tools) expect(Object.isFrozen(tool), tool.name).toBe(true);
  });

  it("changing a tool after the check does not change what is served", () => {
    const [first, ...rest] = hubTools;
    if (first === undefined) throw new Error("hubTools is empty");
    const mine = { ...first };
    const definitions = checkDefinitions({ tools: [mine, ...rest] });
    mine.inputSchema = z.object({});
    const served = definitions.tools.find((t) => t.name === first.name);
    expect(served?.inputSchema).toBe(first.inputSchema);
  });
});

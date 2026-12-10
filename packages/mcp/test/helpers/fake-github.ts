// Test helper: a fake GitHub read service and a way to serve tools against it over the real SDK client.
// Any service method a test did not stub rejects, so a tool that calls the wrong method fails loudly.

import type { GithubReadService, RateLimiter } from "@hub/core";
import { afterEach, vi } from "vitest";
import type { ToolContext } from "../../src/context.js";
import type { LogError } from "../../src/errors.js";
import { checkDefinitions, createHubServer } from "../../src/registry.js";
import type { HubResourceTemplate } from "../../src/resource.js";
import type { HubTool } from "../../src/tool.js";
import { connect, type Connected } from "./connect.js";
import { fakeSentry } from "./fake-sentry.js";
import { fakeVercel } from "./fake-vercel.js";

const notStubbed = () => vi.fn(async () => Promise.reject(new Error("not stubbed")));

export function fakeGithub(overrides: Partial<GithubReadService> = {}): GithubReadService {
  return {
    listRepos: notStubbed(),
    listPullRequests: notStubbed(),
    getCommit: notStubbed(),
    ...overrides,
  };
}

/** The visible-provider set for tests that are not about visibility: every GitHub tool and resource is served. */
export const GITHUB: ReadonlySet<string> = new Set(["github"]);

/** A limiter that always allows: tests that are not about rate limits use it. */
export const noLimit: RateLimiter = { take: () => null };

let open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.map((c) => c.client.close()));
  open = [];
});

export async function serveTools(
  tools: HubTool<ToolContext>[],
  github: GithubReadService,
  logError: LogError = vi.fn(),
  resources: HubResourceTemplate<ToolContext>[] = [],
  limiter: RateLimiter = noLimit,
): Promise<Connected> {
  const context: ToolContext = {
    auth: { orgId: "org_1", userId: "user_1" },
    github,
    vercel: fakeVercel(),
    sentry: fakeSentry(),
  };
  const definitions = checkDefinitions({ tools, resources });
  const rateLimit = { limiter, scope: context.auth.orgId };
  const connected = await connect(() =>
    createHubServer({ definitions, context, logError, rateLimit, providers: GITHUB }),
  );
  open.push(connected);
  return connected;
}

/** Text of the first content block of a tool result. */
export const textOf = (result: unknown): string => {
  const content = (result as { content?: Array<{ type: string; text?: string }> }).content;
  return content?.[0]?.text ?? "";
};

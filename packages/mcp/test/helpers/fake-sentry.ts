// Test helper: a fake Sentry read service, and a way to serve tools and resources with Sentry visible.
// Any service method a test did not stub rejects, so a tool that calls the wrong method fails loudly.

import type { RateLimiter, SentryReadService } from "@hub/core";
import { afterEach, vi } from "vitest";
import type { ToolContext } from "../../src/context.js";
import type { LogError } from "../../src/errors.js";
import { checkDefinitions, createHubServer } from "../../src/registry.js";
import type { HubResourceTemplate } from "../../src/resource.js";
import type { HubTool } from "../../src/tool.js";
import { connect, type Connected } from "./connect.js";
import { fakeVercel } from "./fake-vercel.js";

const notStubbed = () => vi.fn(async () => Promise.reject(new Error("not stubbed")));

export function fakeSentry(overrides: Partial<SentryReadService> = {}): SentryReadService {
  return {
    listProjects: notStubbed(),
    listIssues: notStubbed(),
    getIssue: notStubbed(),
    ...overrides,
  };
}

const noLimit: RateLimiter = { take: () => null };

let open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.map((c) => c.client.close()));
  open = [];
});

/** Serves tools and resources against a fake Sentry service; GitHub and Vercel reject every call. */
export async function serveSentry(
  tools: HubTool<ToolContext>[],
  sentry: SentryReadService,
  options: {
    resources?: HubResourceTemplate<ToolContext>[];
    logError?: LogError;
    providers?: ReadonlySet<string>;
  } = {},
): Promise<Connected> {
  const github = {
    listRepos: notStubbed(),
    listPullRequests: notStubbed(),
    getCommit: notStubbed(),
  };
  const context: ToolContext = {
    auth: { orgId: "org_1", userId: "user_1" },
    github,
    vercel: fakeVercel(),
    sentry,
  };
  const definitions = checkDefinitions({ tools, resources: options.resources ?? [] });
  const connected = await connect(() =>
    createHubServer({
      definitions,
      context,
      logError: options.logError ?? vi.fn(),
      rateLimit: { limiter: noLimit, scope: context.auth.orgId },
      providers: options.providers ?? new Set(["sentry"]),
    }),
  );
  open.push(connected);
  return connected;
}

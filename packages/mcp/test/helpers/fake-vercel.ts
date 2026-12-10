// Test helper: a fake Vercel read service, and a way to serve tools and resources with Vercel visible.
// Any service method a test did not stub rejects, so a tool that calls the wrong method fails loudly.

import type { RateLimiter, VercelReadService } from "@hub/core";
import { afterEach, vi } from "vitest";
import type { ToolContext } from "../../src/context.js";
import type { LogError } from "../../src/errors.js";
import { checkDefinitions, createHubServer } from "../../src/registry.js";
import type { HubResourceTemplate } from "../../src/resource.js";
import type { HubTool } from "../../src/tool.js";
import { connect, type Connected } from "./connect.js";

const notStubbed = () => vi.fn(async () => Promise.reject(new Error("not stubbed")));

export function fakeVercel(overrides: Partial<VercelReadService> = {}): VercelReadService {
  return {
    listProjects: notStubbed(),
    listDeployments: notStubbed(),
    getDeployment: notStubbed(),
    getBuildLog: notStubbed(),
    getFullBuildLog: notStubbed(),
    ...overrides,
  };
}

/** GitHub and Vercel both connected. */
export const GITHUB_AND_VERCEL: ReadonlySet<string> = new Set(["github", "vercel"]);

const noLimit: RateLimiter = { take: () => null };

let open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.map((c) => c.client.close()));
  open = [];
});

export interface ServeVercelOptions {
  resources?: HubResourceTemplate<ToolContext>[];
  logError?: LogError;
  providers?: ReadonlySet<string>;
}

/** Serves tools and resources against a fake Vercel service; GitHub is a fake that rejects every call. */
export async function serveVercel(
  tools: HubTool<ToolContext>[],
  vercel: VercelReadService,
  options: ServeVercelOptions = {},
): Promise<Connected> {
  const github = {
    listRepos: notStubbed(),
    listPullRequests: notStubbed(),
    getCommit: notStubbed(),
  };
  const sentry = { listProjects: notStubbed(), listIssues: notStubbed(), getIssue: notStubbed() };
  const context: ToolContext = {
    auth: { orgId: "org_1", userId: "user_1" },
    github,
    vercel,
    sentry,
  };
  const definitions = checkDefinitions({ tools, resources: options.resources ?? [] });
  const connected = await connect(() =>
    createHubServer({
      definitions,
      context,
      logError: options.logError ?? vi.fn(),
      rateLimit: { limiter: noLimit, scope: context.auth.orgId },
      providers: options.providers ?? GITHUB_AND_VERCEL,
    }),
  );
  open.push(connected);
  return connected;
}

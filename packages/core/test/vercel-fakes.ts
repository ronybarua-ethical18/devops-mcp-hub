// Test doubles for the Vercel services: fake org repositories, a fake credential store and a fake Vercel client.
// Plain objects with vi.fn methods, so tests set replies and check calls without a database or network.

import { vi } from "vitest";
import type {
  ActiveIntegration,
  ConnectionsRepo,
  CredentialsRepo,
  IntegrationsRepo,
  RepoConnection,
  RevealContext,
  VercelConnectsRepo,
} from "@hub/db";
import { MAX_LOG_LINE_CHARS, VercelError } from "@hub/integrations";
import type {
  VercelAuth,
  VercelCallOptions,
  VercelClient,
  VercelDeployment,
  VercelProject,
} from "@hub/integrations";

/** Obviously fake; tests check it never shows up in an output or error. */
export const TOKEN = "vercel_fake_token_DO_NOT_LEAK_0123456789";
export const ACTOR = { actorId: "user-1", traceId: "trace-1" };
/** The read service's actor: every call gets trace id "trace-1" (ACTOR is what a reveal receives). */
export const READ_ACTOR = { actorId: "user-1", newTraceId: () => "trace-1" };

export const vercel: ActiveIntegration = {
  id: "vi1",
  provider: "vercel",
  externalAccountId: "team_abc",
};

export function connection(overrides: Partial<RepoConnection> = {}): RepoConnection {
  return {
    connectionId: "11111111-1111-4111-8111-111111111111",
    projectId: "p1",
    externalRef: "prj_web",
    projectName: "web",
    integration: vercel,
    ...overrides,
  };
}

export function deployment(overrides: Partial<VercelDeployment> = {}): VercelDeployment {
  return {
    id: "dpl_one",
    projectId: "prj_web",
    name: "web",
    state: "ERROR",
    target: "production",
    createdAt: "2026-12-01T10:00:00.000Z",
    readyAt: null,
    url: "web-abc.vercel.app",
    commitSha: "a".repeat(40),
    commitMessage: "Fix the build",
    commitRef: "main",
    creator: "octocat",
    errorMessage: "Command exited with 1",
    ...overrides,
  };
}

/** Org repositories with fixed answers. `found` maps externalRef to its connection. */
export function fakeRepos(
  options: {
    active?: ActiveIntegration[];
    found?: Record<string, RepoConnection>;
    list?: { items: RepoConnection[]; nextAfter: string | null };
    credential?: string | null;
  } = {},
) {
  const found = options.found ?? { prj_web: connection() };
  const integrations = {
    listActive: vi.fn(async () => options.active ?? [vercel]),
  } satisfies IntegrationsRepo;
  const connections = {
    findRepo: vi.fn(async (_provider: string, ref: string) => found[ref] ?? null),
    list: vi.fn(async () => options.list ?? { items: [], nextAfter: null }),
  } satisfies ConnectionsRepo;
  const credentials = {
    store: vi.fn(async () => ({ id: "never" })),
    latestFor: vi.fn(async (integrationId: string) =>
      options.credential === undefined ? `cred-${integrationId}` : options.credential,
    ),
    reveal: vi.fn(async (_id: string, _ctx: RevealContext): Promise<string | null> => TOKEN),
  } satisfies CredentialsRepo;
  return { integrations, connections, credentials };
}

/** A Vercel client whose replies tests set; every method is a vi.fn. */
export function fakeVercel(
  replies: {
    projects?: Record<string, VercelProject>;
    deployments?: { items: VercelDeployment[]; nextUntil: number | null };
    deployment?: VercelDeployment;
    log?: string[];
    /** Lines per page for onPage; default one page. */
    pageSize?: number;
    error?: unknown;
  } = {},
) {
  const fail = (): void => {
    if (replies.error !== undefined) throw replies.error;
  };
  const client = {
    getProject: vi.fn(async (_auth: VercelAuth, idOrName: string) => {
      fail();
      const project = replies.projects?.[idOrName];
      if (project === undefined) throw new VercelError("not_found");
      return project;
    }),
    listDeployments: vi.fn(async () => {
      fail();
      return replies.deployments ?? { items: [deployment()], nextUntil: null };
    }),
    getDeployment: vi.fn(async (_auth: VercelAuth, _id: string, _o?: VercelCallOptions) => {
      fail();
      return replies.deployment ?? deployment();
    }),
    readBuildLog: vi.fn(
      async (_auth: VercelAuth, _id: string, o: Parameters<VercelClient["readBuildLog"]>[2]) => {
        fail();
        const all = replies.log ?? ["Installing", "Error: boom"];
        const size = replies.pageSize ?? all.length;
        for (let done = size; done < all.length; done += size)
          o.onPage?.(Math.min(done, o.maxLines));
        o.onPage?.(Math.min(all.length, o.maxLines));
        // Like the real adapter: each line cut to MAX_LOG_LINE_CHARS, its original length kept.
        return {
          lines: all.map((line) => line.slice(0, MAX_LOG_LINE_CHARS)),
          lineLengths: all.map((line) => line.length),
          truncated: false,
        };
      },
    ),
  } satisfies VercelClient;
  return client;
}

export function fakeConnects() {
  return {
    save: vi.fn(async (input: Parameters<VercelConnectsRepo["save"]>[0]) => ({
      integrationId: "vi1",
      added: input.projects.length,
      removed: 0,
    })),
  } satisfies VercelConnectsRepo;
}

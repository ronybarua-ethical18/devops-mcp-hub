// Test doubles for the Sentry services: fake org repositories and a fake Sentry client.
// Plain objects with vi.fn methods, so tests set replies and check calls without a database or network.

import { vi } from "vitest";
import type {
  ActiveIntegration,
  ConnectionsRepo,
  CredentialsRepo,
  IntegrationsRepo,
  RepoConnection,
  RevealContext,
  SentryConnectsRepo,
} from "@hub/db";
import { SentryError } from "@hub/integrations";
import type {
  SentryAuth,
  SentryCallOptions,
  SentryClient,
  SentryEvent,
  SentryIssue,
  SentryProject,
} from "@hub/integrations";

/** Obviously fake; tests check it never shows up in an output or error. */
export const TOKEN = "sentry_fake_token_DO_NOT_LEAK_0123456789";
export const READ_ACTOR = { actorId: "user-1", newTraceId: () => "trace-1" };

export const sentry: ActiveIntegration = {
  id: "si1",
  provider: "sentry",
  externalAccountId: "de:acme",
};

export function connection(overrides: Partial<RepoConnection> = {}): RepoConnection {
  return {
    connectionId: "11111111-1111-4111-8111-111111111111",
    projectId: "p1",
    externalRef: "101",
    projectName: "web",
    integration: sentry,
    ...overrides,
  };
}

export function issue(overrides: Partial<SentryIssue> = {}): SentryIssue {
  return {
    id: "555",
    shortId: "WEB-1",
    title: "TypeError: x is undefined",
    culprit: "app/routes/index",
    level: "error",
    status: "unresolved",
    projectId: "101",
    firstSeen: "2026-12-01T10:00:00Z",
    lastSeen: "2026-12-02T10:00:00Z",
    count: 150,
    userCount: 12,
    firstRelease: "3f2a9b1c7d8e",
    ...overrides,
  };
}

export function event(overrides: Partial<SentryEvent> = {}): SentryEvent {
  return {
    id: "9999aaaaca8b46d797c23c6077c6ff01",
    dateCreated: "2026-12-02T10:00:00Z",
    platform: "node",
    release: "3f2a9b1c7d8e",
    environment: "production",
    message: "boom",
    tags: [{ key: "browser", value: "chrome" }],
    exceptions: [
      {
        type: "TypeError",
        value: "x is undefined",
        frames: [
          {
            filename: "app/routes/index.ts",
            function: "loader",
            module: null,
            lineNo: 12,
            colNo: 5,
            inApp: true,
            context: [
              [10, "a"],
              [11, "b"],
              [12, "c"],
              [13, "d"],
              [14, "e"],
              [15, "f"],
            ],
          },
        ],
      },
    ],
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
  const found = options.found ?? { "101": connection() };
  const integrations = {
    listActive: vi.fn(async () => options.active ?? [sentry]),
  } satisfies IntegrationsRepo;
  const connections = {
    findRepo: vi.fn(async (_provider: string, ref: string) => found[ref] ?? null),
    list: vi.fn(async () => options.list ?? { items: [connection()], nextAfter: null }),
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

/** A Sentry client whose replies tests set; every method is a vi.fn. */
export function fakeSentry(
  replies: {
    projects?: Record<string, SentryProject>;
    issues?: { items: SentryIssue[]; nextCursor: string | null };
    issue?: SentryIssue | SentryError;
    event?: SentryEvent | null;
    error?: unknown;
  } = {},
) {
  const fail = (): void => {
    if (replies.error !== undefined) throw replies.error;
  };
  const client = {
    getProject: vi.fn(async (_auth: SentryAuth, slug: string) => {
      fail();
      const project = replies.projects?.[slug];
      if (project === undefined) throw new SentryError("not_found");
      return project;
    }),
    listIssues: vi.fn(async (_auth: SentryAuth, _q: unknown, _o?: SentryCallOptions) => {
      fail();
      return replies.issues ?? { items: [issue()], nextCursor: null };
    }),
    getIssue: vi.fn(async (_auth: SentryAuth, _id: string, _o?: SentryCallOptions) => {
      fail();
      const reply = replies.issue ?? issue();
      if (reply instanceof SentryError) throw reply;
      return reply;
    }),
    getLatestEvent: vi.fn(async (_auth: SentryAuth, _id: string, _o?: SentryCallOptions) => {
      fail();
      return replies.event === undefined ? event() : replies.event;
    }),
  } satisfies SentryClient;
  return client;
}

export function fakeConnects() {
  return {
    save: vi.fn(async (_input: Parameters<SentryConnectsRepo["save"]>[0]) => ({
      integrationId: "si1",
      added: 1,
      removed: 0,
    })),
  } satisfies SentryConnectsRepo;
}

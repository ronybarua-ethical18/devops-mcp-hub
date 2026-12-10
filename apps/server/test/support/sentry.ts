// Test helpers for the server's Sentry tests: a fake Sentry base URL (served by the shared msw server), fake org
// repositories whose credential reveal writes an audit entry like the real one, and a Sentry service that is never used.

import type { SentryReadService } from "@hub/core";
import type {
  ActiveIntegration,
  AuditEventInput,
  ConnectionsRepo,
  CredentialsRepo,
  IntegrationsRepo,
  RepoConnection,
  RevealContext,
} from "@hub/db";
import { vi } from "vitest";

/** The fake Sentry's EU host. Plain http on a reserved TLD, so nothing here can reach sentry.io. */
export const SENTRY_DE = "http://de.sentry.test";
export const SENTRY_US = "http://us.sentry.test";
export const SENTRY_TOKEN = "0123456789abcdef".repeat(4);
export const ORG = "acme";
export const SENTRY_PROJECT_ID = "101";
export const ISSUE_ID = "555";

export const sentryIntegration: ActiveIntegration = {
  id: "si1",
  provider: "sentry",
  externalAccountId: `de:${ORG}`,
};

/** The org's repositories for the Sentry read service. `connected: false` is an org without Sentry. */
export function fakeSentryRepos(options: { connected?: boolean } = {}) {
  const connected = options.connected ?? true;
  const audit: AuditEventInput[] = [];
  const connection: RepoConnection = {
    connectionId: "22222222-2222-4222-8222-222222222222",
    projectId: "p2",
    externalRef: SENTRY_PROJECT_ID,
    projectName: "web",
    integration: sentryIntegration,
  };
  const integrations = {
    listActive: vi.fn(async () => (connected ? [sentryIntegration] : [])),
  } satisfies IntegrationsRepo;
  const connections = {
    findRepo: vi.fn(async (_provider: string, ref: string) =>
      connected && ref === SENTRY_PROJECT_ID ? connection : null,
    ),
    list: vi.fn(async () => ({ items: connected ? [connection] : [], nextAfter: null })),
  } satisfies ConnectionsRepo;
  const credentials = {
    store: vi.fn(async () => ({ id: "never" })),
    latestFor: vi.fn(async (id: string) =>
      connected && id === sentryIntegration.id ? "cred-s" : null,
    ),
    reveal: vi.fn(async (id: string, { actorId, traceId }: RevealContext) => {
      audit.push({ actorId, action: "credential.reveal", target: id, outcome: "ok", traceId });
      return SENTRY_TOKEN;
    }),
  } satisfies CredentialsRepo;
  return { integrations, connections, credentials, audit };
}

const unused = () => Promise.reject(new Error("this test does not use Sentry"));

/** For tests that never call Sentry: every method rejects, so a stray call fails loudly. */
export const unusedSentry: SentryReadService = Object.freeze({
  listProjects: unused,
  listIssues: unused,
  getIssue: unused,
});

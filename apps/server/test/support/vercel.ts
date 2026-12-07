// Test helpers for the server's Vercel tests: a fake Vercel (msw) at a made-up base URL, fake org repositories whose
// credential reveal writes an audit entry like the real one, and a captured Pino logger. No database, no real Vercel.

import { Writable } from "node:stream";
import type { VercelReadService } from "@hub/core";
import type {
  ActiveIntegration,
  AuditEventInput,
  ConnectionsRepo,
  CredentialsRepo,
  IntegrationsRepo,
  RepoConnection,
  RevealContext,
} from "@hub/db";
import { setupServer } from "msw/node";
import { vi } from "vitest";
import { createLogger } from "../../src/logger.js";

/** The fake Vercel. Plain http on a reserved TLD, so nothing here can reach api.vercel.com. */
export const API = "http://api.vercel.test";
export const vercelServer = setupServer();

/** Obviously fake; tests check it shows up in no response, log line or audit entry. */
export const TOKEN = "vcp_fakeServerToken_DO_NOT_LEAK_42";
export const TEAM_ID = "team_abc123";
export const PROJECT_ID = "prj_abc123";
export const DEPLOYMENT_ID = "dpl_abc123";

export const integration: ActiveIntegration = {
  id: "vi1",
  provider: "vercel",
  externalAccountId: TEAM_ID,
};

/** The org's repositories for the read service. `connected: false` is an org without Vercel. */
export function fakeVercelRepos(options: { connected?: boolean } = {}) {
  const connected = options.connected ?? true;
  const audit: AuditEventInput[] = [];
  const connection: RepoConnection = {
    connectionId: "11111111-1111-4111-8111-111111111111",
    projectId: "p1",
    externalRef: PROJECT_ID,
    projectName: "web",
    integration,
  };
  const integrations = {
    listActive: vi.fn(async () => (connected ? [integration] : [])),
  } satisfies IntegrationsRepo;
  const connections = {
    findRepo: vi.fn(async (_provider: string, ref: string) =>
      connected && ref === PROJECT_ID ? connection : null,
    ),
    list: vi.fn(async () => ({ items: connected ? [connection] : [], nextAfter: null })),
  } satisfies ConnectionsRepo;
  // Like the real repo: the credential.reveal entry (id only, never the value) is written before the token leaves.
  const credentials = {
    store: vi.fn(async () => ({ id: "never" })),
    latestFor: vi.fn(async (id: string) => (connected && id === integration.id ? "cred-1" : null)),
    reveal: vi.fn(async (id: string, { actorId, traceId }: RevealContext) => {
      audit.push({ actorId, action: "credential.reveal", target: id, outcome: "ok", traceId });
      return TOKEN;
    }),
  } satisfies CredentialsRepo;
  return { integrations, connections, credentials, audit };
}

/** A Pino logger (the hub's, with its scrubbing) whose lines the test can read. */
export function capturedLogger() {
  const lines: string[] = [];
  const sink = new Writable({
    write(chunk: Buffer, _enc, done) {
      lines.push(chunk.toString());
      done();
    },
  });
  return { logger: createLogger({ level: "debug" }, sink), logText: () => lines.join("") };
}

const unused = () => Promise.reject(new Error("this test does not use Vercel"));

/** For tests that never call Vercel: every method rejects, so a stray call fails loudly. */
export const unusedVercel: VercelReadService = Object.freeze({
  listProjects: unused,
  listDeployments: unused,
  getDeployment: unused,
  getBuildLog: unused,
  getFullBuildLog: unused,
});

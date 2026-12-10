// Fake Vercel reply bodies built from the shapes in ADR 0008 ("Vercel REST shapes").
// Every id and token here is made up.

export const FAKE_TOKEN = "vcp_fakeTokenValue123456";
export const TEAM_ID = "team_abc123";
export const PROJECT_ID = "prj_abc123";
export const DEPLOYMENT_ID = "dpl_abc123";
export const SECRET_MARKER = "REPLY-BODY-MARKER-9f3";

export const projectBody = { id: PROJECT_ID, name: "web", accountId: "team_abc123" };

/** One row of GET /v7/deployments: `uid`, `created`, `readyState`. */
export function listRow(n: number): Record<string, unknown> {
  return {
    uid: `dpl_row${n}`,
    name: "web",
    projectId: PROJECT_ID,
    readyState: "READY",
    target: n === 1 ? "production" : null,
    created: 1_700_000_000_000 + n,
    ready: 1_700_000_050_000 + n,
    url: `web-${n}.vercel.app`,
    meta: {
      githubCommitSha: "abc123def456",
      githubCommitMessage: "fix: thing",
      githubCommitRef: "main",
    },
    creator: { uid: "u1", username: "rony" },
  };
}

export function listBody(rows: number, next: number | null): Record<string, unknown> {
  return {
    deployments: Array.from({ length: rows }, (_, i) => listRow(i + 1)),
    pagination: { count: rows, next, prev: null },
  };
}

/** GET /v13/deployments/{id}: `id`, `createdAt`, `readyState`, `errorMessage`. */
export const deployment13Body = {
  id: DEPLOYMENT_ID,
  name: "web",
  projectId: PROJECT_ID,
  readyState: "ERROR",
  status: "ERROR",
  target: "production",
  createdAt: 1_700_000_000_000,
  url: "web-xyz.vercel.app",
  errorMessage: "Build failed",
  meta: { githubCommitSha: "abc123def456" },
  creator: { uid: "u1" },
};

/** The reduced view a non-owner gets. */
export const reducedBody = {
  id: DEPLOYMENT_ID,
  readyState: "READY",
  aliasAssigned: true,
  duration: 5,
};

export interface FakeEvent {
  type: string;
  created: number;
  payload: { text: string; id: string };
}

/** `count` stdout events, created 1000, 1001, ... one line each. */
export function events(count: number, type = "stdout"): FakeEvent[] {
  return Array.from({ length: count }, (_, i) => ({
    type,
    created: 1000 + i,
    payload: { text: `line ${i}`, id: `e${i}` },
  }));
}

// Tests for the Vercel client against a fake Vercel (msw): requests, field mapping, error mapping,
// id checks, build log paging, the line cap, and abort handling. No real Vercel is ever called.

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { HttpResponse, http } from "msw";
import {
  MAX_LOG_LINE_CHARS,
  createVercelClient,
  type VercelClient,
} from "../../src/vercel/client.js";
import { VercelError } from "../../src/vercel/errors.js";
import { DEFAULT_BASE_URL } from "../../src/vercel/http.js";
import {
  DEPLOYMENT_ID,
  FAKE_TOKEN,
  PROJECT_ID,
  SECRET_MARKER,
  TEAM_ID,
  deployment13Body,
  events,
  listBody,
  projectBody,
  reducedBody,
} from "./fixtures.js";
import { API, server } from "./msw.js";

beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const team = { token: FAKE_TOKEN, teamId: TEAM_ID };
const personal = { token: FAKE_TOKEN, teamId: null };

function make(timeoutMs?: number): VercelClient {
  return createVercelClient({ baseUrl: API, ...(timeoutMs === undefined ? {} : { timeoutMs }) });
}

async function failure(promise: Promise<unknown>): Promise<VercelError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof VercelError) return error;
    throw error;
  }
  throw new Error("expected a VercelError");
}

it("defaults to https://api.vercel.com", () => {
  expect(DEFAULT_BASE_URL).toBe("https://api.vercel.com");
});

describe("getProject", () => {
  it("returns id and name, encodes the name and sends the bearer header", async () => {
    let seen: Request | undefined;
    server.use(
      http.get(`${API}/v9/projects/:id`, ({ request }) => {
        seen = request;
        return HttpResponse.json(projectBody);
      }),
    );
    expect(await make().getProject(team, "my.web-app")).toEqual({ id: PROJECT_ID, name: "web" });
    expect(seen?.headers.get("authorization")).toBe(`Bearer ${FAKE_TOKEN}`);
    expect(seen?.headers.get("user-agent")).toBe("devops-mcp-hub");
    expect(new URL(seen?.url ?? "").pathname).toBe("/v9/projects/my.web-app");
  });

  it("rejects a bad name without a request", async () => {
    let calls = 0;
    server.use(
      http.get(`${API}/*`, () => {
        calls += 1;
        return HttpResponse.json({});
      }),
    );
    for (const bad of ["../etc", ".", "..", "", "A", "a/b"]) {
      expect((await failure(make().getProject(team, bad))).kind).toBe("invalid_input");
    }
    expect(calls).toBe(0);
  });
});

describe("listDeployments", () => {
  it("sends projectId, target, state, limit, until, teamId and the bearer header", async () => {
    let seen: Request | undefined;
    server.use(
      http.get(`${API}/v7/deployments`, ({ request }) => {
        seen = request;
        return HttpResponse.json(listBody(2, 1_699_999_999_000));
      }),
    );
    const result = await make().listDeployments(team, {
      projectId: PROJECT_ID,
      target: "production",
      state: "READY",
      limit: 20,
      until: 1_700_000_100_000,
    });
    const url = new URL(seen?.url ?? "");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      projectId: PROJECT_ID,
      target: "production",
      state: "READY",
      limit: "20",
      until: "1700000100000",
      teamId: TEAM_ID,
    });
    expect(seen?.headers.get("authorization")).toBe(`Bearer ${FAKE_TOKEN}`);
    expect(result.nextUntil).toBe(1_699_999_999_000);
    expect(result.items[0]).toEqual({
      id: "dpl_row1",
      projectId: PROJECT_ID,
      name: "web",
      state: "READY",
      target: "production",
      createdAt: new Date(1_700_000_000_001).toISOString(),
      readyAt: new Date(1_700_000_050_001).toISOString(),
      url: "web-1.vercel.app",
      commitSha: "abc123def456",
      commitMessage: "fix: thing",
      commitRef: "main",
      creator: "rony",
      errorMessage: null,
    });
  });

  it("omits teamId for a personal account and nextUntil is null on the last page", async () => {
    let seen: Request | undefined;
    server.use(
      http.get(`${API}/v7/deployments`, ({ request }) => {
        seen = request;
        return HttpResponse.json(listBody(1, null));
      }),
    );
    const result = await make().listDeployments(personal, { projectId: PROJECT_ID, limit: 5 });
    expect(new URL(seen?.url ?? "").searchParams.has("teamId")).toBe(false);
    expect(result.nextUntil).toBeNull();
  });

  it("falls back to state when readyState is absent, and rejects a row with no state", async () => {
    server.use(
      http.get(`${API}/v7/deployments`, () =>
        HttpResponse.json({
          deployments: [{ uid: "dpl_a", state: "BUILDING", created: 1 }],
          pagination: { next: null },
        }),
      ),
    );
    const ok = await make().listDeployments(personal, { projectId: PROJECT_ID, limit: 5 });
    expect(ok.items[0]?.state).toBe("BUILDING");
    server.use(
      http.get(`${API}/v7/deployments`, () =>
        HttpResponse.json({ deployments: [{ uid: "dpl_a" }], pagination: { next: null } }),
      ),
    );
    const error = await failure(
      make().listDeployments(personal, { projectId: PROJECT_ID, limit: 5 }),
    );
    expect(error.kind).toBe("upstream");
  });

  it("rejects a bad project id without a request", async () => {
    const error = await failure(make().listDeployments(team, { projectId: "web", limit: 5 }));
    expect(error.kind).toBe("invalid_input");
  });
});

describe("getDeployment", () => {
  it("normalises the /v13 shape", async () => {
    server.use(
      http.get(`${API}/v13/deployments/${DEPLOYMENT_ID}`, () =>
        HttpResponse.json(deployment13Body),
      ),
    );
    const d = await make().getDeployment(team, DEPLOYMENT_ID);
    expect(d).toMatchObject({
      id: DEPLOYMENT_ID,
      state: "ERROR",
      createdAt: new Date(1_700_000_000_000).toISOString(),
      readyAt: null,
      errorMessage: "Build failed",
      commitSha: "abc123def456",
      commitMessage: null,
      creator: null,
    });
  });

  it("accepts the reduced non-owner view with nulls", async () => {
    server.use(
      http.get(`${API}/v13/deployments/${DEPLOYMENT_ID}`, () => HttpResponse.json(reducedBody)),
    );
    const d = await make().getDeployment(team, DEPLOYMENT_ID);
    expect(d).toMatchObject({ id: DEPLOYMENT_ID, state: "READY", projectId: null, name: null });
    expect(d.createdAt).toBeNull();
  });

  it("is upstream when id or state is missing", async () => {
    server.use(
      http.get(`${API}/v13/deployments/${DEPLOYMENT_ID}`, () =>
        HttpResponse.json({ id: DEPLOYMENT_ID }),
      ),
    );
    expect((await failure(make().getDeployment(team, DEPLOYMENT_ID))).kind).toBe("upstream");
  });

  it("rejects a bad deployment id and makes no request", async () => {
    let calls = 0;
    server.use(
      http.get(`${API}/*`, () => {
        calls += 1;
        return HttpResponse.json({});
      }),
    );
    for (const bad of ["dpl_", "abc", "dpl_a/../b", "dpl_a b", `dpl_${"a".repeat(65)}`]) {
      expect((await failure(make().getDeployment(team, bad))).kind).toBe("invalid_input");
    }
    expect((await failure(make().readBuildLog(team, "x", { maxLines: 5 }))).kind).toBe(
      "invalid_input",
    );
    expect(calls).toBe(0);
  });
});

describe("error mapping", () => {
  const cases: Array<[number, string]> = [
    [401, "unauthorized"],
    [403, "forbidden"],
    [404, "not_found"],
    [429, "rate_limited"],
    [500, "upstream"],
  ];
  for (const [status, kind] of cases) {
    it(`maps ${status} to ${kind} without the token or the body in the message`, async () => {
      server.use(
        http.get(`${API}/v13/deployments/${DEPLOYMENT_ID}`, () =>
          HttpResponse.json(
            { error: { message: `${SECRET_MARKER} ${FAKE_TOKEN}` } },
            { status, headers: status === 429 ? { "retry-after": "7" } : {} },
          ),
        ),
      );
      const error = await failure(make().getDeployment(team, DEPLOYMENT_ID));
      expect(error.kind).toBe(kind);
      expect(error.status).toBe(status);
      expect(error.message).not.toContain(FAKE_TOKEN);
      expect(error.message).not.toContain(SECRET_MARKER);
      if (status === 429) expect(error.retryAfterSeconds).toBe(7);
    });
  }

  it("treats a non-JSON 200 as upstream and keeps the body out of the message", async () => {
    server.use(
      http.get(`${API}/v13/deployments/${DEPLOYMENT_ID}`, () => new HttpResponse(SECRET_MARKER)),
    );
    const error = await failure(make().getDeployment(team, DEPLOYMENT_ID));
    expect(error.kind).toBe("upstream");
    expect(error.message).not.toContain(SECRET_MARKER);
  });

  it("times out", async () => {
    server.use(
      http.get(`${API}/v13/deployments/${DEPLOYMENT_ID}`, async () => {
        await new Promise((resolve) => setTimeout(resolve, 300));
        return HttpResponse.json(deployment13Body);
      }),
    );
    expect((await failure(make(50).getDeployment(team, DEPLOYMENT_ID))).kind).toBe("timeout");
  });

  it("times out when the headers arrive but the body stalls", async () => {
    // fetch is stubbed (not msw): msw's fake socket trips an undici assertion when a streaming body is aborted.
    // The body errors with the signal's reason when the signal fires, as undici's own body does.
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => {
      const signal = init?.signal ?? undefined;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"id":'));
          signal?.addEventListener("abort", () => controller.error(signal.reason));
        },
      });
      return Promise.resolve(
        new Response(body, { headers: { "content-type": "application/json" } }),
      );
    });
    try {
      expect((await failure(make(50).getDeployment(team, DEPLOYMENT_ID))).kind).toBe("timeout");
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("cancels the body of a failed reply instead of leaving the connection busy", async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(SECRET_MARKER));
      },
      cancel() {
        cancelled = true;
      },
    });
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(body, { status: 500 }));
    try {
      const error = await failure(make().getDeployment(team, DEPLOYMENT_ID));
      expect(error.kind).toBe("upstream");
      expect(cancelled).toBe(true);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

/** Serves `all` like Vercel: since is inclusive, at most `limit` events, oldest first. */
function eventsHandler(
  all: ReturnType<typeof events>,
  counter: { n: number },
): ReturnType<typeof http.get> {
  return http.get(`${API}/v3/deployments/${DEPLOYMENT_ID}/events`, ({ request }) => {
    counter.n += 1;
    const url = new URL(request.url);
    const since = Number(url.searchParams.get("since") ?? "0");
    const limit = Number(url.searchParams.get("limit"));
    return HttpResponse.json(all.filter((e) => e.created >= since).slice(0, limit));
  });
}

describe("readBuildLog", () => {
  it("returns every line oldest first, skipping non-log events and splitting on newlines", async () => {
    server.use(
      http.get(`${API}/v3/deployments/${DEPLOYMENT_ID}/events`, ({ request }) => {
        const url = new URL(request.url);
        expect(url.searchParams.get("teamId")).toBe(TEAM_ID);
        expect(url.searchParams.has("follow")).toBe(false);
        return HttpResponse.json([
          { type: "command", created: 1, payload: { text: "npm run build" } },
          { type: "stdout", created: 2, text: "a\nb" },
          { type: "deployment-state", created: 3, payload: { text: "READY" } },
          { type: "alias-assigned", alias: ["x"] },
          { type: "stderr", created: 4, payload: {} },
        ]);
      }),
    );
    const log = await make().readBuildLog(team, DEPLOYMENT_ID, { maxLines: 100 });
    expect(log).toEqual({
      lines: ["npm run build", "a", "b"],
      lineLengths: [13, 1, 1],
      truncated: false,
    });
  });

  it("cuts each collected line to 1000 characters and keeps its original length", async () => {
    server.use(
      http.get(`${API}/v3/deployments/${DEPLOYMENT_ID}/events`, () =>
        HttpResponse.json([
          { type: "stdout", created: 1, payload: { text: "y".repeat(50_000) + "\nshort" } },
        ]),
      ),
    );
    const log = await make().readBuildLog(team, DEPLOYMENT_ID, { maxLines: 100 });
    expect(log.lines).toHaveLength(2);
    expect(log.lines[0]).toBe("y".repeat(MAX_LOG_LINE_CHARS));
    expect(log.lines[0]).toHaveLength(1000);
    expect(log.lines[1]).toBe("short");
    // The original length is kept, so the service can say how much was cut.
    expect(log.lineLengths).toEqual([50_000, 5]);
    expect(log.truncated).toBe(false);
  });

  it("pages with since, drops the inclusive boundary duplicate and sees all 12000 lines", async () => {
    const counter = { n: 0 };
    server.use(eventsHandler(events(12_000), counter));
    const log = await make().readBuildLog(personal, DEPLOYMENT_ID, { maxLines: 20_000 });
    expect(log.lines).toHaveLength(12_000);
    expect(log.lines[0]).toBe("line 0");
    expect(log.lines[11_999]).toBe("line 11999");
    expect(log.truncated).toBe(false);
  });

  it("stops at maxLines and reports truncated", async () => {
    const counter = { n: 0 };
    server.use(eventsHandler(events(12_000), counter));
    const log = await make().readBuildLog(personal, DEPLOYMENT_ID, { maxLines: 5000 });
    expect(log.lines).toHaveLength(5000);
    expect(log.lines[4999]).toBe("line 4999");
    expect(log.truncated).toBe(true);
    expect(counter.n).toBeLessThanOrEqual(6);
  });

  it("calls onPage after every page with the running line count", async () => {
    const counter = { n: 0 };
    server.use(eventsHandler(events(2500), counter));
    const seen: number[] = [];
    await make().readBuildLog(personal, DEPLOYMENT_ID, {
      maxLines: 10_000,
      onPage: (n) => seen.push(n),
    });
    expect(seen).toEqual([1000, 1999, 2500]);
  });

  it("keeps reading when onPage throws: progress is a courtesy, never a reason to fail", async () => {
    const counter = { n: 0 };
    server.use(eventsHandler(events(2500), counter));
    const log = await make().readBuildLog(personal, DEPLOYMENT_ID, {
      maxLines: 10_000,
      onPage: () => {
        throw new Error("progress sink broke");
      },
    });
    expect(log.lines).toHaveLength(2500);
    expect(log.truncated).toBe(false);
    expect(counter.n).toBe(3);
  });

  it("times out on a later page and stops paging", async () => {
    const all = events(2500);
    let calls = 0;
    server.use(
      http.get(`${API}/v3/deployments/${DEPLOYMENT_ID}/events`, async ({ request }) => {
        calls += 1;
        if (calls === 2) await new Promise((resolve) => setTimeout(resolve, 300));
        const since = Number(new URL(request.url).searchParams.get("since") ?? "0");
        return HttpResponse.json(all.filter((e) => e.created >= since).slice(0, 1000));
      }),
    );
    const error = await failure(
      make(50).readBuildLog(personal, DEPLOYMENT_ID, { maxLines: 10_000 }),
    );
    expect(error.kind).toBe("timeout");
    expect(calls).toBe(2);
  });

  it("stops paging when aborted inside onPage", async () => {
    const counter = { n: 0 };
    server.use(eventsHandler(events(5000), counter));
    const controller = new AbortController();
    const error = await failure(
      make().readBuildLog(personal, DEPLOYMENT_ID, {
        maxLines: 10_000,
        signal: controller.signal,
        onPage: () => controller.abort(),
      }),
    );
    expect(error.kind).toBe("cancelled");
    expect(counter.n).toBe(1);
  });

  it("terminates without duplicates when the server ignores since", async () => {
    let calls = 0;
    const all = events(1500);
    server.use(
      http.get(`${API}/v3/deployments/${DEPLOYMENT_ID}/events`, () => {
        calls += 1;
        return HttpResponse.json(all.slice(0, 1000));
      }),
    );
    const log = await make().readBuildLog(personal, DEPLOYMENT_ID, { maxLines: 10_000 });
    expect(new Set(log.lines).size).toBe(log.lines.length);
    expect(log.lines).toHaveLength(1000);
    expect(log.truncated).toBe(true);
    expect(calls).toBeLessThanOrEqual(50);
  });

  it("reports truncated when more than one page of events share one millisecond", async () => {
    const same = events(1200).map((e) => ({ ...e, created: 5 }));
    server.use(
      http.get(`${API}/v3/deployments/${DEPLOYMENT_ID}/events`, () =>
        HttpResponse.json(same.slice(0, 1000)),
      ),
    );
    const log = await make().readBuildLog(personal, DEPLOYMENT_ID, { maxLines: 10_000 });
    expect(log.lines).toHaveLength(1000);
    expect(log.truncated).toBe(true);
  });

  it("aborts the in-flight fetch", async () => {
    let fired = false;
    let started!: () => void;
    const hasStarted = new Promise<void>((resolve) => (started = resolve));
    server.use(
      http.get(`${API}/v3/deployments/${DEPLOYMENT_ID}/events`, async ({ request }) => {
        started();
        await new Promise<void>((resolve) => {
          request.signal.addEventListener("abort", () => {
            fired = true;
            resolve();
          });
        });
        return HttpResponse.json([]);
      }),
    );
    const controller = new AbortController();
    const pending = failure(
      make().readBuildLog(personal, DEPLOYMENT_ID, { maxLines: 10, signal: controller.signal }),
    );
    await hasStarted;
    controller.abort();
    expect((await pending).kind).toBe("cancelled");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fired).toBe(true);
  });
});

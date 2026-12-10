// Tests for the Sentry client against a fake Sentry (msw): regions, requests, field allowlist, error mapping,
// input checks that keep filters out of the search query, and abort handling. No real Sentry is ever called.

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { HttpResponse, http } from "msw";
import { createSentryClient, type SentryAuth, type SentryClient } from "../../src/sentry/client.js";
import { SentryError } from "../../src/sentry/errors.js";
import { DEFAULT_BASE_URLS } from "../../src/sentry/http.js";
import {
  FAKE_TOKEN,
  ISSUE_ID,
  ORG,
  PROJECT_ID,
  PROJECT_SLUG,
  SECRET_MARKER,
  eventBody,
  issueBody,
  issueRow,
  link,
  projectBody,
} from "./fixtures.js";
import { API_DE, API_US, server } from "./msw.js";

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const us: SentryAuth = { token: FAKE_TOKEN, region: "us", org: ORG };
const de: SentryAuth = { token: FAKE_TOKEN, region: "de", org: ORG };
const issuesUrl = `${API_US}/api/0/organizations/${ORG}/issues/`;
const latestUrl = `${API_US}/api/0/organizations/${ORG}/issues/${ISSUE_ID}/events/latest/`;

function make(timeoutMs?: number): SentryClient {
  return createSentryClient({
    baseUrls: { us: API_US, de: API_DE },
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
}

async function failure(promise: Promise<unknown>): Promise<SentryError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof SentryError) return error;
    throw error;
  }
  throw new Error("expected a SentryError");
}

/** Counts every request msw sees, so a test can assert that none was sent. */
function countRequests(): { n: number } {
  const counter = { n: 0 };
  server.events.on("request:start", () => {
    counter.n += 1;
  });
  return counter;
}

it("defaults to the region hosts from ADR 0009", () => {
  expect(DEFAULT_BASE_URLS).toEqual({ us: "https://us.sentry.io", de: "https://de.sentry.io" });
});

describe("getProject", () => {
  for (const [auth, base] of [
    [us, API_US],
    [de, API_DE],
  ] as const) {
    it(`returns id, slug and name from the ${auth.region} host with the bearer header`, async () => {
      let headers: Headers | undefined;
      server.use(
        http.get(`${base}/api/0/projects/${ORG}/${PROJECT_SLUG}/`, ({ request }) => {
          headers = request.headers;
          return HttpResponse.json(projectBody);
        }),
      );
      const project = await make().getProject(auth, PROJECT_SLUG);
      expect(project).toEqual({ id: PROJECT_ID, slug: PROJECT_SLUG, name: "Web" });
      expect(headers?.get("authorization")).toBe(`Bearer ${FAKE_TOKEN}`);
      expect(headers?.get("user-agent")).toBe("devops-mcp-hub");
    });
  }
});

describe("listIssues", () => {
  it("sends project, environment, the search query, limit, cursor and statsPeriod", async () => {
    let url: URL | undefined;
    server.use(
      http.get(issuesUrl, ({ request }) => {
        url = new URL(request.url);
        return HttpResponse.json([issueRow(1), issueRow(2)], {
          headers: { link: link("0:100:0", true) },
        });
      }),
    );
    const page = await make().listIssues(us, {
      projectId: PROJECT_ID,
      environment: "production",
      firstRelease: "3f2a9b1c7d8e",
      firstSeenWithinHours: 24,
      limit: 25,
      cursor: "0:25:0",
    });
    expect(url?.searchParams.get("project")).toBe(PROJECT_ID);
    expect(url?.searchParams.get("environment")).toBe("production");
    expect(url?.searchParams.get("query")).toBe('firstRelease:"3f2a9b1c7d8e" firstSeen:-24h');
    expect(url?.searchParams.get("limit")).toBe("25");
    expect(url?.searchParams.get("cursor")).toBe("0:25:0");
    expect(url?.searchParams.get("statsPeriod")).toBe("90d");
    expect(page.nextCursor).toBe("0:100:0");
    expect(page.items[0]).toEqual({
      id: "1001",
      shortId: "WEB-1",
      title: "TypeError: thing 1",
      culprit: "app/routes/index",
      level: "error",
      status: "unresolved",
      projectId: PROJECT_ID,
      firstSeen: "2026-12-01T10:00:00Z",
      lastSeen: "2026-12-02T10:00:00Z",
      count: 150,
      userCount: 12,
      firstRelease: null,
    });
    expect(JSON.stringify(page)).not.toContain(SECRET_MARKER);
  });

  it("always sends a query (empty when unfiltered), and nextCursor is null when results is false", async () => {
    let url: URL | undefined;
    server.use(
      http.get(issuesUrl, ({ request }) => {
        url = new URL(request.url);
        return HttpResponse.json([], { headers: { link: link("0:100:0", false) } });
      }),
    );
    const page = await make().listIssues(us, { projectId: PROJECT_ID, limit: 10 });
    expect(url?.searchParams.has("query")).toBe(true);
    expect(url?.searchParams.get("query")).toBe("");
    expect(url?.searchParams.has("environment")).toBe(false);
    expect(url?.searchParams.has("cursor")).toBe(false);
    expect(page).toEqual({ items: [], nextCursor: null });
  });

  it("a next page in a cursor format the hub doesn't know is upstream, not a silent end of the list", async () => {
    server.use(
      http.get(issuesUrl, () =>
        HttpResponse.json([issueRow(1)], { headers: { link: link("1700000000:0:0:extra", true) } }),
      ),
    );
    const error = await failure(make().listIssues(us, { projectId: PROJECT_ID, limit: 10 }));
    expect(error.kind).toBe("upstream");
    expect(error.reason).toBe("unknown_cursor");
  });

  it("a next link with results false ends the list even when its cursor is unknown", async () => {
    server.use(
      http.get(issuesUrl, () =>
        HttpResponse.json([], { headers: { link: link("whatever", false) } }),
      ),
    );
    const page = await make().listIssues(us, { projectId: PROJECT_ID, limit: 10 });
    expect(page.nextCursor).toBeNull();
  });

  const bad: Array<[string, Record<string, unknown>]> = [
    ["release with OR", { firstRelease: "abc OR is:unresolved" }],
    ["release with a quote", { firstRelease: 'a"b' }],
    ["release with a slash", { firstRelease: "a/b" }],
    ["release ..", { firstRelease: ".." }],
    ["environment with a space", { environment: "prod release:x" }],
    ["project id not numeric", { projectId: "web" }],
    ["limit 0", { limit: 0 }],
    ["limit 101", { limit: 101 }],
    ["hours 0", { firstSeenWithinHours: 0 }],
    ["hours 2161", { firstSeenWithinHours: 2161 }],
    ["cursor shape", { cursor: "abc" }],
  ];
  it.each(bad)("rejects %s with invalid_input and sends nothing", async (_name, patch) => {
    const counter = countRequests();
    const q = { projectId: PROJECT_ID, limit: 25, ...patch } as Parameters<
      SentryClient["listIssues"]
    >[1];
    expect((await failure(make().listIssues(us, q))).kind).toBe("invalid_input");
    expect(counter.n).toBe(0);
  });
});

describe("getIssue and getLatestEvent", () => {
  it("getIssue reads firstRelease.version", async () => {
    server.use(
      http.get(`${API_US}/api/0/organizations/${ORG}/issues/${ISSUE_ID}/`, () =>
        HttpResponse.json(issueBody),
      ),
    );
    const issue = await make().getIssue(us, ISSUE_ID);
    expect(issue.id).toBe(ISSUE_ID);
    expect(issue.firstRelease).toBe("3f2a9b1c7d8e");
  });

  it("maps the allowlisted event fields and drops everything else", async () => {
    server.use(http.get(latestUrl, () => HttpResponse.json(eventBody)));
    const event = await make().getLatestEvent(us, ISSUE_ID);
    expect(JSON.stringify(event)).not.toContain(SECRET_MARKER);
    expect(event).toEqual({
      id: "9999aaaaca8b46d797c23c6077c6ff01",
      dateCreated: "2026-12-02T10:00:00Z",
      platform: "node",
      release: "3f2a9b1c7d8e",
      environment: "production",
      message: "",
      tags: [
        { key: "environment", value: "production" },
        { key: "browser", value: "chrome" },
      ],
      exceptions: [
        {
          type: "TypeError",
          value: "Cannot read properties of undefined",
          frames: [
            {
              filename: "node:internal/process",
              function: "processTicks",
              module: null,
              lineNo: 1,
              colNo: 2,
              inApp: false,
              context: [],
            },
            {
              filename: "app/routes/index.ts",
              function: "loader",
              module: "app.routes",
              lineNo: 12,
              colNo: 5,
              inApp: true,
              context: [
                [11, "const user = await getUser();"],
                [12, "return user.name;"],
              ],
            },
          ],
        },
      ],
    });
  });

  it("an event with no exception entry has no exceptions", async () => {
    server.use(
      http.get(latestUrl, () =>
        HttpResponse.json({ ...eventBody, release: null, tags: [], entries: [] }),
      ),
    );
    const event = await make().getLatestEvent(us, ISSUE_ID);
    expect(event?.exceptions).toEqual([]);
    expect(event?.release).toBeNull();
    expect(event?.environment).toBeNull();
  });

  it("getLatestEvent answers null on 404", async () => {
    server.use(http.get(latestUrl, () => new HttpResponse(null, { status: 404 })));
    expect(await make().getLatestEvent(us, ISSUE_ID)).toBeNull();
  });

  it("rejects bad ids and slugs with invalid_input and sends nothing", async () => {
    const counter = countRequests();
    const client = make();
    for (const call of [
      () => client.getIssue(us, "0"),
      () => client.getIssue(us, "12a"),
      () => client.getLatestEvent(us, "../1"),
      () => client.getProject(us, "Web Site"),
      () => client.getProject({ ...us, org: "a/b" }, PROJECT_SLUG),
    ]) {
      expect((await failure(call())).kind).toBe("invalid_input");
    }
    expect(counter.n).toBe(0);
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
        http.get(`${API_US}/api/0/organizations/${ORG}/issues/${ISSUE_ID}/`, () =>
          HttpResponse.json(
            { detail: `${SECRET_MARKER} ${FAKE_TOKEN}` },
            { status, headers: status === 429 ? { "retry-after": "7" } : {} },
          ),
        ),
      );
      const error = await failure(make().getIssue(us, ISSUE_ID));
      expect(error.kind).toBe(kind);
      expect(error.status).toBe(status);
      expect(error.message).not.toContain(FAKE_TOKEN);
      expect(error.message).not.toContain(SECRET_MARKER);
      if (status === 429) expect(error.retryAfterSeconds).toBe(7);
    });
  }

  it("takes the retry time from X-Sentry-Rate-Limit-Reset when Retry-After is absent", async () => {
    const reset = Math.floor(Date.now() / 1000) + 30;
    server.use(
      http.get(
        `${API_US}/api/0/organizations/${ORG}/issues/${ISSUE_ID}/`,
        () =>
          new HttpResponse(null, {
            status: 429,
            headers: { "x-sentry-rate-limit-reset": String(reset) },
          }),
      ),
    );
    const error = await failure(make().getIssue(us, ISSUE_ID));
    expect(error.retryAfterSeconds).toBeGreaterThanOrEqual(29);
    expect(error.retryAfterSeconds).toBeLessThanOrEqual(31);
  });

  it("treats an unexpected reply shape as upstream", async () => {
    server.use(http.get(latestUrl, () => HttpResponse.json({ entries: "nope" })));
    expect((await failure(make().getLatestEvent(us, ISSUE_ID))).kind).toBe("upstream");
  });

  it("times out", async () => {
    server.use(
      http.get(latestUrl, async () => {
        await new Promise((resolve) => setTimeout(resolve, 300));
        return HttpResponse.json(eventBody);
      }),
    );
    expect((await failure(make(50).getLatestEvent(us, ISSUE_ID))).kind).toBe("timeout");
  });

  it("aborts the in-flight fetch", async () => {
    let fired = false;
    let started!: () => void;
    const hasStarted = new Promise<void>((resolve) => (started = resolve));
    server.use(
      http.get(latestUrl, async ({ request }) => {
        started();
        await new Promise<void>((resolve) => {
          request.signal.addEventListener("abort", () => {
            fired = true;
            resolve();
          });
        });
        return HttpResponse.json(eventBody);
      }),
    );
    const controller = new AbortController();
    const pending = failure(make().getLatestEvent(us, ISSUE_ID, { signal: controller.signal }));
    await hasStarted;
    controller.abort();
    expect((await pending).kind).toBe("cancelled");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fired).toBe(true);
  });
});

// Tests for the Sentry read service: allowlist checks, audited token reveal, scrubbing, input checks and cancel.
// Uses fake org repositories and a fake Sentry client; no database, no network.

import { describe, expect, it, vi } from "vitest";
import type { ActiveIntegration } from "@hub/db";
import { SentryError } from "@hub/integrations";
import {
  createSentryReadService,
  HubReadError,
  parseSentryAccount,
  SentryReadError,
  type CallContext,
} from "../src/index.js";
import {
  connection,
  event,
  fakeRepos,
  fakeSentry,
  issue,
  READ_ACTOR,
  sentry,
  TOKEN,
} from "./sentry-fakes.js";
import { HINTS } from "../src/sentry/errors.js";

async function failure(promise: Promise<unknown>): Promise<SentryReadError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof SentryReadError) return error;
    throw error;
  }
  throw new Error("expected a SentryReadError");
}

function setup(
  repos: Parameters<typeof fakeRepos>[0] = {},
  replies: Parameters<typeof fakeSentry>[0] = {},
) {
  const r = fakeRepos(repos);
  const client = fakeSentry(replies);
  const service = createSentryReadService({ ...r, sentry: client, actor: READ_ACTOR });
  return { service, client, ...r };
}

function call(): CallContext {
  return { signal: new AbortController().signal, progress: vi.fn() };
}

describe("parseSentryAccount", () => {
  it("reads region and org, and rejects anything else", () => {
    expect(parseSentryAccount("de:acme")).toEqual({ region: "de", org: "acme" });
    expect(parseSentryAccount("us:my-org_1")).toEqual({ region: "us", org: "my-org_1" });
    for (const bad of [null, "", "acme", "eu:acme", "de:", "de:Acme", "de:a/b", "de:acme:x"]) {
      expect(parseSentryAccount(bad)).toBeNull();
    }
  });

  it("SentryReadError is a HubReadError", () => {
    const e = new SentryReadError("cancelled", "hint");
    expect(e).toBeInstanceOf(HubReadError);
    expect([e.kind, e.hint, e.name]).toEqual(["cancelled", "hint", "SentryReadError"]);
  });
});

describe("listProjects", () => {
  it("lists the allowlist from the hub, with no Sentry call and no token", async () => {
    const { service, client, credentials } = setup();
    expect(await service.listProjects({})).toEqual({
      items: [{ projectId: "101", slug: "web" }],
      nextCursor: null,
    });
    expect(client.getProject).not.toHaveBeenCalled();
    expect(credentials.reveal).not.toHaveBeenCalled();
  });

  it("is not_connected without an active Sentry integration", async () => {
    const { service } = setup({ active: [] });
    expect((await failure(service.listProjects({}))).kind).toBe("not_connected");
  });
});

describe("listIssues", () => {
  it("resolves the project slug, sends the filters and splits untrusted text", async () => {
    const { service, client } = setup(
      {},
      {
        issues: {
          items: [issue({ title: "leak a@example.com" })],
          nextCursor: "0:25:0",
        },
      },
    );
    const result = await service.listIssues(
      {
        project: "web",
        environment: "production",
        release: "3f2a9b1c7d8e",
        firstSeenWithinHours: 24,
        limit: 10,
      },
      call(),
    );
    expect(client.listIssues.mock.calls[0]?.[0]).toEqual({
      token: TOKEN,
      region: "de",
      org: "acme",
    });
    expect(client.listIssues.mock.calls[0]?.[1]).toEqual({
      projectId: "101",
      environment: "production",
      firstRelease: "3f2a9b1c7d8e",
      firstSeenWithinHours: 24,
      limit: 10,
    });
    expect(result.project).toBe("web");
    expect(result.items).toEqual([
      {
        id: "555",
        level: "error",
        status: "unresolved",
        firstSeen: "2026-12-01T10:00:00.000Z",
        lastSeen: "2026-12-02T10:00:00.000Z",
        count: 150,
        userCount: 12,
      },
    ]);
    expect(result.untrusted_content.issues[0]?.title).toBe("leak [REDACTED:email]");
    expect(result.redactions).toBe(1);
    expect(result.nextCursor).not.toBeNull();
    // The cursor round-trips to Sentry's own cursor.
    await service.listIssues({ project: "web", cursor: result.nextCursor ?? "" });
    expect(client.listIssues.mock.calls[1]?.[1]).toMatchObject({ cursor: "0:25:0", limit: 25 });
  });

  it("accepts a numeric project id too", async () => {
    const { service, client } = setup();
    await service.listIssues({ project: "101" });
    expect(client.listIssues.mock.calls[0]?.[1]).toMatchObject({ projectId: "101" });
  });

  it("is project_not_allowed for a project not on the allowlist", async () => {
    const { service, client } = setup();
    expect((await failure(service.listIssues({ project: "other" }))).kind).toBe(
      "project_not_allowed",
    );
    expect((await failure(service.listIssues({ project: "999" }))).kind).toBe(
      "project_not_allowed",
    );
    expect(client.listIssues).not.toHaveBeenCalled();
  });

  it("is project_not_allowed when two connected projects share the slug", async () => {
    const { service } = setup({
      list: {
        items: [connection(), connection({ externalRef: "202", connectionId: "x" })],
        nextAfter: null,
      },
    });
    const error = await failure(service.listIssues({ project: "web" }));
    expect(error.kind).toBe("project_not_allowed");
    expect(error.hint).toContain("numeric");
  });

  it("a next page in a format the hub can't read gets a hint that retrying won't help", async () => {
    const { service } = setup(
      {},
      { error: new SentryError("upstream", { reason: "unknown_cursor" }) },
    );
    const error = await failure(service.listIssues({ project: "web" }));
    expect(error.kind).toBe("upstream");
    expect(error.hint).toBe(HINTS.paging_unknown);
    expect(error.hint).not.toContain("Try again");
  });

  it("a 404 from Sentry for a connected project gets a project hint, not an issue-id hint", async () => {
    const { service } = setup({}, { error: new SentryError("not_found") });
    const error = await failure(service.listIssues({ project: "web" }));
    expect(error.kind).toBe("not_found");
    expect(error.hint).toBe(HINTS.project_unavailable);
    expect(error.hint).toContain("sentry_list_projects");
  });

  it("is not_connected without an active Sentry integration", async () => {
    const { service } = setup({ active: [], found: {}, list: { items: [], nextAfter: null } });
    expect((await failure(service.listIssues({ project: "web" }))).kind).toBe("not_connected");
  });

  it("skips an integration whose account id is malformed", async () => {
    const bad = { ...sentry, externalAccountId: "acme" };
    const { service, credentials } = setup({ found: { "101": connection({ integration: bad }) } });
    expect((await failure(service.listIssues({ project: "101" }))).kind).toBe("not_connected");
    expect(credentials.reveal).not.toHaveBeenCalled();
  });

  const injections: Array<Record<string, unknown>> = [
    { release: "abc OR is:unresolved" },
    { release: 'a"b' },
    { environment: "prod release:x" },
    { limit: 26 },
    { limit: 0 },
    { firstSeenWithinHours: 0 },
    { firstSeenWithinHours: 1.5 },
    { cursor: "nope" },
    { project: "Web Site" },
  ];
  it.each(injections)("rejects %j before any Sentry call", async (patch) => {
    const { service, client, credentials } = setup();
    const input = { project: "web", ...patch } as Parameters<typeof service.listIssues>[0];
    expect((await failure(service.listIssues(input))).kind).toBe("invalid_input");
    expect(client.listIssues).not.toHaveBeenCalled();
    expect(credentials.reveal).not.toHaveBeenCalled();
  });
});

describe("getIssue", () => {
  it("returns the issue with its bounded, scrubbed latest event and the resource uri", async () => {
    const { service, credentials } = setup(
      {},
      {
        event: event({
          message: "user jane@example.com from 192.0.2.4 and 2001:db8::8a2e:7334:1",
          tags: [
            { key: "note", value: "Cookie: sid=abc" },
            { key: "user.email", value: "jane@example.com" },
          ],
          exceptions: [
            {
              type: "AuthError",
              value: "token ghp_" + "a1".repeat(18),
              frames: [
                {
                  filename: "app.ts",
                  function: "login",
                  module: null,
                  lineNo: 3,
                  colNo: 1,
                  inApp: true,
                  context: [[3, "Authorization: Basic dXNlcjpwYXNz"]],
                },
              ],
            },
          ],
        }),
      },
    );
    const out = await service.getIssue({ id: "555" }, call());
    expect(out).toMatchObject({
      id: "555",
      projectId: "101",
      level: "error",
      status: "unresolved",
      count: 150,
      userCount: 12,
      eventId: "9999aaaaca8b46d797c23c6077c6ff01",
      eventDate: "2026-12-02T10:00:00.000Z",
      platform: "node",
      resourceUri: "sentry://issues/555",
    });
    expect(out.untrusted_content).toMatchObject({
      title: "TypeError: x is undefined",
      shortId: "WEB-1",
      firstRelease: "3f2a9b1c7d8e",
      release: "3f2a9b1c7d8e",
      environment: "production",
    });
    const text = JSON.stringify(out);
    for (const leaked of [
      "jane@example.com",
      "192.0.2.4",
      "2001:db8::8a2e",
      "sid=abc",
      "dXNlcjpwYXNz",
      "a1a1a1a1",
      TOKEN,
    ]) {
      expect(text).not.toContain(leaked);
    }
    expect(out.redactions).toBeGreaterThanOrEqual(6);
    expect(credentials.reveal).toHaveBeenCalledTimes(1);
    expect(credentials.reveal.mock.calls[0]?.[1]).toEqual({
      actorId: "user-1",
      traceId: "trace-1",
    });
  });

  it("answers with no event fields when Sentry has no stored event", async () => {
    const { service } = setup({}, { event: null });
    const out = await service.getIssue({ id: "555" });
    expect([out.eventId, out.eventDate, out.platform]).toEqual([null, null, null]);
    expect(out.untrusted_content.exceptions).toEqual([]);
  });

  it("is not_found for an issue of an unconnected project, and never reads its event", async () => {
    const { service, client } = setup({}, { issue: issue({ projectId: "999" }) });
    expect((await failure(service.getIssue({ id: "555" }))).kind).toBe("not_found");
    expect(client.getLatestEvent).not.toHaveBeenCalled();
  });

  describe("an issue whose project is connected under another integration", () => {
    const other: ActiveIntegration = {
      id: "si2",
      provider: "sentry",
      externalAccountId: "us:beta",
    };
    const owned = { "101": connection({ integration: other }) };

    it("is read again with the owning integration's token, and its event too", async () => {
      const { service, client, credentials } = setup({ active: [sentry, other], found: owned });
      const detail = await service.getIssue({ id: "555" });
      expect(detail.id).toBe("555");
      const asked = client.getIssue.mock.calls.map(([auth]) => `${auth.region}:${auth.org}`);
      expect(asked).toEqual(["de:acme", "us:beta"]);
      const [eventAuth] = client.getLatestEvent.mock.calls[0] ?? [];
      expect(eventAuth?.org).toBe("beta");
      expect(credentials.reveal.mock.calls.map(([id]) => id)).toEqual(["cred-si1", "cred-si2"]);
    });

    it("is not_found when the owning integration's token was already refused", async () => {
      const { service, client } = setup({ active: [other, sentry], found: owned });
      client.getIssue.mockImplementation(async (auth) => {
        if (auth.org === "beta") throw new SentryError("unauthorized");
        return issue();
      });
      expect((await failure(service.getIssue({ id: "555" }))).kind).toBe("not_found");
      expect(client.getLatestEvent).not.toHaveBeenCalled();
    });

    it("is not_found when the owner's own read shows a different project", async () => {
      const { service, client } = setup({ active: [sentry, other], found: owned });
      client.getIssue.mockImplementation(async (auth) =>
        issue(auth.org === "beta" ? { projectId: "202" } : {}),
      );
      expect((await failure(service.getIssue({ id: "555" }))).kind).toBe("not_found");
      expect(client.getLatestEvent).not.toHaveBeenCalled();
    });
  });

  it("an event full of personal data returns none of it (Review Focus 1)", async () => {
    const leaky = event({
      message: "login from 198.51.100.23 and 2001:db8:85a3::8a2e:370:7334",
      exceptions: [
        {
          type: "AuthError",
          value: "no account for jane.doe@example.com",
          frames: [
            {
              filename: "app/auth.ts",
              function: "login",
              module: null,
              lineNo: 12,
              colNo: 1,
              inApp: true,
              context: [
                [11, "// Cookie: sessionid=s3cr3tSess10n"],
                [12, "fetch(u, { headers: { Authorization: 'Basic dXNlcjpwYXNzd29yZA==' } })"],
                [13, "log(user)"],
              ],
            },
          ],
        },
      ],
    });
    const { service } = setup({}, { event: leaky });
    const text = JSON.stringify(await service.getIssue({ id: "555" }));
    for (const secret of [
      "jane.doe@example.com",
      "198.51.100.23",
      "2001:db8:85a3::8a2e:370:7334",
      "s3cr3tSess10n",
      "dXNlcjpwYXNzd29yZA==",
    ]) {
      expect(text).not.toContain(secret);
    }
    expect(text).toContain("app/auth.ts");
  });

  it("is not_found when the token can't see the issue", async () => {
    const { service } = setup({}, { issue: new SentryError("not_found") });
    expect((await failure(service.getIssue({ id: "555" }))).kind).toBe("not_found");
  });

  it("is unauthorized when every token is refused", async () => {
    const { service } = setup({}, { issue: new SentryError("unauthorized") });
    expect((await failure(service.getIssue({ id: "555" }))).kind).toBe("unauthorized");
  });

  it("rejects a bad id before any call", async () => {
    const { service, client, credentials } = setup();
    for (const id of ["0", "abc", "1/2", ""]) {
      expect((await failure(service.getIssue({ id }))).kind).toBe("invalid_input");
    }
    expect(client.getIssue).not.toHaveBeenCalled();
    expect(credentials.reveal).not.toHaveBeenCalled();
  });

  it("maps an abort to cancelled", async () => {
    const { service } = setup({}, { error: new SentryError("cancelled") });
    const error = await failure(service.getIssue({ id: "555" }, call()));
    expect(error.kind).toBe("cancelled");
    expect(error.message).not.toContain(TOKEN);
  });

  it("reveals nothing for an already-cancelled call", async () => {
    const { service, credentials } = setup();
    const controller = new AbortController();
    controller.abort();
    const ctx = { signal: controller.signal, progress: vi.fn() };
    expect((await failure(service.getIssue({ id: "555" }, ctx))).kind).toBe("cancelled");
    expect(credentials.reveal).not.toHaveBeenCalled();
  });
});

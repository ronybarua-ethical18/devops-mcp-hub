// Tests for connectSentry: every project is read with the token before anything is saved, and the saved
// ids and slugs come from Sentry, not from the input.

import { describe, expect, it } from "vitest";
import { connectSentry, SentryReadError } from "../src/index.js";
import { fakeConnects, fakeSentry, TOKEN } from "./sentry-fakes.js";

const actor = { actorId: "user-1", traceId: "trace-1" };

async function failure(promise: Promise<unknown>): Promise<SentryReadError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof SentryReadError) return error;
    throw error;
  }
  throw new Error("expected a SentryReadError");
}

describe("connectSentry", () => {
  it("saves ids and slugs from Sentry", async () => {
    const sentry = fakeSentry({
      projects: {
        web: { id: "101", slug: "web", name: "Web" },
        api: { id: "102", slug: "api", name: "API" },
      },
    });
    const connects = fakeConnects();
    const result = await connectSentry(
      { sentry, connects },
      { token: TOKEN, region: "de", org: "acme", projects: ["web", "api", "web"], actor },
    );
    expect(result).toEqual({ projects: 2, added: 1, removed: 0 });
    expect(sentry.getProject.mock.calls[0]?.[0]).toEqual({
      token: TOKEN,
      region: "de",
      org: "acme",
    });
    expect(connects.save).toHaveBeenCalledWith({
      region: "de",
      org: "acme",
      token: TOKEN,
      scopes: [],
      projects: [
        { id: "101", slug: "web" },
        { id: "102", slug: "api" },
      ],
      audit: actor,
    });
  });

  it("saves nothing when one project is unknown", async () => {
    const sentry = fakeSentry({ projects: { web: { id: "101", slug: "web", name: "Web" } } });
    const connects = fakeConnects();
    const error = await failure(
      connectSentry(
        { sentry, connects },
        { token: TOKEN, region: "us", org: "acme", projects: ["web", "nope"], actor },
      ),
    );
    expect(error.kind).toBe("not_found");
    expect(connects.save).not.toHaveBeenCalled();
  });

  it("rejects a bad org, region or project count before any call", async () => {
    const sentry = fakeSentry();
    const connects = fakeConnects();
    const bad = [
      { org: "Acme" },
      { region: "eu" },
      { projects: [] },
      { projects: Array.from({ length: 51 }, (_, k) => `p${k}`) },
    ];
    for (const patch of bad) {
      const input = { token: TOKEN, region: "us", org: "acme", projects: ["web"], actor, ...patch };
      const error = await failure(connectSentry({ sentry, connects }, input as never));
      expect(error.kind).toBe("invalid_input");
    }
    expect(sentry.getProject).not.toHaveBeenCalled();
  });

  it("refuses a project whose reply has a malformed id or slug", async () => {
    const sentry = fakeSentry({ projects: { web: { id: "abc", slug: "web", name: "Web" } } });
    const connects = fakeConnects();
    const error = await failure(
      connectSentry(
        { sentry, connects },
        { token: TOKEN, region: "us", org: "acme", projects: ["web"], actor },
      ),
    );
    expect(error.kind).toBe("upstream");
    expect(connects.save).not.toHaveBeenCalled();
  });
});

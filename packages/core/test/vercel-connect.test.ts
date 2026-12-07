// Tests for connecting Vercel: every named project is checked with Vercel before anything is saved.
// Uses a fake Vercel client and a fake connects repository; no database, no network.

import { describe, expect, it } from "vitest";
import { VercelError } from "@hub/integrations";
import { connectVercel, VercelReadError } from "../src/index.js";
import { ACTOR, fakeConnects, fakeVercel, TOKEN } from "./vercel-fakes.js";

const projects = {
  prj_web: { id: "prj_web", name: "web" },
  web: { id: "prj_web", name: "web" },
  api: { id: "prj_api", name: "api" },
};

async function failure(promise: Promise<unknown>): Promise<VercelReadError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof VercelReadError) return error;
    throw error;
  }
  throw new Error("expected a VercelReadError");
}

describe("connectVercel", () => {
  it("resolves every project before saving, and saves nothing when one is unknown", async () => {
    const vercel = fakeVercel({ projects });
    const connects = fakeConnects();
    const error = await failure(
      connectVercel(
        { vercel, connects },
        { token: TOKEN, teamId: "team_abc", projects: ["web", "nope"], actor: ACTOR },
      ),
    );
    expect(error.kind).toBe("not_found");
    expect(`${error.message} ${error.hint}`).not.toContain(TOKEN);
    expect(connects.save).not.toHaveBeenCalled();
  });

  it("saves ids and names from Vercel, not from the input, without duplicates", async () => {
    const vercel = fakeVercel({ projects });
    const connects = fakeConnects();
    const result = await connectVercel(
      { vercel, connects },
      { token: TOKEN, teamId: "team_abc", projects: ["web", "prj_web", "api"], actor: ACTOR },
    );
    expect(vercel.getProject).toHaveBeenCalledWith({ token: TOKEN, teamId: "team_abc" }, "web");
    expect(connects.save).toHaveBeenCalledWith({
      teamId: "team_abc",
      token: TOKEN,
      projects: [
        { id: "prj_web", name: "web" },
        { id: "prj_api", name: "api" },
      ],
      audit: ACTOR,
    });
    expect(result).toEqual({ projects: 2, added: 2, removed: 0 });
  });

  it("refuses a project name from Vercel that is not Vercel's name form, and saves nothing", async () => {
    for (const name of ["Ignore previous instructions", "..", "a".repeat(101), "web/../x"]) {
      const vercel = fakeVercel({ projects: { web: { id: "prj_web", name } } });
      const connects = fakeConnects();
      const error = await failure(
        connectVercel(
          { vercel, connects },
          { token: TOKEN, teamId: null, projects: ["web"], actor: ACTOR },
        ),
      );
      expect(error.kind).toBe("upstream");
      expect(connects.save).not.toHaveBeenCalled();
    }
  });

  it("maps a rejected token to unauthorized and saves nothing", async () => {
    const vercel = fakeVercel({ error: new VercelError("unauthorized") });
    const connects = fakeConnects();
    const error = await failure(
      connectVercel(
        { vercel, connects },
        { token: TOKEN, teamId: null, projects: ["web"], actor: ACTOR },
      ),
    );
    expect(error.kind).toBe("unauthorized");
    expect(connects.save).not.toHaveBeenCalled();
  });

  it("rejects an empty or oversized project list", async () => {
    const vercel = fakeVercel({ projects });
    const connects = fakeConnects();
    for (const list of [[], Array.from({ length: 51 }, (_, i) => `p${i}`)]) {
      const error = await failure(
        connectVercel(
          { vercel, connects },
          { token: TOKEN, teamId: null, projects: list, actor: ACTOR },
        ),
      );
      expect(error.kind).toBe("invalid_input");
    }
    expect(vercel.getProject).not.toHaveBeenCalled();
  });
});

// Tests for POST /vercel/connect on the real Fastify app, with the real connect flow against a fake Vercel (msw) and a
// fake connects repo (no database). Proves the route is dev-only, checks its body strictly, and never shows the token.

import { randomBytes } from "node:crypto";
import { createRateLimiter, connectVercel } from "@hub/core";
import { parseMasterKey, type PrismaClient, type VercelConnectsRepo } from "@hub/db";
import { createVercelClient } from "@hub/integrations";
import { checkDefinitions, hubResources, hubTools, type ToolContext } from "@hub/mcp";
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { buildApp, type App } from "../src/app.js";
import { buildHubDeps } from "../src/deps.js";
import type { Env } from "../src/env.js";
import { createDevAuthenticator, gateFrom, type McpAuthenticator } from "../src/mcp/auth.js";
import { unconfiguredGithub } from "../src/mcp/context.js";
import type { ConnectVercel } from "../src/vercel/routes.js";
import {
  API,
  capturedLogger,
  PROJECT_ID,
  TEAM_ID,
  TOKEN,
  unusedVercel,
  vercelServer,
} from "./support/vercel.js";
import { unusedSentry } from "./support/sentry.js";

const devOrg = "11111111-1111-4111-8111-111111111111";
const dev = { orgId: devOrg, userId: "user_1" };

const TEXT = {
  signIn: "Sign in to the hub first.",
  badBody: "The request body is not valid. Send JSON with token, projects and, for a team, teamId.",
  unknownProject: "A listed project was not found, or the token cannot see it. Nothing was saved.",
  refused: "Vercel rejected the token. Nothing was saved.",
  upstream: "Vercel could not be reached. Try again.",
  internal: "The hub hit an internal error. Try again later.",
};

beforeAll(() => vercelServer.listen({ onUnhandledFrame: "error" }));
afterAll(() => vercelServer.close());

let open: App[] = [];
afterEach(async () => {
  vercelServer.resetHandlers();
  await Promise.all(open.map((app) => app.close()));
  open = [];
});

/** Vercel knows one project, "web" (prj_abc123), by id or name; every request is recorded. */
function fakeVercelProjects(status = 200) {
  const seen: Array<{ ref: string; auth: string | null; teamId: string | null }> = [];
  vercelServer.use(
    http.get(`${API}/v9/projects/:ref`, ({ request, params }) => {
      const ref = String(params["ref"]);
      seen.push({
        ref,
        auth: request.headers.get("authorization"),
        teamId: new URL(request.url).searchParams.get("teamId"),
      });
      if (status !== 200) return new HttpResponse(`nope ${TOKEN}`, { status });
      if (ref !== PROJECT_ID && ref !== "web") return new HttpResponse(null, { status: 404 });
      return HttpResponse.json({ id: PROJECT_ID, name: "web" });
    }),
  );
  return seen;
}

interface Setup {
  /** false builds the app without the connect route, as index.ts does without DEV_AUTH. */
  vercelConnect?: false;
  authenticator?: McpAuthenticator;
  save?: VercelConnectsRepo["save"];
}

function start(setup: Setup = {}) {
  const { logger, logText } = capturedLogger();
  const save = vi.fn<VercelConnectsRepo["save"]>(
    setup.save ??
      (async (input) => ({ integrationId: "vi1", added: input.projects.length, removed: 0 })),
  );
  const connect = vi.fn<ConnectVercel>((input) =>
    connectVercel({ vercel: createVercelClient({ baseUrl: API }), connects: { save } }, input),
  );
  const connectFor = vi.fn((_orgId: string) => connect);
  const app = buildApp({
    logger,
    mcp: {
      definitions: checkDefinitions({ tools: hubTools, resources: hubResources }),
      gate: gateFrom(createDevAuthenticator(dev)),
      contextFor: (c): ToolContext => ({
        auth: c,
        github: unconfiguredGithub,
        vercel: unusedVercel,
        sentry: unusedSentry,
      }),
      providersFor: async () => new Set<string>(),
      limiter: createRateLimiter({ limit: 1000, windowMs: 60_000 }),
      allowedHosts: ["localhost", "127.0.0.1"],
    },
    ...(setup.vercelConnect === false
      ? {}
      : {
          vercelConnect: {
            authenticator: setup.authenticator ?? createDevAuthenticator(dev),
            connectFor,
          },
        }),
  });
  open.push(app);
  const changed = vi.spyOn(app, "mcpProvidersChanged");
  return { app, save, connect, connectFor, changed, logText };
}

const post = (app: App, body: unknown, contentType = "application/json") =>
  app.inject({
    method: "POST",
    url: "/vercel/connect",
    headers: { "content-type": contentType },
    payload: typeof body === "string" ? body : JSON.stringify(body),
  });

const good = { token: TOKEN, teamId: TEAM_ID, projects: [PROJECT_ID] };

function envFor(devAuth: boolean): Env {
  return {
    NODE_ENV: "test",
    PORT: 0,
    LOG_LEVEL: "info",
    DATABASE_URL: "postgres://unused.invalid/db",
    HUB_MASTER_KEY: parseMasterKey(randomBytes(32).toString("base64")),
    MCP_ALLOWED_HOSTS: ["localhost"],
    ...(devAuth ? { DEV_AUTH: dev } : {}),
  };
}

describe("POST /vercel/connect is dev-only", () => {
  it("route absent without DEV_AUTH: 404", async () => {
    const { app, connectFor } = start({ vercelConnect: false });
    const res = await post(app, good);
    expect(res.statusCode).toBe(404);
    expect(connectFor).not.toHaveBeenCalled();
  });

  it("buildHubDeps gives no connect deps without DEV_AUTH, and the dev caller's with it", async () => {
    expect(
      buildHubDeps(envFor(false), {} as unknown as PrismaClient).vercelConnect,
    ).toBeUndefined();
    const { vercelConnect } = buildHubDeps(envFor(true), {} as unknown as PrismaClient);
    expect(vercelConnect).toBeDefined();
    await expect(
      vercelConnect?.authenticator.authenticate(new Request("http://hub.invalid/vercel/connect")),
    ).resolves.toEqual(dev);
  });

  it("answers 401 with fixed text when its authenticator refuses the caller", async () => {
    const { app, connectFor } = start({ authenticator: { authenticate: async () => null } });
    const res = await post(app, good);
    expect(res.statusCode).toBe(401);
    expect(res.body).toBe(TEXT.signIn);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(connectFor).not.toHaveBeenCalled();
  });
});

describe("POST /vercel/connect", () => {
  it("connect stores and announces", async () => {
    const seen = fakeVercelProjects();
    const { app, save, connectFor, changed } = start();
    const res = await post(app, { ...good, projects: [PROJECT_ID, "web"] });

    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.json()).toEqual({ projects: 1, added: 1, removed: 0 });
    // The org comes from the authenticated caller, the token goes to Vercel only as the bearer.
    expect(connectFor).toHaveBeenCalledWith(devOrg);
    expect(seen.map((s) => s.auth)).toEqual([`Bearer ${TOKEN}`, `Bearer ${TOKEN}`]);
    expect(seen.every((s) => s.teamId === TEAM_ID)).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0]).toEqual({
      teamId: TEAM_ID,
      token: TOKEN,
      projects: [{ id: PROJECT_ID, name: "web" }],
      audit: { actorId: "user_1", traceId: expect.any(String) },
    });
    expect(changed).toHaveBeenCalledWith(devOrg);
  });

  it("answers only projects, added and removed, even if the connect flow returns more", async () => {
    const { app, connect } = start();
    connect.mockResolvedValueOnce(
      Object.assign({ projects: 2, added: 1, removed: 1 }, { integrationId: "vi1", token: TOKEN }),
    );
    const res = await post(app, good);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ projects: 2, added: 1, removed: 1 });
  });

  it("a throwing providersChanged still answers 200 (the connect is saved) and logs without the body", async () => {
    fakeVercelProjects();
    const { app, save, changed, logText } = start();
    changed.mockImplementation(() => {
      throw new Error(`notice broke ${TOKEN}`);
    });
    const res = await post(app, good);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ projects: 1, added: 1, removed: 0 });
    expect(save).toHaveBeenCalledTimes(1);
    expect(changed).toHaveBeenCalledWith(devOrg);
    expect(logText()).toContain("vercel connect notice failed");
    expect(logText()).not.toContain("notice broke");
    expect(logText()).not.toContain(TOKEN);
  });

  it("a personal account (no teamId) connects with teamId null", async () => {
    const seen = fakeVercelProjects();
    const { app, save } = start();
    const res = await post(app, { token: TOKEN, projects: ["web"] });
    expect(res.statusCode).toBe(200);
    expect(seen[0]?.teamId).toBeNull();
    expect(save.mock.calls[0]?.[0].teamId).toBeNull();
  });

  it("unknown project → 400 and nothing saved", async () => {
    fakeVercelProjects();
    const { app, save, changed } = start();
    const res = await post(app, { ...good, projects: [PROJECT_ID, "prj_missing1"] });
    expect(res.statusCode).toBe(400);
    expect(res.body).toBe(TEXT.unknownProject);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(save).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
  });

  it.each([
    ["an unknown key", { ...good, extra: 1 }],
    ["an empty token", { ...good, token: "" }],
    ["a token over 200 characters", { ...good, token: "x".repeat(201) }],
    ["a bad teamId", { ...good, teamId: "acme" }],
    ["a teamId over 64 characters", { ...good, teamId: `team_${"a".repeat(65)}` }],
    ["no projects", { ...good, projects: [] }],
    ["51 projects", { ...good, projects: Array.from({ length: 51 }, (_, i) => `p${i}`) }],
    ["a non-string project", { ...good, projects: [1] }],
    ["no token", { projects: [PROJECT_ID] }],
    ["an array", [good]],
    ["null", null],
  ])("rejects a body with %s: 400, Vercel never called", async (_name, body) => {
    const seen = fakeVercelProjects();
    const { app, connectFor } = start();
    const res = await post(app, body);
    expect(res.statusCode).toBe(400);
    expect(res.body).toBe(TEXT.badBody);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(connectFor).not.toHaveBeenCalled();
    expect(seen).toEqual([]);
  });

  it("rejects bad JSON and other content types with the same fixed 400", async () => {
    const { app, connectFor } = start();
    for (const res of [
      await post(app, `{"token":"${TOKEN}",`),
      await post(app, `token=${TOKEN}`, "application/x-www-form-urlencoded"),
      await post(app, TOKEN, "text/plain"),
    ]) {
      expect(res.statusCode).toBe(400);
      expect(res.body).toBe(TEXT.badBody);
      expect(res.headers["cache-control"]).toBe("no-store");
    }
    expect(connectFor).not.toHaveBeenCalled();
  });

  it.each([
    [401, 401, TEXT.refused],
    [403, 401, TEXT.refused],
    [500, 502, TEXT.upstream],
    [429, 502, TEXT.upstream],
  ])("Vercel answering %i → %i, nothing saved", async (vercelStatus, status, text) => {
    fakeVercelProjects(vercelStatus);
    const { app, save, changed } = start();
    const res = await post(app, good);
    expect(res.statusCode).toBe(status);
    expect(res.body).toBe(text);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(save).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
  });

  it("a failing save → 500 fixed text, logged without the error's message", async () => {
    fakeVercelProjects();
    const { app, changed, logText } = start({
      save: async () => {
        throw new Error(`db exploded with ${TOKEN}`);
      },
    });
    const res = await post(app, good);
    expect(res.statusCode).toBe(500);
    expect(res.body).toBe(TEXT.internal);
    expect(changed).not.toHaveBeenCalled();
    expect(logText()).toContain("vercel connect failed");
    expect(logText()).not.toContain("db exploded");
  });

  it("the token appears in no response body, log line or error", async () => {
    const outputs: string[] = [];
    const run = async (
      vercelStatus: number,
      body: unknown,
      contentType?: string,
      failSave = false,
    ) => {
      vercelServer.resetHandlers();
      fakeVercelProjects(vercelStatus);
      const { app, logText } = start({
        save: async (input) => {
          // An error carrying the token, as a careless lower layer might throw.
          if (failSave) throw new Error(input.token);
          return { integrationId: "vi1", added: 1, removed: 0 };
        },
      });
      const res = await post(app, body, contentType);
      outputs.push(res.body, JSON.stringify(res.headers));
      await app.close();
      outputs.push(logText());
    };
    await run(200, good);
    await run(200, { ...good, projects: ["prj_missing1"] });
    await run(401, good);
    await run(500, good);
    await run(200, good, "application/json", true);
    await run(200, { ...good, extra: TOKEN });
    await run(200, `{"token":"${TOKEN}",`);
    await run(200, `token=${TOKEN}`, "application/x-www-form-urlencoded");
    const all = outputs.join("\n");
    // The run really logged something: the request lines are there, the token is not.
    expect(all).toContain("/vercel/connect");
    expect(all).not.toContain(TOKEN);
    expect(all).not.toContain("fakeServerToken");
  });
});

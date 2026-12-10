// Tests for POST /sentry/connect on the real Fastify app, with the real connect flow against a fake Sentry (msw) and a
// fake connects repo (no database). Proves the route is dev-only, checks its body strictly, and never shows the token.

import { randomBytes } from "node:crypto";
import { connectSentry, createRateLimiter } from "@hub/core";
import { parseMasterKey, type PrismaClient, type SentryConnectsRepo } from "@hub/db";
import { createSentryClient } from "@hub/integrations";
import { checkDefinitions, hubResources, hubTools, type ToolContext } from "@hub/mcp";
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { buildApp, type App } from "../src/app.js";
import { buildHubDeps } from "../src/deps.js";
import type { Env } from "../src/env.js";
import { createDevAuthenticator, gateFrom, type McpAuthenticator } from "../src/mcp/auth.js";
import { unconfiguredGithub } from "../src/mcp/context.js";
import type { ConnectSentry } from "../src/sentry/routes.js";
import {
  ORG,
  SENTRY_DE,
  SENTRY_PROJECT_ID,
  SENTRY_TOKEN,
  SENTRY_US,
  unusedSentry,
} from "./support/sentry.js";
import { capturedLogger, unusedVercel, vercelServer as mswServer } from "./support/vercel.js";

const devOrg = "11111111-1111-4111-8111-111111111111";
const dev = { orgId: devOrg, userId: "user_1" };

const TEXT = {
  signIn: "Sign in to the hub first.",
  badBody:
    "The request body is not valid. Send JSON with token, region (us or de), organization and projects.",
  unknownProject: "A listed project was not found, or the token cannot see it. Nothing was saved.",
  refused: "Sentry rejected the token. Nothing was saved.",
  upstream: "Sentry could not be reached. Try again.",
  internal: "The hub hit an internal error. Try again later.",
};

beforeAll(() => mswServer.listen({ onUnhandledFrame: "error" }));
afterAll(() => mswServer.close());

let open: App[] = [];
afterEach(async () => {
  mswServer.resetHandlers();
  await Promise.all(open.map((app) => app.close()));
  open = [];
});

/** Sentry (EU host) knows one project, "web" (101); every request is recorded. */
function fakeSentryProjects(status = 200) {
  const seen: Array<{ url: string; auth: string | null }> = [];
  mswServer.use(
    http.get(`${SENTRY_DE}/api/0/projects/:org/:slug/`, ({ request, params }) => {
      seen.push({ url: request.url, auth: request.headers.get("authorization") });
      if (status !== 200) return new HttpResponse(`nope ${SENTRY_TOKEN}`, { status });
      if (params["org"] !== ORG || params["slug"] !== "web") {
        return new HttpResponse(null, { status: 404 });
      }
      return HttpResponse.json({ id: SENTRY_PROJECT_ID, slug: "web", name: "Web" });
    }),
  );
  return seen;
}

function start(setup: { sentryConnect?: false; authenticator?: McpAuthenticator } = {}) {
  const { logger, logText } = capturedLogger();
  const save = vi.fn<SentryConnectsRepo["save"]>(async (input) => ({
    integrationId: "si1",
    added: input.projects.length,
    removed: 0,
  }));
  const client = createSentryClient({ baseUrls: { us: SENTRY_US, de: SENTRY_DE } });
  const connect = vi.fn<ConnectSentry>((input) =>
    connectSentry({ sentry: client, connects: { save } }, input),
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
    ...(setup.sentryConnect === false
      ? {}
      : {
          sentryConnect: {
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
    url: "/sentry/connect",
    headers: { "content-type": contentType },
    payload: typeof body === "string" ? body : JSON.stringify(body),
  });

const good = { token: SENTRY_TOKEN, region: "de", organization: ORG, projects: ["web"] };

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

describe("POST /sentry/connect is dev-only", () => {
  it("route absent without DEV_AUTH: 404", async () => {
    const { app, connectFor } = start({ sentryConnect: false });
    expect((await post(app, good)).statusCode).toBe(404);
    expect(connectFor).not.toHaveBeenCalled();
  });

  it("buildHubDeps gives no connect deps without DEV_AUTH, and some with it", () => {
    const prisma = {} as PrismaClient;
    expect(buildHubDeps(envFor(false), prisma).sentryConnect).toBeUndefined();
    expect(buildHubDeps(envFor(true), prisma).sentryConnect).toBeDefined();
  });

  it("answers 401 with fixed text when its authenticator refuses the caller", async () => {
    const { app, connectFor } = start({ authenticator: { authenticate: async () => null } });
    const res = await post(app, good);
    expect([res.statusCode, res.body]).toEqual([401, TEXT.signIn]);
    expect(connectFor).not.toHaveBeenCalled();
  });
});

describe("POST /sentry/connect", () => {
  it("connect stores and announces", async () => {
    const seen = fakeSentryProjects();
    const { app, save, connectFor, changed } = start();
    const res = await post(app, good);
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.json()).toEqual({ projects: 1, added: 1, removed: 0 });
    expect(connectFor).toHaveBeenCalledWith(devOrg);
    expect(seen).toEqual([
      { url: `${SENTRY_DE}/api/0/projects/${ORG}/web/`, auth: `Bearer ${SENTRY_TOKEN}` },
    ]);
    expect(save.mock.calls[0]?.[0]).toMatchObject({
      region: "de",
      org: ORG,
      projects: [{ id: SENTRY_PROJECT_ID, slug: "web" }],
      audit: { actorId: "user_1" },
    });
    expect(changed).toHaveBeenCalledWith(devOrg);
  });

  it("unknown project → 400 and nothing saved", async () => {
    fakeSentryProjects();
    const { app, save, changed } = start();
    const res = await post(app, { ...good, projects: ["web", "nope"] });
    expect([res.statusCode, res.body]).toEqual([400, TEXT.unknownProject]);
    expect(save).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
  });

  it("a refused token → 401 and nothing saved", async () => {
    fakeSentryProjects(401);
    const { app, save } = start();
    const res = await post(app, good);
    expect([res.statusCode, res.body]).toEqual([401, TEXT.refused]);
    expect(save).not.toHaveBeenCalled();
  });

  const badBodies: Array<[string, unknown]> = [
    ["bad region", { ...good, region: "eu" }],
    ["no region", { token: SENTRY_TOKEN, organization: ORG, projects: ["web"] }],
    ["bad organization", { ...good, organization: "Acme Corp" }],
    ["no projects", { ...good, projects: [] }],
    ["extra field", { ...good, teamId: "team_x" }],
    ["not json", "{"],
  ];
  it.each(badBodies)("%s → 400 with fixed text", async (_name, body) => {
    const { app, connectFor } = start();
    const res = await post(app, body);
    expect([res.statusCode, res.body]).toEqual([400, TEXT.badBody]);
    expect(connectFor).not.toHaveBeenCalled();
  });

  it("the token appears in no response body, log line or error", async () => {
    fakeSentryProjects(500);
    const { app, logText } = start();
    const failed = await post(app, good);
    expect([failed.statusCode, failed.body]).toEqual([502, TEXT.upstream]);
    mswServer.resetHandlers();
    fakeSentryProjects();
    const ok = await post(app, good);
    expect(ok.statusCode).toBe(200);
    for (const text of [failed.body, ok.body, logText()]) expect(text).not.toContain(SENTRY_TOKEN);
  });
});

// Tests for /github/install and /github/setup on the real Fastify app, with a fake installation linker (no GitHub, no db).
// Proves the routes fail closed (dev auth only, own authenticator), the org comes only from the signed state, and no secret is logged.

import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { Writable } from "node:stream";
import {
  createRateLimiter,
  InstallLinkError,
  linkGithubInstallation,
  type LinkResult,
} from "@hub/core";
import { parseMasterKey, type PrismaClient } from "@hub/db";
import { GithubError } from "@hub/integrations";
import { checkDefinitions, hubResources, hubTools, type ToolContext } from "@hub/mcp";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApp, type App } from "../src/app.js";
import { buildHubDeps } from "../src/deps.js";
import type { Env } from "../src/env.js";
import type { LinkInstallation } from "../src/github/routes.js";
import { createInstallStates, type InstallStates } from "../src/github/state.js";
import { createLogger } from "../src/logger.js";
import { createDevAuthenticator, gateFrom, type McpAuthenticator } from "../src/mcp/auth.js";
import { unconfiguredGithub } from "../src/mcp/context.js";
import { unusedSentry } from "./support/sentry.js";
import { unusedVercel } from "./support/vercel.js";

const devOrg = "11111111-1111-4111-8111-111111111111";
const orgA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const orgB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const slug = "devops-hub-dev";
const INSTALLATION_ID = "987654321";

const INVALID = "This install link is invalid or expired. Start again from the hub.";
const NOT_USABLE = "This GitHub installation can't be used. Install the hub's GitHub App again.";

interface Setup {
  /** The /mcp authenticator. */
  authenticator?: McpAuthenticator | undefined;
  /** The install route's own authenticator; defaults to dev auth for devOrg. */
  installAuthenticator?: McpAuthenticator;
  /** false builds the app without the install routes, as index.ts does without a GitHub App or dev auth. */
  githubInstall?: false;
  link?: LinkInstallation;
  providersFor?: (c: { orgId: string }) => Promise<ReadonlySet<string>>;
}

let open: App[] = [];
afterEach(async () => {
  await Promise.all(open.map((app) => app.close()));
  open = [];
});

function start(setup: Setup = {}) {
  const lines: string[] = [];
  const sink = new Writable({
    write(chunk: Buffer, _enc, done) {
      lines.push(chunk.toString());
      done();
    },
  });
  const states: InstallStates = createInstallStates(
    parseMasterKey(randomBytes(32).toString("base64")),
  );
  const link = vi.fn(
    setup.link ?? (async (): Promise<LinkResult> => ({ kind: "linked", repos: 2 })),
  );
  const linkFor = vi.fn((_orgId: string) => link);
  const app = buildApp({
    logger: createLogger({ level: "info" }, sink),
    mcp: {
      definitions: checkDefinitions({ tools: hubTools, resources: hubResources }),
      gate: gateFrom(
        "authenticator" in setup
          ? (setup.authenticator ?? { authenticate: async () => null })
          : createDevAuthenticator({ orgId: devOrg, userId: "user_1" }),
      ),
      contextFor: (c): ToolContext => ({
        auth: c,
        github: unconfiguredGithub,
        vercel: unusedVercel,
        sentry: unusedSentry,
      }),
      providersFor: setup.providersFor ?? (async () => new Set<string>()),
      limiter: createRateLimiter({ limit: 1000, windowMs: 60_000 }),
      allowedHosts: ["localhost", "127.0.0.1"],
    },
    ...(setup.githubInstall === false
      ? {}
      : {
          githubInstall: {
            appSlug: slug,
            states,
            linkFor,
            authenticator:
              setup.installAuthenticator ??
              createDevAuthenticator({ orgId: devOrg, userId: "user_1" }),
          },
        }),
  });
  open.push(app);
  const changed = vi.spyOn(app, "mcpProvidersChanged");
  return { app, states, link, linkFor, changed, logText: () => lines.join("") };
}

const setupUrl = (query: Record<string, string>) =>
  `/github/setup?${new URLSearchParams(query).toString()}`;

/** An /mcp authenticator that accepts everyone, as real OAuth (#4) would accept every signed-in tenant. */
const everyone: McpAuthenticator = {
  authenticate: async () => ({ orgId: orgB, userId: "user_b" }),
};
const refuses: McpAuthenticator = { authenticate: async () => null };

describe("install routes fail closed", () => {
  it("are absent (404) when the app gets no githubInstall, even if /mcp accepts every caller", async () => {
    const { app, states } = start({ githubInstall: false, authenticator: everyone });
    const install = await app.inject({ method: "GET", url: "/github/install" });
    expect(install.statusCode).toBe(404);
    expect(install.headers.location).toBeUndefined();
    const setupRes = await app.inject({
      method: "GET",
      url: setupUrl({
        installation_id: INSTALLATION_ID,
        setup_action: "install",
        state: states.issue(orgA),
      }),
    });
    expect(setupRes.statusCode).toBe(404);
  });

  it("are absent (404) with a GitHub App but no dev auth, through buildHubDeps", async () => {
    const env: Env = {
      NODE_ENV: "test",
      PORT: 0,
      LOG_LEVEL: "info",
      DATABASE_URL: "postgres://unused.invalid/db",
      HUB_MASTER_KEY: parseMasterKey(randomBytes(32).toString("base64")),
      // The key is only parsed when a token is minted, which never happens here.
      GITHUB_APP: { appId: "77", privateKey: "unused", slug },
      MCP_ALLOWED_HOSTS: ["localhost"],
    };
    // The routes' dependencies are never called: no database is reached.
    const { githubInstall, ...deps } = buildHubDeps(env, {} as unknown as PrismaClient);
    expect(githubInstall).toBeUndefined();
    const app = buildApp({
      logger: createLogger({ level: "silent" }),
      mcp: { ...deps, gate: gateFrom(everyone), allowedHosts: ["localhost"] },
      ...(githubInstall === undefined ? {} : { githubInstall }),
    });
    open.push(app);
    expect((await app.inject({ method: "GET", url: "/github/install" })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/github/setup" })).statusCode).toBe(404);
  });

  it("are present with a GitHub App and dev auth, and issue states for the dev org", async () => {
    const env: Env = {
      NODE_ENV: "test",
      PORT: 0,
      LOG_LEVEL: "info",
      DATABASE_URL: "postgres://unused.invalid/db",
      HUB_MASTER_KEY: parseMasterKey(randomBytes(32).toString("base64")),
      GITHUB_APP: { appId: "77", privateKey: "unused", slug },
      DEV_AUTH: { orgId: devOrg, userId: "user_1" },
      MCP_ALLOWED_HOSTS: ["localhost"],
    };
    const { githubInstall } = buildHubDeps(env, {} as unknown as PrismaClient);
    expect(githubInstall).toBeDefined();
    await expect(
      githubInstall?.authenticator.authenticate(new Request("http://hub.invalid/github/install")),
    ).resolves.toEqual({ orgId: devOrg, userId: "user_1" });
  });

  it("uses its own authenticator, not /mcp's: an /mcp caller gets no state", async () => {
    const { app, linkFor } = start({ authenticator: everyone, installAuthenticator: refuses });
    const res = await app.inject({ method: "GET", url: "/github/install" });
    expect(res.statusCode).toBe(401);
    expect(res.headers.location).toBeUndefined();
    expect(linkFor).not.toHaveBeenCalled();
  });

  it("issues the state for its own authenticator's org even when /mcp has none", async () => {
    const { app, states } = start({ authenticator: undefined });
    const res = await app.inject({ method: "GET", url: "/github/install" });
    expect(res.statusCode).toBe(302);
    const state = new URL(String(res.headers.location)).searchParams.get("state") ?? "";
    expect(states.consume(state)).toBe(devOrg);
  });
});

describe("GET /github/install", () => {
  it("answers 401 when its authenticator refuses the caller", async () => {
    const { app, linkFor } = start({ installAuthenticator: refuses });
    const res = await app.inject({ method: "GET", url: "/github/install" });
    expect(res.statusCode).toBe(401);
    expect(res.headers.location).toBeUndefined();
    expect(linkFor).not.toHaveBeenCalled();
  });

  it("redirects a dev caller to the App's install page with a state for the dev org", async () => {
    const { app, states } = start();
    const res = await app.inject({ method: "GET", url: "/github/install" });
    expect(res.statusCode).toBe(302);
    const location = new URL(String(res.headers.location));
    expect(`${location.origin}${location.pathname}`).toBe(
      `https://github.com/apps/${slug}/installations/new`,
    );
    const state = location.searchParams.get("state") ?? "";
    expect(states.consume(state)).toBe(devOrg);
  });
});

describe("GET /github/setup", () => {
  it("refuses a bad state with 400 and never calls the linker", async () => {
    const { app, linkFor, link, changed } = start();
    const res = await app.inject({
      method: "GET",
      url: setupUrl({ installation_id: INSTALLATION_ID, setup_action: "install", state: "x.y" }),
    });
    expect(res.statusCode).toBe(400);
    expect(res.body).toBe(INVALID);
    expect(res.headers["content-type"]).toMatch(/^text\/plain/);
    expect(linkFor).not.toHaveBeenCalled();
    expect(link).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
  });

  it("has no HEAD route, so a prefetch can't use up the state", async () => {
    const { app, states, link } = start();
    const state = states.issue(orgA);
    const head = await app.inject({
      method: "HEAD",
      url: setupUrl({ installation_id: INSTALLATION_ID, setup_action: "install", state }),
    });
    expect(head.statusCode).toBe(404);
    expect(link).not.toHaveBeenCalled();
    const get = await app.inject({
      method: "GET",
      url: setupUrl({ installation_id: INSTALLATION_ID, setup_action: "install", state }),
    });
    expect(get.statusCode).toBe(200);
  });

  it("refuses a missing state with 400", async () => {
    const { app, link } = start();
    const res = await app.inject({
      method: "GET",
      url: setupUrl({ installation_id: INSTALLATION_ID, setup_action: "install" }),
    });
    expect(res.statusCode).toBe(400);
    expect(res.body).toBe(INVALID);
    expect(link).not.toHaveBeenCalled();
  });

  it("links for the state's org, answers 200 and tells only that org's streams", async () => {
    const { app, states, linkFor, link, changed } = start();
    const res = await app.inject({
      method: "GET",
      url: setupUrl({
        installation_id: INSTALLATION_ID,
        setup_action: "install",
        state: states.issue(orgA),
      }),
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toMatch(/^text\/plain/);
    expect(res.body).toBe("GitHub connected: 2 repositories. You can close this tab.");
    expect(linkFor).toHaveBeenCalledWith(orgA);
    expect(link).toHaveBeenCalledWith({
      installationId: INSTALLATION_ID,
      setupAction: "install",
      traceId: expect.any(String) as unknown,
    });
    expect(changed).toHaveBeenCalledTimes(1);
    expect(changed).toHaveBeenCalledWith(orgA);
  });

  it("refuses the same state a second time", async () => {
    const { app, states, link } = start();
    const url = setupUrl({
      installation_id: INSTALLATION_ID,
      setup_action: "update",
      state: states.issue(orgA),
    });
    expect((await app.inject({ method: "GET", url })).statusCode).toBe(200);
    const again = await app.inject({ method: "GET", url });
    expect(again.statusCode).toBe(400);
    expect(again.body).toBe(INVALID);
    expect(link).toHaveBeenCalledTimes(1);
  });

  it("answers a request (no installation yet) with the waiting text, no link call and no notice", async () => {
    const { app, states, linkFor, link, changed } = start();
    // GitHub sends no installation_id with setup_action=request: nothing is installed until an owner approves.
    const url = setupUrl({ setup_action: "request", state: states.issue(orgA) });
    const res = await app.inject({ method: "GET", url });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toMatch(/^text\/plain/);
    expect(res.body).toMatch(/waiting for approval/);
    expect(linkFor).not.toHaveBeenCalled();
    expect(link).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
    // The state was still used up first, so a replay is refused.
    const again = await app.inject({ method: "GET", url });
    expect(again.statusCode).toBe(400);
    expect(again.body).toBe(INVALID);
  });

  it("answers a request that does carry an installation_id the same way", async () => {
    const { app, states, link } = start();
    const res = await app.inject({
      method: "GET",
      url: setupUrl({
        installation_id: INSTALLATION_ID,
        setup_action: "request",
        state: states.issue(orgA),
      }),
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatch(/waiting for approval/);
    expect(link).not.toHaveBeenCalled();
  });

  it.each([
    ["not_usable", 400, NOT_USABLE],
    [
      "too_many_repos",
      400,
      "This installation has more than 500 repositories. Pick fewer on GitHub and try again.",
    ],
    ["upstream", 502, "GitHub could not be reached. Try again."],
  ] as const)("maps InstallLinkError(%s) to %i", async (kind, status, text) => {
    const { app, states, changed } = start({
      link: () => Promise.reject(new InstallLinkError(kind)),
    });
    const res = await app.inject({
      method: "GET",
      url: setupUrl({
        installation_id: INSTALLATION_ID,
        setup_action: "install",
        state: states.issue(orgA),
      }),
    });
    expect(res.statusCode).toBe(status);
    expect(res.body).toBe(text);
    expect(changed).not.toHaveBeenCalled();
  });

  it.each([
    ["not_found", 400, NOT_USABLE, 404],
    ["unauthorized", 502, "GitHub could not be reached. Try again.", 401],
  ] as const)(
    "through core: a GitHub %s from getInstallation answers %i and logs only the kind",
    async (githubKind, status, text, githubStatus) => {
      const save = vi.fn();
      const { app, states, changed, logText } = start({
        // The real core linker with a fake App that GitHub rejects; no network, no db.
        link: (input) =>
          linkGithubInstallation(
            {
              app: {
                getInstallation: () =>
                  Promise.reject(
                    new GithubError(githubKind, { status: githubStatus, detail: "body-text" }),
                  ),
              },
              github: { listRepositories: vi.fn() },
              installs: { save },
              appId: "77",
            },
            input,
          ),
      });
      const res = await app.inject({
        method: "GET",
        url: setupUrl({
          installation_id: INSTALLATION_ID,
          setup_action: "install",
          state: states.issue(orgA),
        }),
      });
      expect(res.statusCode).toBe(status);
      expect(res.body).toBe(text);
      expect(save).not.toHaveBeenCalled();
      expect(changed).not.toHaveBeenCalled();
      const warn = logText()
        .split("\n")
        .find((line) => line.includes("github install not linked"));
      expect(warn).toBeDefined();
      expect(warn).toContain(`"githubKind":"${githubKind}"`);
      expect(logText()).not.toContain("body-text");
    },
  );

  it("answers 500 with fixed text for an unexpected error and logs it at error level", async () => {
    const { app, states, logText } = start({
      link: () => Promise.reject(new Error("db exploded")),
    });
    const res = await app.inject({
      method: "GET",
      url: setupUrl({
        installation_id: INSTALLATION_ID,
        setup_action: "install",
        state: states.issue(orgA),
      }),
    });
    expect(res.statusCode).toBe(500);
    expect(res.body).toBe("The hub hit an internal error. Try again later.");
    expect(res.body).not.toContain("db exploded");
    expect(logText()).toMatch(/"level":50/);
  });

  it.each(["abc", "12a", "", "-1", "1e3"])(
    "refuses installation_id %j with 400 and never calls the linker",
    async (installationId) => {
      const { app, states, link } = start();
      const res = await app.inject({
        method: "GET",
        url: setupUrl({
          installation_id: installationId,
          setup_action: "install",
          state: states.issue(orgA),
        }),
      });
      expect(res.statusCode).toBe(400);
      expect(res.body).toBe(NOT_USABLE);
      expect(link).not.toHaveBeenCalled();
    },
  );

  it("refuses an unknown setup_action with the invalid-link text", async () => {
    const { app, states, link } = start();
    const res = await app.inject({
      method: "GET",
      url: setupUrl({
        installation_id: INSTALLATION_ID,
        setup_action: "delete",
        state: states.issue(orgA),
      }),
    });
    expect(res.statusCode).toBe(400);
    expect(res.body).toBe(INVALID);
    expect(link).not.toHaveBeenCalled();
  });

  it("never writes the installation id or the state into a log line", async () => {
    const { app, states, logText } = start();
    const install = await app.inject({ method: "GET", url: "/github/install" });
    const issued = new URL(String(install.headers.location)).searchParams.get("state") ?? "";
    const ok = await app.inject({
      method: "GET",
      url: setupUrl({ installation_id: INSTALLATION_ID, setup_action: "install", state: issued }),
    });
    expect(ok.statusCode).toBe(200);
    const bad = states.issue(orgA);
    await app.inject({
      method: "GET",
      url: setupUrl({ installation_id: INSTALLATION_ID, setup_action: "nope", state: bad }),
    });
    const text = logText();
    expect(text).toContain("/github/setup");
    expect(text).not.toContain(INSTALLATION_ID);
    expect(text).not.toContain(issued);
    expect(text).not.toContain(issued.split(".")[0] ?? "");
    expect(text).not.toContain(bad.split(".")[1] ?? "");
    expect(ok.body).not.toContain(issued);
  });
});

describe("install notice isolation", () => {
  const headerAuthenticator: McpAuthenticator = {
    authenticate: async (request) => {
      const orgId = request.headers.get("x-test-org");
      return orgId === null ? null : { orgId, userId: "user_1" };
    },
  };
  const asOrg =
    (orgId: string): typeof fetch =>
    (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set("x-test-org", orgId);
      return fetch(input, { ...init, headers });
    };

  async function client(url: string, fetchImpl: typeof fetch): Promise<Client> {
    const c = new Client(
      { name: "github-routes-test", version: "0.0.1" },
      { versionNegotiation: { mode: { pin: "2026-07-28" } } },
    );
    await c.connect(new StreamableHTTPClientTransport(new URL(url), { fetch: fetchImpl }));
    return c;
  }

  function onToolsChanged(c: Client) {
    let heard = 0;
    let first: () => void = () => undefined;
    const once = new Promise<void>((resolve) => (first = resolve));
    c.setNotificationHandler("notifications/tools/list_changed", () => {
      heard += 1;
      first();
    });
    return { count: () => heard, once };
  }

  it("a listen stream of org B hears nothing when org A's install completes", async () => {
    const { app } = start({
      authenticator: headerAuthenticator,
      installAuthenticator: headerAuthenticator,
    });
    await app.listen({ port: 0, host: "127.0.0.1" });
    const { port } = app.server.address() as AddressInfo;
    const url = `http://127.0.0.1:${port}/mcp`;
    const a = await client(url, asOrg(orgA));
    const b = await client(url, asOrg(orgB));
    const heardA = onToolsChanged(a);
    const heardB = onToolsChanged(b);
    const subA = await a.listen({ toolsListChanged: true });
    const subB = await b.listen({ toolsListChanged: true });

    // Org A starts the install through the hub, so the state is issued for A by the authenticator.
    const install = await app.inject({
      method: "GET",
      url: "/github/install",
      headers: { "x-test-org": orgA },
    });
    const state = new URL(String(install.headers.location)).searchParams.get("state") ?? "";
    const res = await app.inject({
      method: "GET",
      url: setupUrl({ installation_id: INSTALLATION_ID, setup_action: "install", state }),
      // A header naming org B must not matter: /github/setup takes the org only from the state.
      headers: { "x-test-org": orgB },
    });
    expect(res.statusCode).toBe(200);
    await heardA.once;

    // Closing ends each stream after its queued frames, so once both are closed the counts are final.
    await app.close();
    await Promise.all([subA.closed, subB.closed]);
    expect(heardA.count()).toBe(1);
    expect(heardB.count()).toBe(0);
  });
});

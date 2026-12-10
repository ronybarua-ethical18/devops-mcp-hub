// Tests for /mcp over real HTTP: the full Fastify app on a random port, a real SDK client pinned to 2026-07-28,
// and raw requests for what a well-behaved client never sends (spoofed Host, bad Origin, legacy initialize, huge bodies).

import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { Writable } from "node:stream";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import {
  createRateLimiter,
  type CommitDetail,
  type GithubReadService,
  type RateLimiter,
} from "@hub/core";
import {
  checkDefinitions,
  hubResources,
  hubTools,
  INTERNAL_ERROR_TEXT,
  rateLimitedText,
  type ToolContext,
} from "@hub/mcp";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { UnsupportedProtocolVersionError } from "@modelcontextprotocol/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApp, type App } from "../src/app.js";
import { createLogger } from "../src/logger.js";
import {
  createDevAuthenticator,
  createOAuthGate,
  gateFrom,
  type McpAuthenticator,
  type McpGate,
} from "../src/mcp/auth.js";
import { createMcpApp, isClientRejection } from "../src/mcp/http.js";
import { createJwtVerifier, metadataUrl, protectedResourceMetadata } from "../src/mcp/oauth.js";
import { createTestIssuer, fakeIdentity, testOAuthConfig } from "./support/tokens.js";
import { unusedSentry } from "./support/sentry.js";
import { unusedVercel } from "./support/vercel.js";

const caller = { orgId: "11111111-1111-4111-8111-111111111111", userId: "user_1" };

const detail: CommitDetail = {
  repo: "acme/api",
  sha: "abc1234def",
  url: "https://github.com/acme/api/commit/abc1234def",
  authorLogin: "dev",
  date: "2026-11-20T10:00:00Z",
  stats: { additions: 1, deletions: 0, total: 1 },
  files: [{ status: "added", additions: 1, deletions: 0 }],
  filesShown: 1,
  filesTotal: 1,
  truncated: false,
  untrusted_content: { message: "m", authorName: "Dev", fileNames: ["a.ts"] },
};

function fakeGithub(overrides: Partial<GithubReadService> = {}): GithubReadService {
  const fail = () => Promise.reject(new Error("not stubbed"));
  return {
    listRepos: async () => ({ items: [{ repo: "acme/api", projectId: "p1" }], nextCursor: null }),
    listPullRequests: fail,
    getCommit: async () => detail,
    ...overrides,
  };
}

interface Setup {
  authenticator?: McpAuthenticator | undefined;
  /** Overrides `authenticator`: the gate /mcp uses as is (for the OAuth gate). */
  gate?: McpGate;
  /** Serves the protected resource metadata, as index.ts does when Auth0 is configured. */
  oauthMetadata?: { url: string; document: object };
  providersFor?: (c: { orgId: string; userId: string }) => Promise<ReadonlySet<string>>;
  github?: GithubReadService;
  limiter?: RateLimiter;
}

interface Running {
  app: App;
  url: string;
  port: number;
  contextFor: ReturnType<typeof vi.fn>;
  providersFor: ReturnType<typeof vi.fn>;
  logs: () => Array<Record<string, unknown>>;
}

let open: App[] = [];
afterEach(async () => {
  await Promise.all(open.map((app) => app.close()));
  open = [];
});

/** The test's gate: an explicit gate, else its authenticator wrapped (undefined = none), else dev auth. */
function gateOf(setup: Setup): McpGate | undefined {
  if (setup.gate !== undefined) return setup.gate;
  if ("authenticator" in setup) {
    return setup.authenticator === undefined ? undefined : gateFrom(setup.authenticator);
  }
  return gateFrom(createDevAuthenticator(caller));
}

async function start(setup: Setup = {}): Promise<Running> {
  const lines: string[] = [];
  const sink = new Writable({
    write(chunk: Buffer, _enc, done) {
      lines.push(chunk.toString());
      done();
    },
  });
  const github = setup.github ?? fakeGithub();
  const contextFor = vi.fn((c: { orgId: string; userId: string }): ToolContext => ({
    auth: c,
    github,
    vercel: unusedVercel,
    sentry: unusedSentry,
  }));
  const providersFor = vi.fn(setup.providersFor ?? (async () => new Set(["github"])));
  const app = buildApp({
    logger: createLogger({ level: "info" }, sink),
    mcp: {
      definitions: checkDefinitions({ tools: hubTools, resources: hubResources }),
      gate: gateOf(setup),
      contextFor,
      providersFor,
      limiter: setup.limiter ?? createRateLimiter({ limit: 1000, windowMs: 60_000 }),
      allowedHosts: ["localhost", "127.0.0.1"],
    },
    ...(setup.oauthMetadata === undefined ? {} : { oauthMetadata: setup.oauthMetadata }),
  });
  open.push(app);
  await app.listen({ port: 0, host: "127.0.0.1" });
  const { port } = app.server.address() as AddressInfo;
  return {
    app,
    port,
    url: `http://127.0.0.1:${port}/mcp`,
    contextFor,
    providersFor,
    logs: () =>
      lines
        .join("")
        .split("\n")
        .filter((l) => l.trim() !== "")
        .map((l) => JSON.parse(l) as Record<string, unknown>),
  };
}

async function client(url: string, fetchImpl?: typeof fetch): Promise<Client> {
  const c = new Client(
    { name: "mcp-http-test", version: "0.0.1" },
    { versionNegotiation: { mode: { pin: "2026-07-28" } } },
  );
  await c.connect(
    new StreamableHTTPClientTransport(new URL(url), fetchImpl ? { fetch: fetchImpl } : {}),
  );
  return c;
}

/** A raw HTTP request, so a test can set Host and send what the SDK client never would. */
function raw(
  port: number,
  options: { body: string; headers?: Record<string, string> },
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: "127.0.0.1",
        port,
        path: "/mcp",
        method: "POST",
        headers: {
          host: `localhost:${port}`,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...options.headers,
        },
      },
      (res) => {
        let body = "";
        res.on("data", (chunk: Buffer) => (body += chunk.toString()));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
      },
    );
    req.on("error", reject);
    req.end(options.body);
  });
}

const textOf = (result: unknown): string =>
  ((result as { content?: Array<{ text?: string }> }).content ?? [])[0]?.text ?? "";

describe("/mcp over Streamable HTTP", () => {
  it("lists the hub's tools in name order", async () => {
    const { url } = await start();
    const c = await client(url);
    const { tools } = await c.listTools();
    expect(tools.map((t) => t.name)).toEqual([
      "github_get_commit",
      "github_list_pull_requests",
      "github_list_repos",
      "hub_whoami",
    ]);
  });

  it("takes the org from the authenticator, never from tool arguments", async () => {
    const { url } = await start();
    const c = await client(url);
    const result = await c.callTool({ name: "hub_whoami", arguments: {} });
    expect(result.structuredContent).toEqual(caller);

    // The strict input schema refuses the extra key: an input-validation error, not some unrelated failure.
    const spoofed = await c.callTool({ name: "hub_whoami", arguments: { orgId: "other" } });
    expect(spoofed.isError).toBe(true);
    expect(textOf(spoofed)).toMatch(/^Input validation error: .*Unrecognized key: "orgId"/);
    expect(spoofed.structuredContent).toBeUndefined();
  });

  it("serves a GitHub tool with structured content", async () => {
    const { url } = await start();
    const c = await client(url);
    const result = await c.callTool({
      name: "github_get_commit",
      arguments: { repo: "acme/api", sha: "abc1234" },
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({ repo: "acme/api", sha: "abc1234def" });
  });

  it("applies the per-tool, per-org rate limit", async () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000, now: () => 1_000_000 });
    const { url } = await start({ limiter });
    const c = await client(url);
    await c.callTool({ name: "hub_whoami", arguments: {} });
    const limited = await c.callTool({ name: "hub_whoami", arguments: {} });
    expect(limited.isError).toBe(true);
    expect(textOf(limited)).toBe(rateLimitedText(60));
  });

  it("answers 401 and builds no server when no authenticator is configured", async () => {
    const { port, contextFor } = await start({ authenticator: undefined });
    const res = await raw(port, { body: "{}" });
    expect(res.status).toBe(401);
    expect(JSON.parse(res.body)).toEqual({ error: "unauthenticated" });
    expect(contextFor).not.toHaveBeenCalled();
  });

  // Host/Origin run before auth: a refused request never reaches the authenticator.
  const spyAuthenticator = () => {
    const authenticate = vi.fn(() => Promise.resolve(caller));
    return { authenticate, authenticator: { authenticate } satisfies McpAuthenticator };
  };

  it("refuses a spoofed Host header (DNS rebinding) before authenticating", async () => {
    const { authenticate, authenticator } = spyAuthenticator();
    const { port, contextFor } = await start({ authenticator });
    const res = await raw(port, { body: "{}", headers: { host: "evil.example" } });
    expect(res.status).toBe(403);
    expect(authenticate).not.toHaveBeenCalled();
    expect(contextFor).not.toHaveBeenCalled();
  });

  it("refuses a foreign Origin before authenticating", async () => {
    const { authenticate, authenticator } = spyAuthenticator();
    const { port, contextFor } = await start({ authenticator });
    const res = await raw(port, { body: "{}", headers: { origin: "https://evil.example" } });
    expect(res.status).toBe(403);
    expect(authenticate).not.toHaveBeenCalled();
    expect(contextFor).not.toHaveBeenCalled();
  });

  it("rejects an Mcp-Name header that disagrees with the body with -32020", async () => {
    // The client may send other requests (such as tools/list) around the call, so watch the service, not contextFor.
    const listRepos = vi.fn(() => Promise.resolve({ items: [], nextCursor: null }));
    const { url } = await start({ github: fakeGithub({ listRepos }) });
    const responses: unknown[] = [];
    const tampering: typeof fetch = async (input, init) => {
      const headers = new Headers(init?.headers);
      if (headers.get("mcp-name") === "github_list_repos") headers.set("mcp-name", "hub_whoami");
      const response = await fetch(input, { ...init, headers });
      const body = await response.clone().text();
      if (body.trim().startsWith("{")) responses.push(JSON.parse(body));
      return response;
    };
    const c = await client(url, tampering);
    await c.callTool({ name: "github_list_repos", arguments: {} }).catch(() => undefined);
    const last = responses.at(-1) as { error?: { code: number } };
    expect(last.error?.code).toBe(-32020);
    expect(listRepos).not.toHaveBeenCalled();
  });

  it("refuses a legacy (2025) initialize, names the supported version and logs it as a warning", async () => {
    const { port, logs } = await start();
    const res = await raw(port, {
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "old", version: "1" },
        },
      }),
    });
    expect(res.body).toContain("2026-07-28");
    // A client mistake is not a server failure: warn, never error, so real failures stay visible.
    const records = logs();
    expect(records.some((r) => r["level"] === 40 && r["msg"] === "mcp request rejected")).toBe(
      true,
    );
    expect(records.filter((r) => r["level"] === 50)).toEqual([]);
  });

  it("answers 413 to a body over 1 MiB", async () => {
    const { port, contextFor } = await start();
    const res = await raw(port, { body: JSON.stringify({ pad: "x".repeat(2 * 1024 * 1024) }) });
    expect(res.status).toBe(413);
    expect(contextFor).not.toHaveBeenCalled();
  });

  it("hides an unknown error from the model and logs it under the request's trace id", async () => {
    const secret = `ghs_${"x".repeat(36)}`;
    const github = fakeGithub({ listRepos: () => Promise.reject(new Error(secret)) });
    const { url, logs } = await start({ github });
    const c = await client(url);
    const result = await c.callTool({ name: "github_list_repos", arguments: {} });
    expect(textOf(result)).toBe(INTERNAL_ERROR_TEXT);

    const records = logs();
    const failure = records.find((r) => r["msg"] === "mcp handler error");
    expect(failure?.["tool"]).toBe("github_list_repos");
    const traceId = failure?.["trace_id"];
    expect(typeof traceId).toBe("string");
    expect(records.some((r) => r["msg"] === "incoming request" && r["reqId"] === traceId)).toBe(
      true,
    );
    expect(JSON.stringify(records)).not.toContain(secret);
  });

  it("an error escaping the MCP app is logged through the scrubbing logger, never printed raw", async () => {
    const secret = `ghs_${"y".repeat(36)}`;
    const throwing: McpAuthenticator = {
      authenticate: () => Promise.reject(new Error(`bad token ${secret}`)),
    };
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const { port, logs, contextFor } = await start({ authenticator: throwing });
      const res = await raw(port, { body: "{}" });
      expect(res.status).toBe(500);
      expect(JSON.parse(res.body)).toEqual({
        jsonrpc: "2.0",
        error: { code: -32603, message: INTERNAL_ERROR_TEXT },
        id: null,
      });
      expect(res.body).not.toContain(secret);
      expect(contextFor).not.toHaveBeenCalled();
      expect(consoleError).not.toHaveBeenCalled();
      const failure = logs().find((r) => r["msg"] === "mcp handler error");
      expect(failure?.["tool"]).toBe("mcp_http");
      expect(JSON.stringify(logs())).not.toContain(secret);
    } finally {
      consoleError.mockRestore();
    }
  });

  it("logs a server failure inside the SDK handler as an error, not as a rejected request", async () => {
    const secret = `ghs_${"z".repeat(36)}`;
    const { url, logs, contextFor } = await start();
    contextFor.mockImplementation(() => {
      throw new Error(`context failed ${secret}`);
    });
    const c = await client(url).catch(() => undefined);
    await c?.listTools().catch(() => undefined);
    expect(contextFor).toHaveBeenCalled();

    const records = logs();
    const failure = records.find((r) => r["level"] === 50 && r["msg"] === "mcp handler error");
    expect(failure?.["tool"]).toBe("mcp_transport");
    expect(records.some((r) => r["msg"] === "mcp request rejected")).toBe(false);
    expect(JSON.stringify(records)).not.toContain(secret);
  });

  it.each([
    [
      "an unsupported version",
      new UnsupportedProtocolVersionError({ supported: ["2026-07-28"], requested: "2025-06-18" }),
      true,
    ],
    ["a header mismatch", new Error("Rejected inbound request (mcp-name): mismatch"), true],
    [
      "a legacy request",
      new Error("Rejected 2025-era request on a modern-only endpoint (x): y"),
      true,
    ],
    [
      "a wrong content type",
      new Error("Unsupported Media Type: Content-Type must be application/json"),
      true,
    ],
    ["an unknown error", new Error("context failed"), false],
  ])("isClientRejection: %s → %s", (_label, error, expected) => {
    expect(isClientRejection(error)).toBe(expected);
  });

  it("still serves /health", async () => {
    const { app } = await start();
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: "ok" });
  });
});

describe("per-tenant visibility and toolsListChanged", () => {
  const orgA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const orgB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

  /** Picks the org from a test header, so one server can serve two tenants. */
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

  /** Org A has GitHub connected, org B has nothing until a test flips it. */
  function tenants() {
    const connected = new Map<string, ReadonlySet<string>>([
      [orgA, new Set(["github"])],
      [orgB, new Set()],
    ]);
    const providersFor = async (c: { orgId: string }) => connected.get(c.orgId) ?? new Set();
    return { connected, providersFor };
  }

  /** Resolves on the n-th toolsListChanged this client hears; count() says how many so far. */
  function onToolsChanged(c: Client) {
    let heard = 0;
    const waiters: Array<{ n: number; resolve: () => void }> = [];
    c.setNotificationHandler("notifications/tools/list_changed", () => {
      heard += 1;
      for (const w of waiters.filter((w) => w.n <= heard)) w.resolve();
    });
    return {
      count: () => heard,
      nth: (n: number) => new Promise<void>((resolve) => waiters.push({ n, resolve })),
    };
  }

  it("each org lists only hub tools plus its connected providers' tools", async () => {
    const { providersFor } = tenants();
    const { url } = await start({ authenticator: headerAuthenticator, providersFor });
    const a = await client(url, asOrg(orgA));
    const b = await client(url, asOrg(orgB));
    expect((await a.listTools()).tools.map((t) => t.name)).toEqual([
      "github_get_commit",
      "github_list_pull_requests",
      "github_list_repos",
      "hub_whoami",
    ]);
    expect((await b.listTools()).tools.map((t) => t.name)).toEqual(["hub_whoami"]);
    expect((await b.listResourceTemplates()).resourceTemplates).toEqual([]);
  });

  it("a hidden tool called anyway is JSON-RPC -32602 and never reaches the service", async () => {
    const { providersFor } = tenants();
    const listRepos = vi.fn(async () => ({ items: [], nextCursor: null }));
    const { url } = await start({
      authenticator: headerAuthenticator,
      providersFor,
      github: fakeGithub({ listRepos }),
    });
    const b = await client(url, asOrg(orgB));
    const error: unknown = await b
      .callTool({ name: "github_list_repos", arguments: {} })
      .catch((e: unknown) => e);
    expect(error).toMatchObject({ code: -32602 });
    expect(String((error as Error).message)).toContain("Tool github_list_repos not found");
    expect(listRepos).not.toHaveBeenCalled();
  });

  it("providersChanged reaches only that org's listen streams, and the next list shows the change", async () => {
    const { connected, providersFor } = tenants();
    const { url, app } = await start({ authenticator: headerAuthenticator, providersFor });
    const a = await client(url, asOrg(orgA));
    const b = await client(url, asOrg(orgB));
    const heardA = onToolsChanged(a);
    const heardB = onToolsChanged(b);
    const subA = await a.listen({ toolsListChanged: true });
    const subB = await b.listen({ toolsListChanged: true });
    expect(subA.honoredFilter).toEqual({ toolsListChanged: true });
    expect(subB.honoredFilter).toEqual({ toolsListChanged: true });

    connected.set(orgB, new Set(["github"]));
    app.mcpProvidersChanged(orgA);
    app.mcpProvidersChanged(orgB);
    await Promise.all([heardA.nth(1), heardB.nth(1)]);
    expect((await b.listTools()).tools).toHaveLength(4);

    // Closing ends each stream after the frames already queued on it, so once both streams are closed every
    // notice they carried has been dispatched: the counts are final, and a leaked event would make B's 2.
    await app.close();
    await Promise.all([subA.closed, subB.closed]);
    expect(heardA.count()).toBe(1);
    expect(heardB.count()).toBe(1);
  });

  it("lets a tool call that is in flight finish when the app shuts down", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let entered: () => void = () => undefined;
    const started = new Promise<void>((resolve) => (entered = resolve));
    const listRepos = vi.fn(async () => {
      entered();
      await gate;
      return { items: [{ repo: "acme/api", projectId: "p1" }], nextCursor: null };
    });
    const { url, app } = await start({ github: fakeGithub({ listRepos }) });
    const c = await client(url);
    const call = c.callTool({ name: "github_list_repos", arguments: {} });
    await started;
    const closing = app.close();
    // Hold the call until shutdown has run its hooks, so a hook that tears down in-flight calls would hit it.
    await new Promise((resolve) => setTimeout(resolve, 200));
    release();
    const result = await call;
    await closing;
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual({
      items: [{ repo: "acme/api", projectId: "p1" }],
      nextCursor: null,
    });
  });

  it("shuts down promptly while a client still has a listen stream open", async () => {
    const { url, app } = await start();
    const c = await client(url);
    await c.listen({ toolsListChanged: true });
    // A garbage collection must not cut the link between shutdown and the open stream (undici holds it via a WeakRef).
    setFlagsFromString("--expose-gc");
    const gc = runInNewContext("gc") as () => void;
    gc();
    await new Promise((resolve) => setTimeout(resolve, 20));
    gc();
    const started = Date.now();
    await app.close();
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("answers an unauthenticated subscriptions/listen with 401 and never looks up providers", async () => {
    const { port, providersFor } = await start({ authenticator: undefined });
    const listen = {
      jsonrpc: "2.0",
      id: 1,
      method: "subscriptions/listen",
      params: { notifications: { toolsListChanged: true } },
    };
    const res = await raw(port, { body: JSON.stringify(listen) });
    expect(res.status).toBe(401);
    expect(providersFor).not.toHaveBeenCalled();
  });

  it("a failing provider lookup fails the request, logged as a server error without secrets", async () => {
    const secret = `ghs_${"q".repeat(36)}`;
    const { url, logs, providersFor } = await start({
      providersFor: () => Promise.reject(new Error(`db down ${secret}`)),
    });
    const c = await client(url).catch(() => undefined);
    const listed = await c?.listTools().catch(() => undefined);
    expect(listed).toBeUndefined();
    expect(providersFor).toHaveBeenCalled();

    const records = logs();
    const failure = records.find((r) => r["level"] === 50 && r["msg"] === "mcp handler error");
    expect(failure?.["tool"]).toBe("mcp_transport");
    expect(JSON.stringify(records)).not.toContain(secret);
  });
});

describe("listen request pins", () => {
  /** The MCP Hono app alone, reached through the SDK client's fetch, so a test can read the pin count. */
  async function direct() {
    const mcp = createMcpApp({
      definitions: checkDefinitions({ tools: hubTools, resources: hubResources }),
      gate: gateFrom(createDevAuthenticator(caller)),
      contextFor: (c): ToolContext => ({
        auth: c,
        github: fakeGithub(),
        vercel: unusedVercel,
        sentry: unusedSentry,
      }),
      providersFor: async () => new Set(["github"]),
      limiter: createRateLimiter({ limit: 1000, windowMs: 60_000 }),
      allowedHosts: ["localhost"],
      logError: () => undefined,
      logRejected: () => undefined,
    });
    // A bare Request has no Host header; the Host check needs one.
    const viaApp: typeof fetch = async (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set("host", "localhost");
      return mcp.app.fetch(new Request(input, { ...init, headers }));
    };
    return { mcp, c: await client("http://localhost/mcp", viaApp) };
  }

  it("releases the pin when the server ends a listen stream itself (a filter it honors nothing of)", async () => {
    const { mcp, c } = await direct();
    for (let i = 0; i < 3; i += 1) {
      const sub = await c.listen({ promptsListChanged: true });
      expect(sub.honoredFilter).toEqual({});
      await sub.closed;
    }
    expect(mcp.pinnedListenCount()).toBe(0);
    await mcp.close();
  });

  it("holds the pin while a stream is open and releases it on shutdown", async () => {
    const { mcp, c } = await direct();
    const sub = await c.listen({ toolsListChanged: true });
    expect(mcp.pinnedListenCount()).toBe(1);
    mcp.endListenStreams();
    await sub.closed;
    expect(mcp.pinnedListenCount()).toBe(0);
    await mcp.close();
  });
});

describe("/mcp with Auth0 tokens", () => {
  const orgA = { userId: "user-a", orgId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" };
  const orgB = { userId: "user-b", orgId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" };

  async function startOAuth() {
    const issuer = await createTestIssuer();
    const gate = createOAuthGate({
      config: testOAuthConfig,
      verifier: createJwtVerifier(testOAuthConfig, issuer.keys),
      identity: fakeIdentity({ "auth0|a": orgA, "auth0|b": orgB }),
      logAuthFailure: () => undefined,
    });
    const running = await start({
      gate,
      oauthMetadata: {
        url: metadataUrl(testOAuthConfig),
        document: protectedResourceMetadata(testOAuthConfig),
      },
    });
    return { ...running, issuer };
  }

  /** The SDK client with a bearer token on every request. */
  function withToken(token: string): typeof fetch {
    return (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set("authorization", `Bearer ${token}`);
      return fetch(input, { ...init, headers });
    };
  }

  it("a client finds the auth server from a 401 alone", async () => {
    const { port } = await startOAuth();
    const res = await raw(port, {
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(res.status).toBe(401);
    // raw() does not expose headers, so read the challenge with fetch, which follows the same path.
    const challenge = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: "POST",
      headers: {
        host: `localhost:${port}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    const header = challenge.headers.get("www-authenticate") ?? "";
    const found = /resource_metadata="([^"]+)"/.exec(header)?.[1];
    expect(found).toBe("http://localhost:4000/.well-known/oauth-protected-resource/mcp");
    const path = new URL(found ?? "http://x/").pathname;
    for (const at of [path, "/.well-known/oauth-protected-resource"]) {
      const doc = await fetch(`http://127.0.0.1:${port}${at}`);
      expect(doc.status).toBe(200);
      expect(await doc.json()).toEqual({
        resource: "http://localhost:4000/mcp",
        authorization_servers: ["https://tenant.us.auth0.com/"],
        scopes_supported: ["hub:read"],
        bearer_methods_supported: ["header"],
      });
    }
  });

  it("each token sees only its own org", async () => {
    const { url, issuer } = await startOAuth();
    for (const [sub, expected] of [
      ["auth0|a", orgA],
      ["auth0|b", orgB],
    ] as const) {
      const c = await client(url, withToken(await issuer.sign({ sub })));
      const result = await c.callTool({ name: "hub_whoami", arguments: {} });
      expect(result.structuredContent).toMatchObject(expected);
      await c.close();
    }
  });

  it("a listen stream ends when its token expires", async () => {
    const { url, issuer } = await startOAuth();
    const token = await issuer.sign({ sub: "auth0|a", exp: Math.floor(Date.now() / 1000) + 2 });
    const c = await client(url, withToken(token));
    const sub = await c.listen({ toolsListChanged: true });
    const started = Date.now();
    await sub.closed;
    expect(Date.now() - started).toBeLessThan(4_000);
    await c.close();
  }, 10_000);

  it("a listen stream stays open for a token that lives longer than Node's timer limit", async () => {
    const { url, issuer } = await startOAuth();
    // 30 days: Auth0's longest token lifetime. Unclamped, the expiry timer would fire after 1 ms.
    const token = await issuer.sign({
      sub: "auth0|a",
      exp: Math.floor(Date.now() / 1000) + 2_592_000,
    });
    const c = await client(url, withToken(token));
    const sub = await c.listen({ toolsListChanged: true });
    const outcome = await Promise.race([
      sub.closed.then(() => "closed"),
      new Promise((resolve) => setTimeout(() => resolve("open"), 500)),
    ]);
    expect(outcome).toBe("open");
    await c.close();
  }, 10_000);

  it("the token never appears in logs", async () => {
    const { url, port, issuer, logs } = await startOAuth();
    const bad = await issuer.sign({ sub: "auth0|a", iss: "https://evil.example/" });
    await raw(port, {
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      headers: { authorization: `Bearer ${bad}` },
    });
    const good = await issuer.sign({ sub: "auth0|a" });
    const c = await client(url, withToken(good));
    await c.callTool({ name: "hub_whoami", arguments: {} });
    await c.close();
    const text = JSON.stringify(logs());
    expect(text).not.toContain(bad);
    expect(text).not.toContain(good);
  });
});

// Tests for /mcp over real HTTP: the full Fastify app on a random port, a real SDK client pinned to 2026-07-28,
// and raw requests for what a well-behaved client never sends (spoofed Host, bad Origin, legacy initialize, huge bodies).

import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { Writable } from "node:stream";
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
import { createDevAuthenticator, type McpAuthenticator } from "../src/mcp/auth.js";
import { isClientRejection } from "../src/mcp/http.js";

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
  github?: GithubReadService;
  limiter?: RateLimiter;
}

interface Running {
  app: App;
  url: string;
  port: number;
  contextFor: ReturnType<typeof vi.fn>;
  logs: () => Array<Record<string, unknown>>;
}

let open: App[] = [];
afterEach(async () => {
  await Promise.all(open.map((app) => app.close()));
  open = [];
});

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
  }));
  const app = buildApp({
    logger: createLogger({ level: "info" }, sink),
    mcp: {
      definitions: checkDefinitions({ tools: hubTools, resources: hubResources }),
      authenticator:
        "authenticator" in setup ? setup.authenticator : createDevAuthenticator(caller),
      contextFor,
      limiter: setup.limiter ?? createRateLimiter({ limit: 1000, windowMs: 60_000 }),
      allowedHosts: ["localhost", "127.0.0.1"],
    },
  });
  open.push(app);
  await app.listen({ port: 0, host: "127.0.0.1" });
  const { port } = app.server.address() as AddressInfo;
  return {
    app,
    port,
    url: `http://127.0.0.1:${port}/mcp`,
    contextFor,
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

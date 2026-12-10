// End-to-end tests for `index.ts --stdio`: spawns the real server process and talks to it over stdin/stdout.
// They pin that stdout carries only JSON-RPC, logs go to stderr, the dev caller is required, stdin EOF exits cleanly, an
// unreachable database fails the session closed, and (with TEST_DATABASE_URL) a seeded dev caller is served hub_whoami.

import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createPrisma } from "@hub/db";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ENTRY = fileURLToPath(new URL("../src/index.ts", import.meta.url));
const ARGS = ["--import", "tsx", ENTRY, "--stdio"];
const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "33333333-3333-4333-8333-333333333333";
const MASTER = randomBytes(32).toString("base64");

/** Unless a test passes its own: an unreachable database, which Vercel's per-connection provider lookup still tries. */
const UNREACHABLE_DB = "postgresql://hub:x@127.0.0.1:9/hub";

function env(
  withDevAuth = true,
  db: { url: string; orgId: string; userId: string } = {
    url: UNREACHABLE_DB,
    orgId: ORG,
    userId: USER,
  },
): Record<string, string> {
  return {
    PATH: process.env["PATH"] ?? "",
    NODE_ENV: "test",
    LOG_LEVEL: "info",
    DATABASE_URL: db.url,
    HUB_MASTER_KEY: MASTER,
    ...(withDevAuth && { DEV_AUTH_ORG_ID: db.orgId, DEV_AUTH_USER_ID: db.userId }),
  };
}

/** Spawns the server directly, to see its exit code and raw stdout. */
function run(withDevAuth: boolean) {
  const child = spawn(process.execPath, ARGS, { env: env(withDevAuth) });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
  const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
  return { child, exited, out: () => stdout, err: () => stderr };
}

describe("index.ts --stdio", { timeout: 20_000 }, () => {
  it("with the database unreachable, fails the session closed, with only JSON-RPC on stdout and logs on stderr", async () => {
    const server = run(true);
    await expect.poll(() => server.err(), { timeout: 10_000 }).toContain("hub ready on stdio");
    // The SDK client's own opening request, sent raw so the process stays up to show what it wrote where.
    const discover = {
      jsonrpc: "2.0",
      id: "discover-1",
      method: "server/discover",
      params: {
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientInfo": { name: "stdio-e2e", version: "0.0.1" },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    };
    server.child.stdin.write(`${JSON.stringify(discover)}\n`);
    // The visible-provider lookup cannot read the org's integrations: the failure is logged on stderr.
    await expect.poll(() => server.err(), { timeout: 10_000 }).toContain("mcp handler error");
    // The client gets a JSON-RPC error for its request, with fixed text; every stdout line is JSON-RPC.
    await expect.poll(() => server.out(), { timeout: 10_000 }).toContain('"discover-1"');
    const replies = server
      .out()
      .split("\n")
      .filter((l) => l.trim() !== "")
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(replies).toEqual([
      {
        jsonrpc: "2.0",
        id: "discover-1",
        error: { code: -32603, message: "Internal server error" },
      },
    ]);
    expect(server.out()).not.toContain("hub_whoami");
    expect(server.out()).not.toContain("Prisma");
    expect(server.err()).not.toContain(MASTER);
    server.child.stdin.end();
    expect(await server.exited).toBe(0);
  });

  it("exits with code 0 soon after the client closes stdin", async () => {
    const server = run(true);
    await expect.poll(() => server.err(), { timeout: 10_000 }).toContain("hub ready on stdio");
    const started = Date.now();
    server.child.stdin.end();
    expect(await server.exited).toBe(0);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(server.out()).toBe("");
  });

  it("refuses to start without dev auth, naming the variable and printing nothing on stdout", async () => {
    const server = run(false);
    expect(await server.exited).toBe(1);
    expect(server.err()).toContain("DEV_AUTH_ORG_ID");
    expect(server.out()).toBe("");
  });
});

// Runs only against a disposable test database: TEST_DATABASE_URL=<direct url> pnpm test (like @hub/db's integration tests).
const testDb = process.env["TEST_DATABASE_URL"];

describe.skipIf(!testDb)("index.ts --stdio against a database", { timeout: 60_000 }, () => {
  const prisma = createPrisma(testDb ?? "");
  const run = randomUUID().slice(0, 8);
  const seeded = { orgId: "", userId: "" };

  beforeAll(async () => {
    const org = await prisma.organization.create({
      data: { name: "stdio e2e", slug: `stdio-e2e-${run}` },
    });
    const user = await prisma.user.create({ data: { email: `stdio-e2e-${run}@example.test` } });
    await prisma.membership.create({ data: { orgId: org.id, userId: user.id } });
    Object.assign(seeded, { orgId: org.id, userId: user.id });
  });

  afterAll(async () => {
    // Memberships go with the org and user (cascade).
    await prisma.organization.deleteMany({ where: { id: seeded.orgId } });
    await prisma.user.deleteMany({ where: { id: seeded.userId } });
    await prisma.$disconnect();
  });

  it("serves hub_whoami as the seeded dev caller, with only JSON-RPC on stdout and logs on stderr", async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ARGS,
      env: env(true, { url: testDb ?? "", ...seeded }),
      stderr: "pipe",
    });
    let stderr = "";
    transport.stderr?.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    const client = new Client(
      { name: "stdio-e2e", version: "0.0.1" },
      { versionNegotiation: { mode: { pin: "2026-07-28" } } },
    );
    const errors: Error[] = [];
    client.onerror = (error) => errors.push(error);
    try {
      await client.connect(transport);
      // The org has nothing connected: only hub_* is shown.
      expect((await client.listTools()).tools.map((t) => t.name)).toEqual(["hub_whoami"]);
      const result = await client.callTool({ name: "hub_whoami", arguments: {} });
      expect(result.structuredContent).toEqual(seeded);
      // A non-JSON line on stdout would have reached the client as a parse error.
      expect(errors).toEqual([]);
      expect(stderr).toContain("hub ready on stdio");
      expect(stderr).not.toContain(MASTER);
    } finally {
      await client.close();
    }
  });
});

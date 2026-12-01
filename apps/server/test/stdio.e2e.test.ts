// End-to-end tests for `index.ts --stdio`: spawns the real server process and talks to it over stdin/stdout.
// They pin that stdout carries only JSON-RPC, logs go to stderr, the dev caller is required, and stdin EOF exits cleanly.

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterEach, describe, expect, it } from "vitest";

const ENTRY = fileURLToPath(new URL("../src/index.ts", import.meta.url));
const ARGS = ["--import", "tsx", ENTRY, "--stdio"];
const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "33333333-3333-4333-8333-333333333333";
const MASTER = randomBytes(32).toString("base64");

/** No GitHub App, so nothing ever reaches this unreachable database. */
function env(withDevAuth = true): Record<string, string> {
  return {
    PATH: process.env["PATH"] ?? "",
    NODE_ENV: "test",
    LOG_LEVEL: "info",
    DATABASE_URL: "postgresql://hub:x@127.0.0.1:9/hub",
    HUB_MASTER_KEY: MASTER,
    ...(withDevAuth && { DEV_AUTH_ORG_ID: ORG, DEV_AUTH_USER_ID: USER }),
  };
}

const clients: Client[] = [];
afterEach(async () => {
  for (const c of clients.splice(0)) await c.close();
});

async function connect(): Promise<{ client: Client; stderr: () => string; errors: Error[] }> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ARGS,
    env: env(),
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
  await client.connect(transport);
  clients.push(client);
  return { client, stderr: () => stderr, errors };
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
  it("serves hub_whoami as the dev caller, with only JSON-RPC on stdout and logs on stderr", async () => {
    const { client, stderr, errors } = await connect();
    expect((await client.listTools()).tools.map((t) => t.name)).toEqual(["hub_whoami"]);
    const result = await client.callTool({ name: "hub_whoami", arguments: {} });
    expect(result.structuredContent).toEqual({ orgId: ORG, userId: USER });
    // A non-JSON line on stdout would have reached the client as a parse error.
    expect(errors).toEqual([]);
    expect(stderr()).toContain("hub ready on stdio");
    expect(stderr()).not.toContain(MASTER);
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

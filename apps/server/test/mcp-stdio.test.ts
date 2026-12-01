// Tests for serveHubStdio: a real SDK client talks to it in-process through a linked in-memory transport pair.
// They pin the tool list per visible provider, the fixed dev caller, one lookup per connection, and refused 2025 openings.

import { createRateLimiter } from "@hub/core";
import { checkDefinitions, hubResources, hubTools, type ToolContext } from "@hub/mcp";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Caller } from "../src/mcp/auth.js";
import { unconfiguredGithub } from "../src/mcp/context.js";
import { serveHubStdio } from "../src/mcp/stdio.js";

const caller: Caller = { orgId: "11111111-1111-4111-8111-111111111111", userId: "user_1" };
const definitions = checkDefinitions({ tools: hubTools, resources: hubResources });

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

function serve(providersFor: (c: Caller) => Promise<ReadonlySet<string>>) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const logError = vi.fn();
  const lookup = vi.fn(providersFor);
  const handle = serveHubStdio({
    definitions,
    caller,
    contextFor: (c): ToolContext => ({ auth: c, github: unconfiguredGithub }),
    providersFor: lookup,
    limiter: createRateLimiter({ limit: 1000, windowMs: 60_000 }),
    logError,
    transport: serverSide,
  });
  closers.push(() => handle.close());
  return { clientSide, logError, lookup };
}

async function connectClient(transport: InMemoryTransport): Promise<Client> {
  const client = new Client(
    { name: "stdio-test", version: "0.0.1" },
    { versionNegotiation: { mode: { pin: "2026-07-28" } } },
  );
  await client.connect(transport);
  closers.push(() => client.close());
  return client;
}

describe("serveHubStdio", () => {
  it("with GitHub visible lists the GitHub tools and hub_whoami in name order", async () => {
    const { clientSide } = serve(async () => new Set(["github"]));
    const client = await connectClient(clientSide);
    expect((await client.listTools()).tools.map((t) => t.name)).toEqual([
      "github_get_commit",
      "github_list_pull_requests",
      "github_list_repos",
      "hub_whoami",
    ]);
  });

  it("with nothing visible lists only hub_whoami and no resource templates", async () => {
    const { clientSide } = serve(async () => new Set());
    const client = await connectClient(clientSide);
    expect((await client.listTools()).tools.map((t) => t.name)).toEqual(["hub_whoami"]);
    expect((await client.listResourceTemplates()).resourceTemplates).toEqual([]);
  });

  it("hub_whoami answers as the fixed caller", async () => {
    const { clientSide } = serve(async () => new Set());
    const client = await connectClient(clientSide);
    const result = await client.callTool({ name: "hub_whoami", arguments: {} });
    expect(result.structuredContent).toEqual(caller);
  });

  it("looks up the caller's providers once for the whole connection", async () => {
    const { clientSide, lookup } = serve(async () => new Set(["github"]));
    const client = await connectClient(clientSide);
    await client.listTools();
    await client.listTools();
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup).toHaveBeenCalledWith(caller);
  });

  it("answers a 2025-era initialize with a JSON-RPC error, not a result", async () => {
    const { clientSide } = serve(async () => new Set());
    const reply = new Promise<Record<string, unknown>>((resolve) => {
      clientSide.onmessage = (message) => resolve(message as Record<string, unknown>);
    });
    await clientSide.start();
    await clientSide.send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "old", version: "1" },
      },
    });
    const message = await reply;
    expect(message["id"]).toBe(1);
    expect(message["result"]).toBeUndefined();
    expect(message["error"]).toMatchObject({ code: expect.any(Number) });
  });

  it("a failing provider lookup fails the opening and is logged as mcp_transport", async () => {
    const secret = `ghs_${"q".repeat(36)}`;
    const { clientSide, logError } = serve(() => Promise.reject(new Error(`db down ${secret}`)));
    const opened = await connectClient(clientSide)
      .then((client) => client.listTools())
      .then(
        () => true,
        () => false,
      );
    expect(opened).toBe(false);
    expect(logError).toHaveBeenCalledWith(expect.any(Error), { tool: "mcp_transport" });
  });
});

// End-to-end cancel test: vercel_get_build_log through the real /mcp route (and once over stdio) with the real context
// factory, read service and Vercel client against a fake Vercel (msw) that holds the build-log request open. Cancelling
// in the client must abort that request, stop paging, keep the credential.reveal audit entry, and never expose the token.

import type { AddressInfo } from "node:net";
import { createRateLimiter } from "@hub/core";
import { createSentryClient, createVercelClient } from "@hub/integrations";
import { checkDefinitions, hubResources, hubTools } from "@hub/mcp";
import {
  Client,
  InMemoryTransport,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.js";
import { createDevAuthenticator, gateFrom } from "../src/mcp/auth.js";
import { createContextFactory } from "../src/mcp/context.js";
import { serveHubStdio } from "../src/mcp/stdio.js";
import {
  API,
  capturedLogger,
  DEPLOYMENT_ID,
  fakeVercelRepos,
  PROJECT_ID,
  TOKEN,
  vercelServer,
} from "./support/vercel.js";
import { SENTRY_DE, SENTRY_US } from "./support/sentry.js";

// Taken before msw patches fetch: the MCP client talks to the local hub directly, only Vercel calls are faked.
const realFetch = globalThis.fetch;

const caller = { orgId: "11111111-1111-4111-8111-111111111111", userId: "user_1" };
const definitions = checkDefinitions({ tools: hubTools, resources: hubResources });

beforeAll(() => vercelServer.listen({ onUnhandledFrame: "error" }));
afterAll(() => vercelServer.close());

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
  vercelServer.resetHandlers();
});

/** A full events page (1000 events): had paging gone on, the client would ask for the next one. */
const fullPage = Array.from({ length: 1000 }, (_, i) => ({
  type: "stdout",
  created: 1000 + i,
  payload: { text: `line ${i}`, id: `e${i}` },
}));

/**
 * The fake Vercel: the deployment is found; the first events request is held open until its signal aborts, then
 * answers a full page. Records every events request and every header it saw.
 */
function holdingVercel() {
  const state = {
    eventsRequests: 0,
    authHeaders: [] as Array<string | null>,
    aborted: false,
  };
  let started!: () => void;
  const eventsStarted = new Promise<void>((resolve) => (started = resolve));
  let abortSeen!: () => void;
  const abortedSignal = new Promise<void>((resolve) => (abortSeen = resolve));
  vercelServer.use(
    http.get(`${API}/v13/deployments/${DEPLOYMENT_ID}`, ({ request }) => {
      state.authHeaders.push(request.headers.get("authorization"));
      return HttpResponse.json({
        id: DEPLOYMENT_ID,
        projectId: PROJECT_ID,
        readyState: "ERROR",
        createdAt: 1_700_000_000_000,
      });
    }),
    http.get(`${API}/v3/deployments/${DEPLOYMENT_ID}/events`, async ({ request }) => {
      state.eventsRequests += 1;
      state.authHeaders.push(request.headers.get("authorization"));
      started();
      await new Promise<void>((resolve) => {
        if (request.signal.aborted) resolve();
        request.signal.addEventListener("abort", () => resolve(), { once: true });
      });
      state.aborted = true;
      abortSeen();
      return HttpResponse.json(fullPage);
    }),
  );
  return { state, eventsStarted, abortedSignal };
}

function within<T>(promise: Promise<T>, ms: number): Promise<T | "timeout"> {
  return Promise.race([
    promise,
    new Promise<"timeout">((resolve) => setTimeout(() => resolve("timeout"), ms)),
  ]);
}

const settle = (p: Promise<unknown>) =>
  p.then(
    () => "resolved",
    () => "rejected",
  );

function contextFor(repos: ReturnType<typeof fakeVercelRepos>) {
  return createContextFactory({
    reposFor: () => repos,
    github: undefined,
    vercel: createVercelClient({ baseUrl: API }),
    sentry: createSentryClient({ baseUrls: { us: SENTRY_US, de: SENTRY_DE } }),
  });
}

describe("cancelling vercel_get_build_log", () => {
  it("over HTTP: closing the call's response stream aborts the Vercel fetch and stops paging", async () => {
    const vercel = holdingVercel();
    const repos = fakeVercelRepos();
    const { logger, logText } = capturedLogger();
    const app = buildApp({
      logger,
      mcp: {
        definitions,
        gate: gateFrom(createDevAuthenticator(caller)),
        contextFor: contextFor(repos),
        providersFor: async () => new Set(["vercel"]),
        limiter: createRateLimiter({ limit: 1000, windowMs: 60_000 }),
        allowedHosts: ["localhost", "127.0.0.1"],
      },
    });
    closers.push(() => app.close());
    await app.listen({ port: 0, host: "127.0.0.1" });
    const { port } = app.server.address() as AddressInfo;

    const client = new Client(
      { name: "vercel-cancel", version: "0.0.1" },
      { versionNegotiation: { mode: { pin: "2026-07-28" } } },
    );
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
        fetch: realFetch,
      }),
    );
    closers.push(() => client.close());

    const controller = new AbortController();
    const settled = settle(
      client.callTool(
        { name: "vercel_get_build_log", arguments: { id: DEPLOYMENT_ID } },
        { signal: controller.signal },
      ),
    );
    await vercel.eventsStarted;
    // The SDK client cancels a 2026-era HTTP call by aborting its fetch (ADR 0008, "Findings for later tasks").
    controller.abort("user cancelled");

    expect(await within(vercel.abortedSignal, 3_000)).not.toBe("timeout");
    expect(vercel.state.aborted).toBe(true);
    expect(await settled).toBe("rejected");
    // Give a wrongly continuing loop time to ask for page two.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(vercel.state.eventsRequests).toBe(1);

    // One reveal for the call, audited under the caller's user; the token went to Vercel only as the bearer.
    expect(repos.credentials.reveal).toHaveBeenCalledTimes(1);
    expect(repos.audit).toEqual([
      {
        actorId: caller.userId,
        action: "credential.reveal",
        target: "cred-1",
        outcome: "ok",
        traceId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      },
    ]);
    expect(vercel.state.authHeaders.every((h) => h === `Bearer ${TOKEN}`)).toBe(true);
    await app.close();
    expect(logText()).toContain("/mcp");
    expect(JSON.stringify(repos.audit)).not.toContain(TOKEN);
    expect(logText()).not.toContain(TOKEN);
  });

  it("over stdio: notifications/cancelled aborts the Vercel fetch and stops paging", async () => {
    const vercel = holdingVercel();
    const repos = fakeVercelRepos();
    const logError = vi.fn();
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const handle = serveHubStdio({
      definitions,
      caller,
      contextFor: contextFor(repos),
      providersFor: async () => new Set(["vercel"]),
      limiter: createRateLimiter({ limit: 1000, windowMs: 60_000 }),
      logError,
      logRejected: vi.fn(),
      transport: serverSide,
    });
    closers.push(() => handle.close());
    const client = new Client(
      { name: "vercel-cancel", version: "0.0.1" },
      { versionNegotiation: { mode: { pin: "2026-07-28" } } },
    );
    await client.connect(clientSide);
    closers.push(() => client.close());

    const controller = new AbortController();
    const settled = settle(
      client.callTool(
        { name: "vercel_get_build_log", arguments: { id: DEPLOYMENT_ID } },
        { signal: controller.signal },
      ),
    );
    await vercel.eventsStarted;
    controller.abort("user cancelled");

    expect(await within(vercel.abortedSignal, 3_000)).not.toBe("timeout");
    expect(await settled).toBe("rejected");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(vercel.state.eventsRequests).toBe(1);
    expect(repos.audit).toHaveLength(1);
    expect(repos.audit[0]).toMatchObject({ actorId: caller.userId, action: "credential.reveal" });
    expect(JSON.stringify(repos.audit)).not.toContain(TOKEN);
    expect(JSON.stringify(logError.mock.calls)).not.toContain(TOKEN);
  });
});

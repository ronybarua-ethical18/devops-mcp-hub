// End-to-end cancel test: sentry_get_issue through the real /mcp route with the real context factory, read service and
// Sentry client against a fake Sentry (msw) that holds the latest-event request open. Cancelling must abort that request.

import type { AddressInfo } from "node:net";
import { createRateLimiter } from "@hub/core";
import { createSentryClient, createVercelClient } from "@hub/integrations";
import { checkDefinitions, hubResources, hubTools } from "@hub/mcp";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { createDevAuthenticator, gateFrom } from "../src/mcp/auth.js";
import { createContextFactory } from "../src/mcp/context.js";
import {
  fakeSentryRepos,
  ISSUE_ID,
  ORG,
  SENTRY_DE,
  SENTRY_PROJECT_ID,
  SENTRY_TOKEN,
  SENTRY_US,
} from "./support/sentry.js";
import { API, capturedLogger, vercelServer as mswServer } from "./support/vercel.js";

// Taken before msw patches fetch: the MCP client talks to the local hub directly, only Sentry calls are faked.
const realFetch = globalThis.fetch;

const caller = { orgId: "11111111-1111-4111-8111-111111111111", userId: "user_1" };

beforeAll(() => mswServer.listen({ onUnhandledFrame: "error" }));
afterAll(() => mswServer.close());

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
  mswServer.resetHandlers();
});

/** The issue is found; the latest-event request is held open until its signal aborts. */
function holdingSentry() {
  const state = { eventRequests: 0, aborted: false, authHeaders: [] as Array<string | null> };
  let started!: () => void;
  const eventStarted = new Promise<void>((resolve) => (started = resolve));
  let abortSeen!: () => void;
  const abortedSignal = new Promise<void>((resolve) => (abortSeen = resolve));
  const base = `${SENTRY_DE}/api/0/organizations/${ORG}/issues/${ISSUE_ID}`;
  mswServer.use(
    http.get(`${base}/`, ({ request }) => {
      state.authHeaders.push(request.headers.get("authorization"));
      return HttpResponse.json({
        id: ISSUE_ID,
        shortId: "WEB-1",
        title: "TypeError: boom",
        culprit: "app/index",
        level: "error",
        status: "unresolved",
        project: { id: SENTRY_PROJECT_ID, slug: "web", name: "Web" },
        firstSeen: "2026-12-01T10:00:00Z",
        lastSeen: "2026-12-02T10:00:00Z",
        count: "3",
        userCount: 1,
        firstRelease: null,
      });
    }),
    http.get(`${base}/events/latest/`, async ({ request }) => {
      state.eventRequests += 1;
      state.authHeaders.push(request.headers.get("authorization"));
      started();
      await new Promise<void>((resolve) => {
        if (request.signal.aborted) resolve();
        request.signal.addEventListener("abort", () => resolve(), { once: true });
      });
      state.aborted = true;
      abortSeen();
      return new HttpResponse(null, { status: 404 });
    }),
  );
  return { state, eventStarted, abortedSignal };
}

function within<T>(promise: Promise<T>, ms: number): Promise<T | "timeout"> {
  return Promise.race([
    promise,
    new Promise<"timeout">((resolve) => setTimeout(() => resolve("timeout"), ms)),
  ]);
}

describe("cancelling sentry_get_issue", () => {
  it("over HTTP: aborting the call aborts the held Sentry fetch, and the token stays out of logs and audit", async () => {
    const sentry = holdingSentry();
    const repos = fakeSentryRepos();
    const { logger, logText } = capturedLogger();
    const app = buildApp({
      logger,
      mcp: {
        definitions: checkDefinitions({ tools: hubTools, resources: hubResources }),
        gate: gateFrom(createDevAuthenticator(caller)),
        contextFor: createContextFactory({
          reposFor: () => repos,
          github: undefined,
          vercel: createVercelClient({ baseUrl: API }),
          sentry: createSentryClient({ baseUrls: { us: SENTRY_US, de: SENTRY_DE } }),
        }),
        providersFor: async () => new Set(["sentry"]),
        limiter: createRateLimiter({ limit: 1000, windowMs: 60_000 }),
        allowedHosts: ["localhost", "127.0.0.1"],
      },
    });
    closers.push(() => app.close());
    await app.listen({ port: 0, host: "127.0.0.1" });
    const { port } = app.server.address() as AddressInfo;
    const client = new Client(
      { name: "sentry-cancel", version: "0.0.1" },
      { versionNegotiation: { mode: { pin: "2026-07-28" } } },
    );
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
        fetch: realFetch,
      }),
    );
    closers.push(() => client.close());

    const controller = new AbortController();
    const settled = client
      .callTool(
        { name: "sentry_get_issue", arguments: { id: ISSUE_ID } },
        { signal: controller.signal },
      )
      .then(
        () => "resolved",
        () => "rejected",
      );
    await sentry.eventStarted;
    controller.abort("user cancelled");

    expect(await within(sentry.abortedSignal, 3_000)).not.toBe("timeout");
    expect(sentry.state.aborted).toBe(true);
    expect(await settled).toBe("rejected");
    expect(sentry.state.eventRequests).toBe(1);
    expect(sentry.state.authHeaders.every((h) => h === `Bearer ${SENTRY_TOKEN}`)).toBe(true);
    expect(repos.audit).toHaveLength(1);
    expect(repos.audit[0]).toMatchObject({ actorId: caller.userId, action: "credential.reveal" });
    await app.close();
    expect(JSON.stringify(repos.audit)).not.toContain(SENTRY_TOKEN);
    expect(logText()).not.toContain(SENTRY_TOKEN);
  });
});

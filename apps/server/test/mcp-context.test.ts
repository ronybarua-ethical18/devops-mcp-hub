// Tests for the /mcp caller, per-request tool context and visible-provider lookup: without a GitHub App GitHub answers
// "not connected", Vercel and Sentry are real per-request services (fakes, no network), and an org sees only connected, reachable providers.

import { createRateLimiter, GithubReadError, SentryReadError, VercelReadError } from "@hub/core";
import type { ActiveIntegration, ProviderName } from "@hub/db";
import { createSentryClient, createVercelClient } from "@hub/integrations";
import { checkDefinitions, hubResources, hubTools } from "@hub/mcp";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { reachableProviders } from "../src/deps.js";
import { createDevAuthenticator } from "../src/mcp/auth.js";
import {
  createContextFactory,
  createProvidersLookup,
  unconfiguredGithub,
} from "../src/mcp/context.js";
import { serveHubStdio } from "../src/mcp/stdio.js";
import { fakeSentryRepos, SENTRY_DE, SENTRY_US } from "./support/sentry.js";
import { API, fakeVercelRepos, PROJECT_ID, TOKEN, vercelServer } from "./support/vercel.js";

const caller = { orgId: "11111111-1111-4111-8111-111111111111", userId: "user_1" };

beforeAll(() => vercelServer.listen({ onUnhandledFrame: "error" }));
afterEach(() => vercelServer.resetHandlers());
afterAll(() => vercelServer.close());

describe("createDevAuthenticator", () => {
  it("returns the fixed caller for any request", async () => {
    const auth = createDevAuthenticator(caller);
    await expect(auth.authenticate(new Request("http://x/mcp"))).resolves.toEqual(caller);
  });
});

describe("unconfiguredGithub", () => {
  const calls = [
    () => unconfiguredGithub.listRepos({}),
    () => unconfiguredGithub.listPullRequests({ repo: "acme/api" }),
    () => unconfiguredGithub.getCommit({ repo: "acme/api", sha: "abc1234" }),
  ];
  it.each(calls.map((call, i) => [i, call] as const))(
    "method %i rejects with not_connected",
    async (_i, call) => {
      const error: unknown = await call().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(GithubReadError);
      expect((error as GithubReadError).kind).toBe("not_connected");
    },
  );
});

const vercelClient = () => createVercelClient({ baseUrl: API });
const sentryClient = () => createSentryClient({ baseUrls: { us: SENTRY_US, de: SENTRY_DE } });

describe("createContextFactory", () => {
  it("without a GitHub client uses the unconfigured GitHub service and the caller's org repos", () => {
    const repos = fakeVercelRepos();
    const reposFor = vi.fn((_orgId: string) => repos);
    const context = createContextFactory({
      reposFor,
      github: undefined,
      vercel: vercelClient(),
      sentry: sentryClient(),
    })(caller);
    expect(context.github).toBe(unconfiguredGithub);
    expect(context.auth).toEqual(caller);
    expect(reposFor).toHaveBeenCalledWith(caller.orgId);
  });

  it("builds a real Vercel service: an org without Vercel gets not_connected, with no reveal", async () => {
    const repos = fakeVercelRepos({ connected: false });
    const context = createContextFactory({
      reposFor: () => repos,
      github: undefined,
      vercel: vercelClient(),
      sentry: sentryClient(),
    })(caller);
    const error: unknown = await context.vercel.listProjects({}).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(VercelReadError);
    expect((error as VercelReadError).kind).toBe("not_connected");
    expect(repos.credentials.reveal).not.toHaveBeenCalled();
  });

  it("the Vercel service reads the caller's org repos and lists its projects", async () => {
    const repos = fakeVercelRepos();
    const context = createContextFactory({
      reposFor: () => repos,
      github: undefined,
      vercel: vercelClient(),
      sentry: sentryClient(),
    })(caller);
    await expect(context.vercel.listProjects({})).resolves.toEqual({
      items: [{ projectId: PROJECT_ID, name: "web" }],
      nextCursor: null,
    });
  });

  it("reveals under actor = the caller's user and a fresh trace id per call, also within one context", async () => {
    vercelServer.use(
      http.get(`${API}/v7/deployments`, () =>
        HttpResponse.json({ deployments: [], pagination: { count: 0, next: null, prev: null } }),
      ),
    );
    const repos = fakeVercelRepos();
    const contextFor = createContextFactory({
      reposFor: () => repos,
      github: undefined,
      vercel: vercelClient(),
      sentry: sentryClient(),
    });
    await contextFor(caller).vercel.listDeployments({ project: PROJECT_ID });
    // Over stdio one context serves the whole session: its calls must not share a trace id.
    const session = contextFor(caller);
    await session.vercel.listDeployments({ project: PROJECT_ID });
    await session.vercel.listDeployments({ project: PROJECT_ID });
    expect(repos.audit).toHaveLength(3);
    expect(repos.audit[0]).toMatchObject({ actorId: caller.userId, action: "credential.reveal" });
    const traces = repos.audit.map((entry) => entry.traceId);
    for (const trace of traces) expect(trace).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Set(traces).size).toBe(3);
    expect(JSON.stringify(repos.audit)).not.toContain(TOKEN);
  });
});

describe("Vercel visibility", () => {
  const orgWith = (providers: ProviderName[]) => (_orgId: string) => ({
    listActive: async () =>
      providers.map((provider, i) => ({ id: `i${i}`, provider, externalAccountId: null })),
  });

  it("Vercel and Sentry are reachable with or without a GitHub App; GitHub only with one", () => {
    expect(reachableProviders(false)).toEqual(new Set(["sentry", "vercel"]));
    expect(reachableProviders(true)).toEqual(new Set(["github", "sentry", "vercel"]));
  });

  async function toolNames(providers: ProviderName[]): Promise<string[]> {
    const providersFor = createProvidersLookup({
      integrationsFor: orgWith(providers),
      reachable: reachableProviders(false),
    });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const handle = serveHubStdio({
      definitions: checkDefinitions({ tools: hubTools, resources: hubResources }),
      caller,
      contextFor: createContextFactory({
        reposFor: () => fakeVercelRepos(),
        github: undefined,
        vercel: vercelClient(),
        sentry: sentryClient(),
      }),
      providersFor,
      limiter: createRateLimiter({ limit: 1000, windowMs: 60_000 }),
      logError: vi.fn(),
      logRejected: vi.fn(),
      transport: serverSide,
    });
    const client = new Client(
      { name: "context-test", version: "0.0.1" },
      { versionNegotiation: { mode: { pin: "2026-07-28" } } },
    );
    try {
      await client.connect(clientSide);
      return (await client.listTools()).tools.map((t) => t.name);
    } finally {
      await client.close();
      await handle.close();
    }
  }

  it("context: org without Vercel → vercel_* hidden; with it → shown", async () => {
    const without = await toolNames([]);
    expect(without.some((name) => name.startsWith("vercel_"))).toBe(false);
    const withVercel = await toolNames(["vercel"]);
    expect(withVercel).toEqual(
      expect.arrayContaining([
        "vercel_get_build_log",
        "vercel_list_deployments",
        "vercel_list_projects",
      ]),
    );
    // GitHub is connected-but-unreachable here (no GitHub App): its tools stay hidden.
    expect((await toolNames(["github", "vercel"])).some((n) => n.startsWith("github_"))).toBe(
      false,
    );
  });
});

describe("Sentry in the context", () => {
  it("builds a real Sentry service: an org without Sentry gets not_connected, with no reveal", async () => {
    const repos = fakeSentryRepos({ connected: false });
    const context = createContextFactory({
      reposFor: () => repos,
      github: undefined,
      vercel: vercelClient(),
      sentry: sentryClient(),
    })(caller);
    const error: unknown = await context.sentry.listProjects({}).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SentryReadError);
    expect((error as SentryReadError).kind).toBe("not_connected");
    expect(repos.credentials.reveal).not.toHaveBeenCalled();
  });

  it("context: org without Sentry → sentry_* hidden; with it → shown", async () => {
    const providersFor = createProvidersLookup({
      integrationsFor: () => ({
        listActive: async (): Promise<ActiveIntegration[]> => [],
      }),
      reachable: reachableProviders(false),
    });
    const withSentry = createProvidersLookup({
      integrationsFor: () => ({
        listActive: async (): Promise<ActiveIntegration[]> => [
          { id: "si1", provider: "sentry", externalAccountId: "de:acme" },
        ],
      }),
      reachable: reachableProviders(false),
    });
    async function names(lookup: typeof providersFor): Promise<string[]> {
      const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
      const handle = serveHubStdio({
        definitions: checkDefinitions({ tools: hubTools, resources: hubResources }),
        caller,
        contextFor: createContextFactory({
          reposFor: () => fakeSentryRepos(),
          github: undefined,
          vercel: vercelClient(),
          sentry: sentryClient(),
        }),
        providersFor: lookup,
        limiter: createRateLimiter({ limit: 1000, windowMs: 60_000 }),
        logError: vi.fn(),
        logRejected: vi.fn(),
        transport: serverSide,
      });
      const client = new Client(
        { name: "context-test", version: "0.0.1" },
        { versionNegotiation: { mode: { pin: "2026-07-28" } } },
      );
      try {
        await client.connect(clientSide);
        return (await client.listTools()).tools.map((t) => t.name);
      } finally {
        await client.close();
        await handle.close();
      }
    }
    expect((await names(providersFor)).some((n) => n.startsWith("sentry_"))).toBe(false);
    expect(await names(withSentry)).toEqual(
      expect.arrayContaining(["sentry_get_issue", "sentry_list_issues", "sentry_list_projects"]),
    );
  });
});

describe("createProvidersLookup", () => {
  const orgWith = (providers: ProviderName[]) => {
    const rows: ActiveIntegration[] = providers.map((provider, i) => ({
      id: `i${i}`,
      provider,
      externalAccountId: "1",
    }));
    return vi.fn((_orgId: string) => ({ listActive: async () => rows }));
  };

  it("with nothing reachable returns no providers and never looks up the org", async () => {
    const integrationsFor = orgWith(["github"]);
    const lookup = createProvidersLookup({ integrationsFor, reachable: new Set() });
    await expect(lookup(caller)).resolves.toEqual(new Set());
    expect(integrationsFor).not.toHaveBeenCalled();
  });

  it("returns connected providers the server can reach, for the caller's org", async () => {
    const integrationsFor = orgWith(["github", "vercel"]);
    const lookup = createProvidersLookup({ integrationsFor, reachable: new Set(["github"]) });
    await expect(lookup(caller)).resolves.toEqual(new Set(["github"]));
    expect(integrationsFor).toHaveBeenCalledWith(caller.orgId);
  });

  it("an org with nothing connected sees no providers", async () => {
    const lookup = createProvidersLookup({
      integrationsFor: orgWith([]),
      reachable: new Set(["github"]),
    });
    await expect(lookup(caller)).resolves.toEqual(new Set());
  });
});

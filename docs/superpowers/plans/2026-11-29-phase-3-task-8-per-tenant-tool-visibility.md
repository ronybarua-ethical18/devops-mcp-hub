<!-- Implementation plan for Phase 3 task 8 (issue #3): each org sees only the tools of providers it has connected,
     and its open subscriptions/listen streams hear toolsListChanged when that set changes. Written before coding (CLAUDE.md rule 17). -->

# Phase 3 task 8: per-tenant tool visibility and `toolsListChanged` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `tools/list` and `resources/templates/list` on `/mcp` show only `hub_*` plus the tools and resources of providers that the caller's org has connected and the server can reach. `McpApp.providersChanged(orgId)` sends `notifications/tools/list_changed` (and `resources/list_changed`) only to that org's open `subscriptions/listen` streams.

**Architecture:** Every name already carries its provider as a prefix (`TOOL_NAME_PATTERN`), so `createHubServer` takes a required `providers` set and registers only the matching definitions. The `/mcp` factory becomes async: it looks up the org's connected providers through a core function over the `forOrg` integrations repo, then builds the server. Notifications use the SDK's `bus` option: a hub `OrgEventBus` reads the caller's org from an `AsyncLocalStorage` that the route sets around `handler.fetch`, tags each listen stream with that org, and delivers only events published for that org.

**Tech Stack:** `@modelcontextprotocol/server` 2.4.0 (`createMcpHandler({ bus })`, `ServerEventBus`, `ServerEvent`), `@modelcontextprotocol/client` 2.4.0 (`client.listen(filter)`, tests only), `node:async_hooks`, Vitest. No new dependency.

**Spec:** `docs/superpowers/plans/2026-11-24-phase-3-github-read-tools.md` (task 8, the `visibility.ts` / `tenant-context.ts` file-map lines, risk "subscriptions/listen support in SDK 2.4.0 is unverified"), issue #3 line "Show each tenant only tools for connected providers; `toolsListChanged` via `subscriptions/listen` when a provider connects". Builds on `docs/superpowers/plans/2026-11-29-phase-3-task-7-mcp-http-endpoint.md` (decision 7 is replaced here).

Branch: `3-phase-3-task-8-per-tenant-tool-visibility`. The PR says "Part of #3". No commits or pushes by Claude; each task ends with a suggested commit message.

## SDK check (done while writing this plan)

The spec asked to verify `subscriptions/listen` in 2.4.0 first. It is supported:

- `createMcpHandler` serves `subscriptions/listen` as an SSE stream. It calls the factory (with `authInfo`) to learn the capabilities, closes that instance, and then calls `listenRouter.serve(...)` in the same async flow. `serve` calls `bus.subscribe(listener)` synchronously inside `new ReadableStream({ start })`. So an `AsyncLocalStorage` entered around `handler.fetch` is still active when `subscribe` runs.
- The default bus is `InMemoryServerEventBus`, and `handler.notify.toolsChanged()` reaches **every** open stream, in every org. That is why the hub supplies its own bus.
- `McpServer` advertises `tools.listChanged: true` once any tool is registered (`hub_whoami` always is). `resources.listChanged` is advertised only when at least one resource is registered.
- An unregistered tool gets `ProtocolError(InvalidParams, "Tool <name> not found")`, which goes out as JSON-RPC error `-32602`.
- The client has `listen(filter: SubscriptionFilter): Promise<McpSubscription>` and delivers notifications through `setNotificationHandler`.

## Decisions (new in this plan; the reviewer can overturn any of them)

1. **Provider of a definition** = the name's prefix before the first `_`. `hub` is always visible. Everything else is visible only if its provider is in the set passed to `createHubServer`. The option is required, so a caller can't forget it and expose everything.
2. **Connected** means at least one **active** integration for that provider (`IntegrationsRepo.listActive()`). That's the same test the GitHub service uses before it answers `not_connected`. A visible tool can therefore still fail with `no_installation` or `repo_not_allowed`, and both of those have hints. Revoked and error integrations hide the tools.
3. **Reachable**: the server passes the set of providers it can call at all (`github` only when `env.GITHUB_APP` is set). Visible = connected ∩ reachable. When the reachable set is empty, the lookup never touches Prisma. index.ts then checks one definition set (all tools and resources); task 7 decision 7's two-branch `checkDefinitions` goes away.
4. **One lookup per request**: one `integrations.listActive()` query per `/mcp` request, listen requests included. No cache for now; a stale cache would show tools for a revoked integration. A lookup that throws fails the request. The SDK's `onerror` logs it at error level as `mcp_transport`, and no server is built.
5. **Notifications are per org**: `OrgEventBus.subscribe` without an org in scope throws, so the stream errors and nothing is registered. `OrgEventBus.publish` (the SDK's untargeted path) throws too. Only `publishTo(orgId, event)` delivers. `McpApp.providersChanged(orgId)` publishes `tools_list_changed` and `resources_list_changed` to that org. Task 10's install callback is the first real caller; until then, only tests call it.
6. **Single process**: the bus lives in memory, as the rate limiter does. Several server instances would need a shared pub/sub behind the same `OrgEventBus` interface. Noted for ADR 0004 (task 11).

7. **Shutdown (added during implementation):** an open listen stream never ends by itself, so `app.close()` hung for as long as a client listened. In Fastify's `preClose`, `McpApp.endListenStreams()` aborts only the listen requests' signals (each listen request gets a signal tied to a shutdown `AbortController`); `mcp.close()` stays in `onClose`, so tool calls in flight finish. While closing, a finished `/mcp` response triggers `server.closeIdleConnections()`, because hijacked replies don't get Fastify's `Connection: close`. Tests: "shuts down promptly while a client still has a listen stream open", "lets a tool call that is in flight finish when the app shuts down".

## Global Constraints

- Spec 2026-07-28 only; every test client pins `versionNegotiation: { mode: { pin: "2026-07-28" } }`.
- The org comes only from the authenticator. Visibility and notification routing never read the org from tool arguments, the body, the query string or other headers.
- All DB access through `forOrg`. `packages/mcp` stays generic over providers (no DB import); the "connected" rule lives in `packages/core`; `apps/server` only wires things together.
- Every new or edited file starts with a two-line plain-words purpose comment. Relative imports end in `.js`; type-only imports use `import type`.
- Tests never call GitHub or Postgres: the lookup takes an `integrationsFor` function, and tests pass fakes.
- Don't read `.env*`.

## Review Focus

1. **Cross-tenant notification:** org B has a listen stream open; `providersChanged("org-a")` must not reach it. Test in Task 3.
2. **Stale client calls a hidden tool:** org without GitHub calls `github_list_repos` → JSON-RPC `-32602` `Tool github_list_repos not found`, the service is never called. Tests in Task 1 and Task 3.
3. **Integration connected but GitHub App not configured:** the tools stay hidden (connected ∩ reachable). Test in Task 2.
4. **Provider lookup fails:** the request fails, an error-level `mcp handler error` with tool `mcp_transport` is logged, and no tool list is served. Test in Task 3.
5. **Unauthenticated listen:** `subscriptions/listen` without a caller → `401`, no stream opened. Test in Task 3.

---

### Task 1: Registry filters by provider

**Files:**

- Modify: `packages/mcp/src/registry.ts`, `packages/mcp/src/index.ts`
- Test: `packages/mcp/test/registry.test.ts` (and update existing `createHubServer` calls in `packages/mcp/test/**` to pass `providers`)

**Interfaces:**

- Produces:
  - `HubServerOptions<Ctx>.providers: ReadonlySet<string>` (required)
  - `providerOf(name: string): string`, exported from `@hub/mcp`
  - `HUB_PROVIDER = "hub"`, always visible

- [ ] **Step 1: Write failing tests** in `registry.test.ts`:
  - `providerOf("github_list_repos") === "github"`, `providerOf("hub_whoami") === "hub"`.
  - `providers: new Set()` → `tools/list` names `["hub_whoami"]`, `resources/templates/list` empty.
  - `providers: new Set(["github"])` → the four tools in name order, plus the `github_commit` template.
  - `providers: new Set()` and calling `github_list_repos` → JSON-RPC error code `-32602`, message `Tool github_list_repos not found`. The tool's `run` spy is never called.
- [ ] **Step 2: Run** `pnpm --filter @hub/mcp test` → the new tests fail (and the old ones fail to compile once `providers` is required).
- [ ] **Step 3: Implement.** In `createHubServer`, skip a tool or resource when `providerOf(name) !== HUB_PROVIDER && !providers.has(providerOf(name))`. Add `providers: new Set(["github"])` to existing test calls.
- [ ] **Step 4: Run** `pnpm --filter @hub/mcp typecheck && pnpm --filter @hub/mcp test` → PASS.
- [ ] **Step 5: Commit** `feat(mcp): register only tools of the caller's visible providers`

### Task 2: Connected providers in core, the lookup in the server

**Files:**

- Create: `packages/core/src/providers.ts`; export from `packages/core/src/index.ts`
- Test: `packages/core/test/providers.test.ts`
- Modify: `apps/server/src/mcp/context.ts` (add the lookup), `apps/server/test/mcp-context.test.ts`

**Interfaces:**

- Consumes: `IntegrationsRepo`, `ProviderName` from `@hub/db`.
- Produces:
  - `listConnectedProviders(integrations: Pick<IntegrationsRepo, "listActive">): Promise<ReadonlySet<ProviderName>>` in `@hub/core`
  - `createProvidersLookup(deps: { integrationsFor: (orgId: string) => Pick<IntegrationsRepo, "listActive">; reachable: ReadonlySet<ProviderName> }): (caller: Caller) => Promise<ReadonlySet<ProviderName>>` in `apps/server/src/mcp/context.ts`

- [ ] **Step 1: Write failing tests**
  - `providers.test.ts`: active `[github, github, vercel]` → `Set{"github","vercel"}`; `[]` → empty set; `listActive` is called once with no argument.
  - `mcp-context.test.ts`: `reachable: new Set()` → empty set, and `integrationsFor` is never called. `reachable: {"github"}`, org with active `github` and `vercel` → `{"github"}`. `reachable: {"github"}`, org with nothing → empty. `integrationsFor` receives `caller.orgId`.
- [ ] **Step 2: Run** `pnpm --filter @hub/core test && pnpm --filter @hub/server test` → the new tests FAIL.
- [ ] **Step 3: Implement** both functions as above (intersection in the lookup; the empty-reachable early return before `integrationsFor`).
- [ ] **Step 4: Run** `pnpm --filter @hub/core typecheck && pnpm --filter @hub/core test && pnpm --filter @hub/server typecheck && pnpm --filter @hub/server test` → PASS.
- [ ] **Step 5: Commit** `feat(core): connected-provider lookup for tool visibility`

### Task 3: Per-org bus, async factory and wiring

**Files:**

- Create: `apps/server/src/mcp/org-bus.ts`
- Test: `apps/server/test/org-bus.test.ts`
- Modify: `apps/server/src/mcp/http.ts`, `apps/server/src/app.ts` (expose `providersChanged`), `apps/server/src/index.ts`, `apps/server/test/mcp-http.test.ts`
- Modify: `docs/threat-model.md` (row 5: visibility and per-org notifications, plus tests), `docs/superpowers/plans/2026-11-29-phase-3-task-7-mcp-http-endpoint.md` (decision 7: one line pointing to this plan)

**Interfaces:**

- Consumes: `createProvidersLookup` (Task 2), `HubServerOptions.providers` (Task 1).
- Produces:
  - `interface OrgEventBus extends ServerEventBus { runAs<T>(orgId: string, fn: () => T): T; publishTo(orgId: string, event: ServerEvent): void }`, made by `createOrgEventBus(): OrgEventBus`
  - `McpAppDeps.providersFor: (caller: Caller) => Promise<ReadonlySet<string>>`
  - `McpApp.providersChanged(orgId: string): void`; `App` exposes it as `app.mcpProvidersChanged(orgId)` (Fastify `decorate`)

- [ ] **Step 1: Write failing tests**
  - `org-bus.test.ts`: a listener subscribed inside `runAs("a")` gets `publishTo("a", e)` and not `publishTo("b", e)`; `subscribe` outside `runAs` throws; `publish(e)` throws; the returned unsubscribe stops delivery and is idempotent; a throwing listener doesn't stop delivery to the others.
  - `mcp-http.test.ts`: the test authenticator reads org `a` or `b` from a test header; a fake `providersFor` returns `{"github"}` for `a` and `{}` for `b`.
    - `a`'s `tools/list` has 4 tools; `b`'s has only `hub_whoami`. `b` calling `github_list_repos` → `-32602`, `fakeGithub.listRepos` never called.
    - `a` and `b` each open `client.listen({ toolsListChanged: true })`. Then `app.mcpProvidersChanged("a")`, then `app.mcpProvidersChanged("b")`. `a`'s handler gets exactly one `notifications/tools/list_changed`; `b`'s handler gets exactly one, and it arrives only after the `b` publish (the ordering is what proves `a`'s event never reached `b`; no sleeps).
    - After `providersFor` starts returning `{"github"}` for `b`, `b`'s next `tools/list` has 4 tools.
    - Listen with no authenticator → `401`, `providersFor` never called.
    - `providersFor` rejecting with `Error("db down ghs_...")` → the request fails; one level-50 log with `"mcp handler error"` and tool `mcp_transport`; `ghs_` appears in no log line.
- [ ] **Step 2: Run** `pnpm --filter @hub/server test` → the new tests FAIL.
- [ ] **Step 3: Implement.** `org-bus.ts`: an `AsyncLocalStorage<string>` plus a `Map<string, Set<listener>>`, with dispatch errors reported through an `onerror` passed to the constructor. `http.ts`: pass `bus` to `createMcpHandler`; the factory becomes `async (ctx) => { const caller = callerFrom(ctx); const providers = await providersFor(caller); return createHubServer({ ..., providers }); }`; the route wraps `handler.fetch(...)` in `bus.runAs(caller.orgId, ...)`; `providersChanged` calls `publishTo` for `tools_list_changed` and `resources_list_changed`. `index.ts`: one `checkDefinitions({ tools: hubTools, resources: hubResources })`, and `providersFor: createProvidersLookup({ integrationsFor: (orgId) => forOrg(prisma, orgId, { master: env.HUB_MASTER_KEY }).integrations, reachable: github === undefined ? new Set() : new Set(["github"]) })`. Existing HTTP tests pass `providersFor: async () => new Set(["github"])`.
- [ ] **Step 4: Run** `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check` → all PASS.
- [ ] **Step 5: Commit** `feat(server): per-tenant tool visibility and per-org toolsListChanged`

## Open items for the reviewer

- `maxSubscriptions` (default 1024) is shared by every org in the process, so one org could hold all the streams. A per-org cap needs either a refusal before the ack (which the SDK doesn't offer through the bus) or our own check in the route. That's left for the rate-limit work in threat-model row 11.
- An org that opens a listen stream while it has no resources can't get `resourcesListChanged` acknowledged (the capability isn't advertised yet). `toolsListChanged` always works. Clients re-list templates when they re-list tools.
- One extra DB query per `/mcp` request (decision 4). Revisit if it shows up in latency.

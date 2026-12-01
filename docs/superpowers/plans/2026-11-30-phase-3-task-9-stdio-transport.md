<!-- Implementation plan for Phase 3 task 9 (issue #3): serve the same hub tools over stdio for local use, as the dev caller.
     Written before coding (CLAUDE.md rule 17). -->

# Phase 3 task 9: `--stdio` mode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `tsx src/index.ts --stdio` serves the hub's tools and resources over stdio (spec 2026-07-28 only), for the dev caller's org. It uses the same checked definitions, visibility, rate limit and redacted logging as `/mcp`, and writes nothing but JSON-RPC to stdout.

**Architecture:** `index.ts` builds the shared dependencies once (`src/deps.ts`), then starts either the Fastify app (default) or `serveHubStdio` (`--stdio`). `serveHubStdio` wraps the SDK's `serveStdio` with an async factory that builds one `createHubServer` for the connection, using the dev caller and that caller's visible providers. In stdio mode the logger writes to stderr.

**Tech Stack:** `@modelcontextprotocol/server` 2.4.0 (`serveStdio` from `@modelcontextprotocol/server/stdio`, `InMemoryTransport` for unit tests), `@modelcontextprotocol/client` 2.4.0 (`StdioClientTransport`, e2e test only), pino, Vitest. No new dependency.

**Spec:** `docs/superpowers/plans/2026-11-24-phase-3-github-read-tools.md` task 9 ("Same registry over stdio for local use"). Builds on `2026-11-29-phase-3-task-7-mcp-http-endpoint.md` (dev auth, env) and `2026-11-29-phase-3-task-8-per-tenant-tool-visibility.md` (providers lookup). Pattern reference: `spikes/sdk-server/src/stdio.ts`, `spikes/sdk-server/test/contract.e2e.test.ts`.

Branch: `3-phase-3-task-9-stdio-transport` (made with `git checkout -b`, so the PR is not linked to #3). The PR says "Part of #3". No commits or pushes by Claude; each task ends with a suggested commit message.

## SDK check (done while writing this plan)

- `serveStdio(factory, { legacy, transport?, onerror?, maxSubscriptions? })` returns `{ close(): Promise<void> }`. `legacy: "reject"` answers a 2025-era `initialize` with the unsupported-version error and keeps the pipe open for a modern opening.
- The factory may be async. `serveStdio` calls it **once per connection** (plus once for a discarded `server/discover` probe) and pins that instance for the connection's lifetime. `ctx.authInfo` is never set on stdio.
- `StdioServerTransport` closes when stdin reaches EOF. In-flight requests are then aborted.
- `InMemoryTransport.createLinkedPair()` is exported by both SDK packages, so `serveStdio` can be unit-tested in-process through its `transport` option.

## Decisions (the reviewer can overturn any of them)

1. **One entry, a flag:** `src/index.ts --stdio` serves stdio and does not start Fastify or open a port. Without the flag, nothing changes. A `stdio` package script runs `tsx src/index.ts --stdio`.
2. **Caller = dev auth, or refuse:** stdio carries no token, so the caller is `env.DEV_AUTH`. Without it, stdio mode prints `--stdio needs DEV_AUTH_ORG_ID and DEV_AUTH_USER_ID (values are never printed)` to stderr and exits 1. env.ts already allows dev auth only with an explicit `NODE_ENV=development|test`, so stdio is local-only for the same reason. Real stdio auth is out of scope (issue #4).
3. **Visibility is fixed per connection:** the factory runs `providersFor(caller)` once, and the SDK keeps that server. Connecting a provider shows its tools after the client restarts the process. `subscriptions/listen` is still answered by the SDK, but nothing in this process publishes on it, so no change notice ever arrives on stdio. This is recorded, not worked around: the install flow (task 10) runs in the HTTP process.
4. **stdout is protocol only:** in stdio mode the logger's destination is `pino.destination(2)` (stderr), still wrapped by `scrubbedDestination`. Nothing in the stdio path uses `console.log`. Clients must launch the server so that the package manager prints nothing on stdout: `pnpm --silent --filter @hub/server stdio` or, from `apps/server`, `node --import tsx src/index.ts --stdio` (tsx is a dependency of that package only). Plain `pnpm --filter …` prints a banner to stdout and breaks the handshake.
5. **Shared wiring:** `src/deps.ts` builds `definitions`, `contextFor`, `providersFor` and `limiter` from `env` and `prisma` once, for both modes, so HTTP and stdio cannot drift apart (same rate limit, same reachable set).
6. **Shutdown:** stdin `end`, `SIGINT` or `SIGTERM` → `handle.close()`, then `prisma.$disconnect()`, then exit 0. Runs once even if several triggers fire.
7. **Errors:** `onerror` logs at error level as `mcp_transport`, the same as HTTP. A failing `providersFor` fails the connection's opening and is logged scrubbed.

## Global Constraints

- Spec 2026-07-28 only (`legacy: "reject"`); test clients pin `versionNegotiation: { mode: { pin: "2026-07-28" } }`.
- The org comes only from `env.DEV_AUTH`, never from anything the client sends.
- Every DB access goes through `forOrg`. `packages/mcp` does not change.
- Every new or edited file starts with a two-line plain-words purpose comment. Relative imports end in `.js`, and type-only imports use `import type`.
- Tests never call GitHub or Postgres. The e2e test runs without a GitHub App, so nothing reaches the (unreachable) `DATABASE_URL`.
- Don't read `.env*`.

## Review Focus

1. **Anything on stdout but JSON-RPC** (a log line, a banner) breaks the client. The e2e test fails on any non-protocol stdout line and expects the startup log on stderr. (Task 2)
2. **Stdio without dev auth** must not start: exit 1, the variable named, no value printed, and stdout empty. (Task 2)
3. **Client closes stdin:** the process exits promptly with code 0 and doesn't hang on Prisma. (Task 2)
4. **A 2025-era `initialize`** is refused with the unsupported-version error, not served. (Task 1)
5. **Provider lookup fails at connect:** the opening fails, and one error-level `mcp_transport` log appears with no `ghs_` value. (Task 1)

---

### Task 1: `serveHubStdio`

**Files:**

- Create: `apps/server/src/mcp/stdio.ts`
- Test: `apps/server/test/mcp-stdio.test.ts`

**Interfaces:**

- Consumes: `checkDefinitions`, `createHubServer`, `HubDefinitions`, `LogError`, `ToolContext` from `@hub/mcp`; `RateLimiter` from `@hub/core`; `Caller` from `./auth.js`.
- Produces:

```ts
export interface StdioDeps {
  definitions: HubDefinitions<ToolContext>;
  /** The fixed caller for this process (env.DEV_AUTH). */
  caller: Caller;
  contextFor: (caller: Caller) => ToolContext;
  providersFor: (caller: Caller) => Promise<ReadonlySet<string>>;
  limiter: RateLimiter;
  logError: LogError;
  /** Tests pass one end of InMemoryTransport.createLinkedPair(); default is the process's stdio. */
  transport?: Transport;
}
export function serveHubStdio(deps: StdioDeps): StdioServerHandle;
```

- [ ] **Step 1: Write failing tests** in `mcp-stdio.test.ts`. Each test connects a pinned SDK `Client` to the other end of a linked `InMemoryTransport` pair and closes the handle in `afterEach`.
  - `providersFor` resolving `{"github"}`: `listTools()` names are `["github_get_commit", "github_list_pull_requests", "github_list_repos", "hub_whoami"]`.
  - `providersFor` resolving `{}`: names are `["hub_whoami"]`, and `listResourceTemplates()` is `[]`.
  - `hub_whoami` returns `structuredContent` equal to the `caller` passed in deps.
  - `providersFor` is called with exactly that `caller`, and called once for a connection that makes two `listTools()` calls (the instance is pinned).
  - A raw 2025-era `initialize` request written to the transport gets a JSON-RPC error response (assert on `error.code` and that `result` is absent).
  - `providersFor` rejecting with `Error("db down ghs_" + "q".repeat(36))`: `client.connect` (or the first request) rejects, and `logError` was called with `{ tool: "mcp_transport" }`.
- [ ] **Step 2: Run** `pnpm --filter @hub/server test -- mcp-stdio` → FAIL (module missing).
- [ ] **Step 3: Implement** `serveHubStdio`: `serveStdio(async () => createHubServer({ definitions, context: contextFor(caller), logError, rateLimit: { limiter, scope: caller.orgId }, providers: await providersFor(caller) }), { legacy: "reject", onerror: (e) => logError(e, { tool: "mcp_transport" }), ...(transport && { transport }) })`.
- [ ] **Step 4: Run** `pnpm --filter @hub/server typecheck && pnpm --filter @hub/server test` → PASS.
- [ ] **Step 5: Commit** `feat(server): serve the hub registry over stdio`

### Task 2: Shared deps, the `--stdio` entry and the e2e test

**Files:**

- Create: `apps/server/src/deps.ts`
- Modify: `apps/server/src/index.ts`, `apps/server/package.json` (script `"stdio": "tsx src/index.ts --stdio"`)
- Test: `apps/server/test/stdio.e2e.test.ts`
- Docs: `docs/threat-model.md` (row 5: on stdio the caller is `DEV_AUTH` only; row 12: stdio opens no port, so DNS rebinding does not apply), and a short "Run over stdio" section in the root `README.md` with the launch command from decision 4.

**Interfaces:**

- Consumes: `serveHubStdio` (Task 1), `createContextFactory`, `createProvidersLookup`, `createLogger`, `loadEnv`.
- Produces:

```ts
// deps.ts
export interface HubDeps {
  definitions: HubDefinitions<ToolContext>;
  contextFor: (caller: Caller) => ToolContext;
  providersFor: (caller: Caller) => Promise<ReadonlySet<ProviderName>>;
  limiter: RateLimiter;
}
export function buildHubDeps(env: Env, prisma: PrismaClient): HubDeps;
```

`index.ts` keeps the env check, then `const stdio = process.argv.includes("--stdio")`. The logger is `createLogger({ level }, stdio ? pino.destination(2) : undefined)`. Stdio mode logs `"hub ready on stdio"` at info, then calls `serveHubStdio({ ...deps, caller: env.DEV_AUTH, logError })` and sets up the shutdown from decision 6. HTTP mode is unchanged apart from using `buildHubDeps`.

- [ ] **Step 1: Write failing e2e tests** in `stdio.e2e.test.ts`. Spawn `process.execPath --import tsx <apps/server/src/index.ts> --stdio` through `StdioClientTransport` with `stderr: "pipe"`, using this environment: `NODE_ENV=test`, `DATABASE_URL=postgresql://hub:x@127.0.0.1:9/hub`, `HUB_MASTER_KEY` = 32 random bytes in base64, two fixed UUIDs for `DEV_AUTH_*`, `LOG_LEVEL=info`, `PATH` passed through, and no `GITHUB_APP_*`.
  - `listTools()` names are `["hub_whoami"]`. `hub_whoami`'s `structuredContent` is `{ orgId, userId }` from the env.
  - `client.onerror` is never called (a non-JSON stdout line would trigger it), and stderr contains `"hub ready on stdio"`.
  - stderr never contains the `HUB_MASTER_KEY` value.
  - `client.close()` → the child exits with code 0 within 5 s.
  - Separate spawn without `DEV_AUTH_*` (raw `child_process.spawn`) → exit code 1, stderr contains `DEV_AUTH_ORG_ID`, and stdout is empty.
- [ ] **Step 2: Run** `pnpm --filter @hub/server test -- stdio.e2e` → FAIL.
- [ ] **Step 3: Implement** `buildHubDeps` (moving the wiring out of `index.ts` as-is), the stdio branch in `index.ts`, the package script and the docs rows.
- [ ] **Step 4: Run** `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check` → all PASS. The existing HTTP tests are untouched and still pass.
- [ ] **Step 5: Commit** `feat(server): --stdio mode for local clients`

## Open items for the reviewer

- No change notices on stdio (decision 3). If local clients need live updates, a later task could rebuild the pinned server or poll. It isn't needed for Gate B.
- Manual check for task 12: point a local client (MCP Inspector over stdio, or Claude Code's `mcp add`) at `pnpm --silent --filter @hub/server stdio` with a dev org that has GitHub connected, and call `github_list_repos`.

<!-- Implementation plan for Phase 3 task 7 (issue #3): serve the hub's tools at a stateless /mcp endpoint over Streamable HTTP.
     Written before coding, as CLAUDE.md rule 17 requires; it also wires the #27 registry follow-ups into the real server. -->

# Phase 3 task 7: stateless `/mcp` over Streamable HTTP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `apps/server` serves the task 6 tools and resource at `POST /mcp` (spec 2026-07-28 only), with a fresh `McpServer` per request, the caller's org from a dev auth stub, Host/Origin checks, a body limit and the per-tool rate limit from #27.

**Architecture:** All MCP traffic lives in one Hono app built by `createMcpHonoApp` (Host/Origin validation and JSON body parsing, ADR 0001). An auth middleware on that app resolves the caller, and the route hands the request to one `createMcpHandler(factory, { legacy: "reject" })`. The factory reads the caller from `authInfo.extra` and calls `createHubServer` with the definitions checked once at startup. Fastify keeps `/health` and the trace-id hook, and forwards `/mcp` untouched to the Hono app with `reply.hijack()` + `getRequestListener` from `@hono/node-server`.

**Tech Stack:** Fastify 5, `hono` 4.13.17, `@hono/node-server` 2.1.6, `@modelcontextprotocol/server` 2.4.0, `@modelcontextprotocol/hono` 2.0.2, zod `zod/v4`, Vitest 5.1.0, `@modelcontextprotocol/client` 2.4.0 (tests only).

**Spec:** `docs/superpowers/plans/2026-11-24-phase-3-github-read-tools.md` (task 7, decisions 1–2, review focus 1, 2, 8, 9), issue #3. Uses `checkDefinitions` / `createHubServer` / `createRateLimiter` from `docs/superpowers/plans/2026-11-29-registry-follow-ups.md` (#27).

Branch: `3-phase-3-task-7-stateless-mcp-endpoint`. The PR says "Part of #3". No commits or pushes by Claude; each task ends with a suggested commit message.

## Decisions (new in this plan; the reviewer can overturn any of them)

1. **The whole MCP surface is Hono.** Host/Origin checks, the body limit, auth and the handler all run inside the Hono app; Fastify only forwards. Fastify must not parse the `/mcp` body (the SDK skips its own body limit for a `parsedBody`, so the limit must sit in `createMcpHonoApp`).
2. **Header mismatch is the SDK's job.** `createMcpHandler` already rejects `Mcp-Method` / `Mcp-Name` that disagree with the body with `-32020` before any server instance is built. We test it; we don't rebuild it.
3. **Auth:** `McpAuthenticator { authenticate(request: Request): Promise<Caller | null> }`. The dev stub returns `env.DEV_AUTH` for every request (env already refuses it outside `development`/`test`). With no authenticator, `/mcp` answers `401` with a fixed JSON body and no server instance is built. #4 replaces the stub with the token verifier.
4. **Caller to factory:** `authInfo = { token: "", clientId: "dev", scopes: [], extra: { orgId, userId } }`. The factory reads only `extra.orgId` / `extra.userId`; a request without them throws (fails closed).
5. **Allowed hosts:** new env `MCP_ALLOWED_HOSTS` (comma-separated hostnames, default `localhost,127.0.0.1,[::1]`), passed as both `allowedHosts` and `allowedOrigins`. The server keeps binding `0.0.0.0`, so the list is what protects it.
6. **Limits:** body `MCP_MAX_BODY_BYTES = 1_048_576` (1 MiB; this is the `repo`/`sha` length cap #27 relies on). Rate limit `limit: 60, windowMs: 60_000` per tool per org, one in-memory limiter per process.
7. **GitHub not configured** (`env.GITHUB_APP` unset): only `hub_whoami` is served. The `github_commit` resource (`github://{owner}/{repo}/commits/{sha}`) is left out too, on purpose: without the App every read would fail with `not_connected`, just like the hidden GitHub tools, so listing it would only advertise something that can't work. `ctx.github` is a stub whose every method throws `GithubReadError("not_connected", HINTS.not_connected)`. Per-tenant visibility is task 8. _(Replaced by task 8: the server now checks one full definition set and hides GitHub per request; see `2026-11-29-phase-3-task-8-per-tenant-tool-visibility.md`.)_
8. **One Prisma client** per process (`createPrisma(env.DATABASE_URL)`), closed in Fastify's `onClose`. Each request gets `forOrg(prisma, caller.orgId, { master })`.

## Global Constraints

- Spec 2026-07-28 only: `legacy: "reject"`. Every test client pins `versionNegotiation: { mode: { pin: "2026-07-28" } }`.
- The org and user come only from the authenticator, never from tool arguments, the body, the query string or other headers.
- All DB access through `forOrg`; provider calls only through `@hub/integrations`; `apps/server` holds wiring only, no business rules.
- Provider tokens and the PEM never reach logs, tool output or error bodies. Unknown errors are logged via `logError` (trace id attached by the logger) and hidden behind `INTERNAL_ERROR_TEXT`.
- New workspace deps for `@hub/server`: `@hub/mcp`, `@hub/integrations` (`workspace:*`); dev dep `@modelcontextprotocol/client` `2.4.0` (exact). No new third-party runtime dependency.
- Every new or edited file starts with a two-line plain-words purpose comment. Relative imports end in `.js`; type-only imports use `import type`.
- Tests never call GitHub or a real Postgres: the HTTP tests inject a `contextFor` that returns a fake `GithubReadService`.
- Do not read `.env*`. Manual steps that need `DATABASE_URL` are run by the user with `! <command>`.

## Review Focus

1. **Spoofed Host (DNS rebinding):** `Host: evil.example` → `403`, nothing reaches auth or the handler. Test in Task 3.
2. **Org from arguments:** `hub_whoami` with `{ "orgId": "other" }` is rejected by the strict input schema, and a normal call returns the authenticator's org. Test in Task 3.
3. **No auth configured (production without #4):** `/mcp` → `401`, factory never called. Test in Task 3.
4. **Oversized body:** a 2 MiB JSON body → `413` before parsing. Test in Task 3.
5. **Unknown error leaks:** a fake service throwing `new Error("ghs_secret...")` → model sees `INTERNAL_ERROR_TEXT`, the log line has the request's `trace_id` and no `ghs_` value. Test in Task 3.

---

### Task 1: Env, auth stub and per-request context

**Files:**

- Modify: `apps/server/src/env.ts` (add `MCP_ALLOWED_HOSTS`), `apps/server/test/env.test.ts`
- Create: `apps/server/src/mcp/auth.ts`, `apps/server/src/mcp/context.ts`
- Test: `apps/server/test/mcp-context.test.ts`
- Modify: `apps/server/package.json` (workspace deps + client dev dep; `pnpm install` updates the lockfile)

**Interfaces:**

- Produces:
  - `Env.MCP_ALLOWED_HOSTS: string[]`
  - `interface Caller { orgId: string; userId: string }`
  - `interface McpAuthenticator { authenticate(request: Request): Promise<Caller | null> }`
  - `createDevAuthenticator(caller: Caller): McpAuthenticator`
  - `createContextFactory(deps: { prisma: PrismaClient; master: MasterKey; github: GithubClient | undefined }): (caller: Caller) => ToolContext`
  - `unconfiguredGithub: GithubReadService` (every method rejects with `GithubReadError` kind `not_connected`)

- [ ] **Step 1: Write failing tests**
  - `env.test.ts`: `MCP_ALLOWED_HOSTS` unset → `["localhost", "127.0.0.1", "[::1]"]`; `"hub.example.com, localhost"` → `["hub.example.com", "localhost"]` (trimmed); `""` or `","` → `EnvError` naming `MCP_ALLOWED_HOSTS`.
  - `mcp-context.test.ts`: `createDevAuthenticator(c).authenticate(new Request("http://x/mcp"))` resolves to `c`; each `unconfiguredGithub` method rejects with `GithubReadError` whose `kind` is `"not_connected"`; `createContextFactory({ prisma: {} as PrismaClient, master, github: undefined })(caller)` has `.github === unconfiguredGithub` and `.auth` equal to the caller (the unconfigured path never touches Prisma).
- [ ] **Step 2: Run** `pnpm --filter @hub/server test` → the new tests FAIL.
- [ ] **Step 3: Implement.** `createContextFactory` with a client builds `createGithubReadService({ ...forOrg(prisma, caller.orgId, { master }), github })`; without one it uses `unconfiguredGithub`. Add deps to `package.json`, run `pnpm install`.
- [ ] **Step 4: Run** `pnpm --filter @hub/server typecheck && pnpm --filter @hub/server test` → PASS.
- [ ] **Step 5: Commit** `feat(server): MCP auth stub, allowed hosts and per-org tool context`

### Task 2: The `/mcp` Hono app

**Files:**

- Create: `apps/server/src/mcp/http.ts`

**Interfaces:**

- Consumes: Task 1 types; `checkDefinitions`, `createHubServer`, `HubDefinitions`, `ToolContext`, `LogError` from `@hub/mcp`; `RateLimiter` from `@hub/core`.
- Produces:
  - `MCP_MAX_BODY_BYTES = 1_048_576`
  - `interface McpAppDeps { definitions: HubDefinitions<ToolContext>; authenticator: McpAuthenticator | undefined; contextFor: (caller: Caller) => ToolContext; limiter: RateLimiter; allowedHosts: string[]; logError: LogError }`
  - `createMcpApp(deps: McpAppDeps): { app: Hono; close: () => Promise<void> }`

- [ ] **Step 1: Implement `createMcpApp`** in this order:
  1. `createMcpHonoApp({ host: "0.0.0.0", allowedHosts, allowedOrigins: allowedHosts, maxRequestBodySize: MCP_MAX_BODY_BYTES })`.
  2. Middleware on `/mcp`: no authenticator or `null` caller → `401` `{ "error": "unauthenticated" }`; otherwise `c.set("caller", caller)`.
  3. `handler = createMcpHandler(factory, { legacy: "reject", onerror: (e) => logError(e, { tool: "mcp_transport" }) })`, where `factory({ authInfo })` reads `extra.orgId`/`extra.userId` (throws if missing) and returns `createHubServer({ definitions, context: contextFor(caller), logError, rateLimit: { limiter, scope: caller.orgId } })`.
  4. `app.all("/mcp", (c) => handler.fetch(c.req.raw, { parsedBody: c.get("parsedBody"), authInfo }))`.
  5. `close` calls `handler.close()`.
- [ ] **Step 2: Run** `pnpm --filter @hub/server typecheck` → PASS. (Behaviour is tested over real HTTP in Task 3.)
- [ ] **Step 3: Commit** with Task 3 (one deliverable).

### Task 3: Fastify wiring and HTTP tests

**Files:**

- Create: `apps/server/src/app.ts`, `apps/server/test/mcp-http.test.ts`
- Modify: `apps/server/src/index.ts` (becomes: load env → build deps → `buildApp` → listen)
- Modify: `docs/threat-model.md` (row 12 DNS rebinding: implemented, points at the test; row 11: numbers `60 / 60 s`)

**Interfaces:**

- Consumes: Task 2 `createMcpApp`, `McpAppDeps`.
- Produces: `buildApp(deps: { logger: Logger; mcp: McpAppDeps; onClose?: () => Promise<void> }): FastifyInstance`

- [ ] **Step 1: Write failing tests** in `mcp-http.test.ts`. Each test: `buildApp` with a fake `contextFor` (`fakeGithub`-style service), `listen({ port: 0, host: "127.0.0.1" })`, SDK `Client` + `StreamableHTTPClientTransport` pinned to `2026-07-28`; raw requests with `node:http` (lets the test set `Host`).
  - `tools/list` returns `["github_get_commit", "github_list_pull_requests", "github_list_repos", "hub_whoami"]`.
  - `hub_whoami` returns the dev caller's `orgId`; with `{ orgId: "other" }` it is an input error and the org is unchanged.
  - `github_get_commit` on the fake returns `structuredContent` that parses with `commitOutputSchema`.
  - Two calls with `limiter = createRateLimiter({ limit: 1, windowMs: 60_000 })` → second is `isError` with `rateLimitedText(60)`.
  - `authenticator: undefined` → `401`, `{ "error": "unauthenticated" }`, `contextFor` never called.
  - `Host: evil.example` → `403`; `Origin: https://evil.example` → `403`.
  - A `tools/call` POST whose `Mcp-Name` header says `hub_whoami` but body names `github_list_repos` → JSON-RPC `error.code === -32020`, `contextFor` never called.
  - A legacy `initialize` (no envelope) → error whose message names `2026-07-28`.
  - A 2 MiB JSON body → `413`.
  - A service throwing `new Error("ghs_" + "x".repeat(36))` → text `INTERNAL_ERROR_TEXT`; captured log line has a `trace_id` equal to the request id and no `ghs_`.
  - `GET /health` → `200 { status: "ok" }`.
- [ ] **Step 2: Run** `pnpm --filter @hub/server test` → FAIL (`buildApp` missing).
- [ ] **Step 3: Implement `buildApp`.** Keep the `genReqId` and trace hook from `index.ts`. Register `/mcp` in an encapsulated plugin that calls `removeAllContentTypeParsers()` and adds a `*` parser that leaves the body unread; the handler does `reply.hijack()` then `getRequestListener(mcp.app.fetch)(request.raw, reply.raw)`. `onClose` closes the MCP handler, then `deps.onClose`.
- [ ] **Step 4: Rewrite `index.ts`**: `checkDefinitions` once (all `hubTools`/`hubResources` when `env.GITHUB_APP` is set, else `hubTools.filter((t) => t.name.startsWith("hub_"))` and no resources); `createInstallationTokenProvider` + `createGithubClient` only when configured; `createRateLimiter({ limit: 60, windowMs: 60_000 })`; `logError = (err, d) => logger.error({ err, tool: d.tool }, "mcp handler error")`; `onClose` disconnects Prisma.
- [ ] **Step 5: Run** `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check` → all PASS.
- [ ] **Step 6: Manual check (user runs, needs DB):** `! pnpm --filter @hub/server dev` with `NODE_ENV=development` and `DEV_AUTH_*` set, then Inspector `--protocol-era modern` at `http://localhost:4000/mcp`: lists the tools and `hub_whoami` returns the dev org.
- [ ] **Step 7: Commit** `feat(server): stateless /mcp over Streamable HTTP`

## Verification

`pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`, plus the Inspector check in Task 3 step 6.

## Not in this task

Per-tenant tool visibility and `toolsListChanged` (task 8), `--stdio` (task 9), the install callback (task 10), the `tools/list` snapshot and ADRs 0004/0005 (task 11), real OAuth (#4), audit entries for read calls (later phase).

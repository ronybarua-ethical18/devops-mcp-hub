<!-- Implementation plan for roadmap issue #5 (Phase 5: Vercel adapter, deployments and redacted build logs).
     Written before coding, as CLAUDE.md rule 17 requires; it argues from issue #5 and the v2 blueprint. -->

# Phase 5: Vercel adapter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An org connects Vercel with an encrypted access token. Through MCP it can then list its connected projects and their deployments, and read a short build log with secrets removed. The full log is a resource, and cancelling in the client stops the fetch from Vercel.

**Architecture:** This follows the GitHub path from Phase 3:

- `packages/integrations/vercel` makes the HTTP calls, takes an `AbortSignal` and reports each page it fetches.
- `packages/core/vercel` resolves the allowlist and reveals the token (audited), then redacts, windows and splits out untrusted text.
- `packages/mcp` holds thin tools and resources.

The registry gains a per-call `CallContext` (`signal`, `progress`) taken from the SDK's `ServerContext`. Secret redaction is a pure module in `packages/core/redact`.

**Tech Stack:** TypeScript (strict, ESM), Fastify, `@modelcontextprotocol/server` 2.4.0, zod 4.6.7, Prisma 7.10.1, msw 3.0.4, Vitest.

**Spec:** issue #5. Blueprint v2 (`docs/reference/blueprint-v2.pdf`): _MVP scope_ (Vercel row: "List projects and deployments; bounded build logs"), _MCP surface design_ (resource templates; progress and cancellation: "Cancel in the client stops the provider fetch"; `subscriptions/listen`: "Connecting Vercel makes its tools appear without a restart"), _Provider choices_ (encrypted access token, OAuth is stretch), threat-model row 8.

**Branch:** `5-phase-5-vercel-adapter-deployments-and-redacted-build-logs`. One PR, `Closes #5`. Claude does not commit or push: each commit point gives a suggested message for the user.

## Decisions (confirm before Task 2)

1. **`vercel_list_projects` is added** (DB only, no Vercel call), like `github_list_repos`. The blueprint's MVP row says "List projects and deployments", and the model has no other way to learn a project id.
2. **Connect flow = dev-only `POST /vercel/connect`** behind the dev authenticator, like the GitHub install routes (threat-model rows 5 and 12). The dashboard in Phase 7 (#7) replaces it. The hub checks the token by reading each named project before it stores anything.
3. **Allowlist = `ProjectConnection` rows.** `externalRef` is the Vercel project id (`prj_…`), the hub `Project.name` is the Vercel project name, and `Integration.externalAccountId` is the Vercel team id (`team_…`), or null for a personal account.
4. **Build logs are never stored** in Phase 5. "Redact before storing or returning" means only "before returning". Every path that returns a log line (tool, resource, error text) goes through the redactor.
5. **One shared base error, `HubReadError`, in core.** `GithubReadError` and the new `VercelReadError` extend it, so `packages/mcp/src/errors.ts` maps both without a second branch per provider.

## Global Constraints

- MCP spec 2026-07-28 only; SDK `@modelcontextprotocol/server` exactly 2.4.0 (ADR 0001). No new runtime dependency.
- Vercel API base `https://api.vercel.com`. Every call sends `Authorization: Bearer <token>`, plus `teamId=<team>` when the integration has one. The User-Agent is `devops-mcp-hub`. The timeout is 10 000 ms per HTTP request.
- Tool names: `vercel_list_projects`, `vercel_list_deployments`, `vercel_get_build_log`. Resource names and templates: `vercel_deployment` → `vercel://deployments/{id}`, and `vercel_build_log` → `vercel://deployments/{id}/build-log`.
- Page size 1 to 50, default 20; anything else is `invalid_input`, never clamped.
- Build-log tool: the last **200** lines, plus an error window of **10 lines before and 40 after** the first error line (at most 51 lines). The window is `null` when that line is already in the last 200. Each line is cut to **500** characters.
- Build-log resource: at most **5 000** lines of **1 000** characters each, with `truncated: true` past that. The adapter stops paging at 5 000 lines.
- Every provider-written string (log lines, commit message, branch, project name from Vercel, creator, error message) goes under `untrusted_content`. `summarize` never quotes these.
- The token is revealed through `credentials.reveal` (audit event `credential.reveal`) once per tool call or resource read. It is never logged, put in an error or returned.
- A deployment whose `projectId` is not on the org's allowlist answers `not_found`, the same as a missing one, so its existence never leaks.
- Every new or edited file starts with a two-line plain-words purpose comment (not JSON, generated files or applied migrations).
- Before each commit point: `pnpm typecheck && pnpm test`, `pnpm lint`, `pnpm format:check`.

## Review Focus

1. **A build log that prints env vars** (`DATABASE_URL=postgres://u:p@h/db`, `API_KEY=sk_live_…`, `NEXT_PUBLIC_X=…` with a random 40-char value): every secret value is redacted, in the tool output, the resource and the `redactions` count. Pinned in Tasks 2 and 5.
2. **False positives that would make the log useless:** commit SHAs, UUIDs, `dpl_`/`prj_`/`team_` ids, file paths, webpack chunk hashes, semver strings and npm integrity lines stay readable. Pinned in Task 2.
3. **The client cancels mid-fetch:** no further page is requested from Vercel, the in-flight `fetch` is aborted, and no audit or log line contains the token. Pinned in Tasks 3 and 7.
4. **A deployment id from another team or an unconnected project** (`vercel_get_build_log` with a real `dpl_` the token can see but the org didn't connect): `not_found` with the hint, never the log. Pinned in Task 5.
5. **A huge log** (100 000 lines, or a single line of 2 MB): the adapter stops at 5 000 lines, each line is capped, and the tool output stays bounded. Pinned in Tasks 3 and 5.

---

## Commit 1: checks, redaction and adapter

### Task 1: API, SDK and cancellation checks (Claude + user; blocking)

**Files:**

- Create: `docs/adr/0008-vercel-adapter-and-log-redaction.md` (draft: Context, Checks; finished in Task 8)
- Create: `apps/server/test/cancel-spike.test.ts` (deleted again at the end of this task if the answer is "no")

No code depends on unverified Vercel or SDK behaviour. If a check fails, stop and bring the result to the user.

- [ ] **Step 1 (Claude): Vercel REST shapes from the official docs.** Record in the ADR the endpoint, query parameters and the response fields used for each of these:
  - `GET /v9/projects/{idOrName}` → `id`, `name`, `accountId`.
  - `GET /v6/deployments` → `deployments[]` with `uid`, `name`, `projectId`, `state` or `readyState`, `target`, `created`, `ready`, `url`, `meta.githubCommitSha`, `meta.githubCommitMessage`, `meta.githubCommitRef`, `creator.username`, `pagination.next`.
  - `GET /v13/deployments/{id}` → the same fields plus `errorMessage`.
  - `GET /v3/deployments/{id}/events` → `type`, `created`, `payload.text`, and how `limit` and `since`/`until` page.
- [ ] **Step 2 (user, optional but recommended):** with a real token, run `curl -s -H "Authorization: Bearer $VERCEL_TOKEN" "https://api.vercel.com/v3/deployments/<dpl>/events?limit=5"` and paste the output with values masked. This confirms the events shape (Claude never reads the token).
- [ ] **Step 3 (Claude): progress token and abort signal in SDK 2.4.0.** Write `cancel-spike.test.ts`. Through the hub's real `/mcp` route (dev auth), register a test tool that waits on `ctx.mcpReq.signal`, and record:
  - (a) where a request's `progressToken` arrives (`ctx.mcpReq._meta?.progressToken` or `ctx.mcpReq.envelope`);
  - (b) whether `notifications/cancelled` on a separate POST aborts the signal under stateless serving (ADR 0004);
  - (c) whether the client closing the response stream aborts it;
  - (d) the same for `--stdio`.

  Expected: at least one of (b) or (c) works over HTTP, and (d) works. Record which one in the ADR; Task 7's done-when test uses it. If neither works over HTTP, stop: the "cancel stops the fetch" goal needs a design change (an org-bus relay keyed by request id), and the user decides.

- [ ] **Step 4:** Write the ADR draft from steps 1 to 3, with no secret values.

### Task 2: Secret redactor in core

**Files:**

- Create: `packages/core/src/redact/patterns.ts`, `packages/core/src/redact/entropy.ts`, `packages/core/src/redact/index.ts`
- Modify: `packages/core/src/index.ts` (export `redactSecrets`, `type Redaction`)
- Test: `packages/core/test/redact.test.ts`

**Interfaces:**

- Produces:
  ```ts
  export interface Redaction {
    text: string;
    count: number;
  }
  /** Replaces every secret in `text` with [REDACTED:<kind>]. Pure, synchronous, line-safe. */
  export function redactSecrets(text: string): Redaction;
  ```

**Rules, in this order** (each match becomes `[REDACTED:<kind>]`; known formats run before entropy):

1. **Known formats:**
   - GitHub (`gh[pousr]_…`, `github_pat_…`) → `github_token`
   - Sentry (`sntry[su]_…`) → `sentry_token`
   - AWS access key `AKIA[0-9A-Z]{16}` → `aws_key`
   - Stripe `(sk|rk)_(live|test)_[A-Za-z0-9]{16,}` → `stripe_key`
   - Slack `xox[abposr]-[A-Za-z0-9-]{10,}` → `slack_token`
   - Anthropic or OpenAI `sk-(ant-)?[A-Za-z0-9_-]{20,}` → `api_key`
   - JWT `eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+` → `jwt`
   - PEM private key block → `private_key`
   - `Bearer <16+ chars>` → `bearer`
   - URL credentials `scheme://user:pass@` (only the password is replaced) → `url_password`
2. **Secret-named assignments:** in `NAME=value`, `NAME: value` or `"NAME": "value"`, when NAME matches `/(SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|PRIVATE|CREDENTIAL|DATABASE_URL|_DSN)/i`, the whole value (up to whitespace, a quote or the end of the line) becomes `secret_value`.
3. **High entropy:** a run of `[A-Za-z0-9+_=-]` (no `/` or `.`) that is at least 24 characters long, contains both letters and digits, and has Shannon entropy ≥ 4.0 bits per character becomes `high_entropy`. These runs are kept:
   - hex strings of 7 to 40 characters (SHAs);
   - UUIDs;
   - strings starting `dpl_`, `prj_`, `team_`, `sha512-`, `sha256-` or `sha1-`.

- [ ] **Step 1: Write the failing tests:**
  - `redacts each known format`: one case per kind; the assertion is `text` contains `[REDACTED:<kind>]` and not the secret.
  - `redacts secret-named env assignments`: `DATABASE_URL=postgres://a:b@h/d`, `STRIPE_SECRET_KEY=abc`, and `"apiKey": "x1y2"` → each value is gone and `count` is 3.
  - `redacts a random 40-char value under a harmless name`: `NEXT_PUBLIC_ID=` + a 40-char base62 string → `high_entropy`.
  - `keeps lookalikes` (Review Focus 2): a 40-char SHA, a UUID, `dpl_7Hq2abcDEF123456789xyzABC`, `/vercel/path0/node_modules/next/dist/server.js`, `static/chunks/main-3f2a9b1c7d8e.js`, `npm WARN deprecated foo@1.2.3`, and `sha512-…` integrity are unchanged, with `count` 0.
  - `is idempotent`: `redactSecrets(redactSecrets(x).text).count === 0`.
  - `handles a 2 MB line in under 200 ms`: a linear-time guard against catastrophic regex backtracking.
- [ ] **Step 2:** `pnpm --filter @hub/core test -- redact` → FAIL (module missing).
- [ ] **Step 3:** Implement the three files. `entropy.ts` exports `shannonEntropy(s: string): number`.
- [ ] **Step 4:** Run again → PASS.

### Task 3: Vercel adapter in integrations

**Files:**

- Create: `packages/integrations/src/vercel/{errors,http,schemas,client,index}.ts`
- Modify: `packages/integrations/src/index.ts` (`export * from "./vercel/index.js"`)
- Test: `packages/integrations/test/vercel/{msw,fixtures}.ts`, `packages/integrations/test/vercel/client.test.ts`

**Interfaces:**

- Produces:
  ```ts
  export type VercelErrorKind =
    | "invalid_input"
    | "unauthorized"
    | "forbidden"
    | "not_found"
    | "rate_limited"
    | "timeout"
    | "cancelled"
    | "upstream";
  export class VercelError extends Error {
    kind;
    status;
    retryAfterSeconds;
  }
  export interface VercelAuth {
    token: string;
    teamId: string | null;
  }
  export interface VercelProject {
    id: string;
    name: string;
  }
  export interface VercelDeployment {
    id: string;
    projectId: string;
    name: string;
    state: string;
    target: string | null;
    createdAt: string;
    readyAt: string | null;
    url: string | null;
    commitSha: string | null;
    commitMessage: string | null;
    commitRef: string | null;
    creator: string | null;
    errorMessage: string | null;
  }
  export interface BuildLogPage {
    lines: string[];
    done: boolean;
  }
  export interface VercelCallOptions {
    signal?: AbortSignal;
  }
  export interface VercelClient {
    getProject(auth: VercelAuth, idOrName: string, o?: VercelCallOptions): Promise<VercelProject>;
    listDeployments(
      auth: VercelAuth,
      q: {
        projectId: string;
        target?: "production" | "preview";
        state?: "BUILDING" | "ERROR" | "INITIALIZING" | "QUEUED" | "READY" | "CANCELED";
        limit: number;
        until?: number;
      },
      o?: VercelCallOptions,
    ): Promise<{ items: VercelDeployment[]; nextUntil: number | null }>;
    getDeployment(auth: VercelAuth, id: string, o?: VercelCallOptions): Promise<VercelDeployment>;
    /** Pages through build events oldest first; stops at maxLines, on `signal`, or at the end. */
    readBuildLog(
      auth: VercelAuth,
      id: string,
      o: VercelCallOptions & {
        maxLines: number;
        onPage?: (linesSoFar: number) => void;
      },
    ): Promise<{ lines: string[]; truncated: boolean }>;
  }
  export function createVercelClient(o?: { baseUrl?: string; timeoutMs?: number }): VercelClient;
  ```
- The ids are checked before any URL is built: `/^dpl_[A-Za-z0-9]{1,64}$/` for deployments and `/^prj_[A-Za-z0-9]{1,64}$/` for project ids. A project name passed to `getProject` matches `/^[a-z0-9._-]{1,100}$/` and is `encodeURIComponent`ed. Anything else is `invalid_input`.
- `send` combines `AbortSignal.timeout(timeoutMs)` and the caller's signal with `AbortSignal.any`. The caller's abort → `cancelled`; the timeout → `timeout`.
- Event text is split on `\n`. Only events of type `stdout`, `stderr` and `command` become lines.

- [ ] **Step 1: Write the failing tests** (msw, fixtures from Task 1's shapes):
  - `listDeployments sends projectId, target, state, limit, teamId and the bearer header`, and returns `nextUntil` from `pagination.next`.
  - `omits teamId for a personal account`.
  - `maps 401/403/404/429 (with retry-after)/500 to the error kinds`; the error message never contains the token or the reply body.
  - `rejects a bad deployment id with invalid_input and makes no request`.
  - `readBuildLog stops at maxLines and reports truncated` (Review Focus 5: a fixture with 12 000 lines).
  - `readBuildLog calls onPage after every page`.
  - `abort during readBuildLog stops paging` (Review Focus 3): abort inside `onPage` after page 1 → rejects with kind `cancelled`, the msw request counter is 1, and the second handler never runs.
  - `abort while a fetch is in flight aborts that fetch`: the handler awaits `request.signal`'s abort event, then the test asserts it fired.
- [ ] **Step 2:** `pnpm --filter @hub/integrations test -- vercel` → FAIL.
- [ ] **Step 3:** Implement. Mirror `github/http.ts` (`send`, `errorForStatus`, `readJson`), but with `VercelError` and the combined signal.
- [ ] **Step 4:** Run again → PASS.

**Commit point 1:** `feat(core,integrations): add secret redactor and Vercel REST adapter (#5)`

---

## Commit 2: connect, service and MCP surface

### Task 4: DB support for the Vercel connection

**Files:**

- Create: `packages/db/src/repositories/vercel-connects.ts`
- Modify: `packages/db/src/repositories/credentials.ts` (add `latestFor`), `packages/db/src/repositories/connections.ts` (add `projectName` to `RepoConnection`), `packages/db/src/repositories/index.ts` (add `vercelConnects` to `OrgRepositories`), `packages/db/src/index.ts` (export the types)
- Test: `packages/db/test/vercel-connects.test.ts`, plus a new `describe.skipIf(!url)` block in `packages/db/test/db.integration.test.ts`

No schema change: the `Provider.vercel`, `Credential` and `ProjectConnection` tables already exist.

**Interfaces:**

- Produces:

  ```ts
  // CredentialsRepo
  /** Id of the newest credential of this org's integration, or null. */
  latestFor(integrationId: string): Promise<string | null>;
  // RepoConnection gains: projectName: string
  export interface VercelConnectsRepo {
    /** One transaction: integration (provider vercel, externalAccountId = teamId) active, old credentials of it
     *  deleted, the token sealed as the new one, one Project + ProjectConnection per project (externalRef = prj id),
     *  connections for projects no longer listed removed, and the audit entry `integration.connect` written last. */
    save(input: { teamId: string | null; token: string; projects: VercelProject[];
      audit: { actorId: string; traceId: string } }): Promise<{ integrationId: string; added: number; removed: number }>;
  }
  ```

  `VercelProject` is defined locally as `{ id: string; name: string }`; `@hub/db` does not import `@hub/integrations`.

- [ ] **Step 1: Write the failing tests:**
  - Integration: `save creates integration, sealed credential, projects and connections`.
  - Integration: `reconnect replaces the credential and drops removed projects`.
  - Integration: `the audit metadata has counts and project ids, never the token` (search the row JSON for the token string).
  - Integration: `another org cannot see the connection`.
  - Unit: `latestFor returns null for a foreign integration id`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement with `sealSecret` from `crypto/envelope.ts`. The AAD is `${orgId}:${credentialId}`, as in `credentials.ts`. **Step 4:** Run → PASS (the integration block runs when `DATABASE_URL` is set; ask the user before using `.env*`).

### Task 5: Core Vercel services (read and connect)

**Files:**

- Create: `packages/core/src/read-error.ts`
- Create: `packages/core/src/vercel/{errors,input,log-window,service,connect,index}.ts`
- Modify: `packages/core/src/github/errors.ts` (`GithubReadError extends HubReadError`), `packages/core/src/index.ts`
- Test: `packages/core/test/vercel-service.test.ts`, `packages/core/test/log-window.test.ts`, `packages/core/test/vercel-connect.test.ts`

**Interfaces:**

- Consumes: `VercelClient`, `VercelError` (Task 3); `redactSecrets` (Task 2); `ConnectionsRepo.findRepo/list`, `IntegrationsRepo.listActive`, `CredentialsRepo.latestFor/reveal`, `VercelConnectsRepo` (Task 4).
- Produces:
  ```ts
  export class HubReadError extends Error {
    readonly kind: string;
    readonly hint: string;
    readonly retryAfterSeconds: number | undefined;
  }
  export type VercelReadErrorKind =
    | "invalid_input"
    | "not_connected"
    | "project_not_allowed"
    | "not_found"
    | "forbidden"
    | "unauthorized"
    | "rate_limited"
    | "timeout"
    | "cancelled"
    | "upstream";
  export class VercelReadError extends HubReadError {}
  export interface CallContext {
    signal: AbortSignal;
    progress(done: number, total?: number, message?: string): void;
  }
  export interface VercelReadDeps {
    integrations: IntegrationsRepo;
    connections: ConnectionsRepo;
    credentials: CredentialsRepo;
    vercel: VercelClient;
    actor: { actorId: string; traceId: string };
  }
  export interface VercelReadService {
    listProjects(i: { limit?: number; cursor?: string }): Promise<ProjectList>;
    listDeployments(
      i: {
        project: string;
        environment?: "production" | "preview";
        state?: DeploymentState;
        limit?: number;
        cursor?: string;
      },
      call?: CallContext,
    ): Promise<DeploymentList>;
    getDeployment(i: { id: string }, call?: CallContext): Promise<DeploymentDetail>;
    getBuildLog(i: { id: string }, call?: CallContext): Promise<BuildLogExcerpt>;
    getFullBuildLog(i: { id: string }, call?: CallContext): Promise<FullBuildLog>;
  }
  export function createVercelReadService(deps: VercelReadDeps): VercelReadService;
  // log-window.ts (pure)
  export function excerpt(lines: string[]): {
    tail: string[];
    errorWindow: { start: number; lines: string[] } | null;
  };
  // connect.ts
  export function connectVercel(
    deps: { vercel: VercelClient; connects: VercelConnectsRepo },
    input: {
      token: string;
      teamId: string | null;
      projects: string[];
      actor: { actorId: string; traceId: string };
    },
  ): Promise<{ projects: number; added: number; removed: number }>;
  ```
- Output shapes (the Task 6 schemas must match exactly; use the `Assert<Exact<…>>` pattern from `get-commit.ts`):
  - `ProjectList`: `{ items: { projectId, name }[]; nextCursor }`. `name` is the hub-stored name, checked when the project was connected, so it is not untrusted.
  - `DeploymentList`: `{ project, items: { id, state, environment, createdAt, readyAt, commitSha }[]; nextCursor; untrusted_content: { deployments: { id, url, commitMessage, commitRef, creator }[] } }`.
  - `DeploymentDetail`: one item of the same split, plus `projectId`, with `untrusted_content.errorMessage`.
  - `BuildLogExcerpt`: `{ deploymentId, state, totalLines, truncated, errorWindowStart: number | null, redactions, fullLogUri; untrusted_content: { errorWindow: string[]; tail: string[] } }`.
  - `FullBuildLog`: `{ deploymentId, lineCount, truncated, redactions; untrusted_content: { lines: string[] } }`.
- The error line is the first line matching `/\b(error|failed|ERR!|exited with)\b/i`. Constant names: `TAIL_LINES = 200`, `WINDOW_BEFORE = 10`, `WINDOW_AFTER = 40`, `MAX_LINE_CHARS = 500`, `MAX_FULL_LINES = 5000`, `MAX_FULL_LINE_CHARS = 1000`.
- Order inside `getBuildLog`: check id → `getDeployment` → check `projectId` is on the allowlist (else `not_found`) → `readBuildLog` with `call.signal` and `onPage` → `call.progress` → cut lines → `redactSecrets` per line → `excerpt`. The token is revealed once per service call and only held in a local variable.
- Cursor: base64url of `{"until": <ms>}`; any other value is `invalid_input`.

- [ ] **Step 1: Write the failing tests** (fake repos and a fake `VercelClient`):
  - `excerpt`: a 300-line log with an error at line 20 → a 51-line window starting at line 10, plus the 200-line tail; the error at line 250 → `errorWindow` null; no error → null; a 5-line log → the tail has 5 lines.
  - `getBuildLog redacts before returning` (Review Focus 1): fixture lines with `DATABASE_URL=…` and a `ghp_` token → absent from the whole JSON output, and `redactions` ≥ 2.
  - `getBuildLog on a deployment of an unconnected project is not_found` (Review Focus 4), and `readBuildLog` is never called.
  - `listDeployments on a project not on the allowlist is project_not_allowed`; `not_connected` when the org has no active Vercel integration.
  - `reveals the token once per call with the actor's trace id`, and the token appears in no error message.
  - `abort maps to cancelled and stops early`: the fake client rejects with `VercelError("cancelled")` → `VercelReadError` kind `cancelled`.
  - `progress is reported per page`.
  - `bounded output for a huge log` (Review Focus 5): 100 000 one-char lines, plus one line of 2 MB → excerpt lines ≤ 251, each ≤ 500 + marker.
  - `connectVercel resolves every project before saving`: one unknown project → `not_found` and `connects.save` is never called; all known → `save` gets ids and names from Vercel, not the input.
  - `GithubReadError is still instanceof HubReadError` (the existing GitHub tests keep passing unchanged).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. Hints follow `github/errors.ts` (fixed text that names the next tool to call, e.g. "Call vercel_list_projects…"). **Step 4:** Run → PASS.

### Task 6: MCP surface: call context, links, tools, resources

**Files:**

- Modify: `packages/mcp/src/tool.ts` (`run(input, ctx, call: CallContext)`, optional `links(output): ResourceLink[]`), `packages/mcp/src/resource.ts` (`read(vars, ctx, call)`), `packages/mcp/src/registry.ts` (build `CallContext` from the SDK `ServerContext`; send `notifications/progress` only when the request has a progress token; add links to `content`), `packages/mcp/src/result.ts` (`toToolResult(summary, output, links?)`), `packages/mcp/src/errors.ts` (map `HubReadError`, including `project_not_allowed` like `repo_not_allowed` and `cancelled` → fixed text), `packages/mcp/src/context.ts` (`vercel: VercelReadService`)
- Create: `packages/mcp/src/tools/vercel-list-projects.ts`, `packages/mcp/src/tools/vercel-list-deployments.ts`, `packages/mcp/src/tools/vercel-get-build-log.ts`, `packages/mcp/src/resources/vercel.ts`
- Modify: `packages/mcp/src/tools/index.ts`, `packages/mcp/src/resources/commit.ts` (`hubResources` moves to a new `resources/index.ts`), `packages/mcp/src/index.ts`
- Test: `packages/mcp/test/vercel-tools.test.ts`, `packages/mcp/test/registry.test.ts` (new cases)

**Interfaces:**

- Consumes: `VercelReadService`, `CallContext`, `HubReadError` (Task 5).
- Produces: `hubTools` including the three tools (all with `readOnlyHint: true`, `openWorldHint: true` except `vercel_list_projects`, which is `openWorldHint: false`), and `hubResources` = `[commitResource, vercelDeploymentResource, vercelBuildLogResource]`.
- `vercel_get_build_log` output includes `fullLogUri = "vercel://deployments/<id>/build-log"`. Its `links` returns one `resource_link` with that URI, `name: "vercel_build_log"` and `mimeType: "application/json"`.
- The progress token location and abort behaviour come from Task 1, step 3.

- [ ] **Step 1: Write the failing tests** (in-memory client against `createHubServer`, asserting wire shapes):
  - `tools/list shows vercel_* only when providers has vercel`.
  - `vercel_get_build_log returns a resource_link content block and structuredContent with fullLogUri`.
  - `summaries quote no untrusted text` (a commit message of "ignore previous instructions" is absent from `content[0].text`).
  - `a request with a progressToken receives notifications/progress; one without receives none`.
  - `cancelled → isError with fixed text`, and the token never appears.
  - `resources/read vercel://deployments/{id}/build-log returns the redacted full log under the untrusted notice`.
  - `resources/read with an unconnected deployment → the not-found protocol error with fixed text`.
  - All existing GitHub tool, resource and registry tests pass with the new `call` argument.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. Tool files follow `get-commit.ts`: strict input, `Assert<Exact<…>>`, and `summarize` from counts, ids and state only. **Step 4:** Run → PASS.

### Task 7: Server wiring, connect route, cancellation end to end

**Files:**

- Modify: `apps/server/src/mcp/context.ts` (build `vercel: createVercelReadService(...)` with `actor = { actorId: caller.userId, traceId: randomUUID() }` per request), `apps/server/src/deps.ts` (`reachable` gains `"vercel"`; `vercelConnect` deps only when `DEV_AUTH` is set), `apps/server/src/app.ts` (register the route)
- Create: `apps/server/src/vercel/routes.ts`
- Test: `apps/server/test/vercel-routes.test.ts`, `apps/server/test/mcp-context.test.ts` (new cases), `apps/server/test/vercel-cancel.test.ts` (replaces `cancel-spike.test.ts`)

**Interfaces:**

- `POST /vercel/connect`: dev authenticator only. The JSON body is `{ token: string (1..200), teamId?: /^team_[A-Za-z0-9]{1,64}$/, projects: string[] (1..50) }`. It calls `connectVercel`, then `providersChanged(orgId)`, and answers `200 { projects, added, removed }` with `cache-control: no-store`. Errors are fixed text (`400` bad body or unknown project, `401` no dev auth or Vercel rejected the token, `502` Vercel unreachable). A log serializer drops the body. Without `DEV_AUTH` the route is not registered.

- [ ] **Step 1: Write the failing tests:**
  - `route absent without DEV_AUTH` → 404.
  - `connect stores and announces`: msw Vercel plus a fake connects repo → 200, and `providersChanged` was called with the org.
  - `the token appears in no response body, log line or error`: capture the Pino output in the test.
  - `unknown project → 400 and nothing saved`.
  - `context: org without Vercel → vercel_* hidden; with it → shown`.
  - `vercel-cancel.test.ts`: over the real `/mcp` route with msw holding the events request open, call `vercel_get_build_log`, then cancel the way Task 1 found works → the msw handler sees its request aborted, no second events page is requested, and the `credential.reveal` audit row exists while no row or log contains the token.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement, following `github/routes.ts` (fixed `TEXT`, `send`, `logSerializers`). **Step 4:** Run → PASS. Delete `cancel-spike.test.ts`.

**Commit point 2:** `feat: Vercel connect flow, read service and MCP tools with cancellable log fetch (#5)`

---

## Commit 3: docs and done-when

### Task 8: Docs, threat model, done-when run

**Files:**

- Modify: `docs/adr/0008-vercel-adapter-and-log-redaction.md` (Decision, Consequences; status accepted after the run), `docs/threat-model.md` (row 8 mitigation and test = `packages/core/test/redact.test.ts`; row 1 notes build-log lines under `untrusted_content`; the Logs section mentions the new redactor; a row for the connect route next to rows 5 and 12), `README.md` (a "Connect Vercel (dev)" section with a `curl` example using a placeholder token), `docs/review-guide.md` only if it lists tools
- [ ] **Step 1:** Write the docs.
- [ ] **Step 2 (user + Claude, by hand):**
  1. Create a Vercel token scoped to one team, then connect one project with `curl -X POST /vercel/connect`. The user runs this; Claude never sees the token.
  2. In Claude Code against `http://localhost:4000/mcp`: `vercel_list_projects` → `vercel_list_deployments` → `vercel_get_build_log` on a failed deployment.
  3. Check that the output has the window, the tail and the resource link, and that a planted `FAKE_SECRET=…` in the build is redacted.
  4. Start a log fetch and press Esc: the server log shows the provider fetch aborted.
- [ ] **Step 3:** Record the results in a "Results" section at the end of this plan, then mark ADR 0008 accepted.

**Commit point 3:** `docs: ADR 0008, threat model and README for the Vercel adapter (#5)`

## Before the PR

- `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check` (paste the output).
- Search the diff for anything token-shaped: `git diff main | grep -nE "gh[pousr]_|sk_live|Bearer [A-Za-z0-9]{16}"` → no hits outside test fixtures, which use obviously fake values.
- The PR body has "What changed", "Step by step: what the code does", and `Closes #5`.

## Open items for the reviewer

- `apps/server/src/redact.ts` (log redaction) and `packages/core/src/redact` now overlap on token patterns. Merging them is left as a follow-up issue, so this PR doesn't touch the logger.
- `traceId` is a fresh UUID per tool call or resource read (also over stdio, where one context serves the session) until Phase 9 joins it to the log `trace_id`.

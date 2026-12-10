<!-- Implementation plan for roadmap issue #6 (Phase 6: Sentry adapter, issues by release and PII-scrubbed stack traces).
     Written before coding, as CLAUDE.md rule 17 requires; it argues from issue #6, the v2 blueprint and the Phase 5 plan. -->

# Phase 6: Sentry adapter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An org connects Sentry (US or EU) with an internal integration token. Through MCP it can then list its connected Sentry projects, list issues filtered by environment, release (= commit SHA) and first-seen date, and read one issue's latest event: stack trace, tags and release, with personal data and secrets removed. The same issue detail is a resource at `sentry://issues/{id}`.

**Architecture:** This follows the Vercel path from Phase 5:

- `packages/integrations/sentry` makes the HTTP calls with an `AbortSignal`, and maps **only allowlisted fields** out of Sentry's replies. Request bodies, cookies, headers, the `user` object, breadcrumbs, contexts and frame variables are never parsed, so they cannot reach any later layer.
- `packages/core/sentry` resolves the allowlist, reveals the token (audited), bounds the output, scrubs every kept string (secrets, then personal data) and splits out untrusted text.
- `packages/core/redact` gains a pure personal-data scrubber, `redactPii`, next to `redactSecrets`.
- `packages/mcp` holds thin tools and one resource. `CallContext`, `HubReadError`, resource links and the error mapper from Phase 5 are reused unchanged.

**Tech Stack:** TypeScript (strict, ESM), Fastify, `@modelcontextprotocol/server` 2.4.0, zod 4.6.7, Prisma 7.10.1, msw 3.0.4, Vitest.

**Spec:** issue #6. Blueprint v2 (`docs/reference/blueprint-v2.pdf`): _MVP scope_ (Sentry row: "List issues by release and environment; read an issue's latest event and stack trace"), _MCP surface design_ (`sentry_list_issues`: "Filter by project, environment, release, first seen; max 25"; `sentry_get_issue`: "Latest event: stack trace, tags, release; PII scrubbed"; template `sentry://issues/{id}`; the commit-SHA join key), _Provider choices_ (internal integration token), threat-model rows 2, 6 and 9.

**Branch:** `6-phase-6-sentry-adapter-issues-by-release-pii-scrubbed-stack-traces`. One PR, `Closes #6`. Claude does not commit or push: each commit point gives a suggested message for the user.

## Scope decisions (agreed with the user on 2026-12-10)

- **US and EU Sentry only** (`sentry.io`, `de.sentry.io`). Self-hosted Sentry needs the private-IP (SSRF) guard of threat-model row 6, which is built in Phase 10 (#10). Self-hosted support moves there; this PR adds a line to #10.
- **Release = git commit SHA.** No per-project release-mapping setting: there is no settings storage and no screen to edit one before #7. The mapping rule moves to #7; this PR adds a line there.
- **Not in this phase:** prompts such as `investigate_new_errors` and the evidence bundle (#8), suspect commits and resolving issues (blueprint stretch / Phase 9).

## Decisions (confirm before Task 2)

1. **`sentry_list_projects` is added** (DB only, no Sentry call), like `vercel_list_projects`: the model has no other way to learn which project slugs it may pass.
2. **Connect flow = dev-only `POST /sentry/connect`** behind the dev authenticator, like `POST /vercel/connect` (threat-model row 13). The #7 dashboard replaces it. The hub reads each named project with the token before storing anything. If Task 1 finds that Sentry reports a token's scopes, the hub also refuses a token with any `:write` or `:admin` scope.
3. **Region storage without a schema change:** `Integration.externalAccountId = "<region>:<orgSlug>"` (for example `de:acme`), parsed by one core function. The region set is closed (`us`, `de`). A reviewer who prefers a real column can turn this into a migration; nothing else in the plan changes.
4. **Allowlist = `ProjectConnection` rows.** `externalRef` is the Sentry numeric project id (stable across renames), the hub `Project.name` is the Sentry project slug, and the hub project slug is `sentry-<id>`.
5. **Fields are allowlisted in the adapter, then scrubbed in core.** Dropping happens first (threat-model row 9: "fetch only the fields you need"); scrubbing covers what is kept.
6. **The tool and the resource return the same issue detail.** `sentry_get_issue` also returns a `resource_link` to `sentry://issues/{id}`, so #8 can cite the issue by URI.
7. **The connect repo is shared.** The provider-neutral part of `VercelConnectsRepo.save` (integration upsert, credential replacement, project and connection sync, audit) moves into one helper that both providers call. `VercelConnectsRepo`'s interface and tests stay unchanged.

## Global Constraints

- MCP spec 2026-07-28 only; SDK `@modelcontextprotocol/server` exactly 2.4.0 (ADR 0001). No new runtime dependency.
- Sentry API bases: `us` → `https://sentry.io`, `de` → `https://de.sentry.io` (Task 1 confirms). Every call sends `Authorization: Bearer <token>`. The User-Agent is `devops-mcp-hub`. The timeout is 10 000 ms per HTTP request, covering the whole reply. Only `GET` requests are ever sent.
- Tool names: `sentry_list_projects`, `sentry_list_issues`, `sentry_get_issue`. Resource name and template: `sentry_issue` → `sentry://issues/{id}`.
- `sentry_list_issues`: page size 1 to 25, default 25; anything else is `invalid_input`, never clamped.
- Input formats (anything else is `invalid_input`, checked before any URL or search query is built):
  - issue id `/^[1-9][0-9]{0,19}$/`
  - project slug `/^[a-z0-9][a-z0-9_-]{0,49}$/`; org slug the same
  - release `/^(?!\.{1,2}$)[^\s"\\/]{1,200}$/` (no whitespace, quote, backslash or slash, so it can't break out of the search query)
  - environment `/^[^\s"\\/]{1,64}$/`
  - `firstSeenAfter` an ISO 8601 date-time no later than now
- Output bounds: at most **5** exceptions per event (the last 5 of a chain), at most **50** frames per exception (the innermost 50), context lines only for in-app frames (the frame's line ± **2**), at most **30** tags. Each string is cut to **500** characters (exception values and messages to **2 000**), with the original length noted by the existing cut marker.
- Tag keys dropped entirely: `user`, `user.id`, `user.email`, `user.ip`, `user.username`, `ip`, `ip_address`, `url`, `server_name`, `transaction` (they carry personal data or request URLs).
- Every provider-written string (title, culprit, short id, release, environment, message, exception type and value, frame filename, function, module and context lines, tag keys and values) goes under `untrusted_content`. `summarize` never quotes these.
- Every kept string passes `redactSecrets` and then `redactPii`; the output's `redactions` is the sum of both counts.
- The token is revealed through `credentials.reveal` (audit `credential.reveal`) once per tool call or resource read, with one trace id per call. It is never logged, put in an error or returned.
- An issue whose project is not on the org's allowlist answers `not_found`, the same as a missing one. With several Sentry integrations, the lookup rule is the one `findDeployment` uses in Phase 5.
- Every new or edited file starts with a two-line plain-words purpose comment (not JSON, generated files or applied migrations).
- Before each commit point: `pnpm typecheck && pnpm test`, `pnpm lint`, `pnpm format:check`.

## Review Focus

1. **An event full of personal data:** a user email in the exception value, an IPv4 and an IPv6 address in the message, `Cookie:` and `Authorization: Basic …` inside a frame's context line, and a raw reply that also carries `request.data`, `request.cookies`, `user`, `breadcrumbs`, `contexts` and frame `vars`. None of it appears in the tool output, the resource or an error. Pinned in Tasks 3 and 5.
2. **False positives that would make a stack trace useless:** `std::vector`, `a::b`, `12:30:45`, `node 18.17.0`, `@scope/pkg@1.2.3`, `foo@1.2.3`, commit SHAs, UUIDs and file paths stay readable. Pinned in Task 2.
3. **An issue id from an unconnected project or another org:** `not_found` with the hint, and the latest event is never fetched. Pinned in Task 5.
4. **A huge event:** 500 frames, 10 chained exceptions, a 2 MB exception value, 200 tags and 1 000 context lines. The output stays within the bounds above. Pinned in Task 5.
5. **Search-query injection through filters:** `release: 'abc OR is:unresolved'`, `release: 'a"b'` and `environment: 'prod release:x'` are `invalid_input`, and no request is sent. Pinned in Tasks 3 and 5.

---

## Commit 1: checks, PII scrubber and adapter

### Task 1: Sentry API checks (Claude + user; blocking)

**Files:**

- Create: `docs/adr/0009-sentry-adapter-and-pii-scrubbing.md` (draft: Context, Checks; finished in Task 8)

No code depends on unverified Sentry behaviour. If a check fails, stop and bring the result to the user.

- [ ] **Step 1 (Claude): Sentry REST shapes from the official docs.** Record in the ADR the endpoint, query parameters and response fields used for each:
  - `GET /api/0/projects/{org}/{project}/` → `id`, `slug`, `name`.
  - `GET /api/0/organizations/{org}/issues/?project=<id>&environment=&query=&limit=&cursor=` → `id`, `shortId`, `title`, `culprit`, `level`, `status`, `project.id`, `firstSeen`, `lastSeen`, `count`, `userCount`, `firstRelease.version`; the cursor in the `Link` header (`rel="next"; results="true"`).
  - The search syntax for "first seen in release R" (`firstRelease:` or `first-release:`) and for "first seen after T" (`firstSeen:>=`), and whether `release:` means "seen in".
  - `GET /api/0/organizations/{org}/issues/{id}/` and `…/issues/{id}/events/latest/` → `id`, `dateCreated`, `platform`, `release` (version), `environment`, `message`, `tags[]`, `entries[]` of type `exception` with `values[].type`, `value`, `stacktrace.frames[]` (`filename`, `function`, `module`, `lineNo`, `colNo`, `inApp`, `context`). Note which other entry types exist (`request`, `breadcrumbs`), so the tests can plant them.
  - Region hosts (`sentry.io` / `us.sentry.io`, `de.sentry.io`), the 429 reply and its retry header.
  - Whether `GET /api/0/` reports the token's scopes (Decision 2).
  - The internal integration token's format (prefix or plain hex), for the log scrubber and the redactor tests.
- [ ] **Step 2 (user, optional but recommended):** with a real token, run `curl -s -H "Authorization: Bearer $SENTRY_TOKEN" "https://sentry.io/api/0/organizations/<org>/issues/?limit=1"` and paste the output with values masked. Claude never reads the token.
- [ ] **Step 3:** Write the ADR draft from steps 1 and 2, with no secret values. Update the search syntax in Task 3 if step 1 differs.

### Task 2: Personal-data scrubber in core

**Files:**

- Create: `packages/core/src/redact/pii.ts`
- Modify: `packages/core/src/redact/index.ts` (export `redactPii`, `scrubText`), `packages/core/src/index.ts`
- Test: `packages/core/test/redact-pii.test.ts`

**Interfaces:**

- Consumes: `Redaction`, `redactSecrets` (Phase 5).
- Produces:
  ```ts
  /** Replaces personal data in `text` with [REDACTED:<kind>]. Pure, synchronous, linear time, never throws. */
  export function redactPii(text: string): Redaction;
  /** redactSecrets, then redactPii; count is the sum. The one function Sentry text goes through. */
  export function scrubText(text: string): Redaction;
  ```

**Rules, in this order** (each match becomes `[REDACTED:<kind>]`):

1. `Authorization` / `Proxy-Authorization` header values (`Authorization: Basic …`, `"authorization": "…"`) → `authorization`. The whole value up to the end of the line or the closing quote.
2. `Cookie` / `Set-Cookie` header values, same forms → `cookie`.
3. Emails: local part `[A-Za-z0-9._%+-]+`, `@`, a domain with at least one dot and a letters-only TLD of 2+ → `email`.
4. IPv4: four dot-separated 0–255 numbers, not inside a longer dotted run (so `1.2.3.4.5` is kept) → `ip`.
5. IPv6: the full 8-group form, or a `::` form with at least 3 hex groups in total → `ip`.

- [ ] **Step 1: Write the failing tests:**
  - `redacts each kind`: one case per rule; `text` contains `[REDACTED:<kind>]` and not the value.
  - `keeps lookalikes` (Review Focus 2): `std::vector<int>`, `a::b`, `12:30:45`, `node 18.17.0`, `@scope/pkg@1.2.3`, `foo@1.2.3`, a 40-char SHA, a UUID and `/app/src/index.ts:12:5` are unchanged, with `count` 0.
  - `scrubText redacts secrets and personal data and sums the counts`: `TOKEN=abc123 user a@b.io from 10.0.0.5` → 3.
  - `is idempotent`: `scrubText(scrubText(x).text).count === 0`.
  - `handles a 2 MB line in under 200 ms` for each of: `"a".repeat(2e6)`, `"a@".repeat(1e6)`, `"1.".repeat(1e6)`, `"a:".repeat(1e6)`.
  - `fails closed`: if a pass throws, the result is `[REDACTED:unprocessable]`, as in `redactSecrets`.
- [ ] **Step 2:** `pnpm --filter @hub/core test -- redact-pii` → FAIL (module missing).
- [ ] **Step 3:** Implement `pii.ts`, reusing the line-safe, fail-closed structure of `redact/index.ts`.
- [ ] **Step 4:** Run again → PASS. Run the whole `@hub/core` suite → the Phase 5 redactor tests still pass.

### Task 3: Sentry adapter in integrations

**Files:**

- Create: `packages/integrations/src/sentry/{errors,http,schemas,client,index}.ts`
- Modify: `packages/integrations/src/index.ts` (`export * from "./sentry/index.js"`; header comment)
- Test: `packages/integrations/test/sentry/{msw,fixtures}.ts`, `packages/integrations/test/sentry/client.test.ts`

**Interfaces:**

- Produces:
  ```ts
  export type SentryRegion = "us" | "de";
  export type SentryErrorKind = VercelErrorKind; // same eight kinds
  export class SentryError extends Error {
    kind;
    status;
    retryAfterSeconds;
  }
  export interface SentryAuth {
    token: string;
    region: SentryRegion;
    org: string;
  }
  export interface SentryProject {
    id: string;
    slug: string;
    name: string;
  }
  export interface SentryIssue {
    id: string;
    shortId: string;
    title: string;
    culprit: string | null;
    level: string;
    status: string;
    projectId: string;
    firstSeen: string;
    lastSeen: string;
    count: number;
    userCount: number;
    firstRelease: string | null;
  }
  export interface SentryFrame {
    filename: string | null;
    function: string | null;
    module: string | null;
    lineNo: number | null;
    colNo: number | null;
    inApp: boolean;
    context: Array<[number, string]>;
  }
  export interface SentryException {
    type: string | null;
    value: string | null;
    frames: SentryFrame[];
  }
  export interface SentryEvent {
    id: string;
    dateCreated: string;
    platform: string | null;
    release: string | null;
    environment: string | null;
    message: string | null;
    tags: Array<{ key: string; value: string }>;
    exceptions: SentryException[];
  }
  export interface SentryCallOptions {
    signal?: AbortSignal;
  }
  export interface SentryClient {
    getProject(auth: SentryAuth, slug: string, o?: SentryCallOptions): Promise<SentryProject>;
    listIssues(
      auth: SentryAuth,
      q: {
        projectId: string;
        environment?: string;
        firstRelease?: string;
        firstSeenAfter?: string;
        limit: number;
        cursor?: string;
      },
      o?: SentryCallOptions,
    ): Promise<{ items: SentryIssue[]; nextCursor: string | null }>;
    getIssue(auth: SentryAuth, id: string, o?: SentryCallOptions): Promise<SentryIssue>;
    /** null when the issue has no stored event. */
    getLatestEvent(
      auth: SentryAuth,
      issueId: string,
      o?: SentryCallOptions,
    ): Promise<SentryEvent | null>;
  }
  export function createSentryClient(o?: {
    baseUrls?: Partial<Record<SentryRegion, string>>;
    timeoutMs?: number;
  }): SentryClient;
  ```
- `http.ts` mirrors `vercel/http.ts`: `send` with `AbortSignal.any`, `errorForStatus`, `discardBody` on a failed status, `readJson`. Shared code may move to a small `packages/integrations/src/http-common.ts` if both providers would otherwise copy it; the Vercel tests must keep passing unchanged.
- `schemas.ts` uses zod `.pick`-style objects (no `.passthrough`), so unlisted fields are dropped by parsing. `entries[]` keeps only `type === "exception"`. Frame `vars`, `request`, `user`, `breadcrumbs` and `contexts` have no schema field.
- The search query is built only from checked values: `firstRelease:"<r>"` and `firstSeen:>=<iso>` (syntax from Task 1). The cursor from the `Link` header is returned only when `results="true"`.

- [ ] **Step 1: Write the failing tests** (msw, fixtures from Task 1's shapes):
  - `getProject returns id, slug and name and sends the bearer header to the region's host` (one case per region).
  - `listIssues sends project, environment, the search query, limit and cursor`, and parses `nextCursor` from `Link`; `nextCursor` is null when `results="false"`.
  - `drops every unlisted field` (Review Focus 1): the latest-event fixture carries `request` (with `data`, `cookies`, `headers`), `user`, `breadcrumbs`, `contexts` and frame `vars`, each holding a `SECRET_MARKER`; `JSON.stringify(result)` contains no marker.
  - `rejects bad ids, slugs, releases and environments with invalid_input and makes no request` (Review Focus 5), including `abc OR is:unresolved` and `a"b`.
  - `maps 401/403/404/429 (with retry-after)/500 to the error kinds`; the message never contains the token or the reply body; the failed body is cancelled.
  - `getLatestEvent returns null on an empty reply` (as Task 1 records it).
  - `times out` and `aborts the in-flight fetch` (same shape as the Vercel tests).
- [ ] **Step 2:** `pnpm --filter @hub/integrations test -- sentry` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run again → PASS, plus the whole `@hub/integrations` suite.

**Commit point 1:** `feat(core,integrations): add PII scrubber and Sentry REST adapter (#6)`

---

## Commit 2: connect, service and MCP surface

### Task 4: DB support for the Sentry connection

**Files:**

- Create: `packages/db/src/repositories/provider-connects.ts` (the shared helper), `packages/db/src/repositories/sentry-connects.ts`
- Modify: `packages/db/src/repositories/vercel-connects.ts` (call the helper; interface unchanged), `packages/db/src/repositories/index.ts` (add `sentryConnects`), `packages/db/src/index.ts`
- Test: `packages/db/test/sentry-connects.test.ts`, plus a `describe.skipIf(!url)` block in `packages/db/test/db.integration.test.ts`

No schema change (Decision 3).

**Interfaces:**

- Produces:
  ```ts
  export interface SentryConnectsRepo {
    /** One transaction, like VercelConnectsRepo.save: integration (provider sentry,
     *  externalAccountId "<region>:<org>", scopes) active, old credentials deleted, token sealed,
     *  one Project + ProjectConnection per project (externalRef = numeric id, name = slug),
     *  connections no longer listed removed, audit `integration.connect` written last. */
    save(input: {
      region: "us" | "de";
      org: string;
      token: string;
      scopes: string[];
      projects: Array<{ id: string; slug: string }>;
      audit: { actorId: string; traceId: string };
    }): Promise<{ integrationId: string; added: number; removed: number }>;
  }
  ```
- [ ] **Step 1: Write the failing tests:**
  - Integration: `save creates integration, sealed credential, projects and connections`, with `externalAccountId` `de:acme`.
  - Integration: `reconnect replaces the credential and drops removed projects`.
  - Integration: `the audit metadata has counts and project ids, never the token`.
  - Integration: `another org cannot see the connection`.
  - Integration: `Vercel and Sentry connections of one org don't touch each other`.
  - Existing `vercel-connects` tests pass unchanged.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Extract the helper, then implement. **Step 4:** Run → PASS (the integration block runs when `DATABASE_URL` is set; ask the user before using `.env*`).

### Task 5: Core Sentry services (read and connect)

**Files:**

- Create: `packages/core/src/sentry/{errors,input,account,trace,service,connect,index}.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/test/sentry-service.test.ts`, `packages/core/test/sentry-trace.test.ts`, `packages/core/test/sentry-connect.test.ts`, `packages/core/test/sentry-input.test.ts`

**Interfaces:**

- Consumes: `SentryClient`, `SentryError` (Task 3); `scrubText` (Task 2); `HubReadError`, `CallContext` (Phase 5); `ConnectionsRepo`, `IntegrationsRepo`, `CredentialsRepo` (Phase 5), `SentryConnectsRepo` (Task 4).
- Produces:
  ```ts
  export class SentryReadError extends HubReadError {} // same kinds as VercelReadError
  /** "de:acme" → { region: "de", org: "acme" }; anything else → null (the integration is skipped). */
  export function parseSentryAccount(
    externalAccountId: string | null,
  ): { region: SentryRegion; org: string } | null;
  export interface SentryReadDeps {
    integrations: IntegrationsRepo;
    connections: ConnectionsRepo;
    credentials: CredentialsRepo;
    sentry: SentryClient;
    actor: { actorId: string; traceId: string };
  }
  export interface SentryReadService {
    listProjects(i: { limit?: number; cursor?: string }): Promise<SentryProjectList>;
    listIssues(
      i: {
        project: string;
        environment?: string;
        release?: string;
        firstSeenAfter?: string;
        limit?: number;
        cursor?: string;
      },
      call?: CallContext,
    ): Promise<IssueList>;
    getIssue(i: { id: string }, call?: CallContext): Promise<IssueDetail>;
  }
  export function createSentryReadService(deps: SentryReadDeps): SentryReadService;
  // trace.ts (pure): applies the output bounds and scrubText; returns the untrusted part and the count.
  export function boundEvent(event: SentryEvent): { event: BoundedEvent; redactions: number };
  // connect.ts
  export function connectSentry(
    deps: { sentry: SentryClient; connects: SentryConnectsRepo },
    input: {
      token: string;
      region: SentryRegion;
      org: string;
      projects: string[];
      actor: { actorId: string; traceId: string };
    },
  ): Promise<{ projects: number; added: number; removed: number }>;
  ```
- Output shapes (the Task 6 schemas must match exactly; use the `Assert<Exact<…>>` pattern):
  - `SentryProjectList`: `{ items: { projectId, slug }[]; nextCursor }`. `slug` is the hub-stored slug, checked at connect time.
  - `IssueList`: `{ project, items: { id, level, status, firstSeen, lastSeen, count, userCount }[]; nextCursor; redactions; untrusted_content: { issues: { id, shortId, title, culprit, firstRelease }[] } }`.
  - `IssueDetail`: `{ id, projectId, level, status, firstSeen, lastSeen, count, userCount, eventId: string | null, eventDate: string | null, platform: string | null, redactions, resourceUri; untrusted_content: { title, culprit, shortId, release, environment, message, exceptions: { type, value, frames: { filename, function, module, lineNo, colNo, inApp, context: string[] }[]; framesOmitted: number }[]; exceptionsOmitted: number; tags: { key, value }[]; tagsOmitted: number } }`.
- `project` input is a connected project's slug; it resolves to the numeric id through the allowlist (`project_not_allowed` otherwise). `release` is passed as `firstRelease` (the blueprint's "errors first seen in that release").
- Order inside `getIssue`: check id → `getIssue` → project on the allowlist (else `not_found`) → `getLatestEvent` with `call.signal` → `boundEvent` → assemble. The token is revealed once per service call.
- Cursor: base64url of `{"c": "<sentry cursor>"}`, where the inner cursor matches `/^[0-9]+:-?[0-9]+:[01]$/`; anything else is `invalid_input`.
- Hints are fixed text naming the next tool, as in `vercel/errors.ts` ("Call sentry_list_projects…").

- [ ] **Step 1: Write the failing tests** (fake repos and a fake `SentryClient`):
  - `boundEvent`: 10 chained exceptions → the last 5, `exceptionsOmitted` 5; 500 frames → the innermost 50, `framesOmitted` 450; context only on in-app frames, ± 2 lines; 200 tags → 30, with dropped keys removed first; a 2 MB value → 2 000 chars plus the cut marker (Review Focus 4).
  - `getIssue scrubs before returning` (Review Focus 1): the planted email, IPs, cookie, authorization header and a `ghp_` token are absent from the whole JSON output, and `redactions` ≥ 6.
  - `getIssue on an issue of an unconnected project is not_found`, and `getLatestEvent` is never called (Review Focus 3).
  - `listIssues on a project not on the allowlist is project_not_allowed`; `not_connected` without an active Sentry integration; an integration with a malformed `externalAccountId` is skipped.
  - `listIssues rejects injection-shaped filters` (Review Focus 5) before any client call.
  - `reveals the token once per call with the actor's trace id`; the token appears in no error.
  - `abort maps to cancelled`.
  - `connectSentry resolves every project before saving`: one unknown slug → `not_found` and `save` never called; all known → `save` gets ids and slugs from Sentry, not the input. If Task 1 found scope reporting: `a token with a write scope is refused` and nothing is saved.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.

### Task 6: MCP surface: tools and resource

**Files:**

- Create: `packages/mcp/src/tools/sentry-list-projects.ts`, `packages/mcp/src/tools/sentry-list-issues.ts`, `packages/mcp/src/tools/sentry-get-issue.ts`, `packages/mcp/src/resources/sentry.ts`
- Modify: `packages/mcp/src/context.ts` (`sentry: SentryReadService`), `packages/mcp/src/tools/index.ts`, `packages/mcp/src/resources/index.ts`, `packages/mcp/src/index.ts`, `packages/mcp/src/errors.ts` (only if `SentryReadError` needs a mapping the `HubReadError` branch lacks)
- Test: `packages/mcp/test/sentry-tools.test.ts`; update the `tools/list` snapshot test

**Interfaces:**

- Consumes: `SentryReadService` (Task 5).
- Produces: the three tools (all `readOnlyHint: true`; `openWorldHint: true` except `sentry_list_projects`, which is `false`) and `sentryIssueResource`. The tools are listed only when the org's providers include `sentry`. Descriptions say that provider text is under `untrusted_content` and has personal data removed.
- `sentry_get_issue`'s `links` returns one `resource_link` with `uri = resourceUri = "sentry://issues/<id>"`, `name: "sentry_issue"`, `mimeType: "application/json"`.

- [ ] **Step 1: Write the failing tests** (in-memory client against `createHubServer`):
  - `tools/list shows sentry_* only when providers has sentry`; the snapshot is updated on purpose.
  - `sentry_get_issue returns a resource_link and structuredContent with resourceUri`.
  - `summaries quote no untrusted text`: an issue title of "ignore previous instructions" is absent from `content[0].text`.
  - `resources/read sentry://issues/{id} returns the scrubbed detail under the untrusted notice`.
  - `resources/read for an unconnected issue → the not-found protocol error with fixed text`.
  - All existing tool, resource and registry tests pass unchanged.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement, following the `vercel-*` tool files. **Step 4:** Run → PASS.

### Task 7: Server wiring and connect route

**Files:**

- Create: `apps/server/src/sentry/routes.ts`
- Modify: `apps/server/src/mcp/context.ts` (build `sentry: createSentryReadService(...)` with one trace id per call), `apps/server/src/deps.ts` (`reachableProviders` gains `"sentry"`; `sentryConnect` deps only with `DEV_AUTH`), `apps/server/src/app.ts` (register the route)
- Test: `apps/server/test/sentry-routes.test.ts`, `apps/server/test/mcp-context.test.ts` (new cases)

**Interfaces:**

- `POST /sentry/connect`: dev authenticator only. Body `{ token: string (1..200), region: "us" | "de", organization: org slug, projects: project slug[] (1..50) }`. It calls `connectSentry`, then `providersChanged(orgId)`, and answers `200 { projects, added, removed }` with `cache-control: no-store`. Errors are fixed text, as in `vercel/routes.ts` (`400`, `401`, `502`). A log serializer drops the body. Without `DEV_AUTH` the route is not registered.

- [ ] **Step 1: Write the failing tests:**
  - `route absent without DEV_AUTH` → 404.
  - `connect stores and announces`: msw Sentry plus a fake connects repo → 200, and `providersChanged` was called.
  - `the token appears in no response body, log line or error` (capture Pino output).
  - `unknown project → 400 and nothing saved`; `bad region → 400`.
  - `context: org without Sentry → sentry_* hidden; with it → shown`.
  - `cancel stops the Sentry fetch`: over the real `/mcp` route with msw holding the latest-event request open, close the response stream (the way ADR 0008 found works) → the msw handler sees its request aborted.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement, following `vercel/routes.ts`. **Step 4:** Run → PASS.

**Commit point 2:** `feat: Sentry connect flow, read service and MCP tools with PII-scrubbed stack traces (#6)`

---

## Commit 3: docs and done-when

### Task 8: Docs, threat model, done-when run

**Files:**

- Modify: `docs/adr/0009-sentry-adapter-and-pii-scrubbing.md` (Decision, Consequences; accepted after the run), `docs/threat-model.md` (row 9 mitigation and tests; row 2 points to `untrusted_content` in the Sentry tools; row 6 says self-hosted Sentry is not accepted until #10; row 13 covers `POST /sentry/connect`; the Tools table gains the four Sentry entries), `README.md` ("Connect Sentry (dev)" with a placeholder token and the four read scopes)
- GitHub (after the user agrees): one comment on #10 (self-hosted Sentry moves there) and one on #7 (the release-mapping rule moves there)

- [ ] **Step 1:** Write the docs.
- [ ] **Step 2 (user + Claude, by hand):**
  1. Create an internal integration in Sentry with `org:read`, `project:read`, `event:read`, then connect one project with `curl -X POST /sentry/connect`. The user runs this; Claude never sees the token.
  2. In Claude Code against `http://localhost:4000/mcp`: `sentry_list_projects` → `sentry_list_issues` with a release that is a real commit SHA → `sentry_get_issue`.
  3. Check that the output has the bounded stack trace, tags and the resource link, and that a planted email and IP in a test error are redacted.
- [ ] **Step 3:** Record the results in a "Results" section at the end of this plan, then mark ADR 0009 accepted.

**Commit point 3:** `docs: ADR 0009, threat model and README for the Sentry adapter (#6)`

## Before the PR

- `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check` (paste the output).
- Search the diff for anything token-shaped: `git diff main | grep -nE "sntry[su]_|gh[pousr]_|Bearer [A-Za-z0-9]{16}|[0-9a-f]{64}"` → no hits outside test fixtures, which use obviously fake values.
- The PR body has "What changed", "Step by step: what the code does", and `Closes #6`.

## Open items for the reviewer

- Decision 3 (region in `externalAccountId`) avoids a migration; a dedicated column is the alternative.
- IPv4 redaction also hides four-part version strings such as `1.0.0.0`. That over-redaction is accepted: a missed address leaks personal data, an extra redaction only hides a version.
- The server log scrubber does not use `scrubText` yet (#45).

## Results (2026-12-10, by hand)

Run against a real Sentry organization (US region) with an internal integration set to Read for Project, Issue & Event and Organization, and No Access for everything else. The user ran the connect call; Claude never saw the token.

- `POST /sentry/connect` with one project slug answered `{"projects":1,"added":1,"removed":0}`. The first attempt found a bug: `index.ts` never passed the Sentry connect deps to the app, so the route did not exist on the real server. Fixed, with `apps/server/test/http.e2e.test.ts`.
- A made-up test error was sent with `release` set to a commit SHA, `environment: development`, and a documentation-range email and IPv4 in the message, the user and the code.
- `sentry_list_projects` listed the one connected project (numeric id and slug).
- `sentry_list_issues` with that release returned exactly the test issue, so `firstRelease:"<sha>"` is the right search term. An unknown SHA returned no issues. `environment: development` with `firstSeenWithinHours: 2` and the numeric project id also returned it, so `firstSeen:-<N>h` and `statsPeriod=90d` work.
- `sentry_get_issue` returned the issue with its latest event: the release and environment (from the tag), the exception, 4 frames with code context (±2 lines) only for the in-app frame, 10 tags and the `sentry://issues/{id}` link. `redactions: 8`. The email and the IP came back as `[REDACTED:email]` and `[REDACTED:ip]` in the title, the exception value and every context line. No `user` tag, user data or request data appeared. Versions such as `node v22.23.4` and `Ubuntu Linux 22.04` stayed readable.
- No release scope is needed: Sentry's form offers only No Access or Admin for Release, and the hub calls no release endpoint.

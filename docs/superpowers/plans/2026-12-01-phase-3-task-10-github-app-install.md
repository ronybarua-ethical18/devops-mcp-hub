<!-- Implementation plan for Phase 3 task 10 (issue #3): a dev-only GitHub App install flow that records the org's installation
     and its repos, then tells that org's MCP clients their tool list changed. Written before coding (CLAUDE.md rule 17). -->

# Phase 3 task 10: GitHub App install flow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `GET /github/install` sends the dev caller to GitHub to install the hub's App, carrying a signed single-use `state` for the caller's org. `GET /github/setup` (GitHub's Setup URL) checks that state and verifies the installation with the App's own JWT. It then saves the installation as an active `github` integration, with one project and one connection per repo, writes an audit entry and calls `mcpProvidersChanged(orgId)`.

**Architecture:**

- `packages/integrations` gets `createGithubApp(...).getInstallation(id)`. It is App-JWT authenticated and reuses the JWT signer from `app-auth.ts`.
- `packages/db` gets a tenant-scoped write repo, `githubInstalls.save(...)`, reached through `forOrg`.
- `packages/core` gets `linkGithubInstallation`, which runs verify → list every repo → save → audit.
- `apps/server` gets the state signer and the two Fastify routes, and wires them up.
- The org comes only from the verified `state`, never from query parameters.

**Tech Stack:** Fastify 5, `node:crypto` (HKDF, HMAC-SHA256, `timingSafeEqual`), `jose` (already used for the App JWT), msw for GitHub fixtures, Vitest. No new dependency and no migration.

**Spec:** `docs/superpowers/plans/2026-11-24-phase-3-github-read-tools.md`, task 10: "installation callback records `externalAccountId` and chosen repos as `ProjectConnection` rows (via `forOrg`), without OAuth. If this balloons past ~400 lines of real code, split…". Issue #3 task line: "GitHub App (not OAuth App): install flow, user picks repos, 1-hour installation tokens". Builds on task 8 (`mcpProvidersChanged`) and task 7 (dev auth).

Branch: `3-phase-3-task-10-github-app-install` (made with `git checkout -b`, so the PR is not linked to #3). The PR says "Part of #3". No commits or pushes by Claude; each task ends with a suggested commit message.

## Decisions (agreed with the user on 2026-12-01 unless marked)

1. **Dev route + Setup URL callback.**
   - `GET /github/install` needs a caller from the existing `McpAuthenticator`. Today that is dev auth only, so the route exists only in development and test. Without a caller it answers 401.
   - It redirects (302) to `https://github.com/apps/<GITHUB_APP_SLUG>/installations/new?state=<state>`.
   - `GET /github/setup` reads `installation_id`, `setup_action` and `state`. It does **not** authenticate the browser: the org comes only from the state.
2. **Ownership gap is accepted for dev and documented.**
   - The callback proves the installation belongs to the hub's App, not that the person installing owns it.
   - Limits: the state lives 10 minutes and is single-use, and the routes exist only with a caller from dev auth.
   - Threat-model row 5 records the gap as "closed by #4" (GitHub user authorization during installation).
3. **State format** _(planner's choice)_: `base64url(JSON {o: orgId, n: nonce(16 bytes), e: expiresAtSeconds}) + "." + base64url(HMAC-SHA256)`.
   - The HMAC key comes from `HUB_MASTER_KEY` via HKDF-SHA256, with info `hub/github-install-state/v1`. No new secret.
   - The signature is checked with `timingSafeEqual`.
   - Used nonces are kept in memory until they expire. This is one process, like the rate limiter; noted for ADR 0004.
4. **One project per repo.** The project slug is `owner-repo`, lowercased, with anything outside `[a-z0-9-]` replaced by `-`. The project name is `owner/repo`. An existing project with that slug in the org is reused.
5. **Saving is a re-sync, inside one interactive transaction on the tenant client** _(planner's choice, the reviewer can overturn)_.
   - Find the org's `github` integration with this `externalAccountId`, or create it. Set `status: active`.
   - For each repo, find or create its project and its connection.
   - Delete connections of this integration whose repo is no longer in the installation's list.
   - Without a unique index on `(orgId, provider, externalAccountId)` (no migration, as the spec asks), a race between two different valid states could create a duplicate integration. Single-use states make a double click harmless, and it's dev-only. This is flagged for the reviewer.
6. **Verification before any write.**
   - `getInstallation` must return the App's own `app_id` and `suspended_at === null`; otherwise the callback answers 400 `installation not usable`.
   - Repos are listed with the existing installation-token client, following every page up to `MAX_INSTALL_REPOS = 500`. Above that the callback refuses (400) instead of saving a partial list.
7. **`setup_action=request`** (an org owner must approve first): nothing is saved, and the page says the install is waiting for approval. `install` and `update` both re-sync.
8. **Audit, no policy or approval gate** _(planner's choice)_.
   - Linking is a hub-internal config change made by the human in the browser, not a tool call, so CLAUDE.md rule 16's policy and approval gate don't apply.
   - It still writes one audit entry under the request's trace ID: `action: "github.installation_linked"`, `target: "github:installation:<id>"`, `outcome: "ok"`, metadata `{ repos: <count>, setupAction }`. The actor is the state's org (there's no user id without OAuth): `actorId: "github-setup"`.
9. **Responses are plain and leak nothing.**
   - Success: 200, `text/plain`, `GitHub connected: <n> repositories. You can close this tab.`
   - Bad, expired or reused state: 400 `This install link is invalid or expired. Start again from the hub.`
   - GitHub failure: 502 `GitHub could not be reached. Try again.`
   - Errors are logged scrubbed. No tokens, no state value and no GitHub body appear in a response.
10. **Webhooks are split off** (installation deleted, repositories added or removed): a follow-up issue. Running the install again re-syncs.

## Global Constraints

- All DB writes go through `forOrg` (new repo); no raw Prisma outside `packages/db`. Provider calls stay in `packages/integrations`; logic lives in `packages/core`.
- The org comes only from the verified state. `installation_id` from the query is untrusted until `getInstallation` confirms it.
- Provider tokens, the App JWT and the private key never appear in a response, a log line or an audit entry.
- Tests never call GitHub or Postgres: msw for GitHub, fake tenant clients for the db (as `connections-repo.test.ts` does).
- Every new or edited file starts with a two-line plain-words purpose comment. Relative imports end in `.js`, and type-only imports use `import type`.
- Under ~400 changed lines of real code (tests, plan and docs don't count). If it grows past that, stop and split, as the spec says.
- Don't read `.env*`.

## Review Focus

1. **Forged or replayed state:** a tampered signature, a state from another org's key, an expired state, or a state used twice → 400, nothing written, no GitHub call. (Task 4)
2. **An `installation_id` that isn't ours, or is suspended** → 400 and nothing written. (Task 3)
3. **Repo list over the cap** → 400 and nothing written, never a partial save. (Task 3)
4. **Re-sync removes stale repos** and reuses existing projects; a reinstall after revoke sets the integration back to `active`. (Task 2)
5. **Notice reaches only the installing org:** `mcpProvidersChanged` is called with the state's org, and an open listen stream of another org hears nothing. (Task 4)

---

### Task 1: `getInstallation` in the GitHub adapter

**Files:**

- Create: `packages/integrations/src/github/app.ts`
- Modify: `packages/integrations/src/github/app-auth.ts` (pull out the JWT signer as `createAppJwtSigner(options): () => Promise<string>` and use it internally), `schemas.ts` (`installationSchema`), `index.ts` (exports)
- Test: `packages/integrations/test/github/app.test.ts` (msw)

**Interfaces:**

- Produces:

```ts
export interface InstallationInfo {
  id: string;
  appId: string;
  account: { login: string; type: "User" | "Organization" };
  suspended: boolean;
  repositorySelection: "all" | "selected";
}
export interface GithubApp {
  getInstallation(installationId: string): Promise<InstallationInfo>;
}
export function createGithubApp(options: InstallationTokenProviderOptions): GithubApp;
```

- [ ] **Step 1: Write failing tests:**
  - 200 fixture → mapped `InstallationInfo`, request `GET /app/installations/123` with `Authorization: Bearer <jwt>` whose `iss` is the app id.
  - `suspended_at` set → `suspended: true`.
  - 404 → `GithubError` kind `not_found`.
  - Timeout → kind `timeout`.
  - A non-numeric id → `invalid_input`, and no request is made.
  - The PEM and the JWT appear in no error message.
- [ ] **Step 2: Run** `pnpm --filter @hub/integrations test` → FAIL.
- [ ] **Step 3: Implement** with the existing `send` / `errorForStatus` / `readJson` helpers and the shared signer. `app-auth.ts`'s own tests must still pass unchanged.
- [ ] **Step 4: Run** `pnpm --filter @hub/integrations typecheck && pnpm --filter @hub/integrations test` → PASS.
- [ ] **Step 5: Suggested commit** `feat(integrations): read a GitHub App installation with the App JWT`

### Task 2: Tenant-scoped install write repo

**Files:**

- Create: `packages/db/src/repositories/github-installs.ts`
- Modify: `packages/db/src/repositories/index.ts` (`OrgRepositories.githubInstalls`), `packages/db/src/index.ts` (types)
- Test: `packages/db/test/github-installs-repo.test.ts` (fake tenant client; `$transaction(fn)` calls `fn` with the same fake)

**Interfaces:**

- Produces:

```ts
export interface GithubInstallsRepo {
  /** Re-syncs one installation: integration active, one project + connection per repo, stale connections removed. */
  save(input: { installationId: string; repos: string[] /* "owner/repo" */ }): Promise<{
    integrationId: string;
    added: number;
    removed: number;
  }>;
}
export function projectSlug(fullName: string): string;
```

- [ ] **Step 1: Write failing tests:**
  - `projectSlug("Acme/My_API")` → `"acme-my-api"`.
  - New installation → `integration.create` with `{ provider: "github", externalAccountId: "123", status: "active", scopes: [] }`, then a project and a connection for each repo.
  - Existing integration with status `revoked` → `integration.update` to `active`, and no create.
  - An existing project with the same slug is reused (no `project.create`).
  - A repo already connected is not created again.
  - A connection whose `externalRef` is no longer listed → `projectConnection.deleteMany` with exactly those ids. Returns `{ added, removed }`.
  - Every call goes through `$transaction`.
- [ ] **Step 2: Run** `pnpm --filter @hub/db test` → FAIL.
- [ ] **Step 3: Implement** with `findFirst` / `create` / `update` / `deleteMany` only (the tenant client allows no `upsert` and no relation traversal). Compare repo names case-insensitively, as `findRepo` does.
- [ ] **Step 4: Run** `pnpm --filter @hub/db typecheck && pnpm --filter @hub/db test` → PASS.
- [ ] **Step 5: Suggested commit** `feat(db): tenant-scoped GitHub installation re-sync`

### Task 3: `linkGithubInstallation` in core

**Files:**

- Create: `packages/core/src/github/install.ts`
- Modify: `packages/core/src/github/index.ts` (export)
- Test: `packages/core/test/github/install.test.ts`

**Interfaces:**

- Consumes: `GithubApp.getInstallation` (Task 1), `GithubClient.listRepositories` (existing), `GithubInstallsRepo.save` (Task 2), `AuditRepo.append`.
- Produces:

```ts
export const MAX_INSTALL_REPOS = 500;
export type LinkResult = { kind: "linked"; repos: number } | { kind: "pending" };
export class InstallLinkError extends Error {
  readonly kind: "not_usable" | "too_many_repos" | "upstream";
}
export function linkGithubInstallation(
  deps: {
    app: Pick<GithubApp, "getInstallation">;
    github: Pick<GithubClient, "listRepositories">;
    installs: GithubInstallsRepo;
    audit: Pick<AuditRepo, "append">;
    appId: string;
  },
  input: { installationId: string; setupAction: "install" | "update" | "request"; traceId: string },
): Promise<LinkResult>;
```

- [ ] **Step 1: Write failing tests:**
  - `setupAction: "request"` → `{ kind: "pending" }`, with no GitHub call and no write.
  - `appId` mismatch → `not_usable`. Suspended → `not_usable`. In both cases `save` and `audit` are never called.
  - Repos over 2 pages are all saved, as `owner/repo`.
  - More than 500 → `too_many_repos`, `save` is never called.
  - A `GithubError` from either call → `upstream`, nothing saved.
  - Success → `save` once, then one audit entry `{ actorId: "github-setup", action: "github.installation_linked", target: "github:installation:123", outcome: "ok", traceId, metadata: { repos: 2, setupAction: "install" } }`, and the result is `{ kind: "linked", repos: 2 }`.
- [ ] **Step 2: Run** `pnpm --filter @hub/core test` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm --filter @hub/core typecheck && pnpm --filter @hub/core test` → PASS.
- [ ] **Step 5: Suggested commit** `feat(core): link a verified GitHub installation to an org`

### Task 4: State signer, routes and wiring

**Files:**

- Create: `apps/server/src/github/state.ts`, `apps/server/src/github/routes.ts`
- Modify:
  - `apps/server/src/env.ts`: `GITHUB_APP_SLUG`, required together with `GITHUB_APP_ID` / `GITHUB_APP_PRIVATE_KEY`, pattern `^[a-z0-9-]+$`; tests too.
  - `apps/server/src/app.ts`: register the routes when GitHub is configured.
  - `apps/server/src/index.ts` / `deps.ts`: wiring.
  - `docs/threat-model.md`: row 5 for the ownership gap, closed by #4, and row 4 for the App JWT used only inside `@hub/integrations`.
- Test: `apps/server/test/github-state.test.ts`, `apps/server/test/github-routes.test.ts` (Fastify `inject`, with fakes for `linkGithubInstallation` deps)

**Interfaces:**

- Consumes: `linkGithubInstallation` (Task 3), `McpAuthenticator`, `app.mcpProvidersChanged`.
- Produces:

```ts
// state.ts
export const STATE_TTL_SECONDS = 600;
export interface InstallStates {
  issue(orgId: string): string;
  /** The org, or null for a bad, expired or already used state (it is then used up). */
  consume(state: string): string | null;
}
export function createInstallStates(master: MasterKey, now?: () => number): InstallStates;
```

- [ ] **Step 1: Write failing tests:**
  - `github-state.test.ts`:
    - Round trip returns the org.
    - A second `consume` → null.
    - At `now + 601 s` → null.
    - One flipped signature byte → null.
    - A state signed with another master key → null.
    - Garbage, an empty string, or a missing `.` → null, without throwing.
  - `github-routes.test.ts`:
    - `/github/install` with no authenticator → 401. With dev auth → 302 to `https://github.com/apps/<slug>/installations/new?state=…`, whose state consumes to the dev org.
    - `/github/setup` with a bad state → 400 with the fixed text, and the link deps are never called.
    - A valid state with `setup_action=install` → 200 `GitHub connected: 2 repositories…`, and `mcpProvidersChanged` is called once with the state's org.
    - `pending` → 200 waiting text, and no notice.
    - `InstallLinkError("not_usable")` → 400. `upstream` → 502.
    - A non-numeric `installation_id` → 400.
    - An `installation_id` or state value never appears in any log line.
    - A listen stream open for org B hears nothing when org A's install completes. This reuses the task 8 two-tenant pattern.
- [ ] **Step 2: Run** `pnpm --filter @hub/server test` → FAIL.
- [ ] **Step 3: Implement** `state.ts` (HKDF → HMAC, `timingSafeEqual`, an in-memory used-nonce map pruned on each call) and `routes.ts`. Register in `buildApp` only when deps include the GitHub install pieces. `index.ts` builds `createGithubApp(env.GITHUB_APP)` and passes it in.
- [ ] **Step 4: Run** `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check` → all PASS. Then count real changed lines (`git diff --stat main -- '*.ts' ':!*test*'`); if over ~400, stop and report.
- [ ] **Step 5: Suggested commit** `feat(server): dev GitHub App install flow with signed state`

## Open items for the reviewer

- No unique index on `(org_id, provider, external_account_id)` (decision 5). If the reviewer wants it, it's a small additive migration, but it goes against the spec's "No migration".
- The same installation can be linked to two orgs (the ownership gap, decision 2), because `forOrg` can't see other orgs. #4 closes it.
- Webhooks (installation deleted, repositories changed) are a follow-up issue. Until then a revoked installation fails at token mint with `no_installation`, and the tools stay listed until the integration's status changes.
- Manual check for task 12: create a GitHub App with Setup URL `http://localhost:4000/github/setup`, set the `GITHUB_APP_*` env vars, open `/github/install`, pick two repos, then call `github_list_repos` from MCP Inspector.

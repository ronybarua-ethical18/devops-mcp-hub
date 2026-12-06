<!-- Implementation plan for roadmap issue #4 (Phase 4: MCP authorization) and its sub-issues #37–#39.
     Written before coding, as CLAUDE.md rule 17 requires; it argues from the design in docs/superpowers/specs/. -->

# Phase 4: MCP authorization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `/mcp` accepts only Auth0 access tokens issued for the hub and takes the caller's org from the token, closing Gate B.

**Architecture:** The hub becomes an OAuth resource server. A `jose` JWT verifier plugs into the SDK's `verifyBearerToken` / `bearerAuthChallengeResponse`; a narrow `@hub/db` identity repo maps the token's `sub` to `{ userId, orgId }` and records the client. `/mcp` gets an "auth gate" that either yields a caller or a ready HTTP answer (`401`, `403`, `500`); dev auth stays only where Auth0 is not configured, plus `/github/*` and `--stdio`.

**Tech Stack:** TypeScript (strict, ESM), Fastify + Hono, `@modelcontextprotocol/server` 2.4.0, `jose` 6.2.16, Prisma 7.10.1, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-03-phase-4-mcp-authorization-design.md`

**Branch:** `4-phase-4-mcp-authorization-resource-server-and-claude-oauth-login`. One PR, `Closes #37`, `Closes #38`, `Closes #39`, `Closes #4`. Claude does not commit or push: each commit point below gives a suggested message for the user.

## Global Constraints

- MCP spec 2026-07-28 only; SDK `@modelcontextprotocol/server` exactly 2.4.0 (ADR 0001).
- `jose` exactly `6.2.16` (same pin as `packages/integrations`); no other new dependency.
- Gate B client: Claude Code against `http://localhost:4000/mcp`. MCP resource URL = Auth0 API identifier = token audience = `http://localhost:4000/mcp`.
- Users are matched by Auth0 `sub` only, never by email.
- Allowed signing algorithm: `RS256` only.
- Required scope: `hub:read` (one constant, `HUB_READ_SCOPE`, in `apps/server/src/mcp/oauth.ts`).
- Valid token + unknown user or no membership → `403`, never `401`.
- With Auth0 configured, `DEV_AUTH` never authenticates `/mcp`.
- URLs in `WWW-Authenticate` and the metadata document come from config, never from the request.
- The hub never fetches a client's CIMD document.
- No token, secret or env value in logs, error bodies, tool output or committed files. `.env.local` is read only after asking the user each time.
- Every new or edited file starts with a two-line plain-words purpose comment (not JSON, generated files or applied migrations).
- Before each commit point: `pnpm typecheck && pnpm test`, `pnpm lint`, `pnpm format:check`.

## Review Focus

1. **Auth0 unreachable (JWKS fetch times out or fails):** the request gets `500 server_error`, not `401`, so clients don't loop through sign-in during an outage. Pinned in Task 4.
2. **A token signed with a key not in the JWKS (unknown `kid`) or a JWT with `alg: HS256` using the public key as secret:** `401`. Pinned in Task 4.
3. **`Authorization` header present but not `Bearer`, or `Bearer` with an empty token:** `401` with the metadata URL, never `500`. Pinned in Task 5.
4. **An open `subscriptions/listen` stream outlives its token:** the server ends it when `exp` passes. Pinned in Task 5.
5. **Client-recording failure (database down for that one write):** the request still succeeds and the failure is logged without the token. Pinned in Task 5.

---

## Commit 1 (#37): checks and database

### Task 1: Auth0 and client checks (user + Claude, by hand; blocking)

**Files:**

- Create: `docs/adr/0007-hosted-authorization-server.md` (draft: Context, Checks, Decision; finished in Task 6)

No code depends on unverified Auth0 behaviour: if any check fails, stop and bring the result to the user before Task 2.

- [ ] **Step 1 (user): Auth0 tenant.** Create a tenant. Create an API: name `DevOps MCP Hub`, identifier `http://localhost:4000/mcp`, signing algorithm RS256, permission `hub:read`, RBAC on with "Add Permissions in the Access Token". Turn on Client ID Metadata Documents in the tenant settings. Create your own user (database connection). Put `AUTH0_ISSUER=https://<tenant>.<region>.auth0.com/` and `MCP_RESOURCE_URL=http://localhost:4000/mcp` in `.env.local`.
- [ ] **Step 2 (Claude, after asking to read `.env.local`): discovery.** `curl -s "${AUTH0_ISSUER}.well-known/oauth-authorization-server"`. Expected: JSON with `issuer` equal to `AUTH0_ISSUER`, `jwks_uri`, `code_challenge_methods_supported` containing `S256`, and `client_id_metadata_document_supported: true`. Record these four facts in the ADR.
- [ ] **Step 3 (user + Claude): token shape.** In the API's Test tab (or any test application authorized for the API), get an access token. Claude decodes only its header and payload (never prints the token itself) and records: `alg` = `RS256`, `iss`, `aud` includes `http://localhost:4000/mcp`, `exp` present, where the scope lives (`scope` string or `permissions` array), and which claim holds the client id (`client_id` or `azp`). Note in the ADR whether Auth0 honours the RFC 8707 `resource` parameter in `/authorize` and `/oauth/token` (from Auth0's docs; confirmed by hand in Task 6's curl walk).
- [ ] **Step 4 (user + Claude): Claude Code speaks 2026-07-28.** With today's dev auth (`DEV_AUTH` set, no `AUTH0_*` yet in the server's env), start the server and run `claude mcp add --transport http hub-dev http://localhost:4000/mcp`, then ask Claude Code to call `hub_whoami`. Expected: it returns the dev org. If Claude Code fails on the protocol version, stop: Gate B can't pass with ADR 0001's modern-only rule.
- [ ] **Step 5: write the ADR draft** with the facts from steps 2–4 and no secret values.

### Task 2: `users.auth_subject` and the identity repo

**Files:**

- Modify: `packages/db/prisma/schema.prisma` (model `User`: add `authSubject String? @unique @map("auth_subject")`)
- Create: `packages/db/prisma/migrations/20261203000000_users_auth_subject/migration.sql` (via `prisma migrate dev --create-only --name users_auth_subject`, then rename the folder timestamp to match; additive: one nullable column plus a unique index)
- Create: `packages/db/src/repositories/identity.ts`
- Modify: `packages/db/src/index.ts` (export `createIdentityRepo`, `type IdentityRepo`, `type CallerIdentity`)
- Test: `packages/db/test/identity-repo.test.ts`, `packages/db/test/db.integration.test.ts` (new `describe.skipIf(!url)` block)

**Interfaces:**

- Produces:
  ```ts
  export interface CallerIdentity {
    userId: string;
    orgId: string;
  }
  export interface IdentityRepo {
    /** The user with this Auth0 subject and their one org, or null (no user, or no membership). */
    findCaller(authSubject: string): Promise<CallerIdentity | null>;
    /** Insert the client on first sight, otherwise bump last_seen_at. */
    recordClient(clientId: string): Promise<void>;
  }
  export function createIdentityRepo(prisma: PrismaClient): IdentityRepo;
  ```

This repo runs before the tenant is known, so it uses the raw client on the global `User` and `McpClient` models and reads only the caller's own membership. It is not added to `forOrg`.

- [ ] **Step 1: Write the failing unit tests** in `identity-repo.test.ts` with a fake `PrismaClient` (only `user.findUnique` and `mcpClient.upsert`):
  - `"returns the user and their org for a known subject"`: fake returns `{ id: "u1", memberships: [{ orgId: "o1" }] }` → `{ userId: "u1", orgId: "o1" }`; asserts `findUnique` was called with `where: { authSubject: "auth0|abc" }` and a `select` that reads only `id` and `memberships.orgId`.
  - `"returns null for an unknown subject"`: fake returns `null` → `null`.
  - `"returns null for a user without a membership"`: `memberships: []` → `null`.
  - `"records a new client and bumps last_seen_at for a known one"`: `recordClient("https://claude.ai/oauth/client.json")` calls `upsert` with `where: { clientId }`, `create: { clientId }`, `update: { lastSeenAt: expect.any(Date) }`.
- [ ] **Step 2: Run** `pnpm --filter @hub/db test -- identity-repo` → FAIL (module not found).
- [ ] **Step 3: Implement** the schema change, the migration, `createIdentityRepo`, and the exports.
- [ ] **Step 4: Run** `pnpm --filter @hub/db test -- identity-repo` → PASS.
- [ ] **Step 5: Add Postgres cases** in `db.integration.test.ts`, `describe.skipIf(!url)("identity lookup against Postgres", ...)`: two orgs, a user in each with different `auth_subject`; `findCaller` returns each user's own org; an unknown subject → `null`; a second user with the same `auth_subject` is refused by the unique index; `recordClient` twice leaves one row with a later `last_seen_at`.
- [ ] **Step 6: Run** `pnpm typecheck && pnpm test` → PASS (Postgres cases skip without `TEST_DATABASE_URL`; run them once with it if the user agrees).

**Commit point 1.** Suggested message: `feat(db): look up a caller by Auth0 subject and record MCP clients; ADR 0007 draft (#37)`

---

## Commit 2 (#38): token verification on `/mcp`

### Task 3: Auth0 env group

**Files:**

- Modify: `apps/server/src/env.ts`
- Test: `apps/server/test/env.test.ts`

**Interfaces:**

- Produces: `Env.OAUTH?: { issuer: string; resource: URL }`, set only when both `AUTH0_ISSUER` and `MCP_RESOURCE_URL` are present.

Rules: both or neither (same "required together" group as the others). `AUTH0_ISSUER` must be an `https:` URL ending in `/`. `MCP_RESOURCE_URL` must be an `http:` or `https:` URL with no query or fragment; `http:` is allowed only when its host is `localhost`, `127.0.0.1` or `[::1]`.

- [ ] **Step 1: Write failing tests:** `"accepts the Auth0 group and exposes OAUTH"`, `"refuses AUTH0_ISSUER without MCP_RESOURCE_URL, naming the missing variable"`, `"refuses an http issuer"`, `"refuses an issuer without a trailing slash"`, `"refuses an http resource URL on a non-local host"`, `"never prints the values"` (the `EnvError` message holds names only).
- [ ] **Step 2: Run** `pnpm --filter @hub/server test -- env` → FAIL.
- [ ] **Step 3: Implement** in the zod schema and `loadEnv`.
- [ ] **Step 4: Run** → PASS.

### Task 4: JWT verifier and protected resource metadata

**Files:**

- Create: `apps/server/src/mcp/oauth.ts`
- Modify: `apps/server/package.json` (add `"jose": "6.2.16"`; then `pnpm install`)
- Test: `apps/server/test/oauth.test.ts`

**Interfaces:**

- Consumes: `OAuthTokenVerifier`, `AuthInfo`, `OAuthError`, `OAuthErrorCode`, `getOAuthProtectedResourceMetadataUrl` from `@modelcontextprotocol/server`; `JWTVerifyGetKey` from `jose`.
- Produces:
  ```ts
  export const HUB_READ_SCOPE = "hub:read";
  export interface OAuthConfig {
    issuer: string;
    resource: URL;
  }
  /** jose-backed verifier; AuthInfo.extra.sub carries the subject. */
  export function createJwtVerifier(config: OAuthConfig, keys: JWTVerifyGetKey): OAuthTokenVerifier;
  /** RFC 9728 document, built from config only. */
  export function protectedResourceMetadata(config: OAuthConfig): {
    resource: string;
    authorization_servers: string[];
    scopes_supported: string[];
    bearer_methods_supported: string[];
  };
  /** Where the document is served and advertised: getOAuthProtectedResourceMetadataUrl(config.resource). */
  export function metadataUrl(config: OAuthConfig): string;
  ```

Verifier behaviour: `jwtVerify(token, keys, { issuer, audience: resource.href, algorithms: ["RS256"], requiredClaims: ["exp", "sub"] })`. Returns `AuthInfo` with `token`, `clientId` from `client_id` else `azp` (empty string if neither), `scopes` from `permissions` (array) else `scope` split on spaces, `expiresAt` = `exp`, `resource` = `config.resource` (jose has already checked `aud`), `extra: { sub }`. Any jose verification failure → `new OAuthError(OAuthErrorCode.InvalidToken, "invalid token")` (fixed text: jose messages can quote claims). A JWKS fetch failure or timeout (`JWKSTimeout`, `JWKSInvalid`, network errors from the key getter) → `new OAuthError(OAuthErrorCode.ServerError, "authorization server unreachable")`.

- [ ] **Step 1: Write failing tests** with a local RS256 key pair (`generateKeyPair`), `createLocalJWKSet`, and a `sign(claims, opts?)` helper (`SignJWT`, default claims: `iss`, `aud`, `sub: "auth0|u1"`, `exp: now+300`, `permissions: ["hub:read"]`, `azp: "https://client.example/cimd.json"`):
  - `"accepts a valid token and maps sub, client id, scopes, expiry and resource"`
  - `"reads scopes from a space-separated scope claim when permissions is absent"`
  - `"refuses a bad signature"` (signed by a second key pair) → `OAuthError` code `invalid_token`
  - `"refuses a key id not in the JWKS"`
  - `"refuses the wrong issuer"`, `"refuses the wrong audience"`, `"refuses an expired token"`, `"refuses a token without exp"`, `"refuses a token without sub"`
  - `"refuses alg none"` (hand-built unsigned JWT) and `"refuses HS256 signed with the public key"`
  - `"maps a JWKS timeout to server_error, not invalid_token"` (key getter that throws `new errors.JWKSTimeout()`)
  - `"never puts the token or claims in the error message"`
  - `"builds the metadata document and URL from config"`: `resource` = `http://localhost:4000/mcp`, `authorization_servers` = `[issuer]`, `scopes_supported` = `["hub:read"]`, `bearer_methods_supported` = `["header"]`; `metadataUrl` = `http://localhost:4000/.well-known/oauth-protected-resource/mcp`.
- [ ] **Step 2: Run** `pnpm --filter @hub/server test -- oauth` → FAIL.
- [ ] **Step 3: Implement** `oauth.ts`.
- [ ] **Step 4: Run** → PASS.

### Task 5: The `/mcp` auth gate, routes and wiring

**Files:**

- Modify: `apps/server/src/mcp/auth.ts` (add the gate types and two gates; `McpAuthenticator` and `createDevAuthenticator` stay for `/github/*`)
- Modify: `apps/server/src/mcp/http.ts` (`McpAppDeps.authenticator` becomes `gate: McpGate | undefined`; listen streams end at `expiresAt`)
- Modify: `apps/server/src/app.ts` (`AppDeps.oauthMetadata?: { url: string; document: object }`: serve it at the URL's path and at `/.well-known/oauth-protected-resource`, GET only, public)
- Modify: `apps/server/src/deps.ts` (add `mcpGateFor`)
- Modify: `apps/server/src/index.ts` (use `mcpGateFor`; pass `oauthMetadata` when `env.OAUTH` is set)
- Modify: `apps/server/src/github/routes.ts:23-24` (comment: stays dev-only until #7, not #4)
- Test: `apps/server/test/mcp-auth.test.ts` (new), `apps/server/test/mcp-http.test.ts` (setup switches to gates; new cases)

**Interfaces:**

- Consumes: `createJwtVerifier`, `metadataUrl`, `protectedResourceMetadata`, `HUB_READ_SCOPE`, `OAuthConfig` (Task 4); `IdentityRepo` (Task 2); `Env.OAUTH` (Task 3); `verifyBearerToken`, `bearerAuthChallengeResponse` (SDK); `createRemoteJWKSet` (`jose`).
- Produces:
  ```ts
  // auth.ts
  export type GateResult =
    { ok: true; caller: Caller; expiresAt?: number } | { ok: false; response: Response };
  export interface McpGate {
    check(request: Request): Promise<GateResult>;
  }
  /** Wraps a Caller | null authenticator (dev auth): null → 401 {"error":"unauthenticated"}. */
  export function gateFrom(authenticator: McpAuthenticator): McpGate;
  export interface OAuthGateDeps {
    config: OAuthConfig;
    verifier: OAuthTokenVerifier;
    identity: IdentityRepo;
    /** Reason and client id only; never the token. */
    logAuthFailure: (reason: string, details: { clientId?: string }) => void;
  }
  export function createOAuthGate(deps: OAuthGateDeps): McpGate;
  // deps.ts
  /** Auth0 configured → the OAuth gate (DEV_AUTH ignored); else DEV_AUTH (dev/test only, env.ts enforces); else undefined. */
  export function mcpGateFor(env: Env, prisma: PrismaClient): McpGate | undefined;
  ```

OAuth gate behaviour: `verifyBearerToken(request.headers.get("authorization"), { verifier, expectedResource: config.resource, requiredScopes: [HUB_READ_SCOPE], resourceMetadataUrl: metadataUrl(config) })`. On throw → `{ ok: false, response: bearerAuthChallengeResponse(error, { requiredScopes: [HUB_READ_SCOPE], resourceMetadataUrl }) }` and `logAuthFailure(code)`. On success → `identity.findCaller(sub)`; `null` → `403` JSON `{ "error": "account_not_set_up", "error_description": "This account is not set up on this hub." }`. Otherwise `identity.recordClient(clientId)` without awaiting the request on it (catch → `logAuthFailure("client_record_failed", { clientId })`), and `{ ok: true, caller, expiresAt }`. `mcpGateFor` builds the verifier with `createRemoteJWKSet(new URL(".well-known/jwks.json", issuer), { timeoutDuration: 5000 })`.

In `http.ts`, a listen request with `expiresAt` gets `AbortSignal.timeout(max(0, expiresAt*1000 - Date.now()))` added to the `AbortSignal.any([...])` it already builds. `authInfo.clientId` passed to the handler stays the user id as today (tools read the caller from `extra`).

- [ ] **Step 1: Write failing unit tests** in `mcp-auth.test.ts` (local JWKS from Task 4's helper, fake `IdentityRepo`):
  - `"no Authorization header → 401 with resource_metadata in WWW-Authenticate"` (asserts the header contains `resource_metadata="http://localhost:4000/.well-known/oauth-protected-resource/mcp"`)
  - `"Basic auth or an empty Bearer token → 401, not 500"`
  - `"invalid token → 401 invalid_token"`
  - `"missing hub:read → 403 insufficient_scope"`
  - `"unknown subject → 403 account_not_set_up, not 401"`, `"user without membership → 403"`
  - `"valid token → caller from the identity repo and expiresAt from exp"`
  - `"JWKS unreachable → 500 server_error"`
  - `"records the client, and a recording failure still lets the request through"` (asserts `logAuthFailure("client_record_failed", ...)` and no token in its arguments)
  - `"gateFrom(dev) → caller; gateFrom(refusing) → 401 unauthenticated"`
  - `"mcpGateFor ignores DEV_AUTH when Auth0 is configured"` (env with both: the gate refuses a request with no token)
- [ ] **Step 2: Run** `pnpm --filter @hub/server test -- mcp-auth` → FAIL.
- [ ] **Step 3: Implement** `auth.ts` gates and `mcpGateFor`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Write failing HTTP tests** in `mcp-http.test.ts` (existing setup passes `gate: gateFrom(createDevAuthenticator(caller))`; new cases build the app with `createOAuthGate` over the local JWKS and a fake identity repo with two users in two orgs):
  - `"a client finds the auth server from a 401 alone"`: unauthenticated POST → `401`; GET the `resource_metadata` URL from the header → `200` with `resource` = `http://localhost:4000/mcp` and `authorization_servers` = `[issuer]`; the root `/.well-known/oauth-protected-resource` serves the same document
  - `"each token sees only its own org"`: SDK client with user A's token calls `hub_whoami` → org A; with user B's → org B
  - `"a listen stream ends when its token expires"`: token with `exp` = now + 2 s opens `subscriptions/listen`; the stream ends within 4 s and `pinnedListenCount()` returns to 0
  - `"the token never appears in logs"`: after a refused and an accepted request, the captured log lines contain neither token
- [ ] **Step 6: Run** `pnpm --filter @hub/server test -- mcp-http` → FAIL.
- [ ] **Step 7: Implement** the `http.ts`, `app.ts`, `index.ts` and `routes.ts` changes.
- [ ] **Step 8: Run** `pnpm typecheck && pnpm test` → PASS; `pnpm --filter @hub/mcp test -- tools-list-snapshot` unchanged.
- [ ] **Step 9 (user + Claude): Claude Code sign-in smoke check.** With `AUTH0_*` in `.env.local` and the user linked (README SQL from Task 6, run now), start the server; `claude mcp add --transport http hub http://localhost:4000/mcp`; Claude Code opens the Auth0 sign-in; after it, `hub_whoami` returns the dev org. If Claude Code can't sign in to a local HTTP resource, stop: the user decides on a tunnel with a fixed hostname (spec, "Gate B client").

**Commit point 2.** Suggested message: `feat(server): verify Auth0 access tokens on /mcp and take the org from the token (#38)`

---

## Commit 3 (#39): proof and docs

### Task 6: Walk-through, write-up, Gate B run, docs

**Files:**

- Modify: `docs/adr/0007-hosted-authorization-server.md` (finish: Decision, Consequences, the listen-stream membership gap)
- Modify: `docs/threat-model.md` (row 4: the hub's tokens are Auth0 JWTs checked for audience and never forwarded; row 5: tenant from the verified token's `sub`, unknown users `403`, install ownership gap open until #7, listen-stream membership gap; tool table unchanged)
- Modify: `README.md` (new "Sign in with Auth0 (development)" section: Task 1 step 1 tenant setup, the env variables, and the one-time SQL below; update "Connect GitHub" to say `/mcp` needs sign-in once Auth0 is set)
- Create: `docs/writeups/02-walking-the-mcp-oauth-flow.md`
- Modify: this plan (a Results section at the end, like Phase 3 task 12)

README SQL (the user's `sub` is shown on their Auth0 user page):

```sql
INSERT INTO users (id, email, auth_subject) VALUES (gen_random_uuid(), '<your email>', '<auth0 sub>')
  ON CONFLICT (email) DO UPDATE SET auth_subject = EXCLUDED.auth_subject;
INSERT INTO memberships (id, org_id, user_id)
  SELECT gen_random_uuid(), '<DEV_AUTH_ORG_ID>', id FROM users WHERE auth_subject = '<auth0 sub>'
  ON CONFLICT (user_id) DO NOTHING;
```

- [ ] **Step 1 (Claude, user signs in): curl walk.** `POST /mcp` without a token → `401` and `WWW-Authenticate`; GET the metadata document; GET Auth0's `/.well-known/oauth-authorization-server`; build an authorize URL with PKCE (`S256`), `resource=http://localhost:4000/mcp`, `scope=hub:read`, and a CIMD `client_id`; the user signs in and pastes back the `code`; exchange it at `/oauth/token`; call `hub_whoami` with the token → the dev org. Record each request and response shape with tokens, codes and verifiers replaced by `<redacted>`.
- [ ] **Step 2: Write-up #2** from step 1, in the style of `docs/writeups/01-mcp-on-the-wire.md`.
- [ ] **Step 3 (user + Claude): Gate B run.** Claude Code, signed in through Auth0, calls `github_list_pull_requests` on a connected repo and gets PRs. Record in this plan's Results section: client version, server commit, the four checks (401 alone finds the AS; sign-in; `hub_whoami` org; PR list), and a leak check of the server log.
- [ ] **Step 4: Docs:** finish ADR 0007 and README. Threat-model rows 4 and 5 were updated with the PR review fixes; recheck them against the curl walk.
- [ ] **Step 5 (user approves the text first): issue #7.** Add two task lines: "Sign-up on first login: create the user and org from the Auth0 subject" and "Connections screen closes the install ownership gap (threat-model row 5)".
- [ ] **Step 6: Run** `pnpm typecheck && pnpm test`, `pnpm lint`, `pnpm format:check` → all pass.

**Commit point 3.** Suggested message: `docs: Phase 4 OAuth walk-through, write-up #2 and Gate B run (#39)`

## Before the PR

- [ ] PR description follows `.github/pull_request_template.md`, says why it is over ~400 lines, lists the new Auth0 config and that `/github/*` stays dev-only.
- [ ] `review-pr` review, then a second pass on review-guide pass 1 only (tenant isolation, auth, secrets).
- [ ] The Gate B run in Task 6 is done on the final commit.

## Results (2026-12-06)

Run against the hub at commit `ffa79b8` (commits 1 and 2 plus the review fixes; commit 3 adds only docs), on a local server with `.env.local`, Auth0 development tenant, Claude Code v2.1.337.

**Gate B**

| Check                                                 | Result                                                                                                                                                                                       |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A client finds the auth server from a `401` alone     | Pass. Claude Code followed `resource_metadata` in `WWW-Authenticate` to the metadata document and opened Auth0's authorize page.                                                             |
| Sign-in                                               | Pass, after one Auth0 fix (below). Login, consent for `hub:read`, callback on Claude Code's random loopback port.                                                                            |
| `hub_whoami` returns the org                          | Pass. The org is `DEV_AUTH_ORG_ID`, found from the token's `sub` alone.                                                                                                                      |
| Claude connects through OAuth and lists pull requests | Pass. `github_list_pull_requests` on `ronybarua-ethical18/ai-knowledge-hub` returned its 8 pull requests. On `ronybarua-ethical18/devops-mcp-hub` (not connected) it got `repo_not_allowed`. |
| Leak check of the server log                          | Pass. No JWT-shaped string, no `Bearer` value, no auth refusal.                                                                                                                              |

**Curl walk (Task 6 step 1):** all six steps passed: `401` with `resource_metadata` → protected resource metadata → Auth0 metadata → authorize with PKCE `S256`, `resource` and Claude Code's CIMD `client_id` → token (RS256, `aud` = `http://localhost:4000/mcp`, `hub:read`, 24 h, no client secret) → `hub_whoami` `200` with the dev org. The `resource` parameter alone, with no `audience`, gave the right audience. Recorded in `docs/writeups/02-walking-the-mcp-oauth-flow.md`.

**The Auth0 authorize error (Task 5 step 9 was blocked on it):** `invalid_request : Unknown client: https://claude.ai/oauth/claude-code-client-metadata`. The tenant advertised CIMD ("Client ID Metadata Document Registration" on) but had "CIMD with Dynamic Registration" off, so Auth0 refused every CIMD client it had not seen. Fixed in the tenant, not in code: Claude Code imported from its CIMD URL, granted `hub:read` for user-delegated access only, login connection promoted to domain level. Recorded in ADR 0007 and the README.

**Seen, not fixed here (follow-ups):**

- Every `/mcp` request reads the database (`findCaller`, providers), about 250 ms per query from the development machine, and a new connection costs about 3 s. When Claude Code reconnects with several requests at once, its 5-second "version negotiation probe" can time out, though later calls work. Raising the pool's idle timeout and making `findCaller` one query would help.
- In a second Claude Code session the probe timed out after one `400` answer to its 2025-era request, with no further request reaching the hub. Not understood yet.
- The user named by `DEV_AUTH_USER_ID` doesn't exist in the development database. It doesn't matter for `/mcp` with Auth0 set, but does for `--stdio` and `/github/install`.
- The consent screen reads "Read: hub your read": the `hub:read` permission's description in Auth0 needs better text.
- The tenant is on a trial that ends about 2026-12-25. Check that CIMD works on the Free plan before then (ADR 0007).

<!-- Design for Phase 4 (issue #4, sub-issues #37–#39): the hub becomes an OAuth resource server, so MCP clients sign in through Auth0.
     Agreed in conversation on 2026-12-03; the Phase 4 plan in docs/superpowers/plans/ is written from this document. -->

# Phase 4: MCP authorization — design

## Intent

Today `/mcp` trusts a fixed caller from `.env.local` (`DEV_AUTH`). Phase 4 replaces that with real sign-in:

- An MCP client (Claude, ChatGPT, Cursor, MCP Inspector, any client that speaks MCP authorization) finds the hub's sign-in service from a `401` alone.
- The user signs in at Auth0. The client gets an access token for the hub.
- The hub checks that token on every request and takes the org from it, never from what the client sends.

This closes Gate B: "Claude connects through OAuth and lists pull requests through the hub", and "a client finds the auth server from a 401 alone".

**Why it matters:** this is a portfolio project. Tenant isolation and keeping the two token worlds apart (the hub's tokens for clients, provider tokens for GitHub and the rest) are what the hub exists to show. A reviewer reading this phase should see a careful resource server, not a login demo.

## Goals

1. `/mcp` accepts only Auth0 access tokens issued for the hub: valid signature, issuer, audience = the hub's MCP URL, not expired, required scope present.
2. `401` responses point to `/.well-known/oauth-protected-resource`, which names Auth0 as the authorization server.
3. Token subject → user → org, server-side only.
4. Connecting clients are recorded in `mcp_clients`.
5. Authorization tests for every way a token can be wrong, with no real Auth0 in unit tests.
6. The full flow walked by hand with curl, write-up #2, and the Gate B run recorded.

## Non-goals (Phase 4)

- **Self-serve sign-up.** No user or org is created on first sign-in. Users are added by hand with documented SQL. Sign-up comes with the dashboard login in Phase 7 (#7).
- **Connecting GitHub to a real user's org.** `/github/install` stays dev-only, as in Phase 3. It moves to the Phase 7 Connections screen, which also closes the install ownership gap (threat-model row 5).
- **Dashboard login, sessions, cookies.** Phase 7.
- **Write scopes.** All tools are read-only today. Write scopes come with approvals (Phase 9).
- **A second identity provider.** Auth0 only.

## Anti-goals (would be a failure even if it works)

- The org or user is taken from tool arguments, the request body, the query string, or any header other than the verified token.
- A user is matched by email. Emails change and aren't always verified, so an email match lets a stranger reach someone else's org.
- `DEV_AUTH` can authenticate `/mcp` once Auth0 is configured.
- The client's token is passed to GitHub or any other provider, or appears in logs, errors or tool output.
- A valid token for an unknown user gets `401`. Clients answer `401` by signing in again, so this loops forever.

## Constraints

- MCP spec 2026-07-28, SDK `@modelcontextprotocol/server` 2.4.0 pinned (ADR 0001). The SDK already has `verifyBearerToken`, `bearerAuthChallengeResponse` and `requireScopes`; use them rather than hand-writing the challenge.
- `jose` 6.2.16 is already pinned in `packages/integrations`. The verifier uses the same pinned version; no new library.
- Every query goes through `packages/db`. Schema changes are Prisma migrations, additive only.
- Unit tests never call Auth0: a local key pair and JWKS stand in for it.
- No secret values printed, logged or committed. `.env.local` is read only after asking the user each time.

## Approaches considered

How the Auth0 user reaches an org that has GitHub connected:

| Approach                               | What it means                                                                                                                                               | Trade-off                                                                                                                                                                         |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. Browser sign-in on the install page | `/github/install` signs the browser in at Auth0, then installs onto the user's real org; new users get an org on first sign-in                              | Real flow, closes row 5. But it builds cookie sessions and a callback, a slice of the Phase 7 dashboard, early.                                                                   |
| B. Install link from a tool            | A new tool returns the signed one-time install link to the token-authenticated caller                                                                       | Closes row 5 without cookies. But it adds a tool the issue doesn't ask for, and the Phase 7 Connections screen will do the same job.                                              |
| **C. Hand-linked users (chosen)**      | No automatic sign-up. The user's row (with their Auth0 subject) and membership in the dev org are added once with documented SQL; unknown users are refused | Exactly what #4 asks for, fails closed, nearly nothing thrown away later: Phase 7 replaces "refuse unknown user" with "create user and org". Gap: row 5 stays open until Phase 7. |

**Chosen: C**, because the project builds only what the current issue asks, and the Phase 7 dashboard (session login and Connections screen) is where sign-up and GitHub connect belong.

Hosted authorization server: **Auth0**, chosen over WorkOS AuthKit and Keycloak because its Client ID Metadata Documents (CIMD) support is generally available (May 2026). This is confirmed by hand before any code, and recorded in ADR 0007.

## Design

### Request flow on `/mcp`

1. Host/Origin validation runs first, as today.
2. No `Authorization: Bearer` header, or a token that fails any check → `401` with `WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource"` (and `error="invalid_token"` when a token was present).
3. Token valid but missing the required scope → `403` with `error="insufficient_scope"` and the scope named.
4. Token valid, but no user has that subject, or the user has no membership → `403` with a clear JSON message ("this account is not set up on this hub"). Not `401`.
5. Otherwise the caller is `{ orgId, userId }` from the database, the client is recorded in `mcp_clients`, and the request continues exactly as in Phase 3.

**URLs come from config, never from the request (my call).** The `resource_metadata` URL in `WWW-Authenticate` and the `resource` field of the metadata document are built from the configured MCP resource URL. Building them from the request's `Host` would let a forged Host header point a client at the wrong place, and gives a different answer behind a tunnel.

**Long-lived `subscriptions/listen` streams (my call).** A request is checked once, when it arrives (ADR 0004). A listen stream opened with a valid token is closed by the server when that token's `exp` passes; the client reconnects with a fresh token. A user removed from an org mid-stream keeps that org's tool-list change notices until the stream closes (at most the token's lifetime). Phase 4 has no way to remove a membership except SQL, so this gap is written in ADR 0007 and threat-model row 5 rather than built.

**CIMD documents are not fetched by the hub (my call).** Auth0 fetches and checks the client's metadata document; the hub only records the client id from the token. Fetching client-supplied URLs from the hub would be an SSRF risk (threat-model row 6).

### Token checks

- Signature against Auth0's JWKS (`jose` `createRemoteJWKSet`: cached keys, refetch on unknown `kid`, request timeout).
- `iss` = the configured Auth0 issuer, exactly.
- `aud` contains the configured MCP resource URL (the hub's public `/mcp` URL).
- `exp` in the future; tokens without `exp` are refused (the SDK requires it too).
- Allowed algorithms fixed to Auth0's signing algorithm (RS256); `none` and HS* refused.
- Required scope: one read scope for the hub's current tools. The exact name is the builder's call, recorded in ADR 0007.

### Identity mapping

- Migration: `users.auth_subject`, nullable, unique. Holds the token's `sub` (Auth0 subject, for example `auth0|abc123`).
- A `packages/db` lookup: `auth_subject` → `{ userId, orgId }` through `memberships`. This is the one query that runs before the tenant is known, so it takes no org and returns only those two ids. It is not a general user repository.
- One org per user (the existing `memberships.user_id` unique rule), so there is no org choice to make.

### Client recording

- `mcp_clients` keyed by the client id from the token (with CIMD, the client id is the client's metadata document URL). Insert on first sight, update `last_seen_at` after.
- Which claim holds the client id in Auth0's tokens (`client_id` or `azp`) is confirmed in the Auth0 check and written in ADR 0007.
- A failure to record the client is logged and does not fail the request: it is bookkeeping, not authorization.

### Which login serves which route

| Route                                   | Authentication                                                                                                                                          |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/mcp`                                  | Auth0 token only, whenever Auth0 is configured. With no Auth0 config: `DEV_AUTH` in development and test, as today; otherwise every request gets `401`. |
| `/.well-known/oauth-protected-resource` | Public.                                                                                                                                                 |
| `/github/install`, `/github/setup`      | Unchanged: `DEV_AUTH`, development and test only (Phase 7 moves this to the dashboard).                                                                 |
| `--stdio`                               | Unchanged: `DEV_AUTH` only.                                                                                                                             |

### Configuration

- New env group, all-or-nothing like the others: the Auth0 issuer URL and the hub's MCP resource URL. Checked at boot, values never printed.
- Auth0 tenant setup (the user does this): an API whose identifier is the MCP resource URL, RS256, CIMD turned on in the tenant settings, and the user's own account.

### Tests

Unit tests with a local key pair, a local JWKS and a fake user lookup:

- no token → `401` with the metadata URL in `WWW-Authenticate`
- bad signature, wrong issuer, wrong audience, expired, no `exp`, `alg: none` → `401`
- missing scope → `403 insufficient_scope`
- unknown subject, user without membership → `403`, not `401`
- two users in two orgs → each sees only their own org (`hub_whoami`), the cross-tenant case
- `DEV_AUTH` set and Auth0 configured → `/mcp` ignores `DEV_AUTH`
- the protected resource metadata document has the right `resource` and `authorization_servers`
- the token never appears in logs or error bodies

Postgres tests (with `TEST_DATABASE_URL`) for the subject lookup and client recording.

### Docs

- ADR 0007: hosted authorization server, with what the Auth0 and client checks showed.
- `docs/threat-model.md`: rows 4 and 5 updated. Row 5 says the install gap stays open until #7.
- README: Auth0 setup, and the one-time SQL that links the user's Auth0 subject to the dev org.
- Write-up #2: walking the MCP OAuth flow by hand.
- Issue #7 gets two lines: sign-up on first login, and closing threat-model row 5.

## Delivery

One PR for the whole phase, closing #37, #38, #39 and #4, in three commits a reviewer can read one at a time:

1. **Checks and database (#37):** Auth0 and client checks by hand, ADR 0007, the migration, the subject lookup and client recording, with tests. If the Auth0 or client check fails, work stops here for a decision.
2. **Token verification on `/mcp` (#38):** the metadata endpoint, the verifier, the `401` and `403` answers, the route wiring, the tests above, threat-model rows.
3. **Proof (#39):** the curl walk-through, write-up #2, the Gate B run with recorded results, README.

The PR goes over the review guide's ~400 lines of real code; its description says why. Before merging: typecheck, tests, lint and format pass; a `review-pr` review plus a second pass on security only; and the Gate B run by hand.

### The Auth0 and client checks: who does what

Nothing is set up in Auth0 yet. The checks are the plan's first, blocking step:

- **The user:** creates the Auth0 tenant and API, turns on CIMD, creates their own account, and signs in through the browser when the checks need it. Secrets go only in `.env.local`.
- **Claude:** asks before each use of `.env.local`, runs the token and client checks, records the results in ADR 0007 with no secret values: the token's `aud`, `iss`, scope claim, and which claim holds the client id (`client_id` or `azp`) and whether it is the CIMD URL.

Code that depends on those facts (the verifier's claim names, client recording) is written after the checks.

## Risks to check first

1. **Auth0 token shape.** Auth0 issues an opaque token unless the request names an API. The check must show a JWT with `aud` = the MCP URL when the client sends the MCP `resource` parameter. If Auth0 only honours its own `audience` parameter, that changes the design.
2. **Client support.** The Claude client used for Gate B must speak MCP 2026-07-28 (ADR 0001 rejects the legacy flow) and register through CIMD. If it can't, Gate B is blocked whatever the hub does.
3. **Local URL.** The audience is the URL the client uses. Gate B runs on `http://localhost:4000/mcp` (see "Gate B client"), which works only if Claude Code accepts a local HTTP resource with OAuth.

## Gate B client (decided)

**Claude Code against `http://localhost:4000/mcp`.** The MCP resource URL, the Auth0 API identifier and the token audience are all `http://localhost:4000/mcp`. `MCP_ALLOWED_HOSTS` keeps its localhost default. No tunnel.

Considered: claude.ai or Claude Desktop, which need a public HTTPS URL through a tunnel with a fixed hostname. Auth0 can't change an API's identifier once created, so a changing hostname means a new Auth0 API each time. A public demo on claude.ai belongs to Phase 12, on the real deployed server.

**Fallback:** if the client check in commit 1 shows Claude Code can't sign in to a local HTTP resource, work stops and the user decides on a tunnel with a fixed hostname before commit 2.

## Left to the builder

- The scope name, and how the authenticator interface reports `401` versus `403` (today it returns `Caller | null`).
- Where the verifier lives inside `apps/server` and how the JWKS is injected for tests.
- File layout, helper names, and test file names, following `.claude/rules/`.
- The exact wording of error messages, as long as none carries a token or says whether another org's resource exists.

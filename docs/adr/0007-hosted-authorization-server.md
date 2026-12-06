<!-- Decision record: the hub uses Auth0 as its hosted OAuth authorization server, and what the hand checks of 2026-12-03 showed.
     Drafted in Phase 4 task 1, finished in task 6 with the curl walk, the Claude Code sign-in and the Gate B run (2026-12-06). -->

# ADR 0007: Hosted authorization server (Auth0)

- **Status:** Proposed (accepted when Phase 4 merges)
- **Date:** 2026-12-03
- **Issue:** #4 (Phase 4: MCP authorization), sub-issue #37

## Context

Phase 4 makes the hub an OAuth resource server (design: `docs/superpowers/specs/2026-12-03-phase-4-mcp-authorization-design.md`). MCP clients find the authorization server from the hub's `401`, the user signs in there, and the hub checks the access token on every request.

The hub does not issue tokens itself. Running a correct authorization server (sign-in, consent, keys, PKCE, client registration) is a project of its own and not what the hub exists to show. The MCP spec 2026-07-28 expects the authorization server to support Client ID Metadata Documents (CIMD), so a client such as Claude Code can register itself without a sign-up step.

Options considered: Auth0, WorkOS AuthKit, Keycloak. Clerk and Stytch were dropped because their CIMD support could not be confirmed.

## Decision

Use **Auth0**, one development tenant, one API for the hub:

- API identifier (token audience) = the hub's MCP resource URL, `http://localhost:4000/mcp` in development.
- Signing algorithm RS256. The hub accepts only RS256.
- One permission, `hub:read`. RBAC on, permissions added to the access token.
- CIMD clients are registered by hand (Applications → Create Application → Import from URL), so only clients on that list can sign in. Today that is Claude Code (`https://claude.ai/oauth/claude-code-client-metadata`). "CIMD with Dynamic Registration" and Dynamic Client Registration both stay off.
- Each imported client is a third-party application with `hub:read` for user-delegated access and nothing for client (machine) or anonymous access.
- The login connection is promoted to domain level: third-party applications can't use a connection that isn't.
- Users get `hub:read` by direct assignment for now. Phase 7 decides how users created by sign-up get it.

## Checks (2026-12-03, by hand)

No secret values are recorded here.

**Discovery** (`<issuer>.well-known/oauth-authorization-server`, same answers from `openid-configuration`):

| Fact                                    | Result                                                  |
| --------------------------------------- | ------------------------------------------------------- |
| `issuer`                                | equals `AUTH0_ISSUER` exactly, with the trailing `/`    |
| `jwks_uri`                              | `<issuer>.well-known/jwks.json`                         |
| `code_challenge_methods_supported`      | includes `S256` (also `plain`; clients must use `S256`) |
| `client_id_metadata_document_supported` | `true`                                                  |
| `registration_endpoint`                 | absent (DCR off, as intended)                           |
| `resource_parameter_supported`          | absent from the metadata                                |

The tenant's "Resource Parameter Compatibility Profile" is on: Auth0 reads `audience` first and falls back to the RFC 8707 `resource` parameter. The task 6 curl walk confirmed it: an authorize request with `resource` and no `audience` returned a token with `aud` = `http://localhost:4000/mcp`.

**Token shape** (a test access token for the API, from the dashboard's Test tab; a client-credentials token, so it carries no user):

| Fact      | Result                                                               | What the hub does with it                                          |
| --------- | -------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Format    | JWT, 3 segments, header `alg: RS256`, `typ: JWT`, `kid` present      | Verify against the JWKS by `kid`, RS256 only                       |
| `iss`     | equals `AUTH0_ISSUER`                                                | Exact match                                                        |
| `aud`     | the string `http://localhost:4000/mcp`                               | Must contain the MCP resource URL (user tokens may carry an array) |
| `exp`     | present; lifetime 86,400 s (24 h)                                    | Required; listen streams close at `exp`                            |
| Client id | in `azp`; no `client_id` claim                                       | `clientId` = `client_id`, else `azp`                               |
| Scopes    | `permissions` array (empty for this machine token); no `scope` claim | Read `permissions`, else split `scope`                             |
| `sub`     | `<client id>@clients` for a machine token                            | No user has that subject, so the hub answers `403`                 |

**Client support:** Claude Code v2.1.335, added with `claude mcp add --transport http`, connected to the hub on dev auth, listed the four tools, and called `hub_whoami`, which returned the dev org. The server log shows only POST requests from it, none refused as 2025-era, and an open `subscriptions/listen` stream: it speaks MCP 2026-07-28. On 2026-12-06, Claude Code v2.1.337 signed in through Auth0 against the local HTTP resource (`http://localhost:4000/mcp`), with its own loopback callback on a random port, which Auth0 accepted. The token it got carries `azp` = its CIMD URL, which the hub records in `mcp_clients`.

**Status of CIMD at Auth0:** the tenant settings label "Dynamic CIMD Registration" as Early Access, not generally available. Auth0 may change how it works. The tenant is on a trial that ends about 2026-12-25. Whether CIMD clients keep working on the Free plan after that is not yet checked.

**The first sign-in failed (2026-12-06).** Auth0's authorize page showed "Oops, something went wrong". The detail was `invalid_request : Unknown client: https://claude.ai/oauth/claude-code-client-metadata`. The tenant had "Client ID Metadata Document Registration" on, which only advertises `client_id_metadata_document_supported: true`, and "CIMD with Dynamic Registration" off, so Auth0 refused every CIMD client it had not seen. Importing Claude Code by hand fixed it, and no hub code changed.

## Consequences

- Clients find Auth0 from the hub's `401` alone, and the hub never sees a password or issues a token. The hub only verifies Auth0's RS256 tokens: issuer, audience = `MCP_RESOURCE_URL`, `exp`, `sub` and `hub:read`.
- A spec-following client needs nothing Auth0-specific: the RFC 8707 `resource` parameter is enough, and CIMD replaces signing up.
- Only imported clients can sign in. A new AI client (Cursor, VS Code, claude.ai) takes one import and one grant. Clients that only support Dynamic Client Registration can't sign in at all. Whether to open dynamic registration (any CIMD client, at the cost of consent phishing for `hub:read`) is decided before the hub is deployed (#12).
- The hub depends on Auth0 for sign-in and for its signing keys. If the keys can't be fetched, `/mcp` answers `500`, not `401`, so clients don't loop through sign-in during an outage.
- The hub depends on an Early Access Auth0 feature and a trial tenant. Check CIMD on the Free plan before the trial ends; if it isn't there, revisit this ADR (WorkOS AuthKit and Keycloak were the alternatives).
- Users are matched by `sub`, and until Phase 7 they are linked to an org by hand with SQL (README, "Sign in with Auth0").
- Machine (client-credentials) tokens for the hub's API pass signature, issuer and audience checks; the identity lookup (no user with that `sub`) is what refuses them.
- Until the Phase 7 dashboard, a user removed from an org keeps that org's tool-list change notices on an already open listen stream until it closes at the token's `exp` (at most 24 h). Memberships can only be changed by SQL today.

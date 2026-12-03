<!-- Decision record: the hub uses Auth0 as its hosted OAuth authorization server, and what the hand checks of 2026-12-03 showed.
     Draft from Phase 4 task 1; the Consequences section is finished in task 6 after the curl walk and the Gate B run. -->

# ADR 0007: Hosted authorization server (Auth0)

- **Status:** Proposed (draft; accepted when Phase 4 merges)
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
- Third-party applications (which is how CIMD clients arrive) get `hub:read` for user-delegated access and nothing for client (machine) access. Dynamic Client Registration stays off.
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

The tenant's "Resource Parameter Compatibility Profile" is on: Auth0 reads `audience` first and falls back to the RFC 8707 `resource` parameter. That the `resource` parameter alone yields a token for the hub is confirmed in the task 6 curl walk.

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

**Client support:** Claude Code v2.1.335, added with `claude mcp add --transport http`, connected to the hub on dev auth, listed the four tools, and called `hub_whoami`, which returned the dev org. The server log shows only POST requests from it, none refused as 2025-era, and an open `subscriptions/listen` stream: it speaks MCP 2026-07-28. Its OAuth sign-in against a local HTTP resource is checked in task 5.

**Status of CIMD at Auth0:** the tenant settings label "Dynamic CIMD Registration" as Early Access, not generally available. Auth0 may change how it works.

## Consequences

To be finished in task 6.

- Machine (client-credentials) tokens for the hub's API pass signature, issuer and audience checks; the identity lookup (no user with that `sub`) is what refuses them.
- Until the Phase 7 dashboard, a user removed from an org keeps that org's tool-list change notices on an already open listen stream until it closes at the token's `exp` (at most 24 h). Memberships can only be changed by SQL today.

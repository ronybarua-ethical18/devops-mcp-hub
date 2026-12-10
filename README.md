<!-- The front page of the repo: what the hub is, how the code is laid out, how to run it (over stdio, connecting
     GitHub and Vercel and signing in with Auth0 in development) and how work is branched.
     Start here; the roadmap gates at the bottom say what each phase must prove. -->

# DevOps MCP Hub

An MCP gateway that lets AI agents investigate bad deployments across GitHub, Vercel, Sentry and PostgreSQL, with tenant isolation, human approval and a full audit trail.

> Status: skeleton only. Built milestone by milestone against the v2 blueprint (13 weeks, 4 gates).

## Why a hub, not four direct MCP servers

1. **Cross-provider workflows:** one evidence bundle joins a Vercel deployment, its build log, the Sentry errors first seen in that release, and the GitHub commit and PR behind it.
2. **One policy and approval layer:** per-project tool allowlists, risk tiers and approval gates across every provider.
3. **One audit trail:** a single trace ID links the human request, the MCP call, the approval and the provider action.
4. **Credential brokering:** provider tokens never reach the AI client or the model.

## Layout

```
apps/web/                  Next.js dashboard; the assistant is an MCP client
apps/server/               Fastify: REST API, /mcp endpoint, worker entry point
packages/core/             services, policy, proposals, audit, shared types
packages/integrations/     github/, vercel/, sentry/, postgres/ adapters
packages/mcp/              thin tool, resource and prompt handlers
packages/db/               Prisma schema, migrations, tenant-scoped repositories
spikes/raw-jsonrpc/        week 1: hand-written stdio server, no SDK
evals/                     scenario fixtures and runner
docs/adr/                  architecture decision records
docs/threat-model.md       MCP-specific threat table
tests/                     protocol, authorization, security, e2e
```

## Run over stdio

A local MCP client can start the hub as a child process instead of calling `/mcp`. It needs the usual environment plus `NODE_ENV=development` (or `test`) and `DEV_AUTH_ORG_ID` / `DEV_AUTH_USER_ID`: stdio carries no token, so every call acts as that dev caller. Launch it so that nothing but the protocol reaches stdout:

```
pnpm --silent --filter @hub/server stdio
# or, from apps/server (tsx resolves from there): node --import tsx src/index.ts --stdio
```

**Keep the hub's secrets out of the client's config.** The client starts this process, so whatever launches it has to pass `HUB_MASTER_KEY`, `DATABASE_URL` and, for GitHub, `GITHUB_APP_PRIVATE_KEY`. Don't put them in an MCP config file the agent can read (for example a project `.mcp.json`, or `claude mcp add -e`): the model would then see the credentials the hub exists to keep from it. Point the client at a small launcher script outside the repo that loads them from your shell or a secret manager, then runs the command above.

Without `--silent`, pnpm prints a banner to stdout and the client's handshake fails. Logs go to stderr. Over stdio the tool list is looked up once, when the client connects, and this process does not hear about providers connected through the HTTP server: restart the client after connecting a provider. Over HTTP (`/mcp`) the server sends `notifications/tools/list_changed` (and `notifications/resources/list_changed`) on the org's open `subscriptions/listen` streams when a provider connects; a client that listens refreshes its list, and any other client sees the new tools on its next `tools/list` or after a restart.

## Connect GitHub (development)

The hub reaches GitHub through a GitHub App that you create once. Connecting it works only with dev auth, even when Auth0 is set: the install routes stay dev-only until the #7 dashboard replaces them.

1. Create a GitHub App (GitHub → Settings → Developer settings → GitHub Apps). Repository permissions: Contents and Metadata read-only, Pull requests read-only. Set its **Setup URL** to `http://localhost:4000/github/setup`, and untick **Webhook → Active**. Note the App ID and slug (the last part of `https://github.com/apps/<slug>`), and generate a private key. Don't install it from GitHub's page: the install must start from the hub (step 5).
2. Set `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY` and `GITHUB_APP_SLUG` in `.env.local`. All three are required together: the server refuses to start with only some of them, so an existing setup with just the ID and key needs `GITHUB_APP_SLUG` added. Also set `NODE_ENV=development`, `DEV_AUTH_ORG_ID` and `DEV_AUTH_USER_ID` (two UUIDs), and check that `DATABASE_URL` is your development database, not the `.env.example` placeholder.
3. Create the dev org once in that database. Nothing creates it, and the install's rows must point at it:
   `INSERT INTO organizations (id, name, slug) VALUES ('<DEV_AUTH_ORG_ID>', 'Dev org', 'dev-org') ON CONFLICT (id) DO NOTHING;`
4. Start the server. It does not read `.env.local` by itself: `cd apps/server && node --env-file=../../.env.local --import tsx src/index.ts`.
5. Open `http://localhost:4000/github/install` and pick the repositories on GitHub. You land back on the hub, and the page says how many repositories were connected. MCP clients of that org now see the GitHub tools.

If the App is already installed (for example after a failed attempt), the hub link opens GitHub's settings page for that installation and does not come back to the hub. Uninstall the App there, then open the hub link again.

## Connect Vercel (development)

The hub reads Vercel with a team token you give it once. Like the GitHub install, this works only with dev auth (even when Auth0 is set), and the route stays dev-only until the #7 dashboard replaces it. No server setting is needed for Vercel itself.

1. Set up the dev environment as in steps 2 to 4 above: `NODE_ENV=development`, `DEV_AUTH_ORG_ID` and `DEV_AUTH_USER_ID`, a development `DATABASE_URL`, the dev org row, and the server running. `/vercel/connect` exists only when `DEV_AUTH` is set.
2. In Vercel, create an access token scoped to one team and note the team id (`team_...`) and the ids (`prj_...`) or names of the projects to allow. Keep the token out of your shell history and out of any file you commit.
3. Connect them. `teamId` is optional (leave it out for a personal account); `projects` takes 1 to 50 ids or names:

   ```bash
   curl -X POST http://localhost:4000/vercel/connect \
     -H 'content-type: application/json' \
     -d '{"token":"<VERCEL_TOKEN>","teamId":"<TEAM_ID>","projects":["<PROJECT_ID_OR_NAME>"]}'
   ```

   The hub checks every project with the token first and saves nothing unless all are found. It answers `{"projects":1,"added":1,"removed":0}`: the projects now connected, those added, and those dropped because they are no longer in the list. Run it again with a new list to change the allowlist, or with a new token to replace the old one. The token is stored encrypted and never returned or logged.

4. Restart your MCP client (the tool list is fixed when it connects). It now sees three tools: `vercel_list_projects`, `vercel_list_deployments` and `vercel_get_build_log`, and two resources: `vercel://deployments/{id}` and `vercel://deployments/{id}/build-log`. Build logs come back redacted and shortened; the full redacted log is the second resource. Why, and what the redaction does not catch: `docs/adr/0008-vercel-adapter-and-log-redaction.md`.

## Connect Sentry (development)

The hub reads Sentry with an internal integration token you give it once. Like Vercel, this works only with dev auth, and the route stays dev-only until the #7 dashboard replaces it. Only Sentry's US and EU regions are accepted; self-hosted Sentry waits for the private-address guard (#10).

1. Set up the dev environment as for Vercel above. `/sentry/connect` exists only when `DEV_AUTH` is set.
2. In Sentry, create an internal integration (Settings → Custom Integrations) with read-only permissions: Project, Issue & Event and Organization set to Read (scopes `org:read`, `project:read`, `event:read`); leave Release at No Access, since its only other choice is Admin. Grant nothing with write or admin: the hub cannot see a token's permissions, so it cannot refuse a broader one (it only ever sends `GET`). Note your organization slug, its region (`us` or `de`, from the address you use: `us.sentry.io` or `de.sentry.io`) and the slugs of the projects to allow. Keep the token out of your shell history and out of any file you commit.
3. Connect them. `projects` takes 1 to 50 project slugs:

   ```bash
   curl -X POST http://localhost:4000/sentry/connect \
     -H 'content-type: application/json' \
     -d '{"token":"<SENTRY_TOKEN>","region":"de","organization":"<ORG_SLUG>","projects":["<PROJECT_SLUG>"]}'
   ```

   The hub reads every project with the token first and saves nothing unless all are found. It answers `{"projects":1,"added":1,"removed":0}`, as for Vercel. The token is stored encrypted and never returned or logged.

4. Restart your MCP client. It now sees `sentry_list_projects`, `sentry_list_issues` and `sentry_get_issue`, and the resource `sentry://issues/{id}`. Issues can be filtered by environment, by release (the hub assumes the release is the git commit SHA) and by how recently they were first seen. An issue's latest event comes back with a bounded stack trace and tags; emails, IP addresses, cookies, auth headers and secrets are removed, and request bodies, user data and breadcrumbs are never fetched. Why, and what the scrubbing does not catch: `docs/adr/0009-sentry-adapter-and-pii-scrubbing.md`.

## Sign in with Auth0 (development)

With Auth0 set, `/mcp` accepts only Auth0 access tokens, and `DEV_AUTH` no longer applies to it. A client finds Auth0 from the hub's `401` and signs the user in there. Why Auth0, and what the checks showed: `docs/adr/0007-hosted-authorization-server.md`. The flow step by step: `docs/writeups/02-walking-the-mcp-oauth-flow.md`.

1. In an Auth0 tenant, create an API (Applications → APIs) with identifier `http://localhost:4000/mcp`, signing algorithm RS256, and one permission, `hub:read`. Turn on RBAC and "Add Permissions in the Access Token".
2. Tenant settings (Settings → Advanced): turn on "Client ID Metadata Document Registration" and the "Resource Parameter Compatibility Profile". Leave "CIMD with Dynamic Registration" and Dynamic Client Registration off.
3. Register each AI client you use by hand: Applications → Create Application → Import from URL. For Claude Code that is `https://claude.ai/oauth/claude-code-client-metadata`. Without this, sign-in fails with "Unknown client".
4. On the API's Application Access tab, give that client `hub:read` for user-delegated access only (no client or anonymous access).
5. Promote your login connection to domain level (Authentication → the connection → "Promote Connection to Domain Level"). Imported clients are third-party applications and can't use a connection that isn't.
6. Set `AUTH0_ISSUER` (the tenant issuer, `https://<tenant>.auth0.com/` with the trailing slash) and `MCP_RESOURCE_URL` (`http://localhost:4000/mcp`) in `.env.local`, then start the server as above.
7. Link your Auth0 user to the dev org once. Users are added by hand until Phase 7. Your `sub` is the user ID on your Auth0 user's page (`auth0|…`):

   ```sql
   INSERT INTO users (id, email, auth_subject) VALUES (gen_random_uuid(), '<your email>', '<auth0 sub>')
     ON CONFLICT (email) DO UPDATE SET auth_subject = EXCLUDED.auth_subject;
   INSERT INTO memberships (id, org_id, user_id)
     SELECT gen_random_uuid(), '<DEV_AUTH_ORG_ID>', id FROM users WHERE auth_subject = '<auth0 sub>'
     ON CONFLICT (user_id) DO NOTHING;
   ```

8. Add the hub to Claude Code with `claude mcp add --transport http hub http://localhost:4000/mcp`, then `/mcp` → hub → Authenticate. After you sign in and accept, `hub_whoami` returns your org.

A valid token for a user the hub doesn't know gets `403 account_not_set_up`: run step 7 for that user.

## Branching

Each roadmap phase ships on its own branch, named `<issue-number>-<issue-title-slug>` and created with `gh issue develop <n> --checkout`, so the branch is linked to its issue. Each PR closes its issue (`Closes #<n>`).

## Roadmap gates

- **A (week 1):** MCP Inspector lists and calls a tool on a hand-written, SDK-free server.
- **B (week 5):** Claude connects through OAuth and lists pull requests through the hub.
- **C (week 10):** one investigation ends in an approved GitHub issue, with a single trace in the audit log.
- **D (week 13):** public demo live, with README, video and the first two write-ups.

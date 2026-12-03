<!-- The front page of the repo: what the hub is, how the code is laid out, how to run it (over stdio, and connecting
     GitHub in development) and how work is branched.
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

Without `--silent`, pnpm prints a banner to stdout and the client's handshake fails. Logs go to stderr. The tool list is fixed when the client connects: restart the client after connecting a provider.

## Connect GitHub (development)

The hub reaches GitHub through a GitHub App that you create once. Until #4 adds sign-in, connecting it works only with dev auth.

1. Create a GitHub App (GitHub → Settings → Developer settings → GitHub Apps). Repository permissions: Contents and Metadata read-only, Pull requests read-only. Set its **Setup URL** to `http://localhost:4000/github/setup`, and untick **Webhook → Active**. Note the App ID and slug (the last part of `https://github.com/apps/<slug>`), and generate a private key. Don't install it from GitHub's page: the install must start from the hub (step 5).
2. Set `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY` and `GITHUB_APP_SLUG` in `.env.local`. All three are required together: the server refuses to start with only some of them, so an existing setup with just the ID and key needs `GITHUB_APP_SLUG` added. Also set `NODE_ENV=development`, `DEV_AUTH_ORG_ID` and `DEV_AUTH_USER_ID` (two UUIDs), and check that `DATABASE_URL` is your development database, not the `.env.example` placeholder.
3. Create the dev org once in that database. Nothing creates it, and the install's rows must point at it:
   `INSERT INTO organizations (id, name, slug) VALUES ('<DEV_AUTH_ORG_ID>', 'Dev org', 'dev-org') ON CONFLICT (id) DO NOTHING;`
4. Start the server. It does not read `.env.local` by itself: `cd apps/server && node --env-file=../../.env.local --import tsx src/index.ts`.
5. Open `http://localhost:4000/github/install` and pick the repositories on GitHub. You land back on the hub, and the page says how many repositories were connected. MCP clients of that org now see the GitHub tools.

If the App is already installed (for example after a failed attempt), the hub link opens GitHub's settings page for that installation and does not come back to the hub. Uninstall the App there, then open the hub link again.

## Branching

Each roadmap phase ships on its own branch, named `<issue-number>-<issue-title-slug>` and created with `gh issue develop <n> --checkout`, so the branch is linked to its issue. Each PR closes its issue (`Closes #<n>`).

## Roadmap gates

- **A (week 1):** MCP Inspector lists and calls a tool on a hand-written, SDK-free server.
- **B (week 5):** Claude connects through OAuth and lists pull requests through the hub.
- **C (week 10):** one investigation ends in an approved GitHub issue, with a single trace in the audit log.
- **D (week 13):** public demo live, with README, video and the first two write-ups.

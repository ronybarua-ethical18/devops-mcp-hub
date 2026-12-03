<!-- Plan and record for Phase 3 task 12 (issue #3): prove the "Done when" items by hand against a real GitHub App and MCP Inspector.
     The Results section at the bottom is filled in during the run; it is the evidence #3 is closed on. -->

# Phase 3 task 12: done-when verification

**Goal:** Show the issue #3 "Done when" items on a real setup, not only in tests:

1. MCP Inspector lists and calls the GitHub tools over HTTP; `structuredContent` validates against `outputSchema`.
2. A bad repo name returns `isError` with a fix-it hint.

**Parent plan:** `2026-11-24-phase-3-github-read-tools.md`, task 12. Branch: `3-phase-3-task-12-done-when-verification`. The PR closes #3 (`Closes #3`) once the Results section shows both items. No commits or pushes by Claude.

## Who does what

- **The user** (needs their GitHub account, browser and secrets):
  - creates the GitHub App;
  - puts its values and dev auth in `.env.local`;
  - creates the dev org row in the development database;
  - picks repos on GitHub's install page.
- **Claude** (after asking before each use of `.env.local`):
  - runs the checks;
  - starts the server;
  - runs the Inspector CLI calls;
  - records the output with no secret values;
  - fixes any doc gap the run finds.

## Setup (user)

1. **GitHub App**, as in README "Connect GitHub (development)":
   - Permissions: Contents, Metadata and Pull requests, all read-only.
   - Setup URL: `http://localhost:4000/github/setup`.
   - Note the App ID and slug, and generate a private key.
2. **`.env.local`** must hold:
   - `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY` (one line, `\n` for line breaks) and `GITHUB_APP_SLUG`;
   - `DEV_AUTH_ORG_ID` and `DEV_AUTH_USER_ID` (UUIDs), and `NODE_ENV=development`;
   - the existing `DATABASE_URL` and `HUB_MASTER_KEY`.
3. **Dev org row.** Nothing creates the `organizations` row for `DEV_AUTH_ORG_ID`, and `integrations.org_id` has a foreign key to it. Insert it once in the **development** database (not the Neon test branch):
   `INSERT INTO organizations (id, name, slug) VALUES ('<DEV_AUTH_ORG_ID>', 'Dev org', 'dev-org') ON CONFLICT (id) DO NOTHING;`
   If the run shows the README needs this step, this PR adds it to the README.

## Run (Claude, after setup)

1. `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`.
2. Start the server as in README step 4 (it does not read `.env.local` by itself): `cd apps/server && node --env-file=../../.env.local --import tsx src/index.ts`, port 4000. Confirm `/health` answers.
3. **Before install:** Inspector `tools/list` shows only `hub_whoami` (GitHub hidden, no installation yet).
4. **Install (user):** open `http://localhost:4000/github/install`, pick at least two repos, and expect "GitHub connected: N repositories".
5. **After install**, all with `npx --yes @modelcontextprotocol/inspector@2.16.0 --cli http://localhost:4000/mcp --protocol-era modern --format json`:
   - `--method tools/list` shows the four tools;
   - `tools/call` `hub_whoami` returns the dev org;
   - `tools/call` `github_list_repos` returns the picked repos;
   - `tools/call` `github_list_pull_requests` with `repo=<owner/repo>`;
   - `tools/call` `github_get_commit` with a real `repo` and `sha`;
   - **bad repo name:** `github_list_pull_requests` with `repo=not-a-repo` and with an unconnected `owner/repo` returns `isError: true` with a hint naming `github_list_repos`.
6. **`structuredContent` against `outputSchema`:** the SDK client (`@modelcontextprotocol/client` 2.4.0) validates `structuredContent` against the tool's `outputSchema` and throws on a mismatch. It only does so for tools it has seen in `tools/list`, so a short script lists tools first, then calls each tool once through it against the running server. The script is a one-off in the scratchpad, not committed. Inspector's JSON output is kept as the record.
7. **UI (user, optional):** one Inspector UI screenshot of the tool list and a call, saved to `docs/writeups/assets/gate-b-inspector.png`.
8. **Leak check:** the recorded output and the server log hold no installation token, App JWT, private key, state or installation id.

## Not in this task

- OAuth (#4): Gate B's "Claude connects through OAuth" stays open until #4.
- Webhooks, a seed script, or any code change beyond a doc fix the run proves is needed.

## Results

Run on 2026-12-02 against GitHub App `devops-mcp-hub` (App ID 6025917), installed on 3 repos of `ronybarua-ethical18` (two public, one private). Server on `localhost:4000`, development Neon database, Inspector 2.16.0 with `--protocol-era modern`.

### Done-when items

| Item                                                 | Result                                                                                                                                                                                                                                                                                                  |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Inspector lists the GitHub tools over HTTP           | Pass. Before install: `hub_whoami` only. After: `github_get_commit`, `github_list_pull_requests`, `github_list_repos`, `hub_whoami`.                                                                                                                                                                    |
| Inspector calls the GitHub tools over HTTP           | Pass. `hub_whoami` returns the dev org and user; `github_list_repos` returns exactly the 3 picked repos; `github_list_pull_requests` returns 5 PRs and a cursor, and the second page has 5 different PRs (19–13, then 12–4); `github_get_commit` returns the summary of a real commit (1 file, +51 −0). |
| `structuredContent` validates against `outputSchema` | Pass. The SDK client (2.4.0) listed the tools, then called all four; each result passed its `outputSchema` check (the client throws on a mismatch).                                                                                                                                                     |
| A bad repo name returns `isError` with a fix-it hint | Pass. `repo=not-a-repo`: `isError: true`, "Use the form owner/repo, for example acme/api. Call github_list_repos to see the repos you can use." An unconnected `owner/repo`: `isError: true`, `repo_not_allowed`, "Call github_list_repos to see the repos you can use."                                |

Also checked: `sha=zzz` gives `isError` with "7 to 40 hexadecimal characters"; `limit=51` is refused by the input schema (max 50). PR titles sit only under `untrusted_content`; the commit result has status and line counts per file and no `patch`. No output holds an installation token, App JWT, private key or diff. The server's request logs show `/github/setup` without its query string.

### Found by the run

1. **Bug, fixed in this PR:** the install save failed with Prisma `P2028` ("Unable to start a transaction in the given time"). Prisma waits 2 s to start a transaction by default, and opening a fresh Neon connection took about 4 s. `createPrisma` now sets `transactionOptions: { maxWait: 10_000, timeout: 15_000 }` (`packages/db/src/client.ts`, test `packages/db/test/client.test.ts`). The retry linked the installation.
2. **README gaps, fixed in this PR:** the dev org row (required by the `integrations.org_id` foreign key; the run inserted it beforehand, so the failure itself was not seen), how to load `.env.local` when starting the server, the placeholder `DATABASE_URL`, unticking the webhook, and how to retry when the App is already installed (the hub link then lands on GitHub's settings page and never comes back; uninstall first).
3. **Follow-up, not fixed:** Inspector reports 7 schema portability warnings: nullable output fields are written as `"type": ["string","null"]`, which some providers' schema dialects (for example Gemini's) handle badly. Valid JSON Schema, and the SDK and Inspector accept it. Changing it changes the tool contract and the `tools/list` snapshot, so it gets its own issue.

### Not covered

- The Inspector UI screenshot (step 7) was not taken; the CLI output above is the record.
- Gate B's "Claude connects through OAuth" stays open until #4.

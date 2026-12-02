<!-- Implementation plan for Phase 3 task 11 (issue #3): a snapshot test of what tools/list shows, plus ADRs 0004 and 0005.
     Written before coding, as CLAUDE.md rule 17 requires. -->

# Phase 3 task 11: `tools/list` snapshot and ADRs 0004, 0005

**Goal:** Lock down what a client sees from the hub (tool names, descriptions, schemas, annotations, cache hints) so it can't change by accident, and write down two decisions the code already follows: stateless serving (ADR 0004) and tool naming (ADR 0005).

**Parent plan:** `2026-11-24-phase-3-github-read-tools.md`, task 11. Branch: `3-phase-3-task-11-snapshot-adrs-threat-model`. The PR says "Part of #3". No commits or pushes by Claude; the task ends with a suggested commit message.

## What is already done (checked in the repo)

- Threat-model tool rows (`hub_whoami`, the three GitHub tools, the commit resource) exist in `docs/threat-model.md`.
- Rows 11 (rate limit, 1 MiB body) and 12 (Host/Origin) already say what is implemented, and `/github/*` is in row 12.
- So the threat model needs no new rows for this task. If the snapshot work finds a tool property the table doesn't state, fix the row; otherwise leave it.

## Decisions

1. **Where the snapshot lives:** `packages/mcp/test/tools-list-snapshot.test.ts`, not a root `tests/protocol/` folder. The root has no test runner (`pnpm test` runs per package), and the registry helpers (`serveTools`, `fakeGithub`) are in `packages/mcp/test/helpers`. A root folder would need new workspace config, which is scaffolding this task doesn't ask for. The parent plan's path is changed on purpose.
2. **What is snapshotted:** the full results of `tools/list` and `resources/templates/list` as the real SDK client receives them (name, title, description, `inputSchema`, `outputSchema`, annotations, `_meta`/cache hint). It uses `toMatchFileSnapshot` into `packages/mcp/test/__snapshots__/tools-list.json`, so a change shows up as a readable diff in the PR.
3. **Update rule:** a changed snapshot is a change to what connected clients see. The PR description must say what changed and why (review guide, pass 2). The snapshot is updated only with `vitest -u`, never by hand.
4. **ADR 0004 (stateless serving)** records: a fresh MCP server per request (`createMcpHandler`, `legacy: "reject"`); the org comes from the authenticator on each request; no session id. It also lists what is still in memory per process (rate limiter, the org event bus behind `subscriptions/listen`, the install-state nonces, the installation-token cache) and says that several replicas need a shared store behind those interfaces first. It notes that `--stdio` fixes the tool list per connection.
5. **ADR 0005 (tool naming)** records: snake_case, a provider prefix from a fixed list (`hub`, `github`, `vercel`, `sentry`, `postgres`), at most 64 characters, enforced at startup by `checkDefinitions`. Renaming or removing a tool is a breaking change for connected clients, and the snapshot catches it.
6. **Numbering:** 0004 and 0005 are the numbers the earlier plans and the parent plan already cite; 0006 exists, so there is no gap left after this task.

## Files

```
packages/mcp/test/tools-list-snapshot.test.ts        create: the snapshot test
packages/mcp/test/__snapshots__/tools-list.json      create: written by vitest, reviewed by hand
docs/adr/0004-stateless-serving.md                   create
docs/adr/0005-tool-naming.md                         create
docs/superpowers/plans/2026-12-02-phase-3-task-11-snapshot-adrs.md   this plan
```

## Steps (TDD where it applies)

- [ ] **Step 1: Failing test.** Write the snapshot test with no snapshot file. Run it: the first run writes the file; read it and check it against `hubTools` (names in order, `readOnlyHint` on all, `openWorldHint` only on the two GitHub calls, no secrets or internal paths in any description).
- [ ] **Step 2: Prove it guards.** Change one description locally, run the test, see it fail with a readable diff, then undo the change.
- [ ] **Step 3: ADR 0004.** Check each claim against the code (`apps/server/src/mcp/http.ts`, `deps.ts`, `packages/core` rate limiter, `org-bus`, `github/state.ts`) before writing it.
- [ ] **Step 4: ADR 0005.** Check the pattern against `checkDefinitions` in `packages/mcp/src/registry.ts`.
- [ ] **Step 5: Docs fixes.** Make sure no doc still says "ADR 0004/0005 come in task 11" as a future item that is now wrong; leave the plans' history alone.
- [ ] **Step 6: Verify.** `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`.
- [ ] **Step 7: Commit** `docs(mcp): tools/list snapshot test and ADRs 0004, 0005`.

## Not in this task

- Task 12 (the manual Inspector run against real GitHub).
- A shared store for the in-memory pieces, root `tests/` workspace setup, new threat-model rows.

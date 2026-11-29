<!-- Implementation plan for issue #27: registry follow-ups that must land before Phase 3 task 7 (the /mcp endpoint).
     Written before coding, as CLAUDE.md rule 17 requires. -->

# Issue #27: registry follow-ups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Close the five review gaps from #26 and #28 before task 7 serves the tools over HTTP.

**Spec:** issue #27. Builds on `2026-11-25-phase-3-task-5-mcp-registry-error-mapper.md` and `2026-11-26-phase-3-task-6-github-read-tools.md`.

Branch: `27-registry-follow-ups-untrusted-text-in-summaries-one-time-definition-checks`. PR says `Closes #27`. No commits or pushes by Claude.

## Item 1: provider text in summaries (already done)

Task 6 (#28) settled it: the rule is in the `summarize` JSDoc in `packages/mcp/src/tool.ts`, `summarize` gets the output without `untrusted_content`, and every tool has a "summary never quotes provider text" canary test. Nothing to build; the PR ticks the box and points at those tests.

## Item 2: definition checks run once

- New `checkDefinitions({ tools, resources })` (exported) runs today's checks and returns a frozen `HubDefinitions` with the tools and resources already sorted by name. It records the object in a module `WeakSet`.
- `createHubServer({ definitions, context, logError, rateLimit })` takes that object and does no schema conversion or sorting. An object that did not come from `checkDefinitions` throws ("call checkDefinitions at startup"), so a caller can't skip the checks.
- Tests: existing "rejects bad definitions" tests move to `checkDefinitions` and still name the tool. New: a hand-built definitions object is refused; two `createHubServer` calls with one checked set do not call `z.toJSONSchema` again (spy via `vi.mock("zod/v4")` in its own test file).

## Item 3: per-tool, per-org rate limit

- `packages/core/src/rate-limit.ts`: `createRateLimiter({ limit, windowMs, now? })` returns `{ take(key) }`, a fixed-window counter in memory. `take` returns `null` (allowed) or `{ retryAfterSeconds }` (at least 1). Expired windows are swept when the map grows past a bound, so memory stays flat.
- `HubServerOptions.rateLimit: { limiter: RateLimiter; scope: string }` (required). The server passes `scope = orgId` per request (task 7). The registry takes `${scope}:${name}` before every tool run and resource read.
- Over the limit: a tool returns `isError` with fixed text `Too many calls to this tool for your org (rate_limited).\nTry again after retryAfterSeconds. retryAfterSeconds: N`; a resource read throws JSON-RPC `-32091` (hub "rate limited") with the same text and `data: { retryAfterSeconds }`. The tool's `run` / resource `read` is never called.
- A limiter that throws counts as an internal error: logged, fixed text.
- Limit numbers are the server's choice (task 7). In-memory means per process; a shared store can replace `RateLimiter` later without touching the registry. Threat-model rows 11 and the tool rows record this.
- Tests (core): allows `limit` calls per window, refuses the next with the right wait, resets after the window, keys are independent, sweep keeps size bounded. Tests (mcp): limited tool never runs and gets the text; another tool and another org are unaffected; limited resource read gets `-32091` on the wire; throwing limiter is hidden.

## Item 4: empty or over-long `repo` gets the repo hint

- Drop `.min(1).max(200)` from `repo` in `github_list_pull_requests` and `github_get_commit`; the core's `parseRepo` rejects bad values with `HINTS.repo`.
- Tests drive the real `createGithubReadService` (deps that fail if touched; `parseRepo` runs first) with `""` and a 201-character repo, and expect `HINTS.repo` on line 2.

## Item 5: admin-fixable resource errors get their own code

- `HUB_ERROR_CODES = { adminActionRequired: -32090, rateLimited: -32091 }` in `packages/mcp/src/errors.ts` (implementation-defined range, clear of the SDK's -32002, -32020..-32022 and -32042).
- `toResourceError`: `not_connected`, `no_installation`, `forbidden`, `unauthorized` → `-32090`; GitHub `rate_limited` → `-32091` with `data.retryAfterSeconds` when known; `timeout`, `upstream`, unknown → `-32603`. Text unchanged.
- Tests: the mapping per kind, and one wire test that the SDK sends `-32090` unchanged.

## Docs

- `docs/threat-model.md`: row 11 and the five GitHub rows point at #27 and describe the limit, including "per process until a shared store".

## Verification

`pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`.

Suggested commits: `refactor(mcp): check tool definitions once at startup (#27)`, `feat(mcp): per-tool per-org rate limit (#27)`, `fix(mcp): repo hint for empty or long repo, admin error code (#27)`.

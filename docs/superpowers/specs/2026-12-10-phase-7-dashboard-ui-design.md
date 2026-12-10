<!-- Design for the first part of Phase 7: bring every screen of the aurora UI prototype into apps/web,
     running on mock data behind one data layer, so the backend parts of Phase 7 only swap that layer. -->

# Phase 7, part 1: dashboard UI in apps/web on mock data

Date: 2026-12-10 · Status: draft, builder-checked, awaiting approval · Related: issue #7, `docs/reference/ui-prototype`,
`docs/superpowers/specs/2026-12-10-prototype-aurora-redesign-design.md`, `.claude/skills/hub-frontend/SKILL.md`

## Intent

Phase 7 turns `apps/web` into the real dashboard: sign-in, connections, activity, approvals and the
assistant. The owner wants the UI first and the backend after. This part brings every screen of the
approved aurora prototype into `apps/web`, working in the browser on mock data, so that:

- the owner can click through the whole dashboard in the real app before any backend work starts;
- each later part of Phase 7 (sign-in, dashboard API, activity recording, assistant) only replaces mock
  data behind a fixed data layer, without touching screen code.

Today `apps/web` is the create-next-app starter. The prototype in `docs/reference/ui-prototype` is a
standalone npm project outside the workspace with every screen built (owner-approved).

## Goals

- Every prototype route works in `apps/web` and looks like the prototype in both themes:
  `/`, `/signin`, `/welcome`, `/signed-out`, `/session-expired`, `/no-access`, `/overview`, `/connections`,
  `/connections/[provider]`, `/assistant`, `/activity`, `/approvals`, `/tool-settings`.
- Screens read data only through async functions in `apps/web/lib/data/`, whose signatures are the ones
  the real API will satisfy.
- The theme (dark default, light opt-in, no flash), glass, glow rules and tokens are identical to the
  prototype; the prototype's design test (tokens, WCAG contrast, token-only scan) runs in Vitest.
- The ten minor findings deferred from the prototype review are fixed in the ported code (list below).
- `pnpm typecheck && pnpm test`, `pnpm lint` and `pnpm format:check` pass.

## Non-goals (later parts of Phase 7, or other issues)

- No real sign-in, session, sign-up or route protection: auth pages are linked by plain links, as in the
  prototype. (Phase 7 part 2.)
- No REST API, no `apps/server` changes, no database reads. (Phase 7 part 3.)
- No tool-call recording; Activity shows mock rows. (Phase 7 part 4.)
- No MCP client or LLM; the Assistant shows mock states. (Phase 7 part 5.)
- No approval logic, fingerprints or real step-up: the Approvals screen and "Confirm it's you" dialog are
  UI only. Real approvals are issue #9.
- No PostgreSQL connect logic (#10); its form is shown as in the prototype. No deployment (#12).
- No changes to the prototype; it stays as the frozen reference.

## Anti-goals (a failure even if it works)

- **A screen importing mock data directly.** If any page or component imports `mock.ts`, the backend
  parts must touch screen code, which defeats the point. Everything goes through `lib/data/`.
- **Drifting from the approved look.** No new colours, glows, layouts or copy changes beyond the listed
  fixes; differences from the prototype are bugs.
- **Mock that looks like a real security control.** Token fields must not keep values in state, log them
  or send them anywhere, even as mock; "Test and save" does nothing real and must not pretend to store.
- **Everything as a client component.** Pages stay server components that await `lib/data/`; only
  interactive pieces are client components, so real per-user data can drop in later.

## Constraints

- Next 16.4.6 with `cacheComponents: true` and `partialPrefetching: true`; Tailwind 4.3.3 through the
  `@tailwindcss/turbopack` loader (not PostCSS). Read `apps/web/node_modules/next/dist/docs/` before using
  a Next API (`apps/web/AGENTS.md`).
- Project rules: TypeScript strict, Prettier, Vitest, no real provider calls in tests, `hub-frontend`
  skill, every created or edited file gets a two-line purpose comment (except JSON and generated files).
- Add no runtime dependency beyond fonts through `next/font/google`. shadcn is not added in this part:
  the prototype needs no primitive it lacks (it uses native `<dialog>`).
- Logic that the server will also need lives in `packages/core` (CLAUDE.md rule 9), not in `apps/web`.

## Approaches considered

1. **Port the prototype into `apps/web` (chosen by the owner).** Copy screens, components, CSS and types,
   adapt them to `apps/web`'s setup, put mock data behind `lib/data/`. One medium PR; the prototype and
   `apps/web` hold the same code for a while, and the prototype becomes reference only.
2. Shared `@hub/ui` package used by both: the prototype is outside the workspace and pinned to other
   versions, and it has no future after Phase 7. Much more work for no gain.
3. Replace `apps/web` with the prototype: fastest, but loses `apps/web`'s config (`cacheComponents`,
   `transpilePackages`, workspace deps, ESLint) and would be redone later.

## Design

### Structure

```
apps/web/
  app/
    layout.tsx               fonts, globals.css, inline theme script, suppressHydrationWarning
    globals.css              the prototype's globals.css (Tailwind import works with the turbopack loader)
    page.tsx                 landing
    signin/ welcome/ signed-out/ session-expired/ no-access/
    (app)/layout.tsx         sidebar shell
    (app)/overview/ connections/ connections/[provider]/ assistant/ activity/ approvals/ tool-settings/
  components/                ported prototype components
  lib/
    types.ts                 the prototype's types (the API contract)
    theme.ts                 theme helpers and the inline script
    data/                    the only way screens get data (see below)
  test/                      Vitest
packages/core/src/
  release-rule.ts            ReleaseRule, releaseNameFor, patternProblem (+ tests)
  workspace-id.ts            workspaceIdFrom (+ tests)
```

### Data layer

- `lib/data/index.ts` exports async functions grouped by screen, for example `getOverview()`,
  `listConnections()`, `getConnection(provider)`, `listToolCalls(filter)`, `getTrace(traceId)`,
  `listPendingApprovals()`, `listApprovalHistory()`, `listToolGroups()`, `getAssistantDemo()`,
  `getCurrentUser()`, `getProject()`. Each returns the prototype's types from `lib/types.ts`.
- `lib/data/mock.ts` holds the prototype's mock data and is imported only by `lib/data/`. A test fails if
  any other file imports it.
- Functions are `async` even though mock data is synchronous, so the real API can replace them with the
  same signatures. Where a function will later need the signed-in user, it already takes no user argument
  (the real version reads the session itself).
- Loading and empty states: each data-backed section has a `loading.tsx` or `<Suspense>` fallback in the
  glass style, and Activity and Approvals get an empty state (the prototype lacked these; copy in the
  prototype's voice: "No tool calls yet. Ask Claude something through your MCP link.", "Nothing is
  waiting for you."). This keeps the pages valid under `cacheComponents` when data becomes per-user.
- **`lib/types.ts` is the view model, and the data layer is the presenter.** The types keep their
  display-ready fields (`time: "10:42:12"`, `size: "6.8 KB"`, `riskLabel`, `when`). When the real API
  arrives, the `lib/data/` functions map its raw values (ISO times, ms, bytes, enums) to these types, so
  screens never change. Formatting helpers live in `lib/data/format.ts`. Times that must show in the
  viewer's time zone are a part 3 decision (likely a small client `<LocalTime>`); in this part times are
  mock strings.
- Known contract gap: the `tool_calls` table has no `target` or `client` name and stores `resultBytes`,
  while the UI type has `target`, `client` and `size` text. The UI keeps its type; part 4 decides how the
  server provides these (recorded columns or derived). Recorded here so it is not lost.

### Actions (writes)

Every control that changes something goes through `lib/actions/` too, never local-only logic in a
screen: server actions with fixed signatures, for example `approveProposal(id)`, `rejectProposal(id)`,
`setToolEnabled(tool, enabled)`, `saveLimit(id, value)`, `saveReleaseRule(project, rule)`,
`testAndSaveConnection(provider, formData)`, `createWorkspace(name)`, `askAssistant(question)`. Each
returns a typed result (`{ ok: true, … } | { ok: false, message }`) and the component shows that
result, as the prototype's local state did.

In this part the actions are mock: they validate their input (for example `patternProblem`,
`workspaceIdFrom` being non-empty) and return the result the screen shows, but **store nothing**: a reload
shows the mock data again. Token values in `testAndSaveConnection` are read and dropped, never logged or
returned. `askAssistant` returns the mock answer. Later parts and #9 replace the bodies only.

### Screens

Same layout, copy and behaviour as the prototype, with these differences:

- **Assistant states:** the dashed "Mockup state" switch appears only when `NODE_ENV !== "production"`;
  the state also reads from `?state=empty|working|error` so each state has a URL.
- **Activity:** filters stay in the client table, as in the prototype (data is small and already loaded).
  Selecting a row sets `?trace=<id>`; the page reads it (inside `<Suspense>`, as `cacheComponents`
  requires for search params) and calls `getTrace(id)`. A trace without detail shows an empty state
  ("No details for this trace yet."); no `?trace` shows the newest trace.
- **Provider pages:** `generateStaticParams` for the four providers, unknown provider → `notFound()`, as
  in the prototype.
- **Release rule and Workspace ID** import from `@hub/core` through new subpath exports
  (`@hub/core/release-rule`, `@hub/core/workspace-id`), because the client components that use them must
  not import `@hub/core`'s main entry, which pulls in `@hub/db` (Prisma) and provider code.
- Links between auth pages stay plain links (no session yet).

### Fixes carried in from the prototype review

1. The two `ThemeToggle`s stay in sync (icon by CSS `light:` variant; label updated from a shared
   source such as a `MutationObserver` on `<html>`), and no icon mismatch before hydration.
2. Glass background per theme without `color-mix` fallback problems (per-theme `--glass-bg` token).
3. The approval body `<pre>` wraps long unbroken tokens at 375px.
4. The re-sign-in dialog's detail column uses `minmax(0,1fr)`.
5. Live regions are always mounted and filled; static hub messages (Sentry `lastError`) drop
   `role="status"`.
6. Workspace ID message says "a letter a–z or a number" (rule unchanged).
7. The dev-only Assistant state buttons are 44px.
8. Assistant JSX properly formatted (`apps/web` is not prettier-ignored).
9. `readStoredTheme` either used by the toggle or removed with its test.
10. The invalid pattern input uses a `border-block` outline.

### Tests (Vitest)

- `packages/core`: `releaseNameFor`, `patternProblem`, `workspaceIdFrom` (the prototype's cases).
- `apps/web`: theme helpers and the inline script; the design test (tokens defined for both themes,
  WCAG pairs, `control` 3:1, brand values, glass fallback, reduced motion, token-only scan of `app/` and
  `components/`); data layer (mock values the screens rely on, e.g. Sentry `lastError`, sizes); "only
  `lib/data/` imports `mock.ts`".
- No component DOM tests in this part; screens are checked in the browser in both themes at 1280px and
  375px against the prototype.

## Delivery

One branch `7-dashboard-ui` made with `git checkout -b` (not linked to #7) and one PR that says
"Part of #7", so merging it does not close the issue. It ticks #7's "app shell" item only partly
(no shadcn yet, see below).

## Calls Claude made (owner to check)

- This design covers only the UI part of Phase 7; parts 2–5 get their own designs in this order:
  sign-in, dashboard API + Connections, activity recording, assistant.
- Approvals: UI in #7, logic in #9 (the owner's "UI first" covers this).
- No shadcn in this part; added later only for a primitive the prototype lacks.
- `release-rule` and `workspace-id` move to `packages/core`, since the server needs them later.
- Loading and empty states added for data sections (prototype didn't have them).
- The Assistant mock-state switch is hidden in production builds and addressable by `?state=`.
- The ten deferred review minors are fixed during the port.
- Writes go through mock server actions in `lib/actions/` that validate and return results but store
  nothing; reads go through `lib/data/`. Together they are the only seam later parts change.
- `lib/types.ts` stays display-ready (view model); the data layer will map raw API values to it.
- Activity filters stay client-side; the selected trace is `?trace=<id>`.
- `@hub/core` gets subpath exports for the two pure helpers.
- `apps/web`'s `tsconfig.json` adopts the repo's `noUncheckedIndexedAccess` and
  `exactOptionalPropertyTypes` (it currently has only `strict`).

## Left to the builder

- Exact file split inside `lib/data/` and `components/`.
- How `cacheComponents` affects each page (read the Next docs; use `<Suspense>` or `loading.tsx` as they
  advise), and whether mock functions need `'use cache'`.
- How Vitest reads `globals.css` and scans files (port the node:test logic).
- Whether the Next 16.4.6 build shows the same security advisory as the prototype's 16.4.4; if so, report
  it to the owner and don't upgrade in this part.

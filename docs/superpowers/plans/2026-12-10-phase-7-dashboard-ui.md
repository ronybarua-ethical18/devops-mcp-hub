<!-- Step-by-step plan for Phase 7 part 1: port every aurora prototype screen into apps/web on mock data,
     with reads behind lib/data/ and writes behind mock server actions in lib/actions/. -->

# Phase 7 part 1: Dashboard UI in apps/web Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every screen of the aurora prototype works in `apps/web`, on mock data that reaches screens only through `lib/data/` (reads) and `lib/actions/` (writes).

**Architecture:** Port `docs/reference/ui-prototype` file by file into `apps/web`, adapting to its setup (Next 16.4.6, `cacheComponents`, Tailwind through the turbopack loader, repo TypeScript strictness, Vitest). Pages stay server components that await `lib/data/`; interactive pieces are client components that call server actions in `lib/actions/`. Two pure helpers move to `packages/core` behind subpath exports so client code never imports core's main entry.

**Tech Stack:** Next.js 16.4.6 (App Router, `cacheComponents`), React 19.3, Tailwind 4.3.3 (`@tailwindcss/turbopack`), TypeScript strict, Vitest 5.1, pnpm + Turborepo.

**Spec:** `docs/superpowers/specs/2026-12-10-phase-7-dashboard-ui-design.md`

## Global Constraints

- Source of truth for look, copy and behaviour: `docs/reference/ui-prototype` (read-only; never edit it). Differences from it are bugs, except the ten listed fixes and the new loading/empty states.
- Read `apps/web/node_modules/next/dist/docs/` before using a Next API (`apps/web/AGENTS.md`); follow `.claude/skills/hub-frontend/SKILL.md`.
- No new runtime dependency (fonts only through `next/font/google`). No shadcn in this part.
- Screens never import `lib/data/mock.ts`; only files in `lib/data/` and `lib/actions/` may.
- Mock actions validate and return a result but store nothing. Token values are read and dropped: never logged, returned, kept in React state, or used as a `value`/`defaultValue`.
- `apps/web/tsconfig.json` gains `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`; no `any`, no non-null `!`.
- Every created or edited file starts with a two-line plain-words purpose comment (not JSON, not generated files). In `"use client"`/`"use server"` files the comment goes first and the directive right after it.
- Copy fixed by the spec: Activity empty "No tool calls yet. Ask Claude something through your MCP link."; Approvals empty "Nothing is waiting for you."; trace without detail "No details for this trace yet."; Workspace ID problem "Enter a name with at least one letter a–z or a number."
- Do not commit or push (CLAUDE.md rule 6). Each task's "Commit" step means: run the checks, then leave the work uncommitted and write the suggested commit message into the ledger.
- Before a task is done: `pnpm --filter @hub/web typecheck && pnpm --filter @hub/web test` (plus `@hub/core` where touched).

## Review Focus

1. A pasted token appearing anywhere after "Test and save" (response, console, React state, re-rendered input): expect it gone. Pinned by Task 3's "never returns the token" test and Task 5's "token inputs are uncontrolled" scan.
2. `?trace=` with an unknown or empty id, and `?state=` with a junk value: expect the empty trace state and the default "answer" state, never a crash. Pinned by Task 3 (`getTrace` → `null`) and Task 7 (`parseAssistantState`).
3. A mock action that looks like it saved (reload still shows the old value is correct; a message saying "Saved for good" is not): pinned by Task 3's action message tests.
4. Light theme set before load, then both theme toggles: expect no flash, both icons and labels agree. Pinned by Task 2's `themeOf` test; checked in the browser in Task 8.
5. A new screen file importing mock data directly: pinned by Task 3's boundary test, which scans all of `app/`, `components/` and `lib/`.

---

### Task 1: Pure helpers in `@hub/core` with subpath exports

**Files:**

- Create: `packages/core/src/release-rule.ts`, `packages/core/src/workspace-id.ts`
- Modify: `packages/core/package.json` (`exports`)
- Test: `packages/core/test/release-rule.test.ts`, `packages/core/test/workspace-id.test.ts`

**Interfaces:**

- Produces:
  - `@hub/core/release-rule`: `type ReleaseRule = { kind: "sha" } | { kind: "prefix"; prefix: string } | { kind: "pattern"; pattern: string }`, `releaseNameFor(rule: ReleaseRule, sha: string, project: string): string`, `patternProblem(pattern: string): string | null`
  - `@hub/core/workspace-id`: `workspaceIdFrom(name: string): string`, `WORKSPACE_ID_PROBLEM = "Enter a name with at least one letter a–z or a number."`

- [ ] **Step 1: Write the failing tests.** Port every case from the prototype's `tests/release-rule.test.ts` (7 cases) and `tests/workspace-id.test.ts` (5 cases) to Vitest (`describe`/`it`/`expect(...).toBe(...)`), importing from `"../src/release-rule.js"` and `"../src/workspace-id.js"`. Add:
  ```ts
  it("names the problem in words the form shows", () => {
    expect(WORKSPACE_ID_PROBLEM).toBe("Enter a name with at least one letter a–z or a number.");
  });
  ```
- [ ] **Step 2: Run** `pnpm --filter @hub/core test -- release-rule workspace-id`. Expected: FAIL, cannot resolve `../src/release-rule.js`.
- [ ] **Step 3: Implement** both files by porting the prototype's `lib/release-rule.ts` and `lib/workspace-id.ts` (same rules), plus `WORKSPACE_ID_PROBLEM`. Add to `packages/core/package.json` `exports`: `"./release-rule": "./src/release-rule.ts"`, `"./workspace-id": "./src/workspace-id.ts"`. Neither file imports anything.
- [ ] **Step 4: Run** `pnpm --filter @hub/core typecheck && pnpm --filter @hub/core test`. Expected: PASS, including the 13 new cases.
- [ ] **Step 5: Commit** (ledger only): `feat(core): release-rule and workspace-id helpers with subpath exports`

### Task 2: Foundation: config, design tokens, theme, layout and shared components

**Files:**

- Modify: `apps/web/tsconfig.json`, `apps/web/app/layout.tsx`, `apps/web/app/globals.css`
- Delete: `apps/web/app/page.tsx` (starter), starter SVGs in `apps/web/public/` that nothing uses
- Create: `apps/web/vitest.config.ts`, `apps/web/lib/theme.ts`, `apps/web/components/{buttons,badge,panel,icons,theme-toggle,copy-button}.tsx`
- Test: `apps/web/test/theme.test.ts`, `apps/web/test/design.test.ts`

**Interfaces:**

- Produces:
  - `lib/theme.ts`: `type Theme = "dark" | "light"`, `THEME_STORAGE_KEY = "hub-theme"`, `nextTheme(t: Theme): Theme`, `toggleLabel(t: Theme): string`, `themeOf(root: { classList: { contains(c: string): boolean } }): Theme`, `themeInitScript: string`. `readStoredTheme` is not ported (fix 9: removed, its only user was a test).
  - Components with the prototype's props: `Button`, `buttonStyles`, `Badge`, `Panel`, icons, `ThemeToggle({ className? })`, `CopyButton`.
  - `vitest.config.ts`: resolves `@/` to the app root; test files `test/**/*.test.ts`.

- [ ] **Step 1: Write the failing tests.**
  - `test/theme.test.ts`: port the prototype's `nextTheme`/`toggleLabel`/`themeInitScript` cases (drop `readStoredTheme`), plus
    ```ts
    it("reads the theme from the <html> class", () => {
      expect(themeOf({ classList: { contains: (c) => c === "light" } })).toBe("light");
      expect(themeOf({ classList: { contains: () => false } })).toBe("dark");
    });
    ```
  - `test/design.test.ts`: port all prototype design tests, reading `../app/globals.css`, with `SCANNED_PATHS = ["app", "components"]` (every `.tsx` under them). Drop the welcome-page assertion from the disabled-buttons test (moves to Task 4). Add the fix 2 test:
    ```ts
    it("glass background is a per-theme token, not color-mix", () => {
      const defs = [...css.matchAll(/--glass-bg:/g)].map((m) => m.index);
      expect(defs).toHaveLength(2);
      expect(defs[1]).toBeGreaterThan(css.indexOf("html.light {"));
      const supports = css.slice(css.indexOf("@supports", css.indexOf(".glass {")));
      const body = supports.slice(0, supports.indexOf("}"));
      expect(body).not.toMatch(/color-mix/);
      expect(body).toMatch(/background-color:\s*var\(--glass-bg\)/);
    });
    ```
- [ ] **Step 2: Run** `pnpm --filter @hub/web test`. Expected: FAIL (no `lib/theme.ts`; `globals.css` is the starter's).
- [ ] **Step 3: Port.** Read the Next docs on fonts, layouts and `cacheComponents` first.
  - `globals.css`: the prototype's file, with `--glass-bg` defined in the dark and light blocks (dark: surface at 72% as `rgb(... / 0.72)`, light: surface at 85%) and the `@supports` block using `background-color: var(--glass-bg)` instead of `color-mix`. Keep `@import "tailwindcss"` as the turbopack loader expects.
  - `layout.tsx`: the prototype's layout (Inter, Inter Tight, JetBrains Mono through `next/font/google`, `themeInitScript` in `<head>`, `suppressHydrationWarning` on `<html>`).
  - `tsconfig.json`: add `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`.
  - `ThemeToggle` (fix 1): render both `SunIcon` and `MoonIcon`, shown by CSS (`light:hidden` / `hidden light:inline`) so there is no pre-hydration mismatch. Keep the label in sync across instances with a `MutationObserver` on `document.documentElement` `class` (via `useSyncExternalStore`, server snapshot `null` → label "Switch theme").
  - Delete the starter `page.tsx` and its unused `public/*.svg`. `/` 404s until Task 4.
- [ ] **Step 4: Run** `pnpm --filter @hub/web typecheck && pnpm --filter @hub/web test && pnpm --filter @hub/web lint`. Expected: PASS.
- [ ] **Step 5: Commit** (ledger only): `feat(web): aurora tokens, theme switch and shared components`

### Task 3: Types, data layer and mock actions

**Files:**

- Create: `apps/web/lib/types.ts`, `apps/web/lib/data/mock.ts`, `apps/web/lib/data/index.ts`, `apps/web/lib/actions/index.ts`, `apps/web/lib/actions/result.ts`
- Test: `apps/web/test/data.test.ts`, `apps/web/test/actions.test.ts`, `apps/web/test/boundary.test.ts`

**Interfaces:**

- Consumes: `ReleaseRule`, `patternProblem` from `@hub/core/release-rule`; `workspaceIdFrom`, `WORKSPACE_ID_PROBLEM` from `@hub/core/workspace-id`.
- Produces:
  - `lib/types.ts`: the prototype's types unchanged, importing `ReleaseRule` from `@hub/core/release-rule`; plus `type ProviderSlug = "github" | "vercel" | "sentry" | "postgres"`, `interface Trace { id; question; askedBy; client: AiClient; askedAt; steps: TraceStep[] }`, `interface AssistantDemo` (the prototype's `assistant` object's shape), `interface Overview { latestDeploy; sentrySummary; investigations: Investigation[]; pendingCount: number }`.
  - `lib/data/index.ts` (all `async`, no arguments for the user):
    `getCurrentUser(): Promise<{ name: string; initials: string }>`, `getProject(): Promise<{ name: string; environment: string }>`, `getMcpLink(): Promise<string>`, `getOverview(): Promise<Overview>`, `listConnections(): Promise<Connection[]>`, `listConnectedClients(): Promise<ConnectedClient[]>`, `getConnection(slug: string): Promise<Connection | null>`, `PROVIDER_SLUGS: readonly ProviderSlug[]`, `listToolCalls(): Promise<ToolCall[]>`, `getTrace(id: string | undefined): Promise<Trace | null>` (`undefined` → newest trace; unknown → `null`), `getLandingTrace(): Promise<TraceStep[]>`, `listPendingApprovals(): Promise<PendingApproval[]>`, `listApprovalHistory(): Promise<ApprovalRecord[]>`, `listToolGroups(): Promise<ToolGroup[]>`, `listLimits(): Promise<Limit[]>`, `getAssistantDemo(): Promise<AssistantDemo>`.
  - `lib/actions/result.ts`: `type ActionResult = { ok: true; message: string } | { ok: false; message: string }`.
  - `lib/actions/index.ts` (`"use server"`): `approveProposal(id: string): Promise<ActionResult>`, `rejectProposal(id: string): Promise<ActionResult>`, `setToolEnabled(tool: string, enabled: boolean): Promise<ActionResult>`, `saveSettings(formData: FormData): Promise<ActionResult>`, `saveReleaseRule(project: string, rule: ReleaseRule): Promise<ActionResult>`, `testAndSaveConnection(provider: ProviderSlug, formData: FormData): Promise<ActionResult>`, `createWorkspace(name: string): Promise<ActionResult & { workspaceId?: string }>`, `askAssistant(question: string): Promise<{ ok: true; demo: AssistantDemo } | { ok: false; message: string }>`.

- [ ] **Step 1: Write the failing tests.**
  - `data.test.ts`: port the prototype's 4 data cases through the async functions, plus: `getConnection("sentry")` has `releaseRule` `{ kind: "prefix", prefix: "my-shop-web@" }`; `getConnection("nope")` → `null`; `PROVIDER_SLUGS` equals `["github", "vercel", "sentry", "postgres"]`; `getTrace(undefined)` → id `"tr_5c19e2"`; `getTrace("tr_unknown")` and `getTrace("")` → `null`.
  - `actions.test.ts`:
    ```ts
    it("approve and reject say what happened, in the prototype's words", async () => {
      expect(await approveProposal("ap_1")).toEqual({
        ok: true,
        message: "Approved. The hub is creating the issue.",
      });
      expect(await rejectProposal("ap_1")).toEqual({
        ok: true,
        message: "Rejected. Nothing was sent to GitHub.",
      });
    });
    it("refuses a release pattern without {sha}", async () => {
      expect(
        await saveReleaseRule("my-shop-web", { kind: "pattern", pattern: "{project}@" }),
      ).toEqual({ ok: false, message: "The pattern needs {sha}." });
    });
    it("refuses a workspace name with no letter or number", async () => {
      expect(await createWorkspace("!!!")).toEqual({ ok: false, message: WORKSPACE_ID_PROBLEM });
      expect(await createWorkspace("Acme Corp")).toMatchObject({
        ok: true,
        workspaceId: "acme-corp",
      });
    });
    it("never returns the token it was given", async () => {
      const form = new FormData();
      form.set("token", "sntrys_SECRET123");
      const result = await testAndSaveConnection("sentry", form);
      expect(JSON.stringify(result)).not.toContain("SECRET123");
    });
    it("does not claim to have stored anything", async () => {
      for (const r of [
        await setToolEnabled("github_list_repos", false),
        await saveSettings(new FormData()),
      ])
        expect(r.message).toMatch(/demo/i);
    });
    ```
    Mock messages for saves name the demo, for example "Demo only: nothing was saved." (same text for every non-approval write).
  - `boundary.test.ts`: every `.ts`/`.tsx` under `app/`, `components/`, `lib/` that imports `data/mock` must live in `lib/data/` or `lib/actions/`; expect the offending list to equal `[]`.
- [ ] **Step 2: Run** `pnpm --filter @hub/web test`. Expected: FAIL on missing modules.
- [ ] **Step 3: Implement.** `mock.ts` = the prototype's `lib/mock-data.ts` (exports unchanged, `selectedTrace` typed as `Trace`). `index.ts` wraps each in an `async` function. Actions call the core validators, then return the fixed messages; `testAndSaveConnection` reads the form only to check fields are non-empty (empty → `{ ok: false, message: "Paste a token first." }`) and drops it. No `console.*` in actions. Formatting helpers (`lib/data/format.ts`) are not created now: no raw values exist until part 3.
- [ ] **Step 4: Run** `pnpm --filter @hub/web typecheck && pnpm --filter @hub/web test`. Expected: PASS.
- [ ] **Step 5: Commit** (ledger only): `feat(web): data layer and mock server actions`

### Task 4: Shell, landing and account pages

**Files:**

- Create: `apps/web/components/{sidebar,auth-header,account-state,trace-timeline}.tsx`, `apps/web/app/(app)/layout.tsx`, `apps/web/app/page.tsx`, `apps/web/app/{signin,welcome,signed-out,session-expired,no-access}/page.tsx`, `apps/web/components/welcome-form.tsx`
- Test: `apps/web/test/routes.test.ts`, extend `test/design.test.ts`

**Interfaces:**

- Consumes: `getCurrentUser`, `getProject`, `listPendingApprovals`, `getLandingTrace`, `getMcpLink` (Task 3); `createWorkspace` (Task 3); `workspaceIdFrom`, `WORKSPACE_ID_PROBLEM` (Task 1); components from Task 2.
- Produces: `Sidebar({ user, project, pendingCount })` (client; the `(app)` layout fetches and passes props); `TraceTimeline({ steps })`; `ROUTES` list in `test/routes.test.ts` used by Tasks 5–7.

- [ ] **Step 1: Write the failing tests.**
  - `routes.test.ts`: `const ROUTES = ["page.tsx", "signin/page.tsx", "welcome/page.tsx", "signed-out/page.tsx", "session-expired/page.tsx", "no-access/page.tsx", "(app)/layout.tsx"]`; each exists under `app/`. Tasks 5–7 append their routes here.
  - `design.test.ts`: add back "welcome relies on the shared disabled style" (no `opacity-50` in `app/welcome/page.tsx` or `components/welcome-form.tsx`).
- [ ] **Step 2: Run** `pnpm --filter @hub/web test`. Expected: FAIL, missing route files.
- [ ] **Step 3: Port** each file from the prototype. Server pages await `lib/data/`; the sidebar gets data as props. Welcome: the page is a server component; `welcome-form.tsx` (client) holds the name, shows `workspaceIdFrom(name)` live, shows `WORKSPACE_ID_PROBLEM` when the ID is empty (fix 6), and on submit calls `createWorkspace(name)`; on `ok` it navigates to `/overview`, else shows the message in an always-mounted `role="status"` region (fix 5). Auth pages link with plain `<Link>`.
- [ ] **Step 4: Run** typecheck, test, lint for `@hub/web`. Expected: PASS. Then `pnpm --filter @hub/web dev` and open `/`, `/signin`, `/welcome`, `/no-access`: they match the prototype.
- [ ] **Step 5: Commit** (ledger only): `feat(web): app shell, landing and account pages`

### Task 5: Overview, Connections and connect forms

**Files:**

- Create: `apps/web/app/(app)/overview/page.tsx`, `apps/web/app/(app)/loading.tsx`, `apps/web/app/(app)/connections/page.tsx`, `apps/web/app/(app)/connections/[provider]/page.tsx`, `apps/web/components/{release-rule-form,connect-form}.tsx`
- Test: extend `test/routes.test.ts`; `apps/web/test/connect-form.test.ts`

**Interfaces:**

- Consumes: `getOverview`, `listConnections`, `listConnectedClients`, `getConnection`, `PROVIDER_SLUGS`, `getMcpLink`, `getProject`; `saveReleaseRule`, `testAndSaveConnection`; `releaseNameFor`, `patternProblem`.
- Produces: `ConnectForm({ provider: ProviderSlug, children })` (client wrapper that submits to `testAndSaveConnection` and shows the result).

- [ ] **Step 1: Write the failing tests.**
  - `routes.test.ts`: add `(app)/overview/page.tsx`, `(app)/connections/page.tsx`, `(app)/connections/[provider]/page.tsx`.
  - `connect-form.test.ts` (Review Focus 1): every `type="password"` input in `app/(app)/connections/[provider]/page.tsx` and `components/connect-form.tsx` has `autoComplete="off"` and no `value=`/`defaultValue=`, and neither file calls `useState` with a token, nor `console.`. Assert the list of violations equals `[]`.
- [ ] **Step 2: Run** `pnpm --filter @hub/web test`. Expected: FAIL, missing routes.
- [ ] **Step 3: Port** from the prototype.
  - Provider page: `generateStaticParams` returns `PROVIDER_SLUGS`; `getConnection(slug)` → `null` → `notFound()`. Read `params` as the Next 16 docs say (a promise).
  - Sentry `lastError` box: drop `role="status"` (fix 5, static message).
  - `ReleaseRuleForm`: invalid pattern input uses `border-block` (fix 10); Save calls `saveReleaseRule` and shows the result in an always-mounted `role="status"` region.
  - `ConnectForm`: `<form action>` calling `testAndSaveConnection(provider, formData)`, result in an always-mounted `role="status"` region; the token input is uncontrolled and the form resets after submit.
  - `(app)/loading.tsx` (covers every signed-in screen): glass skeleton cards, no new colours.
- [ ] **Step 4: Run** typecheck, test, lint. Expected: PASS. Browser: `/overview`, `/connections`, `/connections/sentry` (pattern without `{sha}` → coral message, Save disabled), `/connections/nope` → 404.
- [ ] **Step 5: Commit** (ledger only): `feat(web): overview, connections and connect forms`

### Task 6: Activity, Approvals and Tool settings

**Files:**

- Create: `apps/web/app/(app)/activity/page.tsx`, `apps/web/app/(app)/approvals/page.tsx`, `apps/web/app/(app)/tool-settings/page.tsx`, `apps/web/components/{activity-table,approval-card,step-up-dialog,tool-toggle,settings-form}.tsx`
- Test: extend `test/routes.test.ts`; `apps/web/test/activity.test.ts`

**Interfaces:**

- Consumes: `listToolCalls`, `getTrace`, `listPendingApprovals`, `listApprovalHistory`, `listToolGroups`, `listLimits`; `approveProposal`, `rejectProposal`, `setToolEnabled`, `saveSettings`; `TraceTimeline`.
- Produces: `traceHref(id: string): string` in `components/activity-table.tsx`'s sibling `lib/trace-href.ts` → `"/activity?trace=" + encodeURIComponent(id)`.

- [ ] **Step 1: Write the failing tests.**
  - `routes.test.ts`: add the three pages.
  - `activity.test.ts`: `traceHref("tr_5c19e2")` → `"/activity?trace=tr_5c19e2"`; `traceHref("a b&c")` → `"/activity?trace=a%20b%26c"`.
- [ ] **Step 2: Run** `pnpm --filter @hub/web test`. Expected: FAIL.
- [ ] **Step 3: Port** from the prototype.
  - Activity: the page renders the table at once; the trace panel reads `searchParams.trace` inside `<Suspense>` (as `cacheComponents` requires) and calls `getTrace`; `null` → empty state "No details for this trace yet."; no tool calls → "No tool calls yet. Ask Claude something through your MCP link." Rows link with `traceHref` (the whole row is a link to keep keyboard access).
  - Approvals: cards call `approveProposal`/`rejectProposal`; focus moves to the status message after a decision (as the prototype); the body `<pre>` gets `whitespace-pre-wrap break-words` (fix 3); live region always mounted (fix 5); empty list → "Nothing is waiting for you."
  - Step-up dialog: detail grid `grid-cols-[auto_minmax(0,1fr)]` (fix 4); confirming calls `approveProposal`.
  - Tool settings: toggles call `setToolEnabled`; limits form submits to `saveSettings`; results shown in a status region.
- [ ] **Step 4: Run** typecheck, test, lint. Expected: PASS. Browser: `/activity?trace=tr_unknown` shows the empty trace state; `/approvals` approve/reject/dialog keyboard flow as in the prototype.
- [ ] **Step 5: Commit** (ledger only): `feat(web): activity, approvals and tool settings`

### Task 7: Assistant

**Files:**

- Create: `apps/web/app/(app)/assistant/page.tsx`, `apps/web/components/assistant-view.tsx`, `apps/web/lib/assistant-state.ts`
- Test: extend `test/routes.test.ts`; `apps/web/test/assistant-state.test.ts`

**Interfaces:**

- Consumes: `getAssistantDemo`, `askAssistant`.
- Produces: `type AssistantState = "answer" | "empty" | "working" | "error"`, `parseAssistantState(value: string | string[] | undefined): AssistantState`.

- [ ] **Step 1: Write the failing test.**
  ```ts
  it.each([
    ["empty", "empty"],
    ["working", "working"],
    ["error", "error"],
    ["answer", "answer"],
    [undefined, "answer"],
    ["junk", "answer"],
    [["error", "empty"], "error"],
  ])("?state=%s shows %s", (input, expected) => expect(parseAssistantState(input)).toBe(expected));
  ```
  and add `(app)/assistant/page.tsx` to `routes.test.ts`.
- [ ] **Step 2: Run** `pnpm --filter @hub/web test`. Expected: FAIL.
- [ ] **Step 3: Port.** The page (server) reads `searchParams.state` inside `<Suspense>`, gets `getAssistantDemo()`, renders `AssistantView` (client) with the initial state. The dashed "Mockup state" switch renders only when `process.env.NODE_ENV !== "production"`, buttons are `min-h-11` (fix 7), and each sets `?state=` with `router.replace`. Ask calls `askAssistant`. Code formatted by Prettier (fix 8).
- [ ] **Step 4: Run** typecheck, test, lint. Expected: PASS. Browser: `/assistant?state=error`, `?state=junk`.
- [ ] **Step 5: Commit** (ledger only): `feat(web): assistant screen with mock states`

### Task 8: Docs and full verification

**Files:**

- Modify: `.claude/skills/hub-frontend/SKILL.md` (apps/web is now built: data only through `lib/data/`, writes only through `lib/actions/`, prototype is frozen reference), `docs/reference/ui-prototype/README.md` (one line: frozen, apps/web is the live app; the only allowed prototype edit), `apps/web/README.md` (replace the starter text: how to run, routes, the data/actions seam)
- Test: whole repo

- [ ] **Step 1: Run** `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`. Expected: all pass.
- [ ] **Step 2: Run** `pnpm --filter @hub/web build`. Expected: every route builds. If Next 16.4.6 reports a security advisory and exits non-zero, record it for the owner; do not upgrade.
- [ ] **Step 3: Browser check** with `pnpm --filter @hub/web dev`: every route in both themes at 1280px and 375px against the prototype at the same size; no horizontal overflow; light theme reload shows no flash and both toggles agree; dialog focus trap, Escape and focus return.
- [ ] **Step 4: Update docs** listed above (purpose comments included).
- [ ] **Step 5: Commit** (ledger only): `docs: hub-frontend skill and apps/web README for the ported dashboard`

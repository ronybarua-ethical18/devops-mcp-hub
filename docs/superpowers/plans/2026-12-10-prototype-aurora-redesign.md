<!-- Step-by-step build plan for the aurora redesign of the dashboard UI prototype (docs/reference/ui-prototype).
     It turns the approved design doc into small tasks with the tests and checks that prove each one. -->

# Prototype aurora redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restyle all 7 screens of the UI prototype in the aurora look (Polar Night, Frost White, Aurora Green, coral glow), with a dark default theme and a light theme the user can switch to, and add the screens Phase 7 needs (sign-in, first sign-in, account states, re-sign-in dialog, connect forms with the Sentry release rule, Assistant states).

**Architecture:** Every colour stays a Tailwind v4 `@theme` token whose default value is dark; `html.light` overrides the values. An inline script in the root layout adds `light` before first paint when `localStorage["hub-theme"] === "light"`. Glass and glow are CSS utilities in `globals.css`. Screens change only their class names.

**Tech Stack:** Next 16.4.4, React 19.3, Tailwind 4.3.4, TypeScript 5.9 (standalone npm project, not in the pnpm workspace). Tests use Node's built-in `node:test` with Node ≥ 22.19 type stripping, so no test dependency is added.

**Spec:** `docs/superpowers/specs/2026-12-10-prototype-aurora-redesign-design.md` (read it with this plan; the palette table there is the source of every hex value).

**Branch:** `prototype-aurora-redesign`. Per `CLAUDE.md`, do not commit or push: leave changes uncommitted and suggest a commit message at the end of each task.

All paths below are relative to `docs/reference/ui-prototype/` unless they start with `.claude/` or `docs/`.

## Global Constraints

- The approved mockups (canvas "DevOps MCP Hub: aurora redesign mockups", https://claude.ai/artifact/KbgKfEJPhmmnT1ZCWkTrSv) show every screen; match them, and where they differ from the spec, the spec wins.
- Auth pages are static and joined by links; no real sign-in in the prototype.
- Add no runtime dependency. Fonts come from `next/font/google`. Keep exact version pins in `package.json`.
- No raw hex, `text-white`, `bg-white`, `bg-black` or `text-black` in `app/**/*.tsx` or `components/`; colours only through tokens. Raw hex lives only in `app/globals.css`.
- Dark is the default: `:root` / `@theme` values are dark; `html.light` overrides. Storage key `hub-theme`, values `"dark" | "light"`. No "follow system" option.
- Contrast: 4.5:1 for text pairs, 3:1 for green graphics (`accent-line`) in both themes.
- Green class mapping: fills `bg-accent` (with `text-on-accent`); green text and links `text-accent-text`; green lines, dots, icons, borders, checkboxes `accent-line`. Light-mode `accent` is never text.
- Glow: `--glow-accent` only on the primary button's hover/focus; no green glow at rest. `--glow-block` only on the high-risk `ApprovalCard` and the Overview errors card while its count > 0. `--glow-wait` only on the Overview approvals banner and the sidebar approvals count. Coral wins over amber.
- Motion: colour, shadow and opacity transitions only, 150–200ms; none under `prefers-reduced-motion: reduce`. No moving backgrounds.
- Mono (IBM Plex Mono) only for machine data. Headings use `font-display` (Inter Tight 600–800).
- Every file created or edited starts with a two-line plain-words purpose comment (skip JSON).
- Before using a Next API (inline script in the root layout, `next/font`), read the guide in `node_modules/next/dist/docs/`.

## Review Focus

1. **Storage blocked or throwing** (private mode, disabled cookies): the page stays dark, nothing throws, and the toggle still switches for the session. Pinned in Task 1 (`readStoredTheme` and `themeInitScript` tests with a throwing storage).
2. **First render in light mode:** the toggle's label must not say "Switch to light theme" while light is showing. The toggle reads the real class after mount. Pinned in Task 1 (`nextTheme`/`toggleLabel` tests) and checked in the browser in Task 3.
3. **Hydration warning** from the script changing `<html>`'s class: `suppressHydrationWarning` on `<html>`. Checked in the browser console in Task 3.
4. **No `backdrop-filter` support:** glass falls back to solid `surface`. Pinned in Task 2 (design test asserts the `@supports` fallback exists).
5. **Long machine strings** (SHAs, URLs, trace IDs) inside glass cards at 375px width: they wrap (`break-all`), not overflow. Checked at narrow width in Tasks 4–6.

---

### Task 1: Theme logic, test runner and the no-flash script

**Files:**

- Create: `lib/theme.ts`
- Create: `tests/theme.test.ts`
- Modify: `package.json` (add `"test": "node --test \"tests/**/*.test.ts\""`; a bare folder is not accepted by `node --test` on Node 22), `tsconfig.json` (add `"allowImportingTsExtensions": true`)

**Interfaces:**

- Produces (in `lib/theme.ts`):
  - `export type Theme = "dark" | "light"`
  - `export const THEME_STORAGE_KEY = "hub-theme"`
  - `export function readStoredTheme(storage: Pick<Storage, "getItem"> | undefined): Theme`: `"light"` only when the stored value is exactly `"light"`; any other value, `undefined` storage or a throwing `getItem` gives `"dark"`.
  - `export function nextTheme(current: Theme): Theme`
  - `export function toggleLabel(current: Theme): string`: `"Switch to light theme"` when dark, `"Switch to dark theme"` when light.
  - `export const themeInitScript: string`: a self-contained IIFE (no imports, no references to the functions above) that does `try { if (localStorage.getItem("hub-theme") === "light") document.documentElement.classList.add("light") } catch {}`.

- [ ] **Step 1: Run `npm install` in `docs/reference/ui-prototype`** (no deps installed yet). Expected: installs the pinned versions with no changes to `package.json`.
- [ ] **Step 2: Write the failing tests in `tests/theme.test.ts`** (import from `../lib/theme.ts`):
  - `readStoredTheme` returns `"light"` for `{ getItem: () => "light" }`; `"dark"` for `null`, `"Light"`, `"dark"`, `"system"`; `"dark"` for `undefined`; `"dark"` for `{ getItem: () => { throw new Error("blocked") } }`.
  - `nextTheme("dark") === "light"`, `nextTheme("light") === "dark"`.
  - `toggleLabel("dark") === "Switch to light theme"`, `toggleLabel("light") === "Switch to dark theme"`.
  - `themeInitScript`: run it with `new Function("localStorage", "document", themeInitScript)` against a fake `document.documentElement.classList` (a `Set` with `add`). Stored `"light"` → class set contains `"light"`; stored `null` → empty; `localStorage.getItem` throwing → empty and no exception.
- [ ] **Step 3: Run `npm test`.** Expected: FAIL, cannot find `lib/theme.ts`.
- [ ] **Step 4: Implement `lib/theme.ts`** with the interfaces above.
- [ ] **Step 5: Run `npm test` and `npm run typecheck`.** Expected: all tests pass; typecheck clean.
- [ ] **Step 6: Suggest commit:** `feat(prototype): theme helpers and no-flash init script with node:test tests`

### Task 2: Tokens, glass, glow and fonts

**Files:**

- Modify: `app/globals.css`, `app/layout.tsx`
- Create: `tests/design.test.ts`

**Interfaces:**

- Consumes: `themeInitScript` from Task 1.
- Produces (Tailwind classes later tasks use): every token in the spec's palette table as `--color-<name>` (`fog rail surface ink ink-soft muted line line-soft control bubble accent accent-hover on-accent accent-text accent-line accent-tint wait wait-bg wait-border wait-ink block block-bg block-border block-ink code code-text diff-del diff-add`); shadows `shadow-glow-accent`, `shadow-glow-block`, `shadow-glow-wait`; utility `glass`; font utilities `font-sans`, `font-mono`, `font-display`; custom variant `light:`.

- [ ] **Step 1: Write the failing tests in `tests/design.test.ts`.** It reads `app/globals.css` as text, takes the dark values from the `@theme { … }` block and the light values from the `html.light { … }` block (`--color-<name>: <value>;`).
  - `every palette token is defined for both themes`: each token name listed above exists in both blocks.
  - `text pairs reach 4.5:1 in both themes` (WCAG relative luminance; pairs with an `rgb(... / alpha)` value are skipped): `ink/fog`, `ink/surface`, `ink-soft/surface`, `muted/fog`, `muted/surface`, `muted/rail`, `accent-text/fog`, `accent-text/surface`, `on-accent/accent`, `block/fog`, `block/surface`, `wait/fog`, `code-text/code`; light only: `wait/wait-bg`, `block/block-bg`, `block-ink/block-bg`, `wait-ink/wait-bg`, `accent-text/accent-tint`.
  - `green graphics reach 3:1`: `accent-line/fog`, `accent-line/surface` in both themes.
  - `exact brand values`: dark `fog` = `#0B1426`, light `fog` = `#EEF2F6`, `accent` = `#3DF5A6` in both (case-insensitive).
  - `glass has a solid fallback`: the CSS contains `@supports` with `backdrop-filter` and the `glass` utility sets `background-color` to `var(--color-surface)` outside it.
  - `reduced motion turns transitions off`: the CSS contains `prefers-reduced-motion: reduce`.
- [ ] **Step 2: Run `npm test`.** Expected: FAIL (no `html.light` block, missing tokens).
- [ ] **Step 3: Rewrite `app/globals.css`:** `@theme` with the spec's dark values; `html.light { … }` with the light values and `color-scheme: light` (`:root` gets `color-scheme: dark`); glow shadows `--shadow-glow-*` with the spec's values, light versions ring-only; `@utility glass` per the spec's Glass section (72% dark / 85% light surface, `blur(16px) saturate(140%)`, inset top highlight), solid fallback; body background with the two fixed soft radial gradients (half strength in light); `@custom-variant light (&:where(.light, .light *))`; base focus outline `2px solid var(--color-accent-line)`; links `text-accent-text`; transitions 150–200ms on colour/shadow/opacity; the reduced-motion block.
- [ ] **Step 4: Update `app/layout.tsx`:** add `Inter_Tight` (weights 600, 700, 800, variable `--font-inter-tight`) and map `--font-display` in `@theme inline`; `suppressHydrationWarning` on `<html>`; inject `themeInitScript` before first paint in the way the Next 16.4 docs prescribe for the root layout (read `node_modules/next/dist/docs/` first; a plain `<script dangerouslySetInnerHTML>` in `<head>` is the expected answer, `next/script` `beforeInteractive` the fallback).
- [ ] **Step 5: Run `npm test` and `npm run typecheck`.** Expected: all pass.
- [ ] **Step 6: Suggest commit:** `feat(prototype): aurora tokens for dark and light, glass and glow utilities, display font`

### Task 3: Shared components, sidebar and theme toggle

**Files:**

- Create: `components/theme-toggle.tsx`
- Modify: `components/buttons.tsx`, `components/badge.tsx`, `components/panel.tsx`, `components/icons.tsx`, `components/sidebar.tsx`, `components/trace-timeline.tsx`, `components/tool-toggle.tsx`, `components/activity-table.tsx`, `components/approval-card.tsx`, `components/copy-button.tsx` (only if it uses a colour that changes)
- Modify: `tests/design.test.ts`

**Interfaces:**

- Consumes: `Theme`, `THEME_STORAGE_KEY`, `nextTheme`, `toggleLabel` (Task 1); tokens and utilities (Task 2).
- Produces: `export function ThemeToggle({ className }: { className?: string })` (client component, 44px icon button); `SunIcon`, `MoonIcon` in `icons.tsx` (same `IconProps` as the others). Existing component props stay unchanged.

- [ ] **Step 1: Add the failing test `components use tokens only`** to `tests/design.test.ts`: scan every `.tsx` under `components/` and fail on a raw hex, `text-white`, `bg-white`, `bg-black`, `text-black`, `text-accent` not followed by `-`, `border-accent` not followed by `-`, or `accent-accent`. Keep the scanned list in one constant `SCANNED_PATHS` (later tasks add to it).
- [ ] **Step 2: Run `npm test`.** Expected: FAIL listing the current offenders (buttons, icons, sidebar, trace-timeline, tool-toggle).
- [ ] **Step 3: Restyle the components** per the spec's Components section:
  - Buttons: pill radius; primary = `bg-accent text-on-accent hover:bg-accent-hover hover:shadow-glow-accent focus-visible:shadow-glow-accent`; secondary = transparent, `border-control`, `text-ink`, hover `bg-rail`; danger and ghostDanger = `text-block`, `border-block-border` (danger), hover `bg-block-bg shadow-glow-block`.
  - Badge: pill with a 6px leading dot in the tone colour (`bg-ink-soft`, `bg-wait`, `bg-block`).
  - Panel: `glass`, `rounded-[14px]`, title `font-display`; `PageHeader` title `font-display text-[38px] font-bold tracking-[-0.02em]`.
  - Icons: default classes `text-accent-line`; add `SunIcon`, `MoonIcon`.
  - Sidebar: `glass` rail; active item `bg-accent-tint text-accent-text` with a 2px `bg-accent-line` bar on the left; approvals count `bg-wait-bg text-wait shadow-glow-wait`; avatar `bg-accent text-on-accent`; `ThemeToggle` in the footer, and a second one in the top row shown only below `md` (`md:hidden`).
  - Trace timeline: line and dots `accent-line`; waiting dot stays `wait`.
  - Tool toggle: `accent-accent-line`.
  - Activity table: selected row `bg-accent-tint`.
  - Approval card: high risk → `border-block-border shadow-glow-block`; low risk pending → `border-wait-border`, no glow; the coral warning box keeps its current size and position.
  - ThemeToggle: renders a neutral placeholder label until mounted, then reads `document.documentElement.classList.contains("light")`; on click toggles the class and writes `localStorage` inside `try`.
- [ ] **Step 4: Run `npm test` and `npm run typecheck`.** Expected: all pass.
- [ ] **Step 5: Browser check** (`npm run dev`, open `/overview`): toggle switches both ways; reload keeps the choice with no dark flash in light mode; no hydration warning in the console; with DevTools blocking site data, the page stays dark and the toggle still works until reload; below 768px the top-bar toggle is visible and works.
- [ ] **Step 6: Suggest commit:** `feat(prototype): aurora components, sidebar with theme toggle`

### Task 4: Overview screen

**Files:**

- Modify: `app/(app)/overview/page.tsx`, `app/(app)/layout.tsx` (only if the shell needs spacing changes for the bigger header)
- Modify: `tests/design.test.ts` (add `app/(app)/overview` and `app/(app)/layout.tsx` to `SCANNED_PATHS`)

- [ ] **Step 1: Add the paths to `SCANNED_PATHS` and run `npm test`.** Expected: FAIL on Overview's `text-accent`.
- [ ] **Step 2: Restyle Overview** (no stop afterwards: the owner approved the look on the canvas): the three cards become `glass` panels with `font-display` titles; the errors card gets `shadow-glow-block border-block-border` while `sentrySummary.newIssues > 0` and its number uses `font-display`; the approvals banner gets `shadow-glow-wait`; links use `text-accent-text`; machine strings keep `font-mono` and wrap with `break-all`.
- [ ] **Step 3: Run `npm test` and `npm run typecheck`.** Expected: all pass.
- [ ] **Step 4: Browser check** in both themes at 1280px and 375px: no overflow, only the errors card and the approvals banner glow at rest.
- [ ] **Step 5: Suggest commit:** `feat(prototype): aurora Overview screen`

### Task 5: The other app screens

**Files:**

- Modify: `app/(app)/connections/page.tsx`, `app/(app)/assistant/page.tsx`, `app/(app)/activity/page.tsx`, `app/(app)/approvals/page.tsx`, `app/(app)/tool-settings/page.tsx`
- Modify: `lib/types.ts`, `lib/mock-data.ts`, `components/activity-table.tsx`
- Create: `tests/data.test.ts`
- Modify: `tests/design.test.ts` (add the whole `app/(app)` folder to `SCANNED_PATHS`)

**Interfaces:**

- Produces: `Connection.lastError?: { message: string; at: string; traceId: string }` and `ToolCall.size: string` in `lib/types.ts`.

- [ ] **Step 1: Write the failing tests in `tests/data.test.ts`** (import `connections`, `toolCalls` from `../lib/mock-data.ts`): the Sentry connection has `lastError.message === "Sentry rejected the token 4 minutes ago. Nothing was changed. Replace the token to reconnect."`, `lastError.traceId === "tr_e81c02"`; the other three have no `lastError`; every tool call has a non-empty `size`; the blocked `postgres_read_query` call has `size === "—"`. Widen `SCANNED_PATHS`.
- [ ] **Step 2: Run `npm test`.** Expected: FAIL on the data tests, and on Assistant (`bg-ink`, `text-white`, `bg-accent-hover`) and Activity (`bg-accent` live dot).
- [ ] **Step 3: Add the type fields and mock values** (sizes from the canvas: `1.2 KB`, `3.4 KB`, `6.8 KB`, `2.9 KB`, `1.6 KB`, `—`, `0.3 KB`, `4.1 KB` in `toolCalls` order; Sentry `lastError.at` `"4 minutes ago"`). Run `npm test`: the data tests pass.
- [ ] **Step 4: Restyle the screens** (match the canvas): Connections shows Sentry's `lastError` as a "Last test failed" `blocked` badge and a coral box with a mono trace link, and "Replace token" as the primary action; Overview's connection list shows "Needs attention" for a connection with `lastError`; Activity adds a right-aligned mono **Size** column after Result, the table takes the full row and the trace panel moves below; the Assistant page gets a `view` state (`"empty" | "working" | "error"`, default the finished answer as today) shown through a dashed "Mockup state" switch in the header, with the three states as in the spec's table. Hand-built panels use `glass`; section titles `font-display`; Assistant user bubble `bg-bubble text-ink`, send button uses the primary button style; Activity live dot `bg-accent-line`; Approvals history "blocked"/"rejected" cells use `text-block` without glow; code and log blocks stay `bg-code text-code-text`; the `UntrustedChip` stays visible in both themes.
- [ ] **Step 5: Run `npm test` and `npm run typecheck`.** Expected: all pass.
- [ ] **Step 6: Browser check** every screen in both themes at 1280px and 375px: no overflow, readable code blocks, only the high-risk approval card glows coral on Approvals.
- [ ] **Step 7: Suggest commit:** `feat(prototype): aurora Connections, Assistant, Activity, Approvals and Tool settings`

### Task 6: Landing page

**Files:**

- Modify: `app/page.tsx`
- Modify: `tests/design.test.ts` (add `app/page.tsx` to `SCANNED_PATHS`)

- [ ] **Step 1: Add the path and run `npm test`.** Expected: FAIL on the raw hex values `#3a4654`, `#b9c3ce`, `bg-white`, `text-white`, `text-accent`, `border-accent`.
- [ ] **Step 2: Restyle:** header nav becomes a centred pill-shaped `glass` bar with `ThemeToggle` and a secondary "Sign in" link to `/signin` before "Try the live demo"; hero heading `font-display` 56–72px bold with the key phrase in `text-accent-text`; the security section's raw colours become tokens (`bg-code` and `text-code-text` if it was a dark band); the "with the hub" card border `border-accent-line`.
- [ ] **Step 3: Run `npm test` and `npm run typecheck`.** Expected: all pass.
- [ ] **Step 4: Browser check** `/` in both themes at 1280px and 375px.
- [ ] **Step 5: Suggest commit:** `feat(prototype): aurora landing page`

### Task 7: Sign-in, account and connect screens

**Files:**

- Create: `lib/release-rule.ts`, `lib/workspace-id.ts`, `tests/release-rule.test.ts`, `tests/workspace-id.test.ts`
- Create: `app/signin/page.tsx`, `app/welcome/page.tsx`, `app/signed-out/page.tsx`, `app/session-expired/page.tsx`, `app/no-access/page.tsx`, `components/auth-header.tsx`
- Create: `app/(app)/connections/[provider]/page.tsx`, `components/release-rule-form.tsx`, `components/step-up-dialog.tsx`
- Modify: `components/approval-card.tsx` (high-risk approve opens the dialog), `app/(app)/connections/page.tsx` ("Install", "Manage", "Replace token" link to `/connections/<provider>`), `lib/types.ts`, `lib/mock-data.ts`, `tests/design.test.ts` (add the new paths to `SCANNED_PATHS`)

**Interfaces:**

- Produces (`lib/release-rule.ts`): `export type ReleaseRule = { kind: "sha" } | { kind: "prefix"; prefix: string } | { kind: "pattern"; pattern: string }`; `export function releaseNameFor(rule: ReleaseRule, sha: string, project: string): string`; `export function patternProblem(pattern: string): string | null`. Sentry's mock connection gets `releaseRule: { kind: "prefix", prefix: "my-shop-web@" }` (optional `Connection.releaseRule?: ReleaseRule`).
- Produces (`lib/workspace-id.ts`): `export function workspaceIdFrom(name: string): string`: lower case, each run of characters outside `a-z0-9` becomes one `-`, no leading or trailing `-`, at most 40 characters (cut, then trim a trailing `-`).
- Produces: `export function AuthHeader()` (logo left, `ThemeToggle` right) for the five auth pages; `export function StepUpDialog({ approval, onClose }: { approval: PendingApproval; onClose: () => void })`, a native `<dialog>` opened with `showModal()`.

- [ ] **Step 1: Write the failing tests.** `tests/release-rule.test.ts`: `releaseNameFor({ kind: "sha" }, "a1b2c3d", "my-shop-web") === "a1b2c3d"`; prefix `"my-shop-web@"` → `"my-shop-web@a1b2c3d"`; pattern `"{project}@{sha}"` → `"my-shop-web@a1b2c3d"`; pattern `"v-{sha}"` → `"v-a1b2c3d"`; `patternProblem("{project}@") === "The pattern needs {sha}."`; `patternProblem("{sha}-{sha}") === "Use {sha} only once."`; `patternProblem("{project}@{sha}") === null`. `tests/workspace-id.test.ts`: `"Acme"` → `"acme"`; `"  Acme Corp!! "` → `"acme-corp"`; `"!!!"` → `""`; `"a".repeat(60)` → 40 `a`s; `"a".repeat(39) + " b"` → 39 `a`s (no trailing `-`).
- [ ] **Step 2: Run `npm test`.** Expected: FAIL, modules not found.
- [ ] **Step 3: Implement `lib/release-rule.ts` and `lib/workspace-id.ts`.** Run `npm test`: those tests pass.
- [ ] **Step 4: Add the new paths to `SCANNED_PATHS` and build the screens** as in the spec's "Additional screens" table and the canvas: `/signin`, `/welcome` (client component: input bound to state, ID preview from `workspaceIdFrom`, coral message and disabled button when the ID is empty), `/signed-out`, `/session-expired` (amber card), `/no-access` (coral card with glow); `/connections/[provider]` with provider tabs as links (`github`, `vercel`, `sentry`, `postgres`; unknown provider → `notFound()`), the GitHub install states, the token forms (`type="password"`, `autoComplete="off"`, never pre-filled), and `ReleaseRuleForm` (client: three radios, the prefix or pattern input, live preview from `releaseNameFor`, `patternProblem` shown in coral); `StepUpDialog` opened from the high-risk card's "Sign in again to approve", "Continue to sign in" shows the "Approved." state.
- [ ] **Step 5: Run `npm test` and `npm run typecheck`.** Expected: all pass.
- [ ] **Step 6: Browser check** each new route in both themes at 1280px and 375px; the dialog traps focus, closes on Escape and returns focus to its button.
- [ ] **Step 7: Suggest commit:** `feat(prototype): sign-in, account states, connect forms with release rule, re-sign-in dialog`

### Task 8: Rules, skill and final check

**Files:**

- Modify: `README.md` (prototype), `.claude/skills/hub-frontend/SKILL.md`

- [ ] **Step 1: Update the prototype `README.md`:** Run it (`npm test` added); design rules rewritten for dark default and both themes, the green mapping (fill / text / line), glass, glow placement and coral-wins rule, display font; route table extended with the new routes.
- [ ] **Step 2: Update `hub-frontend`:** replace "light mode only" and the glow ban with the spec's theme, glass and glow rules; token list with `on-accent`, `accent-text`, `accent-line`, `block-border`; red → coral; shadcn mapping table (`text-primary-foreground` → `text-on-accent`, `bg-primary` → `bg-accent`, links → `text-accent-text`, focus ring → global `accent-line` outline); allow `@custom-variant light` (from `globals.css`), still forbid shadcn's `:root` variables and `@custom-variant dark`; overlay `bg-fog/70` with blur instead of `bg-ink/40`; check list adds "both themes".
- [ ] **Step 3: Final verification:** `npm test`, `npm run typecheck`, `npm run build` in the prototype; `npx prettier --check` on changed files from the repo root. Expected: all pass, build succeeds.
- [ ] **Step 4: Suggest commit:** `docs: aurora design rules in the prototype README and hub-frontend skill`

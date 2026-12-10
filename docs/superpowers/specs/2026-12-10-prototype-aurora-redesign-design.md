<!-- Design for restyling the dashboard UI prototype in the "aurora" look: Polar Night, Frost White, Aurora Green, coral glow.
     It is the agreed brief for the redesign, read before touching docs/reference/ui-prototype or the hub-frontend skill. -->

# UI prototype redesign: aurora look, dark by default

Date: 2026-12-10 · Status: approved; mockups approved and extended with sign-in, connect and state screens (2026-12-10) · Related: issue #7 (Phase 7 dashboard), `.claude/skills/hub-frontend/SKILL.md`

**Mockups:** the design canvas "DevOps MCP Hub: aurora redesign mockups" (https://claude.ai/artifact/KbgKfEJPhmmnT1ZCWkTrSv) shows every screen below in both themes. Where this document and the canvas disagree, this document wins; tell the owner.

## Intent

The dashboard prototype in `docs/reference/ui-prototype/` is the design Phase 7 builds `apps/web` from. Its
current look is a calm light theme (fog grey, teal, IBM Plex). The owner wants a more distinctive look
based on a reference moodboard (the "Nordlys glass cabins" site): a deep navy night background, frosted
glass panels, a bright aurora-green highlight and big bold headings. Errors and warnings get a coral glow.
The UI gets both themes, with **dark as the default**.

The redesign has to happen before Phase 7 ports the screens, so `apps/web` is built once, in the new look.

## Goals

- All 7 screens (landing, Overview, Connections, Assistant, Activity, Approvals, Tool settings) restyled
  in the aurora look, keeping their layout, content and behaviour.
- The screens Phase 7 needs that the old prototype lacked, added in the same look (see "Additional
  screens"): sign-in, first sign-in, account states, the high-risk re-sign-in dialog, the connect forms
  with the Sentry release rule, the Assistant's empty/working/error states, and a result-size column on
  Activity.
- A dark theme (default) and a light theme, switchable from the UI, remembered per browser, with no
  flash of the wrong theme on load.
- Every text/background pair meets WCAG AA (4.5:1 for body text, 3:1 for large text and UI outlines) in
  both themes.
- The `hub-frontend` skill updated to the new rules, so Phase 7 work follows them.

## Non-goals

- No layout changes to the 7 existing screens (except the narrow-screen theme toggle below). Data changes
  only as listed under "Additional screens → Data".
- No real sign-in in the prototype: the auth screens are static pages joined by links. Real Auth0 sessions
  are Phase 7 work in `apps/web`.
- Not in this work (later phases): empty states for Approvals and Activity, workspace members and
  invites, the project switcher dropdown, a 404 page.
- No aurora hero image or animated background on the landing page (possible later, see Approaches).
- No "follow the system setting" option; dark is the default whatever the OS says.
- No changes to `apps/web` in this work; Phase 7 ports the result.

## Anti-goals (a failure even if it works)

- **Glow everywhere.** If most things glow, nothing stands out. Glow means "look here".
- **A dashboard that moves.** No animated backgrounds, spotlights, tilting cards or text effects on the
  working screens; people read logs and approve changes here.
- **Unreadable green.** Aurora Green on Frost White is 1.26:1. It must never be used as text in light mode.
- **Waiting and failed looking alike.** Amber and coral stay clearly different.
- **Losing the safety cues:** the "Untrusted text" chip, mono for machine data, and the high-risk
  approval warning must stay as visible as they are now.

## Constraints

- The prototype is a standalone npm project (not in the pnpm workspace). Its `package.json` pins exact
  versions on purpose. Add no runtime dependency; a new font through `next/font/google` is fine.
- Next 16.4 with Tailwind v4 (`@theme` tokens in `app/globals.css`), as today.
- Screens style through tokens only. No raw hex in components.

## Approaches considered

**Theme switching**

1. **Token values per theme plus a tiny inline script (chosen).** Every colour stays a token. `:root`
   holds the dark values; `html.light` overrides them. The page is served dark; a few lines of inline
   script in the root layout add `light` before first paint only if `localStorage` says so. No
   dependency, no flash, no change to screen code. Chosen by Claude after the owner left the call to it.
2. `next-themes`: same result plus "follow system", but a new dependency in a pinned project, and
   "follow system" isn't wanted.
3. Cookie read on the server: no script, but makes every page dynamic just to pick colours.

**Effects library**

1. **Plain CSS for glow and glass (chosen).** Coloured `box-shadow`, translucent surfaces with
   `backdrop-filter: blur()`, thin bright borders. A few utilities in `globals.css`.
2. Aceternity UI (or similar): strong marketing effects, but most need the `motion` library, and its
   style is built for landing pages, not a working dashboard. Agreed with the owner: use it only as
   inspiration; one aurora background could be copied into the landing page later as its own change.

## Decisions made with the owner

| Topic             | Decision                                                                                                  |
| ----------------- | --------------------------------------------------------------------------------------------------------- |
| Depth             | Full new feel: same layout, plus glass panels, aurora glow on key elements, big bold headings             |
| Attention colours | Amber stays for "waiting for a person"; coral (with glow) replaces red for blocked, failed and high risk  |
| Typeface          | Heavy grotesk for headings; IBM Plex Sans for body; IBM Plex Mono kept for machine data                   |
| Location          | Replace `docs/reference/ui-prototype` in place; git keeps the old look                                    |
| Themes            | Dark default, light available, toggle in the UI                                                           |
| Effects           | CSS only; no animation library; Aceternity as inspiration only                                            |
| Look sign-off     | Owner approved the mockup canvas, including Inter Tight headings, so the Overview stop is dropped         |
| Demo failure      | Sentry shows as failing on Connections ("Last test failed" + coral box), to give the error style a home   |
| Sign-in           | Auth0's hosted login page does the password/Google/GitHub form; the hub only has a "Continue" page        |
| Extra screens     | Sign-in, first sign-in, account states, re-sign-in dialog, connect forms + release rule, Assistant states |

## Design

### Palette

Base colours from the reference: Polar Night `#0B1426`, Frost White `#EEF2F6`, Aurora Green `#3DF5A6`.

Token names stay as in the prototype where the meaning is the same, so screens change little. New tokens
exist because the old `accent` did three jobs (button fill, text, and graphics like the trace timeline)
that need different greens in light mode. Mapping for existing classes: fills (`bg-accent`) stay
`accent`; green text and links (`text-accent`) become `accent-text`; green graphics (`border-accent`,
timeline line and dots, `CheckIcon`, `HubMark`, `accent-accent` checkboxes, the Activity "live" dot, the
landing "with the hub" border) become `accent-line`. Light-mode `accent` (`#3DF5A6`) is only ever a fill
with `on-accent` text on it.

| Token                   | Dark (default)            | Light                 | Used for                                                                                                  |
| ----------------------- | ------------------------- | --------------------- | --------------------------------------------------------------------------------------------------------- |
| `fog`                   | `#0B1426`                 | `#EEF2F6`             | page background                                                                                           |
| `rail`                  | `#0E1A2F`                 | `#E4EAF1`             | sidebar, table headers, inset areas                                                                       |
| `surface`               | `#111D33`                 | `#FFFFFF`             | panels and cards (solid fallback for glass)                                                               |
| `ink`                   | `#EEF2F6`                 | `#0B1426`             | main text                                                                                                 |
| `ink-soft`              | `#B8C3D3`                 | `#2E3B52`             | secondary text                                                                                            |
| `muted`                 | `#8A97AD`                 | `#536079`             | meta text, descriptions                                                                                   |
| `line`                  | `#22314D`                 | `#D3DBE5`             | panel borders                                                                                             |
| `line-soft`             | `#1A2740`                 | `#E2E8EF`             | row dividers                                                                                              |
| `control`               | `#5A6D94`                 | `#7F8CA0`             | input and outline-button borders (3:1 on fog and surface; raised after review, was `#34456A` / `#B9C3D0`) |
| `bubble`                | `#16233D`                 | `#E4E8ED`             | user chat bubble                                                                                          |
| `accent`                | `#3DF5A6`                 | `#3DF5A6`             | primary button fill, active indicators, glow colour                                                       |
| `accent-hover`          | `#6FF8BE`                 | `#2EE096`             | primary button hover                                                                                      |
| `on-accent` (new)       | `#0B1426`                 | `#0B1426`             | text on an `accent` fill (12.97:1)                                                                        |
| `accent-text` (new)     | `#3DF5A6`                 | `#08754A`             | links, active nav text, green text (12.97:1 / 5.11:1)                                                     |
| `accent-line` (new)     | `#3DF5A6`                 | `#0E9F68`             | green lines, dots, icons, checkboxes, outlines, the active-nav bar (light: 3.4:1 on white, 3.0:1 on fog)  |
| `accent-tint`           | `rgb(61 245 166 / 0.10)`  | `#E3FBF1`             | selected row, active nav background                                                                       |
| `wait`                  | `#F5B84D`                 | `#8A5300`             | waiting text and icons                                                                                    |
| `wait-bg`               | `rgb(245 184 77 / 0.12)`  | `#FFF3DC`             | waiting badge and card background                                                                         |
| `wait-border`           | `rgb(245 184 77 / 0.35)`  | `#E9C98A`             | waiting card border                                                                                       |
| `wait-ink`              | `#FFD48A`                 | `#5C3700`             | text inside waiting cards                                                                                 |
| `block`                 | `#FF7A6B`                 | `#C2392B`             | coral: failed, blocked, high-risk text and icons                                                          |
| `block-bg`              | `rgb(255 122 107 / 0.12)` | `#FDECEA`             | coral badge and card background                                                                           |
| `block-border` (new)    | `rgb(255 122 107 / 0.40)` | `#F2B8B0`             | coral card border                                                                                         |
| `block-ink`             | `#FFB3A9`                 | `#8A2219`             | text inside coral cards                                                                                   |
| `code`                  | `#060C18`                 | `#0B1426`             | code and log blocks (dark in both themes)                                                                 |
| `code-text`             | `#D7DEE8`                 | `#D7DEE8`             | text in code blocks                                                                                       |
| `diff-del` / `diff-add` | `#FF9C91` / `#7FF2BF`     | `#FFADA6` / `#9FE3B8` | diff lines in code blocks                                                                                 |

Checked contrast (WCAG): dark ink on fog 16.3, muted on surface 5.7, coral on surface 6.6, amber on fog
10.4; light muted on fog 5.6, `accent-text` on fog 5.1, coral on fog 4.8, coral on coral-bg 4.7. A
builder who changes a value re-checks it.

Colour meaning is unchanged: **amber = waiting for a person, coral = blocked / failed / high risk,
green = the one primary action and "where you are". Everything normal stays neutral**, including
"connected" and "succeeded".

### Glass

- Panels (`Panel`, `ApprovalCard`, activity table wrapper) use a `.glass` utility: `surface` at about 72%
  opacity in dark (85% in light), `backdrop-filter: blur(16px) saturate(140%)`, a 1px `line` border and a
  1px inner top highlight (`inset 0 1px 0 rgb(255 255 255 / 0.06)` dark, `/ 0.7` light).
- Glass needs something behind it: the page background in dark gets two very soft fixed radial gradients
  (aurora green at about 8% top-left, a cooler teal-blue at about 6% top-right) over Polar Night. Light
  gets the same at about half strength. The background is fixed and does not move.
- Code blocks, tables' inner rows and inputs stay solid (readability over effect).
- Fallback: without `backdrop-filter` support the panel is solid `surface`.

### Glow

Glows are `box-shadow` tokens that differ per theme (strong in dark, faint in light):

- `--glow-accent`: only on the primary button while hovered or focused. Dark:
  `0 0 0 1px rgb(61 245 166 / 0.35), 0 0 24px rgb(61 245 166 / 0.25)`. Light: a 1px `accent-line` ring
  only, no blur. **No green glow at rest anywhere.** The active nav item is marked by its tint and its
  2px `accent-line` bar, with no blur glow. (There is no green "hero metric" on Overview.)
- `--glow-block`: coral. Dark: `0 0 0 1px rgb(255 122 107 / 0.40), 0 0 28px rgb(255 122 107 / 0.22)`.
  Light: ring only. Applied to exactly these existing elements: the high-risk `ApprovalCard`, and the
  Overview "Errors since this deploy" card while its count is above zero (its big number is already
  coral). Table cells, badges and filters that say "blocked" or "failed" get colour, not glow.
- `--glow-wait`: amber, same shape at lower strength than coral. Applied only to the Overview banner that
  points to pending approvals and to the sidebar approvals count. Individual pending `ApprovalCard`s do
  not glow (every card on that screen is pending, so glowing them all would mean nothing); low-risk
  pending cards get a `wait-border` border instead.
- When an element is both waiting and high risk, **coral wins** (high-risk approval card: coral border
  and glow, coral risk badge, the coral warning box kept exactly as visible as today).
- Hover/focus glows are extra and temporary.

### Type

- Headings (`h1`, `h2`, page titles, big numbers like the Overview metric): a heavy grotesk via
  `next/font/google`, weights 600–800, slight negative tracking. **Builder's call: Inter Tight**, closest
  to the reference among Google Fonts; Space Grotesk is the fallback choice if it reads too plain. Exposed
  as `--font-display` / `font-display`.
- `PageHeader` title grows from 28px to about 36–40px, weight 700. Panel titles 17–18px, weight 600.
- Body stays IBM Plex Sans 15px; machine data stays IBM Plex Mono (rule unchanged).
- Small all-caps mono labels with wide tracking (like the reference's "OF 03" and "AURORA SEASON") are
  allowed for eyebrow labels and table headers only.

### Components

- **Buttons:** primary = `accent` fill, `on-accent` text, fully rounded (pill, as in the reference),
  glow on hover/focus. Secondary = transparent with `control` border, `ink` text. Danger = transparent
  with `block-border`, `block` text, coral glow on hover. Min height 44px stays.
- **Badges:** pill. Neutral = `rail`/`ink-soft`; waiting = `wait-bg`/`wait`; blocked = `block-bg`/`block`.
  A small leading dot (like the reference's "• AURORA SEASON") in the tone colour.
- **Sidebar:** `rail` at about 80% with glass blur; active item = `accent-tint` background, `accent-text`
  text, a 2px `accent-line` bar on the left, no glow. Theme toggle (sun/moon icon button, with
  an accessible name "Switch to light theme" / "Switch to dark theme") sits in the footer next to the user.
  Under `md` that footer is hidden, so the same toggle also appears in the top bar, next to the project
  switcher (shown only under `md`). This is the one small layout addition the redesign makes.
- **Nav on the landing page:** a pill-shaped glass bar, like the reference's centred nav, with the same
  icon toggle before "Try the live demo".
- **Hard-coded colours to fix:** the user avatar and the Assistant's user bubble use `bg-ink` with
  `text-white`, which turns white-on-white in dark mode; move them to tokens (`bubble`/`ink` for the
  bubble, `accent` with `on-accent` for the avatar). The landing security section's raw hex values move
  to tokens too.
- **Untrusted chip:** unchanged meaning; outline pill with `control` border, readable in both themes.
- **Code/log blocks:** `code` background in both themes, so logs always look like logs.
- **Focus outline:** 2px `accent-line` (bright green in dark, `#0E9F68` in light).

### Theme switching (approach 1)

- `globals.css`: dark values under `:root`, light overrides under `html.light`. `color-scheme: dark` /
  `light` set to match, so scrollbars and form controls follow.
- Root `layout.tsx`: `<html>` without a theme class (dark), `suppressHydrationWarning` on it, and an inline
  script in `<head>` that reads `localStorage["hub-theme"]` and adds `light` if it says `"light"`. Wrap the
  read in `try` (storage can be blocked).
- A small client component `ThemeToggle` flips the class and writes `localStorage`.
- A Tailwind custom variant `light:` exists for the rare case a token can't express the difference;
  screens shouldn't need it.
- Check `node_modules/next/dist/docs/` for how Next 16.4 wants inline scripts in the root layout
  (`next/script` with `beforeInteractive` vs a plain `<script>`), as `apps/web/AGENTS.md` asks.

### Motion

Colour, shadow and opacity transitions only (150–200ms). No moving backgrounds. Under
`prefers-reduced-motion: reduce`, transitions are turned off.

### Additional screens

Same tokens, glass, glow and type rules as above. Screens without the app sidebar (sign-in, first
sign-in, account states) use the landing page's header: logo left, theme toggle right.

| Route (prototype)         | What it shows                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/signin`                 | Two columns: the hub's heading and three guarantees on the left; a glass card on the right with "Sign in", one primary "Continue to sign in" (to Auth0), "the hub never sees your password", and a note that AI clients sign in through the MCP link. The landing header gains a secondary "Sign in" button.                                                                                                                      |
| `/welcome`                | First sign-in, "Step 1 of 2": workspace name input (pre-filled from the account), a live Workspace ID preview in mono (lower case, runs of other characters become `-`, max 40), "Create workspace". Empty ID → coral message and disabled button. Below: the three next steps (GitHub App, tokens, AI client).                                                                                                                   |
| `/signed-out`             | Neutral card: "You're signed out." AI clients keep working. "Sign in again", "Back to home".                                                                                                                                                                                                                                                                                                                                      |
| `/session-expired`        | Amber card (`wait-border`): "Please sign in again", nothing was sent, and the page you'll return to.                                                                                                                                                                                                                                                                                                                              |
| `/no-access`              | Coral card with glow: signed in as an account that isn't a member; a reference trace ID; "Use another account", "Create my own workspace".                                                                                                                                                                                                                                                                                        |
| `/approvals` (dialog)     | High-risk "Sign in again to approve" opens a modal over Approvals (`role="dialog"`, coral border and glow, page behind dimmed and blurred): "Confirm it's you", a summary list (action, title, expiry, trace), "Cancel" and "Continue to sign in". After return: "Approved." with a link back.                                                                                                                                    |
| `/connections/[provider]` | Opened by "Install", "Manage" and "Replace token". Provider tabs: GitHub, Vercel, Sentry, PostgreSQL. Token inputs are `type="password"`, never pre-filled.                                                                                                                                                                                                                                                                       |
| ↳ GitHub                  | Step 1 "Install on GitHub" (link valid 10 minutes, once). Step 2 after return: "Checking the installation…", "GitHub connected" (account, repo count, who linked it), or coral "You can't link this installation" (not your installation, or linked to another workspace; nothing saved). Closes threat-model row 5.                                                                                                              |
| ↳ Vercel                  | Access token, team ID (optional), projects (comma-separated, up to 50), "Test and save", result line.                                                                                                                                                                                                                                                                                                                             |
| ↳ Sentry                  | Auth token, region (US/EU), organization, projects, "Test and save"; next to it **"How your releases are named"**: radio for "the release is the commit SHA", "text before the SHA" (input, default `<project>@`) or "a pattern" (input, must contain `{sha}` once; `{project}` optional), with a live preview of the release the hub will search for commit `a1b2c3d`, a coral message when `{sha}` is missing, and "Save rule". |
| ↳ PostgreSQL              | Host, port, database, read-only role, password, schemas; "TLS is always required. Private and internal network addresses are refused." Test results list, with a coral row when the role can write ("Nothing was saved").                                                                                                                                                                                                         |
| `/assistant` (states)     | Empty: centred heading, one line on what the assistant can do, three suggestion cards. Working: tool list with the current call on `accent-tint` and "Running…", the answer streaming with a block caret, "Stop" in the input. Error: coral alert ("model stopped responding", question and tool results kept, nothing changed, trace link), "Try again".                                                                         |
| `/activity`               | Adds a right-aligned mono **Size** column after Result (`—` for blocked calls). The table takes the full row; the trace panel moves below it.                                                                                                                                                                                                                                                                                     |

**Data** (`lib/types.ts` and `lib/mock-data.ts`):

- `Connection.lastError?: { message: string; at: string; traceId: string }`: hub-written text; Sentry's
  mock entry gets one ("Sentry rejected the token 4 minutes ago. Nothing was changed. Replace the token to
  reconnect.") and shows "Last test failed".
- `ToolCall.size: string` (for example `"6.8 KB"`, `"—"`).
- `type ReleaseRule = { kind: "sha" } | { kind: "prefix"; prefix: string } | { kind: "pattern"; pattern: string }`,
  with a pure `releaseNameFor(rule, sha, project)` helper used by the preview; Sentry's mock connection
  carries `releaseRule`.
- Assistant view state (`"empty" | "working" | "error"`) is page state, not data.

### Order of work

1. Tokens, glass/glow utilities, fonts, theme script and toggle, sidebar shell, `Panel`, `PageHeader`,
   `Badge`, buttons, then the **Overview** screen. (No stop: the owner approved the look on the canvas.)
2. The other app screens: Connections, Assistant, Activity, Approvals, Tool settings, including the
   Sentry failure, the Size column and the Assistant states.
3. The landing page, with the "Sign in" button.
4. The additional screens: sign-in, first sign-in, account states, the re-sign-in dialog, the connect
   forms with the release rule.
5. Update the prototype `README.md` design rules (and its route table) and the `hub-frontend` skill: dark default and both
   themes, new tokens (`on-accent`, `accent-text`, `accent-line`, `block-border`), glass and glow rules, display font,
   coral instead of red; remove "light mode only" and the ban on glow. Update the shadcn mapping table
   (`text-primary-foreground` → `text-on-accent`, links → `text-accent-text`).
6. `npm run typecheck` in the prototype; check both themes on every screen at desktop and narrow width.

## Calls Claude made (owner to check)

- Theme switching approach 1 (inline script, no library).
- `accent-line` token (`#0E9F68` in light) for green graphics, so lines and icons meet 3:1 on white.
- No green glow at rest; the active nav item has a bar and tint instead.
- Coral glow only on the high-risk approval card and the Overview errors card; amber glow only on the
  Overview approvals banner and the sidebar count; coral wins over amber.
- Theme toggle in the sidebar footer, plus the top bar on narrow screens and the landing nav.
- Inter Tight for headings (confirmed by the owner on the mockups).
- Auth routes split into `/signin`, `/welcome`, `/signed-out`, `/session-expired`, `/no-access`; connect
  forms at `/connections/[provider]`; the re-sign-in step is a dialog, not a page.
- Release rule default for "text before the SHA" is `<project>@`; patterns use `{sha}` and `{project}`.
- Session expired is amber (it waits for you), no access is coral; the first-sign-in Workspace ID rule.
- Code blocks stay dark in both themes.

## Left to the builder

- Exact gradient positions and blur amounts for the page background and glass, within the limits above.
- Small spacing and radius adjustments needed for the bigger headings and pill buttons.
- Which existing icons need a sun/moon pair (add to `components/icons.tsx`; no icon library).

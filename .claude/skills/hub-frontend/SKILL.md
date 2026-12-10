---
name: hub-frontend
description: The hub dashboard's design rules for frontend work in apps/web (app shell, Overview, Connections, Assistant, Activity, Approvals, Tool settings, landing page). Use whenever building, restyling or polishing UI in apps/web, porting a screen from docs/reference/ui-prototype, adding shadcn/ui components, or when the frontend-design plugin skill is active in this repo; these rules override frontend-design wherever they conflict.
---

<!-- Design rules for the hub's Next.js dashboard (apps/web), used together with the frontend-design skill.
     It keeps every screen matching the UI prototype and keeps provider text and tokens safe on screen. -->

# Hub dashboard design

The dashboard already has a finished design: the UI prototype in `docs/reference/ui-prototype/`. Good
UI here means **it looks like the prototype**, not that it stands out. Load `frontend-design:frontend-design`
only for what the prototype leaves open (a state, screen or pattern it doesn't show). Use it for craft:
hierarchy, spacing rhythm, states, copy. Everything below wins over it. The look (aurora: Polar Night,
Frost White, Aurora Green, coral, glass, Inter Tight headings) is already chosen; ignore its advice to
pick other fonts, palettes, gradients, textures or showy motion.

## Order of sources

1. **The prototype screen** that does the same job (`docs/reference/ui-prototype/app/(app)/<screen>/page.tsx`,
   see its `README.md` for the route table). Match it.
2. **The prototype components** (`components/`: `Panel`, `PageHeader`, `Badge`, `UntrustedChip`, `Button`,
   `ButtonLink`, `TraceTimeline`, `ApprovalCard`, `StepUpDialog`, `ActivityTable`, `CopyButton`,
   `ToolToggle`, `ThemeToggle`, `Sidebar`, `AuthHeader`, `AccountState`, `ReleaseRuleForm`).
   They are already ported into `apps/web/components/`: reuse those. Don't rebuild a near-copy.
3. **`apps/web/lib/types.ts`**: the display-ready shapes the screens render. Keep them when the real API
   replaces the mock data. Adding a field the real data needs is fine; renaming or reshaping an existing
   one is a design change to raise first. (Where the data comes from is the phase plan's job, not this
   skill's.)
4. **shadcn/ui** only for primitives the prototype doesn't have (dialog, dropdown, popover, tabs, tooltip,
   form fields). See below.
5. **`apps/web/AGENTS.md`**: always applies. Next.js here is newer than your training data. Read the
   relevant guide in `apps/web/node_modules/next/dist/docs/` before using a Next API (server actions,
   `cookies()`, caching, `cacheComponents`, routing, fonts).
6. General design judgment (`frontend-design`) only for what the above leave open.

The prototype is frozen reference: don't edit it. In `apps/web`, screens read data only through
`lib/data/` and change things only through the server actions in `lib/actions/`; never import
`lib/data/mock.ts` from a screen or component (a test fails if you do).

## Tokens: keep the prototype's names

Copy the prototype's `app/globals.css` unchanged: the `@theme` block (dark values, the default), the
`html.light` block (light values), the `.glass` component class (in `@layer components`, so any utility
on the same element wins), the glow shadows and `@custom-variant light`.
Class names must match the mockups: `bg-fog`, `bg-rail`, `bg-surface`, `text-ink`, `text-ink-soft`,
`text-muted`, `border-line`, `border-line-soft`, `border-control`, `bg-bubble`, `bg-accent`,
`hover:bg-accent-hover`, `text-on-accent`, `text-accent-text`, `accent-line` (`bg-`/`border-`/`text-`/
`accent-`), `bg-accent-tint`, `bg-wait-bg`/`text-wait`/`border-wait-border`/`text-wait-ink`,
`bg-block-bg`/`text-block`/`border-block-border`/`text-block-ink`, `bg-code`/`text-code-text`,
`shadow-glow-accent`/`shadow-glow-block`/`shadow-glow-wait`. Never rename a token (no `brand` for
`accent`), never write a raw hex in a component, and never `text-white`/`bg-white`: they break one theme.

**Green has three jobs.** `bg-accent` is a fill, always with `text-on-accent` on it. Green text and links
are `text-accent-text`. Green lines, dots, icons, checkboxes and outlines are `accent-line`. Plain
`text-accent` or `border-accent` is a bug: Aurora Green on Frost White is 1.26:1.

**Themes.** Dark is the default; light is opt-in and remembered in `localStorage["hub-theme"]`. The root
layout puts the prototype's `themeInitScript` (`lib/theme.ts`) in `<head>` as an inline script and sets
`suppressHydrationWarning` on `<html>`, so there is no flash. That script is the one allowed
`dangerouslySetInnerHTML`. Don't add `next-themes` or a "follow the system" option.

**shadcn clash.** shadcn's generated code uses `accent` as a hover tint and `muted` as a background, and
adds `muted-foreground`. Here `accent` is the green action fill and `muted` is secondary text, so those
classes paint the wrong colour. After every `shadcn add`, edit the new component (it's our code now):

| shadcn class                             | Hub class                                                                         |
| ---------------------------------------- | --------------------------------------------------------------------------------- |
| `bg-primary`, `text-primary-foreground`  | `bg-accent`, `text-on-accent`                                                     |
| `text-primary`, links                    | `text-accent-text`                                                                |
| `bg-accent` (hover), `hover:bg-accent`   | `bg-rail`, `hover:bg-rail`                                                        |
| `bg-muted`                               | `bg-fog` (or `bg-rail` inside a surface)                                          |
| `text-muted-foreground`                  | `text-muted`                                                                      |
| `border`, `border-input`                 | `border-line`, `border-control`                                                   |
| `bg-destructive`                         | `bg-block-bg text-block` (a danger action is outlined, see `buttonStyles.danger`) |
| `ring-ring`                              | the global `:focus-visible` `accent-line` outline; don't add another ring         |
| `bg-background`, `bg-card`, `bg-popover` | `bg-fog` (page), `glass` (cards, popovers, dialogs)                               |

Also: overlay `bg-black/50` → `bg-fog/70` with `backdrop-blur-sm`; drop enter/exit animations (`animate-in`, `fade-*`, `zoom-*`);
drop `ring-offset-background` and `opacity-70` on close buttons; icon-only buttons grow to `size-11`;
radius and padding follow `Panel` (`rounded-[14px]`, `p-5`). Disabled buttons come from `buttonStyles`
(`disabled:opacity-50 disabled:pointer-events-none`); don't hand-roll them.

Don't add shadcn's `:root` semantic variables, `@theme inline` colour mapping, `@custom-variant dark` or
`tw-animate-css`; the hub tokens are the only palette. `@custom-variant light` (from the prototype) is
the only theme variant, for the rare case a token can't express the difference. **`shadcn init` rewrites `globals.css` with all of
those: restore the prototype version afterwards** and check the diff. Fonts stay as in the prototype's
`@theme inline`.

Icons: use the prototype's `components/icons.tsx` first. `lucide-react` (shadcn's default) is fine for an
icon it doesn't have, at 16–20px. Don't add a third icon set.

If `cn()` (tailwind-merge) drops a hub colour class next to a size class (for example `text-muted` with
`text-sm`), teach it the hub colours with `extendTailwindMerge` in `lib/utils.ts`; don't work around it
per component.

## Rules that carry meaning

- **Colour means attention.** Amber (`wait`) = waiting for a person. Coral (`block`) = blocked, failed or
  high risk. Everything normal stays neutral, including "connected" and "succeeded". Green is for the
  primary action, links, the active nav item and the selected row. Use `Badge` tones
  (`neutral`/`waiting`/`blocked`), not className overrides.
- **Glow means "look here", so it is rare.** No green glow at rest: only the primary button on hover and
  focus. Coral glow (`shadow-glow-block`): the high-risk approval card, the Overview errors card while it
  has new issues, the no-access card and the re-sign-in dialog. Amber glow (`shadow-glow-wait`): the
  Overview approvals banner and the sidebar approvals count. Coral wins over amber. Badges, table cells,
  form errors and alerts get colour, never glow. A new glow is a design change to raise first.
- **Mono is for machine data only:** tool names, trace IDs, commit SHAs, deployment IDs, URLs, logs,
  scopes, fingerprints. Labels, headings and sentences use Plex Sans.
- **Provider text is untrusted.** Anything that came from GitHub, Vercel, Sentry or Postgres (log lines,
  error messages, commit messages, issue text, tool results shown in the assistant) shows the
  `UntrustedChip`. Render it as plain React text: never `dangerouslySetInnerHTML`, never turn its URLs into
  links, never render it as markdown. Long text scrolls in a fixed-height block.
- **The model's answer is untrusted too.** Render the assistant's reply as plain text or with a markdown
  renderer that disallows raw HTML and doesn't auto-follow links or load images.
- **Tokens and secrets never come back to the browser.** Token inputs are `type="password"`, uncontrolled
  and `autoComplete="off"`; they post straight to the server and are never kept in state, echoed, shown
  masked, or logged. After saving, show only what the hub returns (status, scopes, last test).
- **Show the hub's fixed error text**, not the provider's raw reply. The server already turns provider
  errors into fixed hub messages; don't undo that on the client. Hub-written text gets no
  `UntrustedChip`; the chip marks only text a provider or the model wrote.
- **Every trace ID links to Activity** (`/activity?trace=<id>`), in mono.

## Layout and sizes

- The `(app)/layout.tsx` shell gives `<main>` its padding and `gap-6`. Pages don't add their own outer
  padding, `max-w` or `mx-auto` (the landing page `/` is the exception).
- Every page starts with `PageHeader` (38px Inter Tight title, muted description). Content sits in
  `Panel`s (`glass`, 14px radius, `p-5`, 18px `font-display` section title). Code blocks, inputs and
  table rows stay solid.
- Type scale from the prototype: body 15px, secondary 14px (`text-sm`), meta 13px, code 12.5–13px.
- Touch targets are at least 44px (`min-h-11`) for buttons, links in nav, inputs and toggles.
- Both themes, dark by default. Motion: colour, shadow and opacity transitions only; no moving
  backgrounds; respect `prefers-reduced-motion`.
- Headings and big numbers use `font-display` (Inter Tight); body IBM Plex Sans; machine data Plex Mono.

## Craft checklist (where frontend-design helps)

- Every state: loading, empty, error, disabled with a reason (`disabled:opacity-60
disabled:cursor-not-allowed`, and the reason as visible text nearby, not only a `title`), very long text (log lines, SHAs, URLs:
  `break-all` in mono), many rows, a narrow screen (the sidebar becomes a top bar under `md`).
- Copy: short, sentence case, buttons say what they do ("Connect Vercel", "Approve and create issue"),
  and errors say what failed and whether anything was saved or sent.
- Keyboard: every control reachable, the global `:focus-visible` outline visible, a live region
  (`role="status"`) for results of actions.

## Check before calling it done

- Open the page next to the matching prototype screen and compare (use the `run` skill or Chrome) **in
  both themes**, at desktop and 375px width. Run the prototype with `npm run dev` in
  `docs/reference/ui-prototype` if you need it live.
- `pnpm --filter @hub/web typecheck`, `pnpm --filter @hub/web lint` and `pnpm format:check`.
- grep the change for `dangerouslySetInnerHTML` (only the theme script may use it), raw hex colours,
  `text-white`/`bg-white`, plain `text-accent`/`border-accent`, and shadcn's `muted-foreground` /
  `bg-primary` / `bg-accent` left over from a generated component.

<!-- How to run the dashboard UI prototype, what each route shows, and the design rules it follows.
     Frozen reference: the live dashboard is apps/web, which ported every screen in Phase 7. -->

# DevOps MCP Hub: dashboard UI

React code for the DevOps MCP Hub screens in the "aurora" look (dark by default, light available),
matching the design mockups and `docs/superpowers/specs/2026-12-10-prototype-aurora-redesign-design.md`.
Built with Next.js (App Router), TypeScript and Tailwind CSS.

This prototype is now frozen reference. The live dashboard is `apps/web`; make changes there.

## Run it

```bash
npm install
npm run dev
npm test          # node:test: theme helpers, design tokens and contrast, demo data, release rule, workspace ID
npm run typecheck
```

Open http://localhost:3000. Use Node 22.19 or newer; the MCP Inspector v2 you will use later needs it, and
`npm test` relies on Node's built-in TypeScript support.

## Screens

| Route | File | What it shows |
| --- | --- | --- |
| `/` | `app/page.tsx` | Public landing page with the live trace, video slot and security points |
| `/overview` | `app/(app)/overview/page.tsx` | Latest deploy, new Sentry errors, connections, recent investigations |
| `/connections` | `app/(app)/connections/page.tsx` | Provider connections, the MCP link, AI clients with access |
| `/assistant` | `app/(app)/assistant/page.tsx` | Built-in chat: tool steps, answer, proposed issue, evidence |
| `/activity` | `app/(app)/activity/page.tsx` | Filterable tool-call log and the trace timeline |
| `/approvals` | `app/(app)/approvals/page.tsx` | Pending approvals with risk tiers, and history |
| `/tool-settings` | `app/(app)/tool-settings/page.tsx` | Per-tool on/off, approval rules and limits |
| `/connections/[provider]` | `app/(app)/connections/[provider]/page.tsx` | Connect GitHub (install + ownership check), Vercel, Sentry (with the release-name rule) or PostgreSQL |
| `/signin` | `app/signin/page.tsx` | Sign in; hands off to Auth0's hosted login |
| `/welcome` | `app/welcome/page.tsx` | First sign-in: name the workspace, see its Workspace ID |
| `/signed-out` | `app/signed-out/page.tsx` | You're signed out |
| `/session-expired` | `app/session-expired/page.tsx` | Session timed out (amber) |
| `/no-access` | `app/no-access/page.tsx` | Account isn't a member of this workspace (coral) |

Also on existing screens: Assistant has a dashed "Mockup state" switch (answer, empty, working, error);
a high-risk approval opens the "Confirm it's you" re-sign-in dialog.

## Structure

```
app/
  layout.tsx            fonts (Inter Tight, IBM Plex Sans and Mono), global CSS, no-flash theme script
  globals.css           design tokens for dark and light, glass and glow utilities
  page.tsx              landing page
  (app)/layout.tsx      sidebar shell for the 6 app screens
  (app)/*/page.tsx      one folder per screen
  signin, welcome, ...  sign-in and account pages (no sidebar)
components/             sidebar, theme toggle, badge, panel, buttons, trace timeline, approval card,
                        step-up dialog, activity table, release rule form, auth header, account state, ...
lib/
  types.ts              data shapes: the contract for your future API
  mock-data.ts          one demo story used on every screen
  theme.ts              stored theme, toggle label, the inline no-flash script
  release-rule.ts       Sentry release name for a commit
  workspace-id.ts       Workspace ID from a workspace name
tests/                  node:test files, run with npm test
```

## Design rules

- **Themes.** Dark is the default. `@theme` in `app/globals.css` holds the dark values and `html.light`
  overrides them; an inline script in `<head>` adds `light` before first paint when the browser saved it
  (`localStorage["hub-theme"]`). Screens use tokens only: no raw hex, no `text-white`/`bg-white`. A
  `light:` variant exists for the rare case a token can't express the difference.
- **Green has three jobs.** `bg-accent` is a fill (with `text-on-accent` on it); `text-accent-text` is green
  text and links; `accent-line` is green lines, dots, icons and checkboxes. Never `text-accent`: in light
  mode Aurora Green on Frost White is unreadable.
- **Colour means attention.** Amber = waiting for a person; coral (`block`) = blocked, failed or high risk;
  green = the one primary action and "where you are". Normal states, including "connected", stay neutral.
- **Glass** (`.glass`, a component class, so utilities on the same element override it): translucent surface with blur on panels and cards, solid `surface` where
  the browser can't blur. Code blocks, inputs and table rows stay solid.
- **Glow means "look here".** No green glow at rest (only the primary button on hover/focus). Coral glow:
  the high-risk approval card, the Overview errors card (while there are new issues), the no-access card
  and the re-sign-in dialog. Amber glow: the Overview approvals banner and the sidebar approvals count.
  Coral wins over amber. Badges and table cells get colour, never glow.
- **Type.** Inter Tight (`font-display`) for headings and big numbers; IBM Plex Sans for body.
- IBM Plex Mono is only for machine data: tool names, IDs, commits, logs and URLs.
- Provider text (logs, error messages, commit content) always shows an "Untrusted text" chip.

## What is real and what is mock

All data comes from `lib/mock-data.ts`. These parts already work in the browser:
approval buttons and the re-sign-in dialog (local state only), tool toggles, activity filters, the
copy-link button, the theme toggle, the Assistant mockup states, the Workspace ID preview and the
release-rule preview.

Next steps when the backend exists:

1. Replace `lib/mock-data.ts` with calls to your REST API, keeping the shapes in `lib/types.ts`.
2. Make the assistant a real MCP client of your own `/mcp` endpoint with `@modelcontextprotocol/client`.
3. Send approval decisions to the API. The server must re-check the payload hash before acting.
4. Keep Activity live by polling or with a server-sent events stream.
5. Wire `/signin` to Auth0 and protect the `(app)` routes; the account pages show the real states.

## Versions

Dependencies are pinned to exact versions that were at least two weeks old when the project was created.
This lowers the risk of pulling a freshly published, compromised release. Update them on purpose, not automatically.

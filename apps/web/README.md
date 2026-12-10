<!-- How to run the hub dashboard (apps/web), what each route shows, and where its data comes from.
     Read this before changing a screen: screens never touch mock data or the hub API directly. -->

# DevOps MCP Hub: dashboard

The hub's web app: sign-in pages, Overview, Connections, Assistant, Activity, Approvals and Tool
settings, in the "aurora" look (dark by default, light available). Ported from the frozen prototype in
`docs/reference/ui-prototype`; design rules are in `.claude/skills/hub-frontend/SKILL.md`.

## Run it

```bash
pnpm --filter @hub/web dev        # http://localhost:3000
pnpm --filter @hub/web test       # Vitest: tokens, contrast, data layer, actions, routes
pnpm --filter @hub/web typecheck
```

## Where data comes from

- **Reads:** only through the async functions in `lib/data/` (`getOverview()`, `listToolCalls()`,
  `getTrace(id)`, …). They return the display-ready types in `lib/types.ts`.
- **Writes:** only through the server actions in `lib/actions/` (`approveProposal`, `saveReleaseRule`,
  `testAndSaveConnection`, `createWorkspace`, `askAssistant`, …). Each returns a message to show.
- Today both are **mock**: reads come from `lib/data/mock.ts`, and actions check their input but save
  nothing ("Demo only: nothing was saved."). Pasted tokens are dropped unread. Later parts of Phase 7
  replace the function bodies with the hub's API; screens don't change.

## Routes

| Route                                           | What it shows                                           |
| ----------------------------------------------- | ------------------------------------------------------- |
| `/`                                             | Landing page                                            |
| `/signin`, `/welcome`                           | Sign-in, first sign-in (name the workspace)             |
| `/signed-out`, `/session-expired`, `/no-access` | Account states                                          |
| `/overview`                                     | Latest deploy, errors, connections, investigations      |
| `/connections`, `/connections/[provider]`       | Connections and the GitHub/Vercel/Sentry/Postgres forms |
| `/assistant` (`?state=empty\|working\|error`)   | Ask about production; mock states in development        |
| `/activity` (`?trace=<id>`)                     | Tool calls and the chosen trace                         |
| `/approvals`                                    | Pending approvals, re-sign-in dialog, history           |
| `/tool-settings`                                | Tools on/off and limits                                 |

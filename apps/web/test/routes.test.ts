// Checks that every screen of the approved prototype exists in apps/web as a route file,
// so a screen can't silently go missing while the port proceeds task by task.
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";

const ROUTES = [
  "page.tsx",
  "signin/page.tsx",
  "welcome/page.tsx",
  "signed-out/page.tsx",
  "session-expired/page.tsx",
  "no-access/page.tsx",
  "(app)/layout.tsx",
  "(app)/overview/page.tsx",
  "(app)/connections/page.tsx",
  "(app)/connections/[provider]/page.tsx",
  "(app)/activity/page.tsx",
  "(app)/approvals/page.tsx",
  "(app)/tool-settings/page.tsx",
  "(app)/assistant/page.tsx",
];

describe("routes", () => {
  it("every prototype screen has a route file", () => {
    const missing = ROUTES.filter((r) => !existsSync(new URL(`../app/${r}`, import.meta.url)));
    expect(missing).toEqual([]);
  });
});

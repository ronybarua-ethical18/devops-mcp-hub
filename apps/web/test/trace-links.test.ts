// Checks that every link naming a trace opens that trace (/activity?trace=<id> via traceHref), and that
// the mock approval doesn't claim an issue is being created. Found in the Phase 7 part 1 review.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const FILES = [
  "components/approval-card.tsx",
  "components/step-up-dialog.tsx",
  "components/assistant-view.tsx",
  "app/(app)/connections/page.tsx",
];

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

describe("trace links", () => {
  it("open the trace they name, not bare /activity", () => {
    const bare = FILES.filter((file) => /href=["']\/activity["']/.test(read(file)));
    expect(bare).toEqual([]);
  });
});

describe("mock approval copy", () => {
  it("never says the hub is creating the issue", () => {
    expect(read("components/step-up-dialog.tsx")).not.toMatch(/creating the issue/);
  });
});

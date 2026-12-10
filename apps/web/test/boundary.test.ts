// Guards the seam later parts of Phase 7 replace: only lib/data/ and lib/actions/ may import the
// mock data, so swapping in the real API never means touching a screen.
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

const ROOTS = ["app", "components", "lib"];
const ALLOWED = ["lib/data/", "lib/actions/"];

function sourceFiles(root: string): string[] {
  return readdirSync(new URL(`../${root}`, import.meta.url), { recursive: true, encoding: "utf8" })
    .filter((f) => /\.tsx?$/.test(f))
    .map((f) => `${root}/${f}`);
}

describe("mock data boundary", () => {
  it("only lib/data/ and lib/actions/ import the mock data", () => {
    const offenders = ROOTS.flatMap(sourceFiles).filter(
      (file) =>
        !ALLOWED.some((dir) => file.startsWith(dir)) &&
        /from\s+["'][^"']*data\/mock["']/.test(
          readFileSync(new URL(`../${file}`, import.meta.url), "utf8"),
        ),
    );
    expect(offenders).toEqual([]);
  });
});

// Tests for the build-log excerpt: the last 200 lines plus a window around the first error line.
// Pure function, plain string arrays in and out.

import { describe, expect, it } from "vitest";
import { excerpt, TAIL_LINES, WINDOW_AFTER, WINDOW_BEFORE } from "../src/vercel/log-window.js";

function log(count: number, errorAt?: number): string[] {
  return Array.from({ length: count }, (_, i) =>
    i === errorAt ? `Error: build broke` : `line ${i}`,
  );
}

describe("excerpt", () => {
  it("uses the agreed constants", () => {
    expect([TAIL_LINES, WINDOW_BEFORE, WINDOW_AFTER]).toEqual([200, 10, 40]);
  });

  it("returns a 51-line window around an early error, plus the 200-line tail", () => {
    const lines = log(300, 20);
    const result = excerpt(lines);
    expect(result.tail).toEqual(lines.slice(100));
    expect(result.errorWindow).not.toBeNull();
    expect(result.errorWindow?.start).toBe(10);
    expect(result.errorWindow?.lines).toHaveLength(51);
    expect(result.errorWindow?.lines).toEqual(lines.slice(10, 61));
  });

  it("stops the window where the tail starts, so no line is returned twice", () => {
    // Error at 80 of 300: the tail is 100..299, so the window is 70..99, not 70..120.
    const lines = log(300, 80);
    const result = excerpt(lines);
    expect(result.errorWindow?.start).toBe(70);
    expect(result.errorWindow?.lines).toEqual(lines.slice(70, 100));
    const shown = [...(result.errorWindow?.lines ?? []), ...result.tail];
    expect(new Set(shown).size).toBe(shown.length);
  });

  it("gives no window when the error line is already in the tail", () => {
    expect(excerpt(log(300, 250)).errorWindow).toBeNull();
  });

  it("gives no window when no line looks like an error", () => {
    expect(excerpt(log(300)).errorWindow).toBeNull();
  });

  it("returns every line as the tail for a short log", () => {
    const result = excerpt(log(5));
    expect(result.tail).toHaveLength(5);
    expect(result.errorWindow).toBeNull();
  });

  it("clips the window at the start of the log", () => {
    const lines = log(400, 3);
    const result = excerpt(lines);
    expect(result.errorWindow?.start).toBe(0);
    expect(result.errorWindow?.lines).toEqual(lines.slice(0, 44));
  });

  it("matches the error words as whole words, case-insensitively, and takes the first", () => {
    const lines = log(400);
    lines[5] = "an error happened"; // the first error line, so the window starts at 0
    lines[7] = "npm ERR! code 1";
    expect(excerpt(lines).errorWindow?.start).toBe(0);

    const other = log(400);
    other[30] = "terrorist mirrors"; // no whole-word match
    other[60] = "Command exited with 1";
    expect(excerpt(other).errorWindow?.start).toBe(50);

    const npm = log(400);
    npm[70] = "npm ERR! code 1";
    expect(excerpt(npm).errorWindow?.start).toBe(60);

    const failed = log(400);
    failed[90] = "Build FAILED";
    expect(excerpt(failed).errorWindow?.start).toBe(80);
  });
});

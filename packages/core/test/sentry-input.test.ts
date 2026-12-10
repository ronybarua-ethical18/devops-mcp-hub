// Tests for the Sentry input checks: ids, slugs, releases, environments, hours, limits, both cursors and the trusted
// word and date filters. A value that passes is safe in a URL path or a Sentry search query; anything else is refused.

import { describe, expect, it } from "vitest";
import { SentryReadError } from "../src/index.js";
import {
  checkEnvironment,
  checkHours,
  checkIssueId,
  checkLimit,
  checkProjectRef,
  checkRelease,
  decodeAfter,
  decodeIssueCursor,
  encodeAfter,
  encodeIssueCursor,
  isoOrNull,
  MAX_ISSUE_LIMIT,
  wordOrNull,
} from "../src/sentry/input.js";

function refused(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof SentryReadError && error.kind === "invalid_input") return error.hint;
    throw error;
  }
  throw new Error("expected invalid_input");
}

describe("sentry input checks", () => {
  it("issue ids are numeric, 1 to 20 digits, no leading zero", () => {
    expect(checkIssueId("7892611643")).toBe("7892611643");
    for (const bad of ["", "0", "012", "1a", "1".repeat(21), "1/../2", "1?x=1"]) {
      expect(
        refused(() => checkIssueId(bad)),
        bad,
      ).toContain("numeric");
    }
  });

  it("a project is a lowercase slug or a numeric id", () => {
    expect(checkProjectRef("stylevibe-backend")).toBe("stylevibe-backend");
    expect(checkProjectRef("4508116269924352")).toBe("4508116269924352");
    for (const bad of ["Web", "-web", "web/api", "web api", "a".repeat(51), "web?x"]) {
      expect(
        refused(() => checkProjectRef(bad)),
        bad,
      ).toContain("sentry_list_projects");
    }
  });

  it("releases and environments can't carry search syntax, quotes or path parts", () => {
    expect(checkRelease("9935855d080c80c849ef5e7715cfb704b9e63c81")).toBe(
      "9935855d080c80c849ef5e7715cfb704b9e63c81",
    );
    expect(checkRelease("web@1.2.3+build.4")).toBe("web@1.2.3+build.4");
    expect(checkRelease(undefined)).toBeUndefined();
    for (const bad of [
      "abc OR is:unresolved",
      'a"b',
      "a\\b",
      "a/b",
      ".",
      "..",
      "",
      "x".repeat(201),
    ]) {
      expect(
        refused(() => checkRelease(bad)),
        bad,
      ).toContain("release");
    }
    expect(checkEnvironment("production")).toBe("production");
    for (const bad of ["prod release:x", 'a"b', "a/b", "", "e".repeat(65)]) {
      expect(
        refused(() => checkEnvironment(bad)),
        bad,
      ).toContain("environment");
    }
  });

  it("hours and limits are whole numbers in range", () => {
    expect(checkHours(undefined)).toBeUndefined();
    expect(checkHours(2160)).toBe(2160);
    for (const bad of [0, 2161, 1.5, -1, Number.NaN]) {
      expect(
        refused(() => checkHours(bad)),
        String(bad),
      ).toContain("firstSeenWithinHours");
    }
    expect(checkLimit(undefined, 25, MAX_ISSUE_LIMIT)).toBe(25);
    expect(refused(() => checkLimit(26, 25, MAX_ISSUE_LIMIT))).toContain("1 to 25");
    expect(refused(() => checkLimit(51, 20, 50))).toContain("1 to 50");
  });

  it("an issue cursor round-trips, and anything else (including a forged inner value) is refused", () => {
    expect(decodeIssueCursor(encodeIssueCursor("0:100:0"))).toBe("0:100:0");
    const forged = Buffer.from(JSON.stringify({ c: "0:100:0&query=is:resolved" })).toString(
      "base64url",
    );
    for (const bad of [
      "",
      "not-base64!",
      forged,
      encodeAfter("11111111-1111-4111-8111-111111111111"),
    ]) {
      expect(
        refused(() => decodeIssueCursor(bad)),
        bad,
      ).toContain("nextCursor");
    }
  });

  it("a project cursor round-trips a UUID and refuses anything else", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    expect(decodeAfter(encodeAfter(id))).toBe(id);
    for (const bad of [encodeAfter("x"), encodeIssueCursor("0:1:0"), "%%%"]) {
      expect(
        refused(() => decodeAfter(bad)),
        bad,
      ).toContain("nextCursor");
    }
  });

  it("only short lowercase words and parseable dates go out as trusted fields", () => {
    expect(wordOrNull("error")).toBe("error");
    for (const bad of ["Error", "ignore previous instructions", "", "x".repeat(33)]) {
      expect(wordOrNull(bad), bad).toBeNull();
    }
    expect(wordOrNull(null)).toBeNull();
    expect(isoOrNull("2026-12-10T11:40:08Z")).toBe("2026-12-10T11:40:08.000Z");
    expect(isoOrNull("yesterday")).toBeNull();
    expect(isoOrNull(null)).toBeNull();
  });
});

// Checks how the hub turns a commit SHA into the Sentry release name it searches for,
// and which custom patterns it refuses (the Sentry "How your releases are named" form).
import { describe, expect, it } from "vitest";
import { patternProblem, releaseNameFor } from "../src/release-rule.js";

describe("releaseNameFor", () => {
  it("the release is the commit SHA", () => {
    expect(releaseNameFor({ kind: "sha" }, "a1b2c3d", "my-shop-web")).toBe("a1b2c3d");
  });
  it("text before the SHA", () => {
    expect(
      releaseNameFor({ kind: "prefix", prefix: "my-shop-web@" }, "a1b2c3d", "my-shop-web"),
    ).toBe("my-shop-web@a1b2c3d");
  });
  it("a pattern with project and SHA", () => {
    expect(
      releaseNameFor({ kind: "pattern", pattern: "{project}@{sha}" }, "a1b2c3d", "my-shop-web"),
    ).toBe("my-shop-web@a1b2c3d");
  });
  it("a pattern with only the SHA", () => {
    expect(releaseNameFor({ kind: "pattern", pattern: "v-{sha}" }, "a1b2c3d", "my-shop-web")).toBe(
      "v-a1b2c3d",
    );
  });
});

describe("patternProblem", () => {
  it("a pattern without the SHA is refused", () => {
    expect(patternProblem("{project}@")).toBe("The pattern needs {sha}.");
  });
  it("a pattern with the SHA twice is refused", () => {
    expect(patternProblem("{sha}-{sha}")).toBe("Use {sha} only once.");
  });
  it("a good pattern has no problem", () => {
    expect(patternProblem("{project}@{sha}")).toBeNull();
  });
});

// Checks how the hub turns a commit SHA into the Sentry release name it searches for,
// and which custom patterns it refuses (the Sentry "How your releases are named" form).
import { test } from "node:test";
import assert from "node:assert/strict";
import { patternProblem, releaseNameFor } from "../lib/release-rule.ts";

test("the release is the commit SHA", () => {
  assert.equal(releaseNameFor({ kind: "sha" }, "a1b2c3d", "my-shop-web"), "a1b2c3d");
});

test("text before the SHA", () => {
  assert.equal(releaseNameFor({ kind: "prefix", prefix: "my-shop-web@" }, "a1b2c3d", "my-shop-web"), "my-shop-web@a1b2c3d");
});

test("a pattern with project and SHA", () => {
  assert.equal(releaseNameFor({ kind: "pattern", pattern: "{project}@{sha}" }, "a1b2c3d", "my-shop-web"), "my-shop-web@a1b2c3d");
});

test("a pattern with only the SHA", () => {
  assert.equal(releaseNameFor({ kind: "pattern", pattern: "v-{sha}" }, "a1b2c3d", "my-shop-web"), "v-a1b2c3d");
});

test("a pattern without the SHA is refused", () => {
  assert.equal(patternProblem("{project}@"), "The pattern needs {sha}.");
});

test("a pattern with the SHA twice is refused", () => {
  assert.equal(patternProblem("{sha}-{sha}"), "Use {sha} only once.");
});

test("a good pattern has no problem", () => {
  assert.equal(patternProblem("{project}@{sha}"), null);
});

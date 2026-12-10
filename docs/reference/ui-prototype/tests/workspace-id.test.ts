// Checks the Workspace ID the first-sign-in page derives from the workspace name:
// lower case, dashes between words, no stray dashes, at most 40 characters.
import { test } from "node:test";
import assert from "node:assert/strict";
import { workspaceIdFrom } from "../lib/workspace-id.ts";

test("lower case", () => assert.equal(workspaceIdFrom("Acme"), "acme"));
test("spaces and punctuation become one dash, trimmed", () => assert.equal(workspaceIdFrom("  Acme Corp!! "), "acme-corp"));
test("nothing usable gives an empty ID", () => assert.equal(workspaceIdFrom("!!!"), ""));
test("cut at 40 characters", () => assert.equal(workspaceIdFrom("a".repeat(60)), "a".repeat(40)));
test("no trailing dash after the cut", () => assert.equal(workspaceIdFrom("a".repeat(39) + " b"), "a".repeat(39)));

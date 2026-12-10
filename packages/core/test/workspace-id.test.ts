// Checks the Workspace ID the first-sign-in page derives from the workspace name:
// lower case, dashes between words, no stray dashes, at most 40 characters.
import { describe, expect, it } from "vitest";
import { WORKSPACE_ID_PROBLEM, workspaceIdFrom } from "../src/workspace-id.js";

describe("workspaceIdFrom", () => {
  it("lower case", () => expect(workspaceIdFrom("Acme")).toBe("acme"));
  it("spaces and punctuation become one dash, trimmed", () =>
    expect(workspaceIdFrom("  Acme Corp!! ")).toBe("acme-corp"));
  it("nothing usable gives an empty ID", () => expect(workspaceIdFrom("!!!")).toBe(""));
  it("cut at 40 characters", () => expect(workspaceIdFrom("a".repeat(60))).toBe("a".repeat(40)));
  it("no trailing dash after the cut", () =>
    expect(workspaceIdFrom("a".repeat(39) + " b")).toBe("a".repeat(39)));
  it("names the problem in words the form shows", () => {
    expect(WORKSPACE_ID_PROBLEM).toBe("Enter a name with at least one letter a–z or a number.");
  });
});

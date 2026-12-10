// Checks how ?state= picks the Assistant's mock state: the four known states by name, the
// answer for anything else, and the first value when the parameter is repeated.
import { describe, expect, it } from "vitest";
import { parseAssistantState } from "@/lib/assistant-state";

describe("parseAssistantState", () => {
  it.each<[string | string[] | undefined, string]>([
    ["empty", "empty"],
    ["working", "working"],
    ["error", "error"],
    ["answer", "answer"],
    [undefined, "answer"],
    ["junk", "answer"],
    [["error", "empty"], "error"],
  ])("?state=%s shows %s", (input, expected) => {
    expect(parseAssistantState(input)).toBe(expected);
  });
});

// Guards the token fields on the connect pages: a pasted token is never pre-filled, kept in React
// state or logged, so it can't reappear on screen or in the console after "Test and save".
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const FILES = ["app/(app)/connections/[provider]/page.tsx", "components/connect-form.tsx"];

function problems(file: string): string[] {
  const text = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  const found: string[] = [];
  for (const input of text.match(/<input[^>]*type="password"[^>]*>/g) ?? []) {
    if (!/autoComplete="off"/.test(input))
      found.push(`${file}: password input without autoComplete="off"`);
    if (/\b(?:value|defaultValue)=/.test(input)) found.push(`${file}: password input with a value`);
  }
  if (/useState\([^)]*token/i.test(text)) found.push(`${file}: token kept in state`);
  if (/console\./.test(text)) found.push(`${file}: console call`);
  return found;
}

describe("token fields", () => {
  it("are uncontrolled, not pre-filled and never logged", () => {
    expect(FILES.flatMap(problems)).toEqual([]);
  });
});

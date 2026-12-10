// Tests for the dark/light theme helpers and the script that applies the saved theme before first paint.
// They pin the safe defaults: anything unexpected, including blocked storage, means the dark theme.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { nextTheme, readStoredTheme, themeInitScript, toggleLabel } from "../lib/theme.ts";

const throwingStorage = {
  getItem: (): string | null => {
    throw new Error("blocked");
  },
};

describe("readStoredTheme", () => {
  it("returns light only for the exact stored value 'light'", () => {
    assert.equal(readStoredTheme({ getItem: () => "light" }), "light");
  });

  it("returns dark for anything else", () => {
    for (const value of [null, "Light", "dark", "system"]) {
      assert.equal(readStoredTheme({ getItem: () => value }), "dark", String(value));
    }
  });

  it("returns dark without storage or when storage throws", () => {
    assert.equal(readStoredTheme(undefined), "dark");
    assert.equal(readStoredTheme(throwingStorage), "dark");
  });
});

describe("nextTheme and toggleLabel", () => {
  it("flips between the two themes", () => {
    assert.equal(nextTheme("dark"), "light");
    assert.equal(nextTheme("light"), "dark");
  });

  it("labels the button with the theme it switches to", () => {
    assert.equal(toggleLabel("dark"), "Switch to light theme");
    assert.equal(toggleLabel("light"), "Switch to dark theme");
  });
});

describe("themeInitScript", () => {
  function run(storage: { getItem: (key: string) => string | null }): Set<string> {
    const classes = new Set<string>();
    const document = { documentElement: { classList: { add: (c: string) => classes.add(c) } } };
    new Function("localStorage", "document", themeInitScript)(storage, document);
    return classes;
  }

  it("adds the light class when 'hub-theme' is 'light'", () => {
    const classes = run({ getItem: (key) => (key === "hub-theme" ? "light" : null) });
    assert.deepEqual([...classes], ["light"]);
  });

  it("leaves the page dark when nothing is stored", () => {
    assert.equal(run({ getItem: () => null }).size, 0);
  });

  it("leaves the page dark and does not throw when storage is blocked", () => {
    assert.equal(run(throwingStorage).size, 0);
  });
});

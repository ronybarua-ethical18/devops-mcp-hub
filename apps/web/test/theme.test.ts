// Tests for the dark/light theme helpers and the script that applies the saved theme before first paint.
// They pin the safe defaults: anything unexpected, including blocked storage, means the dark theme.
import { describe, expect, it } from "vitest";
import { nextTheme, themeInitScript, themeOf, toggleLabel } from "../lib/theme";

const throwingStorage = {
  getItem: (): string | null => {
    throw new Error("blocked");
  },
};

describe("nextTheme and toggleLabel", () => {
  it("flips between the two themes", () => {
    expect(nextTheme("dark")).toBe("light");
    expect(nextTheme("light")).toBe("dark");
  });

  it("labels the button with the theme it switches to", () => {
    expect(toggleLabel("dark")).toBe("Switch to light theme");
    expect(toggleLabel("light")).toBe("Switch to dark theme");
  });
});

describe("themeOf", () => {
  it("reads the theme from the <html> class", () => {
    expect(themeOf({ classList: { contains: (c) => c === "light" } })).toBe("light");
    expect(themeOf({ classList: { contains: () => false } })).toBe("dark");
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
    expect([...classes]).toEqual(["light"]);
  });

  it("leaves the page dark when nothing is stored", () => {
    expect(run({ getItem: () => null }).size).toBe(0);
  });

  it("leaves the page dark and does not throw when storage is blocked", () => {
    expect(run(throwingStorage).size).toBe(0);
  });
});

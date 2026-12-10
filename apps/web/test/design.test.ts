// Checks the aurora design tokens in app/globals.css: every token exists in both themes,
// text and graphics meet WCAG contrast, brand values are exact, and glass and motion have fallbacks.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");

function blockText(selector: string): string {
  const start = css.indexOf(selector);
  expect(start, `missing ${selector} block`).toBeGreaterThanOrEqual(0);
  const open = css.indexOf("{", start);
  return css.slice(open + 1, css.indexOf("}", open));
}

function block(selector: string): Map<string, string> {
  const vars = new Map<string, string>();
  for (const m of blockText(selector).matchAll(/--color-([a-z-]+):\s*([^;]+);/g)) {
    vars.set(m[1] ?? "", (m[2] ?? "").trim());
  }
  return vars;
}

const dark = block("@theme {");
const light = block("html.light {");
const themes = { dark, light };

const TOKENS = (
  "fog rail surface ink ink-soft muted line line-soft control bubble accent accent-hover on-accent " +
  "accent-text accent-line accent-tint wait wait-bg wait-border wait-ink block block-bg block-border " +
  "block-ink code code-text diff-del diff-add"
).split(" ");

function luminance(hex: string): number {
  const h = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

function checkPairs(pairs: string[], vars: Map<string, string>, min: number, theme: string) {
  for (const pair of pairs) {
    const [fg, bg] = pair.split("/");
    const a = vars.get(fg ?? "");
    const b = vars.get(bg ?? "");
    expect(a && b, `${theme}: ${pair} not defined`).toBeTruthy();
    if (!a || !b || !a.startsWith("#") || !b.startsWith("#")) continue; // alpha values depend on what is behind them
    const r = ratio(a, b);
    expect(r, `${theme}: ${pair} is ${r.toFixed(2)}:1, needs ${min}:1`).toBeGreaterThanOrEqual(min);
  }
}

// Every .tsx under these folders must use tokens only.
const SCANNED_PATHS = ["app", "components"];

const FORBIDDEN: [RegExp, string][] = [
  [/#[0-9a-fA-F]{3,8}\b/, "raw hex colour"],
  [/\b(?:text|bg)-(?:white|black)\b/, "white/black instead of a token"],
  [/\btext-accent(?![-\w])/, "text-accent (use accent-text)"],
  [/\bborder-accent(?![-\w])/, "border-accent (use accent-line)"],
  [/\baccent-accent(?![-\w])/, "accent-accent (use accent-accent-line)"],
];

function tsxFiles(path: string): string[] {
  const url = new URL(`../${path}`, import.meta.url);
  if (statSync(url).isFile()) return [path];
  return readdirSync(url, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".tsx"))
    .map((f) => `${path}/${f}`);
}

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

describe("design tokens", () => {
  it("every palette token is defined for both themes", () => {
    for (const [name, vars] of Object.entries(themes)) {
      for (const t of TOKENS) expect(vars.has(t), `${name} is missing --color-${t}`).toBe(true);
    }
  });

  it("text pairs reach 4.5:1 in both themes", () => {
    const both = [
      "ink/fog",
      "ink/surface",
      "ink-soft/surface",
      "muted/fog",
      "muted/surface",
      "muted/rail",
      "accent-text/fog",
      "accent-text/surface",
      "on-accent/accent",
      "block/fog",
      "block/surface",
      "wait/fog",
      "code-text/code",
    ];
    checkPairs(both, dark, 4.5, "dark");
    checkPairs(both, light, 4.5, "light");
    checkPairs(
      [
        "wait/wait-bg",
        "block/block-bg",
        "block-ink/block-bg",
        "wait-ink/wait-bg",
        "accent-text/accent-tint",
      ],
      light,
      4.5,
      "light",
    );
  });

  it("green graphics reach 3:1", () => {
    checkPairs(["accent-line/fog", "accent-line/surface"], dark, 3, "dark");
    checkPairs(["accent-line/fog", "accent-line/surface"], light, 3, "light");
  });

  it("outlines of inputs and outline buttons reach 3:1", () => {
    checkPairs(["control/fog", "control/surface"], dark, 3, "dark");
    checkPairs(["control/fog", "control/surface"], light, 3, "light");
  });

  it("exact brand values", () => {
    expect(dark.get("fog")?.toLowerCase()).toBe("#0b1426");
    expect(light.get("fog")?.toLowerCase()).toBe("#eef2f6");
    expect(dark.get("accent")?.toLowerCase()).toBe("#3df5a6");
    expect(light.get("accent")?.toLowerCase()).toBe("#3df5a6");
  });

  it("reduced motion turns transitions off", () => {
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce/);
  });
});

describe("glass", () => {
  it("has a solid fallback", () => {
    expect(css).toMatch(/@supports[^{]*backdrop-filter/);
    const start = css.indexOf(".glass {");
    expect(start).toBeGreaterThanOrEqual(0);
    const beforeSupports = css.slice(start, css.indexOf("@supports", start));
    expect(beforeSupports).toMatch(/background-color:\s*var\(--color-surface\)/);
  });

  it("background is a per-theme token, not color-mix", () => {
    expect(blockText(":root {")).toMatch(/--glass-bg:/);
    expect(blockText("html.light {")).toMatch(/--glass-bg:/);
    const supports = css.slice(css.indexOf("@supports", css.indexOf(".glass {")));
    const body = supports.slice(0, supports.indexOf("}"));
    expect(body).not.toMatch(/color-mix/);
    expect(body).toMatch(/background-color:\s*var\(--glass-bg\)/);
  });

  it("is a component class, so utilities on the same element win", () => {
    expect(css).not.toMatch(/@utility glass/);
    const layer = css.indexOf("@layer components");
    expect(layer).toBeGreaterThanOrEqual(0);
    expect(css.indexOf(".glass", layer)).toBeGreaterThan(layer);
    const problems = SCANNED_PATHS.flatMap(tsxFiles).filter((file) =>
      /\bborder-[a-z0-9-]+!/.test(read(file)),
    );
    expect(problems, "border colour needs no ! once glass is a component class").toEqual([]);
  });
});

describe("components", () => {
  it("use tokens only", () => {
    const problems: string[] = [];
    for (const file of SCANNED_PATHS.flatMap(tsxFiles)) {
      read(file)
        .split("\n")
        .forEach((line, i) => {
          for (const [re, why] of FORBIDDEN)
            if (re.test(line)) problems.push(`${file}:${i + 1} ${why}`);
        });
    }
    expect(problems).toEqual([]);
  });

  it("disabled buttons look disabled and don't react to hover", () => {
    const buttons = read("components/buttons.tsx");
    expect(buttons).toMatch(/disabled:opacity-50/);
    expect(buttons).toMatch(/disabled:pointer-events-none/);
  });

  it("welcome relies on the shared disabled style", () => {
    for (const file of ["app/welcome/page.tsx", "components/welcome-form.tsx"]) {
      expect(read(file), file).not.toMatch(/opacity-50/);
    }
  });
});

// Checks the aurora design tokens in app/globals.css: every token exists in both themes,
// text and graphics meet WCAG contrast, brand values are exact, and glass and motion have fallbacks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");

function block(selector: string): Map<string, string> {
  const start = css.indexOf(selector);
  assert.ok(start >= 0, `missing ${selector} block`);
  const open = css.indexOf("{", start);
  const close = css.indexOf("}", open);
  const vars = new Map<string, string>();
  for (const m of css.slice(open + 1, close).matchAll(/--color-([a-z-]+):\s*([^;]+);/g)) {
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
    assert.ok(a && b, `${theme}: ${pair} not defined`);
    if (!a.startsWith("#") || !b.startsWith("#")) continue; // alpha values depend on what is behind them
    const r = ratio(a, b);
    assert.ok(r >= min, `${theme}: ${pair} is ${r.toFixed(2)}:1, needs ${min}:1`);
  }
}

test("every palette token is defined for both themes", () => {
  for (const [name, vars] of Object.entries(themes)) {
    for (const t of TOKENS) assert.ok(vars.has(t), `${name} is missing --color-${t}`);
  }
});

test("text pairs reach 4.5:1 in both themes", () => {
  const both = [
    "ink/fog", "ink/surface", "ink-soft/surface", "muted/fog", "muted/surface", "muted/rail",
    "accent-text/fog", "accent-text/surface", "on-accent/accent", "block/fog", "block/surface",
    "wait/fog", "code-text/code",
  ];
  checkPairs(both, dark, 4.5, "dark");
  checkPairs(both, light, 4.5, "light");
  checkPairs(
    ["wait/wait-bg", "block/block-bg", "block-ink/block-bg", "wait-ink/wait-bg", "accent-text/accent-tint"],
    light,
    4.5,
    "light",
  );
});

test("green graphics reach 3:1", () => {
  checkPairs(["accent-line/fog", "accent-line/surface"], dark, 3, "dark");
  checkPairs(["accent-line/fog", "accent-line/surface"], light, 3, "light");
});

test("exact brand values", () => {
  assert.equal(dark.get("fog")?.toLowerCase(), "#0b1426");
  assert.equal(light.get("fog")?.toLowerCase(), "#eef2f6");
  assert.equal(dark.get("accent")?.toLowerCase(), "#3df5a6");
  assert.equal(light.get("accent")?.toLowerCase(), "#3df5a6");
});

test("glass has a solid fallback", () => {
  assert.match(css, /@supports[^{]*backdrop-filter/);
  const start = css.indexOf(".glass {");
  assert.ok(start >= 0, "missing .glass");
  const beforeSupports = css.slice(start, css.indexOf("@supports", start));
  assert.match(beforeSupports, /background-color:\s*var\(--color-surface\)/);
});

test("reduced motion turns transitions off", () => {
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
});

// Folders or files whose .tsx must use tokens only. Later tasks add screens here.
const SCANNED_PATHS = ["components", "app/(app)", "app/page.tsx", "app/signin", "app/welcome", "app/signed-out", "app/session-expired", "app/no-access"];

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

test("components use tokens only", () => {
  const problems: string[] = [];
  for (const file of SCANNED_PATHS.flatMap(tsxFiles)) {
    const lines = readFileSync(new URL(`../${file}`, import.meta.url), "utf8").split("\n");
    lines.forEach((line, i) => {
      for (const [re, why] of FORBIDDEN) if (re.test(line)) problems.push(`${file}:${i + 1} ${why}`);
    });
  }
  assert.deepEqual(problems, []);
});

test("outlines of inputs and outline buttons reach 3:1", () => {
  checkPairs(["control/fog", "control/surface"], dark, 3, "dark");
  checkPairs(["control/fog", "control/surface"], light, 3, "light");
});

test("glass is a component class, so utilities on the same element win", () => {
  assert.doesNotMatch(css, /@utility glass/);
  const layer = css.indexOf("@layer components");
  assert.ok(layer >= 0, "missing @layer components");
  assert.ok(css.indexOf(".glass", layer) > layer, ".glass must sit inside @layer components");
  const problems: string[] = [];
  for (const file of SCANNED_PATHS.flatMap(tsxFiles)) {
    const text = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    if (/\bborder-[a-z-]+!/.test(text) || /\bborder-2!/.test(text)) problems.push(file);
  }
  assert.deepEqual(problems, [], "border colour needs no ! once glass is a component class");
});

test("disabled buttons look disabled and don't react to hover", () => {
  const buttons = readFileSync(new URL("../components/buttons.tsx", import.meta.url), "utf8");
  assert.match(buttons, /disabled:opacity-50/);
  assert.match(buttons, /disabled:pointer-events-none/);
  const welcome = readFileSync(new URL("../app/welcome/page.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(welcome, /opacity-50/, "welcome should rely on the shared disabled style");
});

// Checks that the theme's colours are readable (part of `pnpm test`, see docs/ACCESSIBILITY.md).
// It reads the theme CSS (the file that defines `--background`) and measures each pair of colours the
// components put together, in light mode (:root) and dark mode (.dark), against WCAG 2.2 AA:
// text 4.5:1 (1.4.3) and the focus ring 3:1 (1.4.11). The end-to-end tests check the real pages with
// axe too, but only the colours that appear on them, and never the focus ring.
// When you change a brand colour and this fails, darken or lighten it until it passes.
// Pairs that already failed when a stack upgrade brought this test are "known problems"
// (e2e/a11y-baseline.json, see docs/ACCESSIBILITY.md): they're expected to fail until fixed.
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";

const root = path.resolve(import.meta.dirname, "..");

/** [text, background]: text tokens and the backgrounds they are drawn on. */
const TEXT: [string, string][] = [
  ["foreground", "background"],
  ["card-foreground", "card"],
  ["popover-foreground", "popover"],
  ["primary-foreground", "primary"],
  ["secondary-foreground", "secondary"],
  ["accent-foreground", "accent"],
  ["muted-foreground", "background"],
  ["muted-foreground", "muted"],
  ["muted-foreground", "card"],
  ["destructive", "background"],
  ["destructive", "card"],
  ["sidebar-foreground", "sidebar"],
  ["sidebar-primary-foreground", "sidebar-primary"],
  ["sidebar-accent-foreground", "sidebar-accent"],
  // Code blocks in posts: each token colour on the block's background.
  ["code-keyword", "muted"],
  ["code-string", "muted"],
  ["code-number", "muted"],
  ["code-function", "muted"],
];
/** The focus ring as shadcn/ui draws it: `ring-ring/50` and `outline-ring/50`, over the page. */
const RING_OPACITY = 0.5;

type Rgba = [number, number, number, number];

const SKIP = new Set([
  "node_modules",
  "dist",
  ".next",
  ".astro",
  "test-results",
  "playwright-report",
  "coverage",
]);
function cssFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    if (SKIP.has(name) || name.startsWith(".")) return [];
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return cssFiles(full);
    return name.endsWith(".css") ? [full] : [];
  });
}

/** The variables of each block: `:root` (light) and `.dark`. */
function themes(css: string): Record<string, Record<string, string>> {
  const result: Record<string, Record<string, string>> = {};
  for (const [, , selector, body] of css.matchAll(/(^|\n)\s*(:root|\.dark)\s*\{([^}]*)\}/g)) {
    const vars = (result[selector === ":root" ? "light" : "dark"] ??= {});
    for (const [, name, value] of body.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g))
      vars[name] = value.trim();
  }
  return result;
}

const toByte = (value: string, max = 255) =>
  value.endsWith("%") ? parseFloat(value) / 100 : parseFloat(value) / max;
const alpha = (value?: string) => (value === undefined ? 1 : toByte(value, 1));
const encode = (x: number) => {
  const c = Math.min(1, Math.max(0, x));
  return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
};

/** Any CSS colour the theme may use, as gamma-encoded sRGB (0–1) with alpha. */
function parse(value: string, vars: Record<string, string>): Rgba {
  const ref = value.match(/^var\(--([\w-]+)\)$/);
  if (ref) return parse(vars[ref[1]] ?? "", vars);
  const fn = value.match(/^(oklch|rgba?|hsla?)\(([^)]*)\)$/i);
  if (fn) {
    const [channels, a] = fn[2].split("/").map((part) => part.trim());
    const [x, y, z, legacyAlpha] = channels.split(/[\s,]+/);
    const kind = fn[1].toLowerCase();
    if (kind === "oklch") {
      const l = x.endsWith("%") ? parseFloat(x) / 100 : parseFloat(x);
      const c = y.endsWith("%") ? (parseFloat(y) / 100) * 0.4 : parseFloat(y);
      const h = ((parseFloat(z) || 0) * Math.PI) / 180;
      const [A, B] = [c * Math.cos(h), c * Math.sin(h)];
      const L = (l + 0.3963377774 * A + 0.2158037573 * B) ** 3;
      const M = (l - 0.1055613458 * A - 0.0638541728 * B) ** 3;
      const S = (l - 0.0894841775 * A - 1.291485548 * B) ** 3;
      return [
        encode(4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S),
        encode(-1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S),
        encode(-0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S),
        alpha(a),
      ];
    }
    if (kind.startsWith("rgb")) return [toByte(x), toByte(y), toByte(z), alpha(a ?? legacyAlpha)];
    const [h, s, l] = [parseFloat(x), parseFloat(y) / 100, parseFloat(z) / 100];
    const f = (n: number) => {
      const k = (n + h / 30) % 12;
      return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    return [f(0), f(8), f(4), alpha(a ?? legacyAlpha)];
  }
  const hex = value.match(/^#([0-9a-f]{3,8})$/i)?.[1];
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((d) => d + d).join("") : hex;
    const [r, g, b, a = 255] = full.match(/../g)!.map((pair) => parseInt(pair, 16));
    return [r / 255, g / 255, b / 255, a / 255];
  }
  throw new Error(`Can't read the colour "${value}": write it as oklch(), rgb(), hsl() or #hex.`);
}

/** `top` painted over `bottom`, the way the browser blends a transparent colour. */
const over = (top: Rgba, bottom: Rgba): Rgba =>
  [0, 1, 2].map((i) => top[i] * top[3] + bottom[i] * (1 - top[3])).concat(1) as Rgba;
const luminance = ([r, g, b]: Rgba) => {
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};
function contrast(a: Rgba, b: Rgba) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

/** Known problems (e2e/a11y-baseline.json). While `pnpm baseline:record`/`prune` runs, failures are collected instead. */
const baselineFile = path.join(import.meta.dirname, "a11y-baseline.json");
const known = new Set(
  existsSync(baselineFile)
    ? ((JSON.parse(readFileSync(baselineFile, "utf8")) as { theme?: string[] }).theme ?? [])
    : [],
);
const observed = process.env.A11Y_BASELINE ? process.env.A11Y_OBSERVED : undefined;

function expectContrast(pair: string, ratio: number, minimum: number) {
  if (observed) {
    if (ratio < minimum)
      appendFileSync(observed, `${JSON.stringify({ kind: "theme", key: pair })}\n`);
  } else if (known.has(pair)) {
    expect(
      ratio,
      `${pair} now has ${minimum}:1 contrast or more, well done: run \`pnpm baseline:prune\` to take it off e2e/a11y-baseline.json`,
    ).toBeLessThan(minimum);
  } else {
    expect(ratio, `${pair} needs ${minimum}:1 contrast`).toBeGreaterThanOrEqual(minimum);
  }
}

const files = [
  ...cssFiles(path.join(root, "src")),
  ...cssFiles(path.join(root, "packages")),
].filter((file) => /--background\s*:/.test(readFileSync(file, "utf8")));

test("the theme is found", () => {
  expect(files.length, "a CSS file that defines --background").toBeGreaterThan(0);
});

for (const file of files) {
  for (const [mode, vars] of Object.entries(themes(readFileSync(file, "utf8")))) {
    const theme = `${path.relative(root, file).split(path.sep).join("/")} (${mode})`;
    const name = (pair: string, minimum: number) =>
      `${pair.slice(theme.length + 2)} has ${minimum}:1 contrast${known.has(pair) ? " (known problem)" : ""}`;
    describe(theme, () => {
      const color = (name: string) => {
        const background = parse(vars.background, vars);
        return over(parse(vars[name], vars), background);
      };
      for (const [text, background] of TEXT.filter(([a, b]) => vars[a] && vars[b])) {
        const pair = `${theme}: --${text} on --${background}`;
        test(name(pair, 4.5), () => {
          expectContrast(pair, contrast(color(text), color(background)), 4.5);
        });
      }
      if (vars.ring) {
        const pair = `${theme}: the focus ring (--ring at ${RING_OPACITY * 100}%) on --background`;
        test(name(pair, 3), () => {
          const ring = parse(vars.ring, vars);
          const background = color("background");
          expectContrast(
            pair,
            contrast(
              over([ring[0], ring[1], ring[2], ring[3] * RING_OPACITY], background),
              background,
            ),
            3,
          );
        });
      }
    });
  }
}

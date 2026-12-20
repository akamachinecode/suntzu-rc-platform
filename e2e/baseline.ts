// Known problems: what a new check found in code that was already there (docs/ACCESSIBILITY.md,
// "Known problems"). When a stack upgrade brings a new check, the problems the project already has are
// recorded here instead of failing every build; anything new still fails, and the list only shrinks.
//
//   pnpm baseline:record   records the problems the code has now. Only during a stack upgrade (while
//                          ITACA-UPGRADE.md exists), in the upgrade's own pull request.
//   pnpm baseline:prune    removes what has been fixed. Any time; it never adds anything.
//
// Three lists, all reviewed by Itaca engineering (.github/CODEOWNERS):
//   - e2e/bits-baseline.json: bits tested by hand (`manual:`), or with a screen but no browser test or
//     no accessibility check in it, and API routes without `@Bit()`. e2e/check-bits.ts reads it.
//   - eslint-suppressions.json (next to each eslint config): ESLint's own bulk suppressions.
//   - e2e/a11y-baseline.json: accessibility problems per page (axe) and theme colour pairs that don't
//     reach the contrast minimum. `expectAccessible` (e2e/a11y.ts) and e2e/contrast.test.ts read it.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

type Rules = Record<string, number>;
type Baseline = { about?: string; theme?: string[]; pages?: Record<string, Rules> };
type Observation = { kind: "page"; key: string; rules: Rules } | { kind: "theme"; key: string };

const root = path.resolve(import.meta.dirname, "..");
const file = path.join(import.meta.dirname, "a11y-baseline.json");
const ABOUT =
  'Known accessibility problems from before the checks existed. Fix them and run `pnpm baseline:prune`; never add to this file by hand. See docs/ACCESSIBILITY.md, "Known problems".';
const SKIP = new Set([
  "node_modules",
  ".git",
  "dist",
  ".next",
  ".astro",
  ".turbo",
  "test-results",
  "playwright-report",
]);

const mode = process.argv[2];
if (mode !== "record" && mode !== "prune") {
  console.error("Usage: node e2e/baseline.ts <record|prune>");
  process.exit(2);
}
if (mode === "record" && !existsSync(path.join(root, "ITACA-UPGRADE.md"))) {
  console.error(
    "baseline:record only runs during a stack upgrade (ITACA-UPGRADE.md). A problem in your own change is fixed, not recorded. To remove fixed problems: pnpm baseline:prune",
  );
  process.exit(1);
}

function run(cmd: string, args: string[], cwd: string, env: Record<string, string> = {}): number {
  console.log(
    `\n$ ${[cmd, ...args].join(" ")}${cwd === root ? "" : `   (in ${path.relative(root, cwd)})`}`,
  );
  return (
    spawnSync(cmd, args, { cwd, stdio: "inherit", env: { ...process.env, ...env } }).status ?? 1
  );
}

/** Directories whose `lint` script runs ESLint: the project, or each app and package of a monorepo. */
function eslintDirs(dir = root, depth = 0): string[] {
  const out: string[] = [];
  const pkg = path.join(dir, "package.json");
  if (existsSync(pkg)) {
    const lint =
      (JSON.parse(readFileSync(pkg, "utf8")) as { scripts?: Record<string, string> }).scripts
        ?.lint ?? "";
    if (lint.startsWith("eslint")) out.push(dir);
  }
  if (depth < 3) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory() && !SKIP.has(entry.name) && !entry.name.startsWith("."))
        out.push(...eslintDirs(path.join(dir, entry.name), depth + 1));
    }
  }
  return out;
}

// 1. Bits: each bit's worst known problem, and the API routes without @Bit(). A bit can move down
// this list (from `manual:` to a test without a browser) but never up, and a bit doc without a
// "Screen:" line can't be recorded.
const BIT_KINDS = ["manual", "no-browser-test", "no-a11y-check"];
const BITS_ABOUT =
  'Bits that had no end-to-end test with an accessibility check, and API routes that named no bit, before `pnpm check:bits` asked for them. Fix them and run `pnpm baseline:prune`; never add to this file by hand. See docs/bits/README.md, "Known problems".';
const bitsFile = path.join(import.meta.dirname, "bits-baseline.json");
const bitsObserved = path.join(tmpdir(), `bits-observed-${process.pid}.json`);
rmSync(bitsObserved, { force: true });
if (
  run("node", [path.join(import.meta.dirname, "check-bits.ts")], root, {
    BITS_BASELINE: mode,
    BITS_OBSERVED: bitsObserved,
  }) !== 0
) {
  console.error(
    "\npnpm check:bits fails for reasons other than known problems (they can't be recorded). Fix them first: no list was changed.",
  );
  process.exit(1);
}
type BitsList = { bits?: Record<string, string>; routes?: string[] };
const observedBits = JSON.parse(readFileSync(bitsObserved, "utf8")) as BitsList;
rmSync(bitsObserved, { force: true });
const bitsNow = observedBits.bits ?? {};
const routesNow = observedBits.routes ?? [];
const listBefore = existsSync(bitsFile)
  ? (JSON.parse(readFileSync(bitsFile, "utf8")) as BitsList)
  : {};
const bitsBefore = listBefore.bits ?? {};
const routesBefore = listBefore.routes ?? [];
const worse = (a: string | undefined, b: string | undefined) =>
  (a ? BIT_KINDS.length - BIT_KINDS.indexOf(a) : 0) >
  (b ? BIT_KINDS.length - BIT_KINDS.indexOf(b) : 0);
let bitsAfter: Record<string, string>;
const bitsAdded: string[] = [];
let routesAfter: string[];
if (mode === "record") {
  bitsAfter = bitsNow;
  routesAfter = routesNow;
} else {
  bitsAfter = {};
  for (const [id, kind] of Object.entries(bitsBefore))
    if (bitsNow[id]) bitsAfter[id] = worse(bitsNow[id], kind) ? kind : bitsNow[id];
  for (const [id, kind] of Object.entries(bitsNow))
    if (worse(kind, bitsBefore[id])) bitsAdded.push(`${id}: ${kind}`);
  routesAfter = routesBefore.filter((route) => routesNow.includes(route));
  for (const route of routesNow)
    if (!routesBefore.includes(route)) bitsAdded.push(`${route}: no @Bit()`);
}
bitsAfter = sortKeys(bitsAfter);
routesAfter = [...new Set(routesAfter)].sort();
const bitsCount = (bits: Record<string, string>, routes: string[]) =>
  Object.keys(bits).length + routes.length;
if (bitsCount(bitsAfter, routesAfter)) {
  const written = {
    about: BITS_ABOUT,
    ...(Object.keys(bitsAfter).length ? { bits: bitsAfter } : {}),
    ...(routesAfter.length ? { routes: routesAfter } : {}),
  };
  writeFileSync(bitsFile, `${JSON.stringify(written, null, 2)}\n`);
} else rmSync(bitsFile, { force: true });
console.log(
  `\nKnown problems in bits and routes: ${bitsCount(bitsBefore, routesBefore)} → ${bitsCount(bitsAfter, routesAfter)} (e2e/bits-baseline.json${bitsCount(bitsAfter, routesAfter) ? "" : " removed"}).`,
);
let failed = false;
if (bitsAdded.length) {
  console.error(
    `\nNew problems in bits, not recorded (fix them; pnpm check:bits shows how):\n${bitsAdded.map((a) => `  - ${a}`).join("\n")}`,
  );
  failed = true;
}

// 2. ESLint, with its bulk suppressions (https://eslint.org/docs/latest/use/suppressions).
for (const dir of eslintDirs()) {
  const suppressions = path.join(dir, "eslint-suppressions.json");
  if (mode === "record") rmSync(suppressions, { force: true });
  if (
    run(
      "pnpm",
      ["exec", "eslint", ".", mode === "record" ? "--suppress-all" : "--prune-suppressions"],
      dir,
    ) !== 0
  )
    failed = true;
  if (
    existsSync(suppressions) &&
    Object.keys(JSON.parse(readFileSync(suppressions, "utf8")) as object).length === 0
  )
    rmSync(suppressions);
}

// 3. Accessibility: the theme's contrast (unit test) and every page and state the end-to-end tests check.
const observed = path.join(tmpdir(), `a11y-observed-${process.pid}.jsonl`);
rmSync(observed, { force: true });
const env = { A11Y_BASELINE: mode, A11Y_OBSERVED: observed };
const testsPassed =
  run("pnpm", ["exec", "vitest", "run", "e2e/contrast.test.ts"], root, env) === 0 &&
  run("pnpm", ["test:e2e"], root, env) === 0;
if (!testsPassed) {
  console.error(
    "\nSome tests failed for reasons other than known problems. Fix them first: the accessibility list was not changed.",
  );
  process.exit(1);
}

const seen: Observation[] = existsSync(observed)
  ? readFileSync(observed, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Observation)
  : [];
rmSync(observed, { force: true });
const now = { theme: new Set<string>(), pages: {} as Record<string, Rules> };
for (const o of seen) {
  if (o.kind === "theme") now.theme.add(o.key);
  else now.pages[o.key] = o.rules;
}

const before: Baseline = existsSync(file)
  ? (JSON.parse(readFileSync(file, "utf8")) as Baseline)
  : {};
let after: Baseline;
const added: string[] = [];
if (mode === "record") {
  after = { theme: [...now.theme].sort(), pages: sortKeys(now.pages) };
} else {
  // Never adds: each known count goes down to what's there now, or stays.
  const pages: Record<string, Rules> = {};
  for (const [key, rules] of Object.entries(before.pages ?? {})) {
    const kept = Object.fromEntries(
      Object.entries(rules)
        .map(([rule, count]) => [rule, Math.min(count, now.pages[key]?.[rule] ?? 0)] as const)
        .filter(([, count]) => count > 0),
    );
    if (Object.keys(kept).length) pages[key] = kept;
  }
  after = { theme: (before.theme ?? []).filter((pair) => now.theme.has(pair)), pages };
  for (const [key, rules] of Object.entries(now.pages)) {
    for (const [rule, count] of Object.entries(rules))
      if (count > (before.pages?.[key]?.[rule] ?? 0)) added.push(`${key}: ${rule}`);
  }
  for (const pair of now.theme) if (!before.theme?.includes(pair)) added.push(pair);
}

const count = (b: Baseline) =>
  (b.theme?.length ?? 0) +
  Object.values(b.pages ?? {}).reduce((n, r) => n + Object.values(r).reduce((x, y) => x + y, 0), 0);
const written = {
  about: ABOUT,
  ...(after.theme?.length ? { theme: after.theme } : {}),
  ...(Object.keys(after.pages ?? {}).length ? { pages: after.pages } : {}),
};
if (count(after)) writeFileSync(file, `${JSON.stringify(written, null, 2)}\n`);
else rmSync(file, { force: true });

console.log(
  `\nKnown accessibility problems: ${count(before)} → ${count(after)} (e2e/a11y-baseline.json${count(after) ? "" : " removed"}).`,
);
if (added.length) {
  console.error(
    `\nNew accessibility problems, not recorded (fix them; pnpm test:e2e shows where):\n${added.map((a) => `  - ${a}`).join("\n")}`,
  );
  failed = true;
}
if (failed) process.exit(1);

function sortKeys<T>(obj: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(obj).sort(([a], [b]) => a.localeCompare(b)));
}

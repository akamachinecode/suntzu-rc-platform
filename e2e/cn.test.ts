// Checks that `cn` knows the theme's own font sizes (part of `pnpm test`). `cn` merges class names and
// keeps the last of two that do the same thing: `cn("p-2", "p-4")` is "p-4". It recognises Tailwind's
// sizes (`text-sm`…`text-9xl`), but a size the theme adds (`--text-label` → `text-label`) looks like a
// colour to it, so `cn("text-primary", "text-label")` would drop the colour. Each `--text-<name>` in the
// theme CSS must be listed in `text` where `cn` is made (`lib/utils.ts`, with `createCn` from "cn/config";
// while the theme adds none, it's the "cn" package's own), and every component imports `cn` from there:
// one that imports it straight from the "cn" package (as `shadcn add` may write it) gets the defaults,
// which don't know the theme. Every `lib/utils.ts` is checked: in a monorepo, each app's own re-exports
// packages/ui's, and must stay that way.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const SKIP = new Set([
  "node_modules",
  "dist",
  ".next",
  ".astro",
  "test-results",
  "playwright-report",
  "coverage",
]);
const TAILWIND_SIZES = new Set([
  "xs",
  "sm",
  "base",
  "lg",
  "xl",
  "2xl",
  "3xl",
  "4xl",
  "5xl",
  "6xl",
  "7xl",
  "8xl",
  "9xl",
]);

function filesIn(dir: string, extension: RegExp): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    if (SKIP.has(name) || name.startsWith(".")) return [];
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return filesIn(full, extension);
    return extension.test(name) ? [full] : [];
  });
}
const sources = (extension: RegExp) =>
  ["src", "apps", "packages"].flatMap((dir) => filesIn(path.join(root, dir), extension));
const isUtils = (file: string) => file.endsWith(`${path.sep}lib${path.sep}utils.ts`);

/** The font sizes the theme adds: `--text-<name>:` (not `--text-<name>--line-height`). */
const sizes = [
  ...new Set(
    sources(/\.css$/)
      .flatMap((file) =>
        [...readFileSync(file, "utf8").matchAll(/--text-([a-z0-9-]+?)\s*:/g)].map((m) => m[1]),
      )
      .filter((name) => !name.includes("--") && !TAILWIND_SIZES.has(name)),
  ),
].sort();

/** Every `lib/utils.ts` that gives a `cn`: where it's made, and in a monorepo each app's own. */
const utils = sources(/^utils\.ts$/)
  .filter(isUtils)
  .filter((file) =>
    /export\s*\{[^}]*\bcn\b[^}]*\}|export\s+(?:const|function)\s+cn\b/.test(
      readFileSync(file, "utf8"),
    ),
  );

test("cn keeps a colour next to each of the theme's own font sizes", async () => {
  expect(utils, "lib/utils.ts, where cn is made").not.toEqual([]);
  for (const file of utils) {
    const { cn } = (await import(pathToFileURL(file).href)) as {
      cn: (...classes: string[]) => string;
    };
    const wrong = sizes.filter(
      (size) =>
        cn("text-primary", `text-${size}`) !== `text-primary text-${size}` ||
        cn("text-sm", `text-${size}`) !== `text-${size}`,
    );
    expect(
      wrong,
      `the theme defines these font sizes, and the cn of ${path.relative(root, file)} doesn't know them: list them in \`text\` where cn is made (the file's comment says how)`,
    ).toEqual([]);
  }
});

test("components take cn from lib/utils, not from the cn package", () => {
  const direct = sources(/\.(tsx?|astro|mdx)$/)
    .filter((file) => !isUtils(file))
    .filter((file) => /from\s+["']cn(?:\/[\w-]+)?["']/.test(readFileSync(file, "utf8")))
    .map((file) => path.relative(root, file));
  expect(
    direct,
    'import { cn } from "@/lib/utils" (or "@workspace/ui/lib/utils" in a monorepo), which knows the theme',
  ).toEqual([]);
});

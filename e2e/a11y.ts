import { appendFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

// Accessibility checks for the end-to-end tests (see docs/ACCESSIBILITY.md).
//
// `expectAccessible(page)` runs axe (https://github.com/dequelabs/axe-core) on what the page shows
// right now and fails with one line per problem. Call it after every state a person can reach: the
// page, the form showing its errors, the open menu or dialog. `pnpm check:bits` checks that every
// bit's test calls it.
//
// Problems that were already there when a stack upgrade brought these checks are recorded in
// e2e/a11y-baseline.json ("Known problems" in docs/ACCESSIBILITY.md): those don't fail, anything
// beyond them does, and so does fixing one without removing it (`pnpm baseline:prune`), so the list
// only shrinks.

/** The rules we hold every page to: WCAG 2.2 levels A and AA, plus axe's best practices. */
export const A11Y_TAGS = [
  "wcag2a",
  "wcag2aa",
  "wcag21a",
  "wcag21aa",
  "wcag22a",
  "wcag22aa",
  "best-practice",
];

type Options = {
  /** Check only this part of the page (a CSS selector), for example an open dialog. */
  include?: string;
};

type Rules = Record<string, number>;
const BASELINE_FILE = path.join(import.meta.dirname, "a11y-baseline.json");
let baseline: Record<string, Rules> | undefined;
const calls = new Map<string, number>();

export async function expectAccessible(page: Page, { include }: Options = {}) {
  const axe = new AxeBuilder({ page }).withTags(A11Y_TAGS);
  if (include) axe.include(include);
  const { violations } = await axe.analyze();

  const key = baselineKey(page, include);
  const found: Rules = Object.fromEntries(violations.map((v) => [v.id, v.nodes.length]));
  // `pnpm baseline:record` and `pnpm baseline:prune` collect what each check finds, without failing.
  if (process.env.A11Y_BASELINE && process.env.A11Y_OBSERVED) {
    if (violations.length)
      appendFileSync(
        process.env.A11Y_OBSERVED,
        `${JSON.stringify({ kind: "page", key, rules: found })}\n`,
      );
    return;
  }

  baseline ??= existsSync(BASELINE_FILE)
    ? ((JSON.parse(readFileSync(BASELINE_FILE, "utf8")) as { pages?: Record<string, Rules> })
        .pages ?? {})
    : {};
  const known = baseline[key] ?? {};
  const problems = violations
    .filter((v) => v.nodes.length > (known[v.id] ?? 0))
    .map(
      (v) =>
        `${v.id} (${v.impact}): ${v.help} — ${v.nodes.map((node) => node.target.join(" ")).join(", ")} — ${v.helpUrl}` +
        (known[v.id] ? ` (${known[v.id]} known, ${v.nodes.length} now)` : ""),
    );
  expect(problems, `accessibility problems on ${page.url()} (WCAG 2.2 AA)`).toEqual([]);
  const fixed = Object.entries(known)
    .filter(([rule, count]) => (found[rule] ?? 0) < count)
    .map(([rule, count]) => `${rule}: ${count} known, ${found[rule] ?? 0} now`);
  expect(
    fixed,
    `Known problems fixed on ${page.url()}, well done: run \`pnpm baseline:prune\` to take them off e2e/a11y-baseline.json`,
  ).toEqual([]);
}

/** Where a check runs: the Playwright project, the test, the page (ids become `:id`) and the part checked. */
function baselineKey(page: Page, include?: string): string {
  const info = test.info();
  const where = new URL(page.url()).pathname
    .split("/")
    .map((part) => (/^\d+$|^[0-9a-f]{8}-[0-9a-f-]{27}$|^[0-9a-f]{16,}$/i.test(part) ? ":id" : part))
    .join("/");
  const key = [
    info.project.name,
    ...info.titlePath.slice(1),
    include ? `${where} ${include}` : where,
  ]
    .filter(Boolean)
    .join(" › ");
  // The same page and part checked twice in one test (before and after an action): numbered.
  const call = `${info.testId}:${info.retry}:${key}`;
  const n = (calls.get(call) ?? 0) + 1;
  calls.set(call, n);
  return n > 1 ? `${key} #${n}` : key;
}

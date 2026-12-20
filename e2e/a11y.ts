import { appendFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { settle as settleProject } from "./a11y-settle";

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
  /**
   * Waits for something this one screen animates with JavaScript, after the project's own waits
   * (e2e/a11y-settle.ts) and before axe measures. For a wait every page needs, use that file instead.
   */
  settle?: (page: Page) => Promise<void>;
};

type Rules = Record<string, number>;
const BASELINE_FILE = path.join(import.meta.dirname, "a11y-baseline.json");
let baseline: Record<string, Rules> | undefined;
const calls = new Map<string, number>();

export async function expectAccessible(page: Page, { include, settle }: Options = {}) {
  await settled(page);
  // Animations driven by JavaScript don't show up in the wait above: the project waits for its own in
  // e2e/a11y-settle.ts (and a test for one screen's, with `settle`). Never edit this file for them.
  await settleProject(page);
  await settle?.(page);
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

/**
 * Waits until the page's transitions and animations have finished, so axe measures what a person sees
 * once the screen settles, not a frame in between: a button that fades back in after a submit would
 * fail contrast halfway. Endless animations (a spinner) aren't waited for, and it never waits more
 * than 5 seconds.
 *
 * It also waits for the page's title: after a server action refreshes a page, Next.js can leave the
 * `<title>` empty for a moment while it resolves the page's metadata again, and axe would report a
 * missing title that a person never sees. A page that has no title after 5 seconds is still reported.
 */
async function settled(page: Page) {
  await page
    .waitForFunction(() => document.title.trim() !== "", undefined, { timeout: 5000 })
    .catch(() => undefined);
  await page.evaluate(() =>
    Promise.race([
      Promise.all(
        document
          .getAnimations()
          .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
          .map((animation) => animation.finished.catch(() => undefined)),
      ),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ]),
  );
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

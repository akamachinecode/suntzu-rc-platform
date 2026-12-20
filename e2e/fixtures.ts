import { test as base } from "@playwright/test";

// What every end-to-end test imports: `import { expect, test } from "./fixtures";`, never `test` from
// "@playwright/test" (`pnpm check:bits` checks it). It's Playwright's own `test` plus one rule:
//
// A test fails when a page it opens throws an error nothing catches (a React hydration error, a script
// that breaks on load), even if everything it checked passed. Those errors only show in the browser's
// console, so a page can look right in a test and still be broken for its visitors. The failure names
// the page and the line that threw.
//
// A test that expects an error (it checks what a screen shows when a script fails) allows it in its own
// file, with a comment saying why:
//
//   test.use({ allowedPageErrors: [/Failed to load the map/] });
//
// `console.error` messages don't fail tests.
//
// It also works around two faults of the test browsers, not of the site, so the release suite's Firefox
// and WebKit runs pass (each is explained where it's done, below).

export * from "@playwright/test";

type PageErrors = {
  /** Uncaught page errors this test expects: each pattern is matched against "<name>: <message>". */
  allowedPageErrors: RegExp[];
};

export const test = base.extend<PageErrors>({
  allowedPageErrors: [[], { option: true }],
  // Firefox only: the pages' own scripts get no ARIA element reflection (`ariaLabelledByElements` and the
  // like), in every context, the tests' own (`browser.newContext()`) included. Playwright reads that
  // property from its own world to find things by name (getByRole, getByLabel), and in Playwright's Firefox
  // the same element's property read from that world and from the page's crashes the browser ("Page
  // crashed"). The page's world reads it through axe (`expectAccessible`) and through `evaluate` on a
  // locator found by name. Without the property both read the `aria-*` attributes, which is how React sets
  // every relation. Remove this once a Firefox run passes without it (`E2E_BROWSERS=firefox pnpm test:e2e`).
  browser: [
    async ({ browser, browserName }, run) => {
      if (browserName === "firefox") {
        const newContext = browser.newContext.bind(browser);
        browser.newContext = async (options) => {
          const context = await newContext(options);
          await context.addInitScript(() => {
            for (const name of Object.getOwnPropertyNames(Element.prototype)) {
              if (/^aria\w+Elements?$/.test(name))
                delete (Element.prototype as unknown as Record<string, unknown>)[name];
            }
          });
          return context;
        };
      }
      await run(browser);
    },
    { scope: "worker" },
  ],
  // Every page of the test's browser context, including the ones it opens itself (`context.newPage()`).
  // (`run` is what Playwright's docs call `use`: that name trips the React hooks lint rule.)
  context: async ({ context, allowedPageErrors, browserName }, run) => {
    const errors = new Set<string>();
    context.on("weberror", (webError) => {
      const error = webError.error();
      const text = `${error.name}: ${error.message}`;
      if (allowedPageErrors.some((pattern) => pattern.test(text))) return;
      const where = webError.page()?.url() ?? "a page";
      // WebKit cancels a page's fetches when the test leaves it, and reports a cancelled fetch of the
      // page's own RSC data (Next.js prefetching its links) as an uncaught error: Next.js doesn't catch
      // that rejection. It belongs to a page nobody sees any more and never happens while a page stays
      // open, so it's let through: only that message, only for the page's own address, only in WebKit.
      if (browserName === "webkit" && isPrefetchLeftBehind(text, where)) return;
      errors.add(
        `${where}: ${text}${firstFrame(error.stack) ? `\n    ${firstFrame(error.stack)}` : ""}`,
      );
    });
    await run(context);
    if (errors.size) {
      throw new Error(
        `A page threw an error nothing caught (e2e/fixtures.ts):\n${[...errors].map((error) => `- ${error}`).join("\n")}\n` +
          "Fix it. Only if this test expects it, allow it in this file with test.use({ allowedPageErrors: [/…/] }) and say why.",
      );
    }
  },
});

/**
 * WebKit's error for a fetch of `page`'s own RSC data ("…?_rsc=…") that was cut short. Playwright splits
 * WebKit's message at its first colon, so it reads "Fetch API cannot load http: /localhost:3000/…".
 */
function isPrefetchLeftBehind(text: string, page: string): boolean {
  const match =
    /^Fetch API cannot load https?: ?\/{1,2}([^/\s]+)(\/\S*) due to access control checks\.$/.exec(
      text,
    );
  if (!match || !URL.canParse(page)) return false;
  const [, host, path] = match;
  return host === new URL(page).host && /[?&]_rsc=/.test(path);
}

/** The first line of the stack that says where the error was thrown (Chromium's `at …`, Firefox's `fn@url`). */
function firstFrame(stack: string | undefined): string | undefined {
  return stack
    ?.split("\n")
    .map((line) => line.trim())
    .find((line) => line.startsWith("at ") || /@\S+:\d+:\d+$/.test(line));
}

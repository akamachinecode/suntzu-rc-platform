import { expect, test } from "./fixtures";
import { expectAccessible } from "./a11y";
import { publicPages } from "./sitemap";

// Whole-site accessibility checks (docs/ACCESSIBILITY.md): every public page listed in the sitemap,
// and the "page not found" page. Each bit's test checks its own screens and states (forms with errors,
// open menus, private pages) with `expectAccessible`. A new public page is checked as soon as it is in
// the sitemap. Every one of those pages must also load without a content security policy violation
// (docs/PRIVACY.md, "Content security policy"): an inline script or an outside host the policy
// doesn't allow is caught here, before a visitor's browser blocks it.

type Violations = { violations?: string[] };

test.describe("accessibility", () => {
  test("every public page passes the accessibility checks", async ({ page }) => {
    // Recorded from the first byte of each page: the browser reports each blocked script, style or
    // request as a `securitypolicyviolation` event.
    await page.addInitScript(() => {
      const w = window as Window & Violations;
      w.violations = [];
      document.addEventListener("securitypolicyviolation", (e) => {
        w.violations!.push(
          `${e.effectiveDirective} blocked ${e.blockedURI || "an inline script or style"}`,
        );
      });
    });
    const pages = await publicPages(page.request);
    expect(pages.length, "pages in the sitemap").toBeGreaterThan(0);
    // SunTzu RC (docs/DECISIONS.md, 2026-12-21): the sitemap grows with every event the other tests
    // add, so this walk gets 3 seconds per page rather than one fixed limit for the whole test.
    test.setTimeout(Math.max(test.info().timeout, pages.length * 3_000));
    for (const path of pages) {
      await test.step(path, async () => {
        await page.goto(path);
        // What a screen reader announces first, and what search results show.
        await expect(page.locator("html")).toHaveAttribute("lang", /\w/);
        await expect(page).toHaveTitle(/\w/);
        await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", /\w/);
        await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
        await expect(page.getByRole("main")).toHaveCount(1);
        await expectAccessible(page);
        const violations = await page.evaluate(
          () => (window as Window & Violations).violations ?? [],
        );
        expect(violations, `content security policy violations on ${path}`).toEqual([]);
      });
    }
  });

  test("every public page fits a 320px-wide screen without sideways scrolling", async ({
    page,
  }) => {
    // WCAG 1.4.10 (Reflow): the same as a 1280px screen zoomed to 400%.
    await page.setViewportSize({ width: 320, height: 640 });
    for (const path of await publicPages(page.request)) {
      await test.step(path, async () => {
        await page.goto(path);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow, `${path} scrolls sideways by ${overflow}px`).toBeLessThanOrEqual(0);
      });
    }
  });

  test("the first Tab offers to skip to the content, and it works", async ({
    page,
    browserName,
  }) => {
    // Safari on a Mac, and Playwright's WebKit there, move to links with Option+Tab: Tab alone skips them
    // unless the person turned on "Press Tab to highlight each item". Everywhere else (the release suite's
    // WebKit runs on Linux) it's Tab.
    const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
    await page.goto("/");
    await page.keyboard.press(tab);
    const skip = page.getByRole("link", { name: "Skip to content" });
    await expect(skip).toBeFocused();
    await page.keyboard.press("Enter");
    // The next Tab lands inside the main content, past the header and its menu.
    await page.keyboard.press(tab);
    await expect(page.getByRole("main").locator(":focus")).toHaveCount(1);
  });

  test("the page-not-found page is accessible too", async ({ page }) => {
    const response = await page.goto("/this-page-does-not-exist");
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expectAccessible(page);
  });
});

import { type APIRequestContext, expect, test } from "@playwright/test";
import { expectAccessible } from "./a11y.ts";

// Whole-site accessibility checks (docs/ACCESSIBILITY.md): every public page listed in the sitemap,
// and the "page not found" page. Each bit's test checks its own screens and states (forms with errors,
// open menus, private pages) with `expectAccessible`. A new public page is checked as soon as it is in
// the sitemap.

/** Paths of the public pages, read from the sitemap (Next.js: /sitemap.xml, Astro: /sitemap-index.xml). */
async function publicPages(request: APIRequestContext): Promise<string[]> {
  for (const start of ["/sitemap.xml", "/sitemap-index.xml"]) {
    const response = await request.get(start);
    if (response.ok()) return readSitemap(request, await response.text());
  }
  throw new Error(
    "No sitemap at /sitemap.xml or /sitemap-index.xml. Public pages must be listed in one.",
  );
}

async function readSitemap(request: APIRequestContext, xml: string): Promise<string[]> {
  const pages: string[] = [];
  for (const [, loc] of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
    // Sitemaps use the production address; the tests run against the local build.
    const path = new URL(loc).pathname;
    if (path.endsWith(".xml"))
      pages.push(...(await readSitemap(request, await (await request.get(path)).text())));
    else pages.push(path);
  }
  return pages;
}

test.describe("accessibility", () => {
  test("every public page passes the accessibility checks", async ({ page }) => {
    const pages = await publicPages(page.request);
    expect(pages.length, "pages in the sitemap").toBeGreaterThan(0);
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

  test("the first Tab offers to skip to the content, and it works", async ({ page }) => {
    await page.goto("/");
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "Skip to content" });
    await expect(skip).toBeFocused();
    await page.keyboard.press("Enter");
    // The next Tab lands inside the main content, past the header and its menu.
    await page.keyboard.press("Tab");
    await expect(page.getByRole("main").locator(":focus")).toHaveCount(1);
  });

  test("the page-not-found page is accessible too", async ({ page }) => {
    const response = await page.goto("/this-page-does-not-exist");
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expectAccessible(page);
  });
});

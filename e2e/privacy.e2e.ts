import { expect, test } from "./fixtures";
import { ALLOWED_HOSTS } from "./privacy";
import { publicPages } from "./sitemap";

// What a visitor's first visit gives away (docs/PRIVACY.md, "Cookies and analytics"): on every public
// page in the sitemap, no cookie is set and nothing is loaded from another domain, except the hosts
// listed with their reason in e2e/privacy.ts. That's what lets the site do without a cookie banner.

test.describe("privacy", () => {
  test("a first visit to any public page sets no cookies and loads nothing from other domains", async ({
    browser,
    baseURL,
    request,
  }) => {
    const pages = await publicPages(request);
    expect(pages.length, "pages in the sitemap").toBeGreaterThan(0);
    // SunTzu RC (docs/DECISIONS.md, 2026-12-21): the sitemap grows with every event the other tests
    // add, so this walk gets 3 seconds per page rather than one fixed limit for the whole test.
    test.setTimeout(Math.max(test.info().timeout, pages.length * 3_000));
    const own = new URL(baseURL ?? "http://localhost").host;
    for (const path of pages) {
      await test.step(path, async () => {
        // A new context for each page: a first visit, with nothing from the pages before.
        const context = await browser.newContext({ baseURL });
        const page = await context.newPage();
        const outside = new Set<string>();
        page.on("request", (request) => {
          const url = new URL(request.url());
          if (/^https?:$/.test(url.protocol) && url.host !== own) outside.add(url.host);
        });
        await page.goto(path, { waitUntil: "networkidle" });
        const unlisted = [...outside].filter((host) => !(host in ALLOWED_HOSTS));
        expect(
          unlisted,
          `${path} loads from other domains: list each host with its reason in e2e/privacy.ts, and in docs/PRIVACY.md`,
        ).toEqual([]);
        const cookies = (await context.cookies()).map((cookie) => cookie.name);
        expect(
          cookies,
          `${path} sets cookies on a first visit: they need the visitor's consent (docs/PRIVACY.md)`,
        ).toEqual([]);
        await context.close();
      });
    }
  });
});

import type { APIRequestContext } from "@playwright/test";

/**
 * Paths of the public pages, read from the sitemap (Next.js: /sitemap.xml, Astro: /sitemap-index.xml).
 * The whole-site checks (accessibility.e2e.ts, privacy.e2e.ts) visit every one: a new public page is
 * checked as soon as it is in the sitemap.
 */
export async function publicPages(request: APIRequestContext): Promise<string[]> {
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

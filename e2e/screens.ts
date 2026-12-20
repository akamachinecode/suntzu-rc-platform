// Screen sizes for a test that checks one layout. Chromium and Firefox open pages at 1280×720, and WebKit
// as an iPhone 15 (e2e/playwright.config.ts), so a test of the wide layout (the header's links, a table)
// sets it first, `await page.setViewportSize(WIDE)`, as a test of the phone layout sets a phone's.

/** Chromium's and Firefox's screen: the wide layout. */
export const WIDE = { width: 1280, height: 720 } as const;

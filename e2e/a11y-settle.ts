import type { Page } from "@playwright/test";

// This project's own animations, for the accessibility checks (docs/ACCESSIBILITY.md, "Animations").
//
// `expectAccessible(page)` (e2e/a11y.ts) waits for CSS transitions and animations before axe measures
// the page, so it judges what a person sees once the screen settles, not a frame in between. Animations
// driven by JavaScript (GSAP, Motion, Lenis, anything on requestAnimationFrame) are invisible to that
// wait: a heading fading in would fail contrast halfway. Wait for them here. This file is the project's:
// change it, never e2e/a11y.ts.
//
// Example, for elements that fade in with a `data-reveal` attribute: wait until none is mid-fade
// (each is either still hidden, below the fold, or fully shown).
//
//   await page.waitForFunction(
//     () =>
//       [...document.querySelectorAll<HTMLElement>("[data-reveal]")].every((el) => {
//         const opacity = Number(getComputedStyle(el).opacity);
//         return opacity === 0 || opacity === 1;
//       }),
//     undefined,
//     { timeout: 5000 },
//   );
//
// Don't make the checks pass by turning the animations off (`reducedMotion: "reduce"` for every test):
// people without that setting see the animated page, and it's the one to check.
//
// SunTzu RC: the home page's decals spring in with Motion (`whileInView`: opacity and scale, set inline
// on each element). While one is mid-flight it sits half-transparent over the crew heading, and axe
// measured that frame now and then. Wait until each is still hidden (below the fold) or fully shown.
// Only the decal sheet's: elsewhere, words that follow the scroll never settle while the page is still.
export async function settle(page: Page): Promise<void> {
  await page.waitForFunction(
    () =>
      Array.from(
        document.querySelectorAll<HTMLElement>('[aria-labelledby="crew-title"] [style*="opacity"]'),
      ).every((el) => {
        const opacity = Number(getComputedStyle(el).opacity);
        return opacity === 0 || opacity === 1;
      }),
    undefined,
    { timeout: 5000 },
  );
  // "Follow" and "I'm going" are disabled (half-transparent) until the visitor's own state arrives,
  // after the page has loaded, and then fade in. When it arrived after the CSS wait above, axe measured
  // a frame of that fade (4.43:1 on an event's page, 2026-12-21). Wait until they aren't busy and are
  // fully shown; if the answer never comes, after 5 seconds the page is checked as it is.
  await page
    .waitForFunction(
      () =>
        Array.from(document.querySelectorAll('[data-slot="follow-buttons"]')).every(
          (group) =>
            group.getAttribute("aria-busy") !== "true" &&
            Array.from(group.children).every((button) => getComputedStyle(button).opacity === "1"),
        ),
      undefined,
      { timeout: 5000 },
    )
    .catch(() => undefined);
}

// The pages with a map (/events, /places), for `expectAccessible(page, { include: OUTSIDE_MAPS })`.
//
// A map's pins sit where each place is, so where many are close together axe reports their target size,
// and how many depends on what the other tests running at the same time have added: the known problems
// list (e2e/a11y-baseline.json) can't hold a number that changes from run to run. The pins are checked by
// `pnpm test:a11y` instead, which accepts that finding with its reason (apps/app/e2e/a11y.spec.ts,
// ACCEPTED): WCAG 2.5.8's "essential" exception, a 44 px tap area drawn by ::before that axe doesn't
// measure, and every pin is also in the list beside the map. Here axe checks everything else on the page.
export const OUTSIDE_MAPS =
  "body *:not(:has(.maplibregl-map)):not(.maplibregl-map, .maplibregl-map *)";

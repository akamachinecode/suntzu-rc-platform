import { API } from "./env.ts";

// Hosts outside the project that a public page may load on a visitor's first visit, each with its
// reason (docs/PRIVACY.md, "Who else sees it"). e2e/privacy.e2e.ts fails on any other. Every host here
// is also in docs/PRIVACY.md; Itaca engineering reviews changes to this file (.github/CODEOWNERS).
export const ALLOWED_HOSTS: Record<string, string> = {
  // "static.cloudflareinsights.com": "Cloudflare Web Analytics: no cookies, no personal data (docs/PRIVACY.md).",
  // Not outside the project: SunTzu RC's own API, on a hostname of its own (api.suntzurc.com in
  // production, localhost:3001 in the tests). The header asks it whether the visitor is signed in
  // (components/account/account-button.tsx), and search suggestions come from it (lib/search.ts). It
  // sets no cookie on a first visit (the test checks).
  [new URL(API).host]: "SunTzu RC's own API: is the visitor signed in, search suggestions.",
  // An event's page shows where it is on a map (components/events/event-location-map.tsx): the tiles
  // come from OpenFreeMap, which sets no cookies and asks for no key.
  "tiles.openfreemap.org": "OpenFreeMap: the map tiles of an event's location. No cookies.",
  // Public forms (/contact, /try, /community, an event's feedback) prove a person sends them with
  // Cloudflare Turnstile, in production only (no site key in the tests, so it never loads here).
  "challenges.cloudflare.com": "Cloudflare Turnstile on public forms: no tracking cookies.",
};

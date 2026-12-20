import { getSessionCookie } from "better-auth/cookies";
import { type NextRequest, NextResponse } from "next/server";
import { withCsp } from "@/lib/csp";
import { env } from "@/lib/env";

/**
 * Private sections: a visitor without a session cookie goes to /sign-in. Add each new one here. An
 * entry ending in "/" covers only the pages under it: "/organise/" is a club's own pages
 * (/organise/<club>), while /organise itself is the public page about organising.
 */
const PRIVATE = ["/notes", "/me", "/crew", "/organise/"];

/** The API's origin: the browser calls it for sign-in (src/lib/auth-client.ts). */
const API_ORIGIN = new URL(process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001").origin;

/**
 * Outside hosts the pages use, each also in e2e/privacy.ts when a public page loads it on a first
 * visit, and in docs/PRIVACY.md: Cloudflare Turnstile on the public forms (its script and its
 * frame, production only), and OpenFreeMap's map tiles on an event's page.
 */
const TURNSTILE = "https://challenges.cloudflare.com";
const MAP_TILES = "https://tiles.openfreemap.org";

/**
 * Sends visitors without a session cookie to /sign-in before a private page renders. This is only
 * a fast first check: the API verifies the session on every request and is the real gate.
 * Every page also carries the content security policy (src/lib/csp.ts).
 *
 * A form sent from a page that was open when the session ended (a POST to a Server Action, whether the
 * page's JavaScript has loaded or not) goes on to its action instead: the page can't follow a redirect
 * from here, and would show an error rather than the sign-in page. The API answers the action 401, and
 * the action sends the person to sign in, in a way the page follows (bit auth.session-end).
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isPrivate = PRIVATE.some((prefix) =>
    prefix.endsWith("/")
      ? pathname.startsWith(prefix) && pathname.length > prefix.length
      : pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
  if (
    isPrivate &&
    request.method !== "POST" &&
    !getSessionCookie(request, { cookiePrefix: env.AUTH_COOKIE_PREFIX })
  ) {
    const signIn = new URL("/sign-in", request.url);
    signIn.searchParams.set("next", pathname);
    return NextResponse.redirect(signIn);
  }
  return withCsp(request, {
    connect: [API_ORIGIN, MAP_TILES, TURNSTILE],
    scripts: [TURNSTILE],
    frames: [TURNSTILE],
    // MapLibre draws the map in a worker of its own (same origin, or a blob: URL as its fallback).
    workers: ["'self'", "blob:"],
    report: "/api/csp-report",
  });
}

// Every page; not Next.js's static files, images, route handlers or files with an extension. Also not
// the clubs' widget (/embed, framed by other sites with a policy of its own) or a member's calendar
// feed (/calendar, read by calendar apps).
export const config = {
  matcher: ["/((?!_next/static|_next/image|api/|embed/|calendar/|.*\\.[^/]+$).*)"],
};

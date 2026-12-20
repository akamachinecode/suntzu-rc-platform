import { type NextRequest, NextResponse } from "next/server";
import { env } from "@/lib/env";

/**
 * The content security policy of every page (docs/PRIVACY.md, "Content security policy"): the browser
 * runs only the scripts that carry this request's nonce, which Next.js adds to its own, and loads
 * nothing from a host the policy doesn't name. Each page is therefore rendered per request (the root
 * layout calls `connection()`): a static page can't carry a fresh nonce.
 */
export type CspOptions = {
  /** Other origins the browser calls (`fetch`), for example the API's. */
  connect?: string[];
  /** Other origins scripts load from, each also allowed in e2e/privacy.ts. */
  scripts?: string[];
  /** Other origins the pages show in a frame (an embedded form, a map, a captcha's widget), each also allowed in e2e/privacy.ts. */
  frames?: string[];
  /**
   * Where workers may come from (`worker-src`), for a library that starts one (a map). Unset, workers
   * follow `script-src`, which only lets scripts with the nonce run. (SunTzu RC: docs/DECISIONS.md.)
   */
  workers?: string[];
  /** A path of this app that receives the browser's reports of what the policy blocked. (SunTzu RC.) */
  report?: string;
};

export function contentSecurityPolicy(
  nonce: string,
  { connect = [], scripts = [], frames = [], workers, report }: CspOptions = {},
): string {
  const dev = env.NODE_ENV === "development";
  return [
    "default-src 'self'",
    // 'strict-dynamic': a script with the nonce may load others; 'unsafe-eval' only for the dev server.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}${scripts.map((s) => ` ${s}`).join("")}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self'",
    `connect-src 'self'${connect.map((c) => ` ${c}`).join("")}${dev ? " ws:" : ""}`,
    `frame-src 'self'${frames.map((f) => ` ${f}`).join("")}`,
    ...(workers ? [`worker-src ${workers.join(" ")}`] : []),
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(report ? [`report-uri ${report}`, "report-to csp"] : []),
  ].join("; ");
}

/**
 * Passes the request on with the policy: Next.js reads the nonce from the request's header and puts
 * it on its scripts; the browser gets the policy in the response's header.
 */
export function withCsp(request: NextRequest, options?: CspOptions): NextResponse {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const policy = contentSecurityPolicy(nonce, options);
  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  if (options?.report) {
    // The site's public address: behind the load balancer, request.url can carry the container's.
    const site = process.env.NEXT_PUBLIC_SITE_URL || request.url;
    response.headers.set("Reporting-Endpoints", `csp="${new URL(options.report, site)}"`);
  }
  return response;
}

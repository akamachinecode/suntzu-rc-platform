import "server-only";
import { isSpanContextValid, trace } from "@opentelemetry/api";
import { createApiClient } from "@workspace/api-client";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { env } from "@/lib/env";

/**
 * API client for Server Components and Server Actions. It forwards the visitor's cookies, so the
 * API sees the signed-in user. All data comes from apps/api: this app never touches the database.
 *
 *   const api = await getApi();
 *   const { data, error } = await api.GET("/notes");
 */
export async function getApi() {
  const incoming = await headers();
  // One trace ID per page request, so the API's log lines can be matched to it. With tracing on
  // (production) it is the page's trace, which `fetch` also passes along in `traceparent`.
  const span = trace.getActiveSpan()?.spanContext();
  const requestId =
    span && isSpanContextValid(span)
      ? span.traceId
      : (incoming.get("x-request-id") ?? incoming.get("cf-ray") ?? crypto.randomUUID());
  return createApiClient({
    baseUrl: env.API_URL,
    headers: { cookie: incoming.get("cookie") ?? "", "x-request-id": requestId },
    cache: "no-store",
  });
}

/**
 * API client for public data (events, places) that is the same for every visitor: it sends no
 * cookies, so responses can be cached for a few minutes across visitors. It sends no trace ID
 * either: headers are part of the fetch cache key, and a new ID per request would defeat the cache.
 * The API still gives each of these requests its own ID in its logs.
 */
export function getPublicApi() {
  return createApiClient({ baseUrl: env.API_URL, next: { revalidate: 300 } });
}

/**
 * For a Server Action, after it calls the API: a 401 means the session ended while the page was open
 * (signed out in another tab, revoked, expired). The person signs in again and comes back to `page`
 * (bit auth.session-end). src/proxy.ts lets a form's POST reach its action without a session, because
 * the page can't follow a redirect from there.
 */
export function signInAgainOn401(response: Response, page: string): void {
  if (response.status === 401) redirect(`/sign-in?next=${page}`);
}

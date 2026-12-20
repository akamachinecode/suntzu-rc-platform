# auth.session-end — A user whose session ended is asked to sign in again

- **Trigger:** a user sends a form from a private page that was open when their session ended (signed out in another tab, the session revoked or expired).
- **Who:** signed-in users whose session ended.
- **Screen:** `/notes`, `/sign-in`
- **Path:** the form posts to its Server Action (`createNote` in `apps/app/src/app/(app)/notes/actions.ts`) → `apps/app/src/proxy.ts` lets a POST through even without a session cookie (a redirect from there would show an error: an action can't follow it) → the action calls the API, which answers 401 → `redirect()` to `/sign-in?next=<the page>` → after signing in, back on that page.
- **Data:** nothing is written: the form's data is dropped.
- **Rules:** the API checks the session on every request, so a form without a session never does anything. Every Server Action that calls the API sends a 401 to sign-in. The proxy only sends pages (GET) to sign-in; forms go on to their action.
- **Errors:** none shown: the person sees the sign-in page and comes back to the page they were on. What they typed is not kept.
- **Test:** `e2e/auth.session-end.e2e.ts`
- **Observe:** API log lines with status 401.
- **Status:** verified — 2026-12-20

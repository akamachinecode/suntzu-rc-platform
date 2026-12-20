# Privacy

What personal data SunTzu RC keeps, why, where, for how long, and who else sees it, so the owner, an auditor or a lawyer gets an answer without an investigation. Keep it true: a change that adds personal data, a cookie or an outside service updates this file in the same pull request (`docs/CHECKS.md`, C-08). The site's promises (no tracking cookies, nothing loaded from other domains on a first visit) are checked on every public page by `e2e/privacy.e2e.ts`.

The public promise is [`/privacy`](<../apps/app/src/app/(site)/privacy/page.tsx>), written in plain language for launch. This file is the technical side of the same promise: the two must say the same thing.

## Jurisdiction

Fill this in with the owner before launch. The checks below are the same under every law.

- **The project is in:** _(to confirm: Florida, United States)_
- **Its users are in:** _(to confirm: mainly Florida and the rest of the United States; anyone can open the site)_
- **Laws that apply:** _(for example the Florida Digital Bill of Rights, CCPA/CPRA for Californians, GDPR for anyone in the EU; a lawyer confirms)_
- **Privacy page:** written by the project for launch (`/privacy`, "October 29, 2026"), not reviewed by a lawyer yet (`docs/LAUNCH.md`, step 8).

## Personal data SunTzu RC keeps

All of it lives in the stage's PostgreSQL database (Amazon RDS, `us-east-2`; tables in `packages/db/src/schema/`), except where the table says otherwise.

| Data                                                                                      | Where                                           | Why                                                                                                                           | Kept for                                                                    |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Email address, name, whether the email was confirmed, role (`member` or `crew`)           | `user`                                          | To sign in, and to send the emails a member asks for                                                                          | While the account exists                                                    |
| Profile picture address, when someone signs in with Google                                | `user.image`                                    | Better Auth copies it from the Google profile; SunTzu RC doesn't show it                                                      | While the account exists                                                    |
| Google's tokens for that sign-in (access, refresh, ID)                                    | `account`                                       | "Continue with Google" (optional). There are no passwords: password sign-in is off                                            | While the account exists                                                    |
| The sign-in link's token and the 6-digit code (the code hashed)                           | `verification`                                  | To sign in without a password (spec 0006)                                                                                     | 15 minutes, or until used or replaced                                       |
| Session token, IP address (`CF-Connecting-IP`) and browser of each sign-in                | `session`                                       | To keep people signed in, and to count sign-in attempts per visitor                                                           | Until the session ends (Better Auth's default, 7 days) or sign-out          |
| Home ZIP code (optional), distance, disciplines, email settings                           | `members`                                       | "Near me" in emails without asking for a location; what the member wants to hear about                                        | While the account exists                                                    |
| The private calendar feed's secret and the one-click unsubscribe secret                   | `members.calendar_token`, `members.email_token` | Parts of private URLs: the member's calendar feed and the unsubscribe links                                                   | While the account exists                                                    |
| What a member follows, and the events they're "going" to                                  | `follows`, `rsvps`                              | Alerts, the weekly email and the private calendar. Only counts are ever public ("12 going")                                   | While the account exists                                                    |
| Which emails were sent to whom (kind, subject key, time)                                  | `notifications`                                 | So nothing is sent twice                                                                                                      | While the account exists                                                    |
| Which clubs a member runs, how they proved it, the one-time code (hashed) and wrong tries | `host_members`                                  | Organisers' pages (spec 0003)                                                                                                 | While the account exists                                                    |
| Contact and "share a build" messages: name, email, topic, message, link                   | `messages`                                      | So the crew can reply                                                                                                         | 12 months (`purge` in the `notify` job), also after the account is deleted  |
| "Try it" requests: name, email, ZIP code, discipline, message, the clubs it was sent to   | `try_requests`                                  | To put a newcomer in touch with the nearest clubs that welcome them, with their OK                                            | 12 months (`purge` in the `notify` job), also after the account is deleted  |
| Events a member sent (a link, or pasted text)                                             | `submissions`                                   | For the engine and the crew to check                                                                                          | Not set yet. The member's link to it is removed when the account is deleted |
| Who suggested a correction or a submission, and which crew member decided it              | `reviews.submitted_by`, `reviews.reviewer_id`   | Credit inside the crew console; never shown publicly                                                                          | Not set yet. Removed (set to empty) when the account is deleted             |
| "Was this information right?" after an event: yes or no, and an optional note             | `feedback`                                      | To fix the calendar. Anonymous: no account or address is kept with it                                                         | Not set yet                                                                 |
| Words of searches that found nothing or little, counted per day                           | `search_misses`                                 | To learn what people look for. Never linked to anyone                                                                         | 90 days (`purgeMisses`, in the `notify` job)                                |
| Notes (the stack's example, `/notes`)                                                     | `notes`                                         | The reference example of a private page                                                                                       | While the account exists                                                    |
| Raw pages and feeds of the organisers' websites the engine reads                          | S3 snapshots bucket (`infra/storage.tf`)        | So the engine can re-read a page that didn't change. Public pages, which can include an organiser's published contact details | Not set yet (no expiry rule on the bucket)                                  |

- **Deleting an account** (My SunTzu RC → Delete) removes the `user` row and, with it (`onDelete: "cascade"`), sessions, sign-in accounts, settings, follows, "going", notifications, club roles and notes. Messages, "try it" requests, submissions and reviews stay without the link to the account (`onDelete: "set null"`): messages and "try it" requests, with the name and email typed in them, until their 12 months end. Events and corrections given to the public calendar stay, without the member's name.
- **The public registers** (FAA, US Census): the census never keeps the point of contact or the address the FAA lists for a field (`apps/api/src/places/census/fixed-sites.ts`). Places, clubs and events keep dates, places and public links only.
- **In the browser, not with us:** "Near me" works out distances in the browser; the last few searches are kept in the browser's `localStorage` (`apps/app/src/lib/search.ts`). Neither ever reaches SunTzu RC.
- **"Can I fly here?"** sends the chosen point to the API to check the airspace; it isn't stored, and traces drop it (the Collector removes query strings).
- **Logs and traces:** no personal data (`AGENTS.md`); anything that looks like an email address or a token is replaced before a line is written (`redactPersonalData` in `packages/shared`), and the OpenTelemetry Collector removes query strings, IP addresses, email addresses and tokens from traces. Logs are kept 30 days in CloudWatch Logs; traces in `aws/spans`, 30 days once its retention is set (`docs/OPERATIONS.md`, "Traces").
- **Backups:** the database's automatic backups, 7 days (RDS). A deleted row disappears from them within 7 days.

## Cookies

- **The sign-in session**, set only when someone signs in: `better-auth.session_token` in production and `better-auth-staging.session_token` on staging (`AUTH_COOKIE_PREFIX`, set per stage by `infra/`), with the `__Secure-` prefix outside a laptop. HTTP-only, for `suntzurc.com` and its subdomains (the site and the API share it), 7 days.
- **Staging only:** Cloudflare Access's own cookie (`CF_Authorization`), for the team members listed in `staging_access` who sign in to see staging.
- Nothing else: no analytics, advertising or tracking cookies, so no cookie banner is needed.

If the owner wants visit analytics, the standard is **Cloudflare Web Analytics**: no cookies, no personal data, no banner. Turn it on in Cloudflare, then uncomment its line in `e2e/privacy.ts`. Anything that uses cookies or follows people across sites (Google Analytics, advertising pixels) needs the visitor's consent first and a decision in `docs/DECISIONS.md`.

## Staging and laptops

No personal data leaves production (`AGENTS.md`, golden rule 11). Staging has its own database: its data comes from the public sources (its own `setup` task and scheduled jobs) and from the team trying it; the stack's copy of production's content to staging isn't on the `app-platform` stack yet (`docs/DEPLOY.md`, "Reset staging's data"). The team's computers and the tests use made-up people only, at `example.test` addresses.

## Who else sees it

- **Amazon Web Services:** hosts everything SunTzu RC stores and serves, in the project's own AWS account (region `us-east-2`).
- **Amazon SES** (AWS): sends every email (sign-in links and codes, alerts, the weekly email, club reports, "try it" requests to clubs), so it sees each recipient's address and the email's content.
- **Amazon Bedrock** (AWS): when a member pastes an event's text instead of a link, Claude on Bedrock reads that text to find the event (`apps/api/src/events/engine/ai.ts`). Off until `BEDROCK_MODEL_ID` is set; without it the text goes to the crew's inbox.
- **Cloudflare:** every request passes through it: visitors' IP addresses, browsers and the pages they open. It doesn't keep the project's data. In production, **Cloudflare Turnstile** checks that a person sends the public forms (contact, share a build, try it, an event's feedback): it loads Cloudflare's script and frame on those pages (`challenges.cloudflare.com`) and sees the visitor's browser.
- **OpenFreeMap:** the map tiles on the events maps and an event's page (`tiles.openfreemap.org`, free, no key). The visitor's browser asks it for the tiles, so it sees their IP address and the area on screen.
- **Google** (optional): "Continue with Google" sends the person to Google to sign in; Google tells SunTzu RC their name, email and profile picture address.
- **Grafana Cloud:** the owner's dashboards read CloudWatch (metrics, alarms, the project's logs and traces) through a read-only role while a dashboard is open, and store nothing (`docs/OPERATIONS.md`, "Grafana"). Logs and traces carry no personal data (above).
- **The clubs:** a "try it" request goes to the organisers of the nearest clubs that welcome newcomers, only with the person's OK.
- **GitHub:** the code and its history. Never production data.
- **The AI provider of the team's coding agents:** whatever an agent reads while working on the code. Never production data; `.env` files only when a person allows it (`AGENTS.md`, "Limits").

Add every new outside service here (email, payments, maps, AI features, analytics): what it receives, where it keeps it, and where its terms are.

## Content security policy

The browser only runs what the pages say it may: a content security policy on every page. That way, an injected script (from a comment field or a compromised dependency) can't run, and a page can't send anything to a host nobody allowed. It's enforced, not only reported (create-itaca 0.14.0).

- **How:** `apps/app/src/proxy.ts` sets the policy on every page with a fresh nonce (`apps/app/src/lib/csp.ts`), and Next.js puts the nonce on its own scripts. Every page is therefore rendered per request (the root layout calls `connection()`). The clubs' widget (`/embed`, framed by the clubs' own sites) and a member's calendar feed (`/calendar`) aren't pages and keep their own headers.
- **What it allows beyond the site itself:** calls to the API (`api.suntzurc.com`), to OpenFreeMap's tiles and to Turnstile; Turnstile's script and its frame; MapLibre's map worker (the site's own, or a `blob:` URL as its fallback). Nothing else, and no other site may frame SunTzu RC's pages.
- **Reports:** a browser that blocks something reports it to `/api/csp-report`, which logs the directive, the blocked origin and the page's path only (`msg = "csp-violation"`, `level: "warn"`).
- **An outside host** a page needs goes in `withCsp(request, { … })` in `apps/app/src/proxy.ts`, by what the pages do with it: `scripts` (they load its scripts), `connect` (they call it), `frames` (they show its page in a frame) or `workers`; and, when a public page loads it on a first visit, in `e2e/privacy.ts` with its reason. What the policy blocks shows in the browser's console.
- **`pnpm test:e2e`** visits every page in the sitemap (`e2e/accessibility.e2e.ts`) and fails on any policy violation, so a missing host or an inline script is caught before visitors' browsers block it. Turnstile only loads where its site key is set (the deployed stages), so its part of the policy is proved on staging.

## People's rights

People can ask what SunTzu RC has about them, to correct it, or to delete it: through the contact page, as `/privacy` says. Most of it they can do themselves in My SunTzu RC (settings, follows, deleting the account). For anything else, the crew answers from this file: where each piece of data lives, and how to export or delete it. Rows deleted from the database disappear from its backups when those expire.

## Open questions for the owner

- **How long to keep** submissions, the crew's review history, event feedback notes and the engine's snapshots (all "not set yet" above).
- **Google's profile picture:** `/privacy` says Google gives SunTzu RC "your name and email, nothing else", but Better Auth also stores the picture's address. Either say so on `/privacy`, or stop storing it (a change to `apps/api/src/auth/auth.ts`, on the "stop and ask" list).
- **Jurisdiction** above, and a lawyer's read of `/privacy` before launch.

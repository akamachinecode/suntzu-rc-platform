# System

What runs where, and how the pieces connect. Keep it current: a change to a piece, an integration or an environment updates this file in the same pull request.

To see it: `pnpm docs:architecture`, then open `docs/architecture/index.html`, an interactive diagram made from the project's files, with both stages and the sizes Terraform sets. What the project adds beyond the stack goes in `docs/architecture/views.json` (`docs/architecture/README.md`).

## Pieces

| Piece         | What                                                                                                                           | Code                                       | URL                                                                  |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------ | -------------------------------------------------------------------- |
| Site and app  | Next.js 16: the public pages (home, guides, events, places, community) and the signed-in screens; data only through the API    | `apps/app/`                                | https://www.suntzurc.com                                             |
| API           | NestJS: sign-in (Better Auth), the public events API and calendar feeds, search across the site, business rules, data          | `apps/api/`                                | https://api.suntzurc.com                                             |
| Events engine | Reads sources (ICS, schema.org JSON-LD, WordPress events API, Wild Apricot RSS, schedule tables) into sightings; `pnpm engine` | `apps/api/src/events/engine/`              | runs from the command line                                           |
| Places census | Loads the FAA registers (recognised areas, fixed sites, airports, airspace) and Census ZIP codes; `pnpm census`                | `apps/api/src/places/census/`              | runs from the command line                                           |
| Database      | PostgreSQL (Amazon RDS): users, events, places, hosts, sources and the evidence behind them; the search index (triggers)       | `packages/db/`                             | private network only                                                 |
| Contracts     | Zod schemas shared by API and app; typed client generated from `openapi.json`                                                  | `packages/shared/`, `packages/api-client/` | —                                                                    |
| Theme and UI  | shadcn/ui components and SunTzu RC's brand tokens                                                                              | `packages/ui/`                             | —                                                                    |
| Docs portal   | Every document of the repository as one website with search (Fumadocs, static), generated from `docs/` on each build           | `apps/docs/`                               | [GitHub Pages](https://akamachinecode.github.io/suntzu-rc-platform/) |

SunTzu RC is an `app-platform` project (`create-itaca@0.5.1`): there is no separate Astro site, because its public pages are the product. `apps/app` has two areas: the public pages in `src/app/(site)/` and the members' private area in `src/app/(app)/` (`/me`, `/crew`, `/organise/<club>`), never indexed and listed in `src/proxy.ts`. Both share the same header and footer (see `DECISIONS.md`, 2026-10-21 and 2026-11-18).

```text
Visitor ──► Cloudflare ──┬─► www: AWS (Next.js, apps/app) ──┐  x-request-id
                         └─► api: AWS (NestJS on Fargate) ◄─┘──► PostgreSQL (RDS)
Visitor's browser ──► api/search (as they type) and api/search/misses (searches that found nothing)
Calendar apps ──► www/events/calendar.ics ──► api/events/calendar.ics
Engine (schedule, 4×/day) ──► organisers' sites (robots.txt, 2 s per site) ──► PostgreSQL, S3
Notify (schedule, hourly) ──► SES ──► members and organisers; deletes old messages and search counts
Census (schedule, monthly) ──► FAA and Census public data ──► PostgreSQL
Census (command) ──► FAA open data (ArcGIS) + Census Bureau Gazetteer ──► PostgreSQL
```

Every API request gets a trace ID (`x-request-id`, or Cloudflare's `cf-ray`), returned in the response and written in one JSON log line together with the bit it belongs to (`@Bit()` on the route). To follow a bit end to end, search the logs for its name or for one request's ID. Public pages read through `getPublicApi()`, which sends no trace ID so that its responses stay cacheable; the API still logs each of those requests with its own ID.

## Integrations

| Service              | What for                                                                                                                           | Where it's configured                  |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| Cloudflare           | DNS, TLS, WAF and DDoS protection in front of everything                                                                           | [`CLOUDFLARE.md`](./CLOUDFLARE.md)     |
| AWS                  | Hosting (Terraform, region `us-east-2`): Fargate (site, API and scheduled jobs), RDS, S3 (engine snapshots), EventBridge Scheduler | [`DEPLOY.md`](./DEPLOY.md), `infra/`   |
| Amazon SES           | Sign-in links, change alerts, weekly digest, club reports, try-it requests (`MAIL_TRANSPORT=ses`)                                  | `apps/api/src/mail/`, `docs/LAUNCH.md` |
| Amazon Bedrock       | Claude reads pasted flyers (`BEDROCK_MODEL_ID`), with quotes checked                                                               | `apps/api/src/events/engine/ai.ts`     |
| Google (optional)    | "Continue with Google" (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`)                                                                | `apps/api/src/auth/auth.ts`            |
| Cloudflare Turnstile | Proves a person sent a public form (`TURNSTILE_SECRET_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`)                                      | `apps/api/src/common/turnstile.ts`     |
| FAA and US Census    | Public registers for places, airports, airspace and ZIP codes (`pnpm census`)                                                      | `apps/api/src/places/census/`          |
| GitHub               | Code, pull requests, CI, and the docs portal on GitHub Pages                                                                       | [`GITHUB.md`](./GITHUB.md)             |
| OpenFreeMap          | Base map tiles for the events maps (free, no key)                                                                                  | `apps/app/src/components/events/`      |
| Organisers' websites | What the engine reads (each one is a row in `sources`)                                                                             | `pnpm db:seed`, `sources` table        |
| FAA open data        | Recognised areas, fixed sites, airports, airspace (public, no key)                                                                 | `apps/api/src/places/census/`          |
| US Census Bureau     | ZIP code centres (Gazetteer ZCTA file, public, no key)                                                                             | `apps/api/src/places/census/`          |

Add a row for every external service the project uses (email, payments, analytics, APIs), with the environment variable names it needs and how it's tried locally and on staging: its sandbox, its stand-in, or why it can't be (`AGENTS.md`, golden rule 12).

How each one is tried today:

- **Amazon SES:** locally, emails are printed in the API's console (`MAIL_TRANSPORT=log`); the end-to-end tests read them from files (`MAIL_TRANSPORT=file`). Staging sends through SES, which delivers only to verified addresses while the account is in SES's sandbox.
- **Amazon Bedrock:** off unless `BEDROCK_MODEL_ID` is set; without it, pasted text goes to the crew's inbox.
- **Google and Turnstile:** off locally unless their keys are set; Turnstile is checked in the deployed stages.
- **The public registers and organisers' websites:** the tests never call the internet; the engine and the census are proved by their unit tests on saved pages.

<!-- TODO(upgrade): confirm the SES line once each stage sends from its own notifications subdomain (0.16.0). -->

## Environments

| Environment | URL                                                                                                       | Deployed from                                                                     |
| ----------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Local       | http://localhost:3000 and :3001 (`README.md`), docs portal :3002                                          | `pnpm dev`                                                                        |
| Staging     | https://www-staging.suntzurc.com (API https://api-staging.suntzurc.com), private behind Cloudflare Access | `main`, plus the pull requests labelled `staging`, see [`DEPLOY.md`](./DEPLOY.md) |
| Production  | https://www.suntzurc.com (not deployed yet)                                                               | `main`, when a person publishes it, see [`DEPLOY.md`](./DEPLOY.md)                |

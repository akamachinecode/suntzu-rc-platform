# AGENTS.md — `apps/api`

The backend of SunTzu RC (https://api.suntzurc.com): sign-in, business rules and data for the web app and, later, the mobile app. Read the root [`AGENTS.md`](../../AGENTS.md) first.

NestJS 12 (Express), Better Auth, Drizzle ORM (`@workspace/db`), Zod (`@workspace/shared`), TypeScript strict, ES modules. Local: `pnpm dev:api` from the root → http://localhost:3001, interactive docs at http://localhost:3001/docs.

### Structure

```text
src/
  otel.ts            OpenTelemetry tracing, loaded before everything else (node --import)
  main.ts            starts the server (port $PORT, default 3001)
  app.ts             app setup: CORS, security headers, Better Auth routes (/auth/*), body parser, OpenAPI document
  app.module.ts      registers every module
  env.ts             validated environment variables — add new ones here AND in .env.example
  auth/              Better Auth setup and the global guard (deny by default, @Public(), @CurrentUser())
  db/db.module.ts    the Drizzle client (@InjectDb())
  common/zod.ts      ZodPipe (validate input) and openApi() (document it)
  common/trace.ts    trace ID per request (x-request-id), one log line per request, @Bit(), errors into traces
  common/logger.ts   JSON log lines with the trace ID (production)
  health/            GET /health for the load balancer
  notes/             reference business module: copy it for each domain
  migrate.ts         applies database migrations (runs before every start in production)
  seed.ts            loads the events engine's starting data (`pnpm db:seed`, local only)
  engine.ts          runs the events engine once (`pnpm engine [source…]`)
  events/engine/     the engine: polite fetcher, readers (ICS, JSON-LD, The Events Calendar, Wild Apricot, schedule tables), run; tests and fixtures next to the code
  census.ts          loads the public registers into places and hosts (`pnpm census [dataset…]`)
  places/census/     the census: FAA and Census Bureau readers, matching, loading; tests next to the code
  openapi.ts         writes openapi.json during `pnpm build`
openapi.json         the API contract (generated, committed)
```

### Rules

- **One module per business domain** (`properties/`, `payments/`…): a controller (HTTP only: routes, input, user), a service (the rules and the queries), a module. Register it in `app.module.ts`.
- **Deny by default.** Every route requires a signed-in user unless it has `@Public()`. Get the user with `@CurrentUser()`. Never accept a user or owner ID from the request body as proof of who is calling.
- **Scope every query to the caller** (e.g. `where owner_id = user.id`), and answer 404 — not 403 — for records that belong to someone else, as `notes.service.ts` does.
- **Validate every input** with a schema from `@workspace/shared` and `new ZodPipe(schema)`; document bodies and responses with `@ApiBody` / `@ApiOkResponse` and `openApi(schema)`, so the generated client stays exact.
- **Every route names its bit** with `@Bit("area.action")`, matching `docs/bits/<area>.<action>.md`. Logs carry the bit and the request's trace ID (`x-request-id`), so a bit can be followed end to end. `pnpm check:bits` checks every route: a route nobody triggers as a bit (the health check) says why above it, `// bit: none — <reason>`.
- **Database changes** only through `packages/db`: edit `src/schema/`, run `pnpm db:generate`, commit the new SQL migration. Never edit a migration that has been merged.
- Imports between files use the `.js` extension (`import { x } from "./x.js"`): this is an ES module project compiled by `tsc`.
- **Logs and errors:** log with Nest's `Logger` (`new Logger("Notes")`), never `console.log`; in production each line is JSON with the request's `trace_id`. Don't log personal data (emails, names, tokens). Expected failures throw an `HttpException` (`NotFoundException`, `BadRequestException`…): they are answered, not logged. Anything else is a bug: Nest answers 500, logs it with `level: "error"` and records it in the trace, and the error alarm counts it (docs/OPERATIONS.md, "Monitoring"). Never catch an error only to hide it.
- **Tracing is automatic** for HTTP, NestJS, database queries and outgoing `fetch` calls (`src/otel.ts`). Database queries are traced with placeholders (`$1`), never with values; don't add values or personal data to spans.
- **Better Auth:** configuration in `src/auth/auth.ts`, endpoints under `/auth/*` (https://www.better-auth.com/docs). Plugins such as email OTP, two-factor, admin or organizations are added there — changes to auth are on the "stop and ask" list.

### Standard choices

| Need                        | Itaca standard                                                                                                                      |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Database                    | PostgreSQL (Amazon RDS) + Drizzle ORM, in `packages/db`                                                                             |
| Authentication              | Better Auth (`src/auth`)                                                                                                            |
| Validation and API contract | Zod schemas in `packages/shared` + OpenAPI (`openapi.json`)                                                                         |
| Email                       | Amazon SES, from `env.EMAIL_SENDER` only: the stage's `notifications.` subdomain, never the bare domain (`docs/DEPLOY.md`, "Email") |
| File uploads                | Amazon S3 with presigned URLs                                                                                                       |
| Background jobs, schedules  | Amazon SQS + EventBridge Scheduler (`infra/jobs.tf`; ask Itaca engineering first)                                                   |
| Tests                       | Vitest (unit) + Playwright (end-to-end)                                                                                             |

// Prepares the database (packages/db, `prepareDatabase`): the pending migrations, then the app's own
// role. In AWS it runs in each task's `migrate` container, before the API's (infra/main.tf), with the
// owner's credentials, which only that container gets. Locally it runs before `pnpm dev:api` and
// `pnpm --filter @workspace/api start`, and on demand with `pnpm db:migrate`.
import { prepareDatabase } from "@workspace/db";
import { z } from "zod";

// Only what this step needs: it runs where the API's other settings aren't given.
const env = z
  .object({
    // The app's own role (app_runtime): the one the API connects as.
    DATABASE_URL: z.url(),
    // The database's owner, which applies migrations and manages app_runtime. When unset, DATABASE_URL
    // does both (one role, as in projects from before 0.13.0).
    DATABASE_ADMIN_URL: z.url().optional(),
  })
  .parse(process.env);

try {
  await prepareDatabase(env.DATABASE_ADMIN_URL ?? env.DATABASE_URL, env.DATABASE_URL);
} catch (error) {
  // Only the error's kind, Postgres code and constraint: its message and detail can quote a row's
  // values ("Key (email)=(…) already exists"), and personal data stays out of logs (golden rule 11).
  // `pnpm db:migrate` on a copy shows the rest.
  const outer = (error ?? {}) as { name?: unknown; code?: unknown; cause?: unknown };
  const inner = (outer.cause ?? outer) as { name?: unknown; code?: unknown; constraint?: unknown };
  const text = (value: unknown) =>
    typeof value === "string" && /^[\w.-]{1,64}$/.test(value) ? value : undefined;
  const parts = [
    text(inner.name) ?? text(outer.name) ?? "Error",
    text(inner.code) ?? text(outer.code),
    text(inner.constraint),
  ];
  console.error(`Migration failed: ${parts.filter(Boolean).join(", ")}`);
  process.exit(1);
}
console.log("Database ready: migrations applied, app role set");

import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import * as schema from "./schema/index.js";

export { schema };
export * from "drizzle-orm";

/** Creates the connection pool and the typed Drizzle client. One per process. */
export function createDb(url: string) {
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  // An idle connection closed by the server (database restart, failover, maintenance) is replaced
  // on the next query. Without this listener the error would stop the whole process.
  pool.on("error", (error) => {
    console.error(
      JSON.stringify({
        level: "error",
        message: `Idle database connection lost: ${error.message}`,
      }),
    );
  });
  return { db: drizzle(pool, { schema }), pool };
}

export type Database = ReturnType<typeof createDb>["db"];

/** Any fixed number: the advisory lock that lets one task at a time prepare the database. */
const PREPARE_LOCK = 727_001;

/**
 * Prepares the database for this version, connected as its owner (`adminUrl`):
 * 1. the pending SQL migrations from packages/db/migrations;
 * 2. the app's own role, named and with the password in `appUrl` (`app_runtime`): created if missing,
 *    and allowed to read and write rows, nothing else, on today's tables and on every future one.
 * Several tasks start together on a deploy or a scale-out: an advisory lock makes them take turns,
 * and every step can run again with no effect. When both URLs name the same user (one role, an old
 * local .env), only the migrations run.
 */
export async function prepareDatabase(adminUrl: string, appUrl: string): Promise<void> {
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query("select pg_advisory_lock($1)", [PREPARE_LOCK]);
    await migrate(drizzle(client), {
      migrationsFolder: fileURLToPath(new URL("../migrations", import.meta.url)),
    });
    const role = decodeURIComponent(new URL(appUrl).username);
    if (role && role !== decodeURIComponent(new URL(adminUrl).username)) {
      const name = client.escapeIdentifier(role);
      const password = client.escapeLiteral(decodeURIComponent(new URL(appUrl).password));
      const { rows } = await client.query<{ db: string }>("select current_database() as db");
      for (const statement of [
        `do $$ begin if not exists (select from pg_roles where rolname = ${client.escapeLiteral(role)}) then create role ${name} login; end if; end $$`,
        `alter role ${name} with login password ${password}`,
        `grant connect on database ${client.escapeIdentifier(rows[0].db)} to ${name}`,
        `grant usage on schema public to ${name}`,
        `grant select, insert, update, delete on all tables in schema public to ${name}`,
        `grant usage, select on all sequences in schema public to ${name}`,
        `alter default privileges in schema public grant select, insert, update, delete on tables to ${name}`,
        `alter default privileges in schema public grant usage, select on sequences to ${name}`,
      ]) {
        await client.query(statement);
      }
    }
  } finally {
    await client.query("select pg_advisory_unlock($1)", [PREPARE_LOCK]).catch(() => undefined);
    await client.end();
  }
}

/** The migrations only, with one URL (no separate app role). Kept for scripts that call it. */
export function runMigrations(url: string): Promise<void> {
  return prepareDatabase(url, url);
}

import { expect, test } from "./fixtures";
// The built package (`pnpm test:e2e` builds it first): the same code each task's `migrate` container runs.
import { createDb, prepareDatabase } from "../packages/db/dist/index.js";

// How the database is prepared for every version (spec 0007): the migrations and the app's own role,
// app_runtime, which reads and writes rows and nothing else. Not a bit: nobody triggers it.
const port = process.env.DB_PORT ?? 5432;
const ADMIN =
  process.env.DATABASE_ADMIN_URL ?? `postgres://postgres:postgres@localhost:${port}/app`;
const APP = process.env.DATABASE_URL ?? `postgres://app_runtime:app_runtime@localhost:${port}/app`;

test.describe("database", () => {
  test("two tasks preparing the database at once take turns, and both succeed", async () => {
    await Promise.all([prepareDatabase(ADMIN, APP), prepareDatabase(ADMIN, APP)]);
  });

  test("the app's role reads and writes rows, and can't change the schema or create roles", async () => {
    const { pool } = createDb(APP);
    try {
      // Privileges are checked when a statement is planned, so `where false` proves the right to write.
      // On Better Auth's `verification` table, which every project keeps (sign-in needs it), unlike the
      // example's `notes`, which goes when the example does.
      for (const sql of [
        "select count(*) from verification",
        "insert into verification select * from verification where false",
        "update verification set value = value where false",
        "delete from verification where false",
      ]) {
        await pool.query(sql);
      }
      for (const sql of [
        "create table intruder (id int)",
        "alter table verification add column intruder int",
        "drop table verification",
        "truncate verification",
        "create role intruder",
      ]) {
        await expect(pool.query(sql), sql).rejects.toThrow(/permission denied|must be owner/);
      }
    } finally {
      await pool.end();
    }
  });
});

// The order of the database migrations a pull request brings (a step of "Checks" on stacks with a
// database; docs/DEPLOY.md). Drizzle only applies migrations newer than the last one a database applied,
// so one written before main's newest is skipped without a word, and one that was edited is never applied
// again.
//
//   node .github/pipeline/migrations.ts check --base <commit> [--head <commit>]
//
// Reads:  git, in the current folder: every migration journal (`<folder>/meta/_journal.json`, which
//         `drizzle-kit generate` writes) and the SQL files of its folder, at both commits. --base is the
//         commit the pull request is compared with; --head is HEAD when it isn't given. The checkout must
//         have both (`fetch-depth: 0`). No token.
// Exit:   0 when the order is right, or the project has no migrations.
//         2 with one `::error file=<file>::<reason>` per problem:
//           - a migration the change adds is older than the base's newest one;
//           - the change edits, deletes or reorders a migration the base already has.
//         1 on an error (git, a commit this checkout doesn't have).
import path from "node:path";
import { Refusal, command, commitOf, git, parseArgs, type Problem } from "./lib.ts";

/** One line of a journal: `when` is the date Drizzle compares, `tag` the SQL file's name. */
export type Entry = { idx: number; when: number; tag: string };

/** A migrations folder at one commit: its journal, and git's id of each SQL file by tag. */
export type Journal = { path: string; entries: Entry[]; sql: Record<string, string> };

const JOURNAL = /(^|\/)meta\/_journal\.json$/;

/** `packages/db/migrations/meta/_journal.json` → `packages/db/migrations`. */
const folderOf = (journal: string): string => path.posix.dirname(path.posix.dirname(journal));
const sqlFile = (journal: string, tag: string): string =>
  path.posix.join(folderOf(journal), `${tag}.sql`);

/** What is wrong with the migrations of `head`, compared with `base`. Nothing when the order is right. */
export function checkMigrations(base: Journal[], head: Journal[]): Problem[] {
  const problems: Problem[] = [];
  for (const before of base) {
    if (!before.entries.length) continue;
    const after = head.find((journal) => journal.path === before.path);
    if (!after) {
      problems.push({
        file: before.path,
        reason:
          "This change deletes the migration journal, and main has migrations in it. Put it back as it is on main.",
      });
      continue;
    }
    for (const entry of before.entries) {
      const now = after.entries.find((candidate) => candidate.tag === entry.tag);
      const file = sqlFile(before.path, entry.tag);
      if (!now) {
        problems.push({
          file: before.path,
          reason: `This change removes the migration \`${entry.tag}\` from the journal, and main already has it. A migration that may have been applied is never removed: put it back, and write a new migration to undo what it did.`,
        });
      } else if (now.when !== entry.when || now.idx !== entry.idx) {
        problems.push({
          file: before.path,
          reason: `This change edits the journal entry of \`${entry.tag}\` (its date or its place), which main already has. Put the entry back as it is on main.`,
        });
      } else if (after.sql[entry.tag] !== before.sql[entry.tag]) {
        problems.push({
          file,
          reason: after.sql[entry.tag]
            ? "main already has this migration, and this change edits it. Databases that applied it won't apply it again: put the file back as it is on main and write a new migration with the change."
            : "main already has this migration, and this change deletes it. Put the file back, and write a new migration to undo what it did.",
        });
      }
    }

    const newest = before.entries.reduce((a, b) => (b.when > a.when ? b : a));
    for (const entry of after.entries) {
      if (before.entries.some((known) => known.tag === entry.tag) || entry.when > newest.when)
        continue;
      problems.push({
        file: sqlFile(after.path, entry.tag),
        reason: `This migration is older than \`${newest.tag}\`, the newest one on main. Drizzle only applies migrations newer than the last one a database applied, so every database that has \`${newest.tag}\` would skip this one without saying so. Write it again on top of main: delete it and its snapshot, take its entry out of \`${after.path}\`, bring main into the branch and generate it again (\`pnpm db:generate\`).`,
      });
    }
  }
  return problems;
}

/** A journal's entries, or what is wrong with the file. */
export function parseJournal(text: string): Entry[] | string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return `it isn't valid JSON (${(error as Error).message})`;
  }
  const entries = (parsed as { entries?: unknown } | null)?.entries;
  const valid =
    Array.isArray(entries) &&
    entries.every(
      (entry: Partial<Entry> | null) =>
        typeof entry?.tag === "string" && Number.isFinite(entry.when) && Number.isFinite(entry.idx),
    );
  return valid
    ? (entries as Entry[]).map(({ idx, when, tag }) => ({ idx, when, tag }))
    : 'it has no "entries" list with an idx, a when and a tag in each';
}

/** The migration folders of a commit. A journal that can't be read is a problem at `head` and is left out at the base. */
function journalsAt(commit: string, problems: Problem[] | null): Journal[] {
  const files = new Map<string, string>();
  for (const line of git(["ls-tree", "-r", "-z", commit]).split("\0")) {
    const [meta, file] = line.split("\t");
    if (file && !file.split("/").includes("node_modules")) files.set(file, meta.split(" ")[2]);
  }
  const journals: Journal[] = [];
  for (const file of files.keys()) {
    if (!JOURNAL.test(file)) continue;
    const entries = parseJournal(git(["cat-file", "blob", files.get(file) as string]));
    if (typeof entries === "string") {
      problems?.push({ file, reason: `This migration journal can't be read: ${entries}.` });
      continue;
    }
    const sql: Record<string, string> = {};
    for (const entry of entries) {
      const id = files.get(sqlFile(file, entry.tag));
      if (id) sql[entry.tag] = id;
    }
    journals.push({ path: file, entries, sql });
  }
  return journals;
}

function checkCommand(argv: string[]): void {
  const { options } = parseArgs(argv, { options: ["base", "head"] });
  if (!options.base)
    throw new Error(
      "Usage: node .github/pipeline/migrations.ts check --base <commit> [--head <commit>]",
    );
  const commit = (name: string) => {
    const found = commitOf(name);
    if (!found)
      throw new Error(
        `This checkout doesn't have the commit ${name}. The job needs the whole history (fetch-depth: 0).`,
      );
    return found;
  };
  const base = commit(options.base);
  const head = commit(options.head ?? "HEAD");
  const problems: Problem[] = [];
  const after = journalsAt(head, problems);
  problems.push(...checkMigrations(journalsAt(base, null), after));
  if (problems.length) throw new Refusal(problems);
  const count = after.reduce((sum, journal) => sum + journal.entries.length, 0);
  console.log(
    after.length
      ? `Migrations: ${count} in ${after.map((journal) => folderOf(journal.path)).join(", ")}. The order is right.`
      : "No migrations in this project.",
  );
}

if (import.meta.main) {
  command(() => {
    const [action, ...rest] = process.argv.slice(2);
    if (action !== "check")
      throw new Error(
        "Usage: node .github/pipeline/migrations.ts check --base <commit> [--head <commit>]",
      );
    checkCommand(rest);
  });
}

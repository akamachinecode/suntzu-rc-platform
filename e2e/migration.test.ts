// Checks the `migration` block of itaca.json (part of `pnpm test`). A project that came onto the stack
// from another codebase, rather than being created with it, records that in itaca.json:
//
//   "migration": {
//     "from": "PHP 8 site on one EC2 server",       what it was
//     "phase": 2,                                   0 not started · 1 shell · 2 migrating · 3 parity
//                                                   · 4 on the standard · 5 live
//     "spec": "docs/specs/0001-migration.md",       the migration's spec (or its number, "0001")
//     "differences": ["legacy/: the PHP code, until the cutover", …]
//   }
//
// Every folder at the top of the project, and every app and package, that a new project of this stack
// doesn't have must be named in one of the differences (`legacy/`, `apps/investors`), with why it's
// there and until when. A project created with the stack has no block, and this test has nothing to do.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";

const root = path.resolve(import.meta.dirname, "..");

/** What a new project of each stack has: its top folders, apps and packages. */
const SHAPE: Record<string, { top: string[]; apps?: string[]; packages?: string[] }> = {
  "web-static": { top: ["docs", "e2e", "infra", "public", "src"] },
  "web-app": { top: ["docs", "drizzle", "e2e", "infra", "public", "src"] },
  "web-suite": {
    top: ["apps", "docs", "e2e", "infra", "packages"],
    apps: ["app", "web"],
    packages: ["ui"],
  },
  platform: {
    top: ["apps", "docs", "e2e", "infra", "packages"],
    apps: ["api", "app", "web"],
    packages: ["api-client", "db", "shared", "ui"],
  },
  "app-platform": {
    top: ["apps", "docs", "e2e", "infra", "packages"],
    apps: ["api", "app"],
    packages: ["api-client", "db", "shared", "ui"],
  },
};

type Migration = { from?: unknown; phase?: unknown; spec?: unknown; differences?: unknown };
const manifest = JSON.parse(readFileSync(path.join(root, "itaca.json"), "utf8")) as {
  stack: string;
  migration?: Migration;
};
const migration = manifest.migration;

/** The project's files, as git sees them (tracked, or new and not ignored). */
function files(): string[] {
  try {
    return execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
      cwd: root,
      encoding: "utf8",
    })
      .split("\n")
      .filter(Boolean);
  } catch {
    // Not a git repository: the folders on disk, without what's built or installed.
    const SKIP = new Set([
      "node_modules",
      "dist",
      ".next",
      ".astro",
      ".turbo",
      "coverage",
      "test-results",
      "playwright-report",
    ]);
    const walk = (dir: string, depth: number): string[] =>
      readdirSync(path.join(root, dir)).flatMap((name) => {
        if (SKIP.has(name)) return [];
        const rel = dir ? `${dir}/${name}` : name;
        return statSync(path.join(root, rel)).isDirectory()
          ? depth
            ? walk(rel, depth - 1)
            : [`${rel}/x`]
          : [rel];
      });
    return walk("", 2);
  }
}

/** Folders, apps and packages a new project of this stack wouldn't have. */
function extras(): string[] {
  const shape = SHAPE[manifest.stack] ?? { top: [] };
  const found = new Set<string>();
  for (const file of files()) {
    const parts = file.split("/");
    if (parts.length < 2 || parts[0].startsWith(".")) continue;
    if (!shape.top.includes(parts[0])) found.add(`${parts[0]}/`);
    else if (parts[0] === "apps" && parts.length > 2 && !shape.apps?.includes(parts[1]))
      found.add(`apps/${parts[1]}`);
    else if (parts[0] === "packages" && parts.length > 2 && !shape.packages?.includes(parts[1]))
      found.add(`packages/${parts[1]}`);
  }
  return [...found].sort();
}

test("itaca.json's migration block is complete, when there is one", () => {
  if (!migration) return; // created with the stack: nothing to check
  const problems: string[] = [];
  if (typeof migration.from !== "string" || !migration.from.trim())
    problems.push(
      `"from": what the project was built with before (for example "Next.js 15 on Vercel, main@abc1234").`,
    );
  if (
    !Number.isInteger(migration.phase) ||
    (migration.phase as number) < 0 ||
    (migration.phase as number) > 5
  ) {
    problems.push(
      `"phase": a number from 0 to 5 (0 not started, 1 shell, 2 migrating, 3 parity, 4 on the standard, 5 live).`,
    );
  }
  if (typeof migration.spec !== "string" || !migration.spec.trim()) {
    problems.push(
      `"spec": the migration's spec, "docs/specs/0001-migration.md" or its number, "0001".`,
    );
  } else if (/^\d{4}$/.test(migration.spec)) {
    const specs = existsSync(path.join(root, "docs/specs"))
      ? readdirSync(path.join(root, "docs/specs"))
      : [];
    if (!specs.some((name) => name.startsWith(`${migration.spec}-`) && name.endsWith(".md")))
      problems.push(`"spec": no docs/specs/${migration.spec}-*.md.`);
  } else if (!existsSync(path.join(root, migration.spec))) {
    problems.push(`"spec": ${migration.spec} doesn't exist.`);
  }
  const differences = migration.differences;
  if (!Array.isArray(differences) || differences.some((d) => typeof d !== "string" || !d.trim())) {
    problems.push(
      `"differences": a list of sentences, each naming what differs from a new project and why ("legacy/: the old code, until the cutover").`,
    );
  } else {
    const text = differences.join("\n");
    for (const extra of extras()) {
      const name = extra.replace(/\/$/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (!new RegExp(`(^|[^\\w/.-])${name}(?![\\w-])`, "m").test(text)) {
        problems.push(
          `"differences" doesn't name ${extra}, which a new ${manifest.stack} project doesn't have: say what it is and until when.`,
        );
      }
    }
  }
  expect(
    problems,
    'itaca.json, migration block (docs/UPGRADING.md in create-itaca; AGENTS.md, "Staying on the standard")',
  ).toEqual([]);
});

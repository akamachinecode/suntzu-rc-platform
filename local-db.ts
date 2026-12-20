// The local database (Docker Compose), one per checkout: `pnpm db:up` starts it, `pnpm db:down` stops it.
// Compose names a project after its folder, so two checkouts in folders with the same name (worktrees of
// one repository) would share one database. This names it after the checkout's full path instead. Its
// port is DB_PORT (5432 when unset): with several checkouts running at once, give each its own in .env
// (AGENTS.md, "Several checkouts at once").
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const root = import.meta.dirname;
const file = ["compose.local.yaml", "compose.yaml"].find((name) =>
  existsSync(path.join(root, name)),
);
const action = process.argv[2];
if (!file || !["up", "down", "name"].includes(action ?? "")) {
  console.error(
    "Usage: node local-db.ts <up|down|name>, next to the compose file of the local database.",
  );
  process.exit(2);
}
const { name = path.basename(root) } = JSON.parse(
  readFileSync(path.join(root, "package.json"), "utf8"),
) as { name?: string };
const project = `${name
  .replace(/[^a-z0-9]+/gi, "-")
  .replace(/^-|-$/g, "")
  .toLowerCase()}-${createHash("sha256").update(root).digest("hex").slice(0, 8)}`;
if (action === "name") {
  console.log(project);
  process.exit(0);
}
const args = [
  "compose",
  "-f",
  file,
  "-p",
  project,
  ...(action === "up" ? ["up", "--detach", "--wait", "db"] : ["down"]),
];
const run = spawnSync("docker", args, {
  cwd: root,
  stdio: ["inherit", "inherit", "pipe"],
  encoding: "utf8",
});
process.stderr.write(run.stderr ?? "");
if (
  run.status !== 0 &&
  /port is already allocated|address already in use/i.test(run.stderr ?? "")
) {
  const dotenv = existsSync(path.join(root, ".env"))
    ? readFileSync(path.join(root, ".env"), "utf8")
    : "";
  const port = process.env.DB_PORT ?? dotenv.match(/^DB_PORT=(\d+)/m)?.[1] ?? "5432";
  console.error(
    `\nPort ${port} is taken: another checkout's database, or a PostgreSQL of your own. Stop it, or give this checkout its own port: DB_PORT=<free port> in .env, and the same port in DATABASE_URL (AGENTS.md, "Several checkouts at once").`,
  );
}
process.exit(run.status ?? 1);

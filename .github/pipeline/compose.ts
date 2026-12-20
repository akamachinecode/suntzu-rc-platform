// Staging's composition: main plus every open pull request labelled `staging` whose Checks passed,
// merged together (.github/workflows/staging.yml, job "Compose"; docs/DEPLOY.md).
//
//   node .github/pipeline/compose.ts [--main-only] --out <dir>
//
// --main-only   leaves every pull request out (also `--main-only=true`, `--main-only false`).
// --out         where to write. `<dir>/src` is replaced.
// Runs in:      main's checkout at the run's commit (HEAD), with its remote `origin`. The whole history is
//               needed; a shallow checkout is completed. Nothing of a pull request is checked out or run
//               here: the merges are made inside git, and only their result is written to `<dir>/src`.
// Reads:        itaca.json ("pipeline.compose": false is the same as --main-only).
// Environment:  GITHUB_REPOSITORY. GITHUB_REF, when set, must be refs/heads/main.
//               GH_TOKEN with `pull-requests: read`, `actions: read` and `contents: read`. It's also used to
//               fetch the pull requests' commits, so the checkout needn't keep its credentials.
// What it does, in order:
//   1. Lists the open pull requests labelled `staging`. Leaves out the ones from another repository, opened
//      by a bot, or not into main.
//   2. Takes, of each, the newest commit whose `ci.yml` run on that pull request has a successful "Checks"
//      job. A later push that hasn't passed isn't used; with none, the pull request waits.
//   3. Leaves out the ones whose changes since they left main touch `.github/`, `infra/`, a Dockerfile or
//      `.dockerignore` anywhere, or a migrations folder: those are shown once merged.
//   4. Merges the rest onto main in the order of their numbers. One that conflicts is left out.
// Writes:
//   <dir>/staging.json
//     { "main": "<commit>", "composition": "<12 characters>", "tag": "staging-<composition>",
//       "included": [{ "number": 12, "title": "…", "url": "…", "head": "<commit>" }],
//       "skipped":  [{ "number": 15, "title": "…", "url": "…", "reason": "<reason>", … }] }
//     `reason` is one of: `fork`, `bot`, `base` (with "base": the branch it goes into), `compose-off`,
//     `main-only`, `checks`, `paths` (with "kinds": [".github/", "infra/", "Dockerfile", ".dockerignore",
//     "migrations"] and "paths": up to ten of the files) or `conflict` (with "with": "main" or "pulls", and
//     "paths": the files in conflict). From step 2 on, "head" is the commit that was tried.
//     `composition` is the first 12 characters of a hash of main's commit and each included head, so the
//     same content gives the same image tag, and another set never reuses it.
//   <dir>/src/     the merged source, as `git archive` writes it (no `.git`; a file kept in Git LFS is its pointer).
// Outputs:
//   composition, tag     as in staging.json.
//   main                 main's commit.
//   included, skipped    the pull requests' numbers, as JSON lists: [12,15] and [].
//   included_count       how many are included: "0" when staging shows main only.
// Exit: 0, 2 when the run isn't on main, 1 on an error (GitHub's API, git).
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  MAIN,
  Refusal,
  STAGING_LABEL,
  command,
  commitOf,
  git,
  gitTry,
  pages,
  parseArgs,
  readSettings,
  repository,
  runJobs,
  serverUrl,
  setOutput,
  short,
  workflowRuns,
  type Job,
  type WorkflowRun,
} from "./lib.ts";

/** A pull request, as GitHub lists it (the fields the pipeline reads). */
export type PullRequest = {
  number: number;
  title: string;
  html_url: string;
  state: string;
  merged?: boolean;
  labels: { name: string }[];
  user: { login: string; type: string } | null;
  head: { ref: string; sha: string; repo: { full_name: string } | null };
  base: { ref: string };
};

export type Reason =
  "fork" | "bot" | "base" | "compose-off" | "main-only" | "checks" | "paths" | "conflict";
export type Shown = { number: number; title: string; url: string; head: string };
export type Skipped = {
  number: number;
  title: string;
  url: string;
  reason: Reason;
  head?: string;
  base?: string;
  kinds?: string[];
  paths?: string[];
  with?: "main" | "pulls";
};
export type Composition = {
  main: string;
  composition: string;
  tag: string;
  included: Shown[];
  skipped: Skipped[];
};

/** A pull request that passed steps 1 to 3, with the commit to merge. */
export type Ready = { pull: PullRequest; head: string };
/** What merging one commit onto another gives: the merge, or the files in conflict. */
export type Merge = { commit: string } | { conflicts: string[] };

export const labelled = (pull: PullRequest): boolean =>
  pull.labels.some((label) => label.name === STAGING_LABEL);

/** Step 1, for one pull request: why it can't be on staging whatever its code is, or nothing. */
export function notEligible(
  pull: PullRequest,
  repo: string,
): { reason: Reason; base?: string } | undefined {
  if (pull.head.repo?.full_name.toLowerCase() !== repo.toLowerCase()) return { reason: "fork" };
  if (pull.user?.type === "Bot") return { reason: "bot" };
  if (pull.base.ref !== MAIN) return { reason: "base", base: pull.base.ref };
  return undefined;
}

/**
 * Step 2: the pull request's `ci.yml` runs worth reading, the ones on its newest commit first. `commits`
 * are the pull request's, oldest first, as GitHub lists them: a run on a commit that was pushed over is
 * never read.
 */
export function checksRuns(
  pull: PullRequest,
  commits: string[],
  runs: WorkflowRun[],
  repo: string,
): WorkflowRun[] {
  return runs
    .filter(
      (run) =>
        String(run.path).split("@")[0] === ".github/workflows/ci.yml" &&
        run.event === "pull_request" &&
        run.head_branch === pull.head.ref &&
        run.head_repository?.full_name.toLowerCase() === repo.toLowerCase() &&
        commits.includes(run.head_sha),
    )
    .sort((a, b) => commits.indexOf(b.head_sha) - commits.indexOf(a.head_sha) || b.id - a.id);
}

/** Whether a `ci.yml` run's jobs say Checks passed. The job is ci.yml's own: one nested in another doesn't count. */
export const checksPassed = (jobs: Job[]): boolean =>
  jobs.some((job) => job.name === "Checks" && job.conclusion === "success");

/** Step 2: the newest commit of the pull request whose Checks passed, or nothing yet. `jobs` are each run's, by its id. */
export function pickHead(
  pull: PullRequest,
  commits: string[],
  runs: WorkflowRun[],
  jobs: Record<number, Job[]>,
  repo: string,
): string | undefined {
  return checksRuns(pull, commits, runs, repo).find((run) => checksPassed(jobs[run.id] ?? []))
    ?.head_sha;
}

const JOURNAL = /(^|\/)meta\/_journal\.json$/;
const MIGRATION_FOLDERS = new Set(["migrations", "drizzle"]);

/**
 * Step 3: what a pull request's changed files touch that staging only takes from main. `folders` are the
 * migration folders main has (the ones with a `meta/_journal.json`), beside the usual names.
 */
export function touched(
  paths: string[],
  folders: string[] = [],
): { kinds: string[]; paths: string[] } {
  const known = [
    ...folders,
    ...paths
      .filter((file) => JOURNAL.test(file))
      .map((file) => path.posix.dirname(path.posix.dirname(file))),
  ];
  const kindOf = (file: string): string | undefined => {
    const parts = file.split("/");
    const name = (parts.at(-1) ?? "").toLowerCase();
    if (parts[0] === ".github") return ".github/";
    if (parts[0] === "infra" && parts.length > 1) return "infra/";
    if (name.endsWith(".dockerignore")) return ".dockerignore";
    if (/^(.+\.)?dockerfile(\..+)?$/.test(name)) return "Dockerfile";
    if (
      parts.slice(0, -1).some((part) => MIGRATION_FOLDERS.has(part)) ||
      known.some((folder) => file.startsWith(`${folder}/`))
    )
      return "migrations";
    return undefined;
  };
  const found = paths.flatMap((file) => {
    const kind = kindOf(file);
    return kind ? [{ kind, file }] : [];
  });
  return {
    kinds: [...new Set(found.map(({ kind }) => kind))],
    paths: found.map(({ file }) => file),
  };
}

/**
 * Step 4: merges the pull requests onto main, in the order of their numbers. One that conflicts is left
 * out, and says whether it conflicts with main itself or with the pull requests merged before it.
 */
export function assemble(
  main: string,
  ready: Ready[],
  merge: (onto: string, head: string, pull: PullRequest) => Merge,
): {
  commit: string;
  included: Ready[];
  conflicts: { ready: Ready; with: "main" | "pulls"; paths: string[] }[];
} {
  let commit = main;
  const included: Ready[] = [];
  const conflicts: { ready: Ready; with: "main" | "pulls"; paths: string[] }[] = [];
  for (const one of [...ready].sort((a, b) => a.pull.number - b.pull.number)) {
    const merged = merge(commit, one.head, one.pull);
    if ("commit" in merged) {
      commit = merged.commit;
      included.push(one);
    } else {
      const alone = commit === main ? merged : merge(main, one.head, one.pull);
      conflicts.push({
        ready: one,
        with: "commit" in alone ? "pulls" : "main",
        paths: merged.conflicts,
      });
    }
  }
  return { commit, included, conflicts };
}

/** Step 5: the name of what staging shows. The same main and heads give the same name; any other set, another. */
export function composition(main: string, heads: string[]): string {
  return createHash("sha256")
    .update([main, ...heads].join("\n"))
    .digest("hex")
    .slice(0, 12);
}

const about = (pull: PullRequest) => ({
  number: pull.number,
  title: pull.title,
  url: pull.html_url,
});

/** What goes in staging.json. */
export function describe(main: string, included: Ready[], skipped: Skipped[]): Composition {
  const name = composition(
    main,
    included.map(({ head }) => head),
  );
  return {
    main,
    composition: name,
    tag: `staging-${name}`,
    included: included.map(({ pull, head }) => ({ ...about(pull), head })),
    skipped: [...skipped].sort((a, b) => a.number - b.number),
  };
}

// --- The command: reads GitHub and git, asks the functions above ---

/** How git signs in to fetch, when the checkout didn't keep its credentials: the token, as a header, in the environment. */
function fetchEnv(): Record<string, string> {
  const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN;
  // Two sign-in headers are refused: none of ours when the checkout has its own.
  if (!token || gitTry(["config", "--get-regexp", "^http\\..*\\.extraheader$"]).stdout.trim())
    return { GIT_TERMINAL_PROMPT: "0" };
  const basic = Buffer.from(`x-access-token:${token}`).toString("base64");
  console.log(`::add-mask::${basic}`);
  return {
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: `http.${serverUrl()}/.extraheader`,
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
  };
}

/** The identity of the merge commits: they're only built from, never pushed. */
const AUTHOR = {
  GIT_AUTHOR_NAME: "github-actions[bot]",
  GIT_AUTHOR_EMAIL: "41898282+github-actions[bot]@users.noreply.github.com",
  GIT_COMMITTER_NAME: "github-actions[bot]",
  GIT_COMMITTER_EMAIL: "41898282+github-actions[bot]@users.noreply.github.com",
};

/** Merges inside git, without a working folder: no file of a pull request is written, no hook or filter runs. */
function mergeTree(onto: string, head: string, pull: PullRequest): Merge {
  const result = gitTry(["merge-tree", "--write-tree", "--name-only", "--no-messages", onto, head]);
  const [tree, ...files] = result.stdout.split("\n").filter(Boolean);
  if (result.status === 1) return { conflicts: files };
  if (result.status !== 0 || !tree)
    throw new Error(
      `git merge-tree failed for pull request #${pull.number}: ${result.stderr.trim().split("\n").at(-1) ?? ""} (git 2.38 or later is needed)`,
    );
  return {
    commit: git(
      ["commit-tree", tree, "-p", onto, "-p", head, "-m", `Staging: pull request #${pull.number}`],
      { env: AUTHOR },
    ).trim(),
  };
}

function composeCommand(argv: string[]): void {
  const { flags, options } = parseArgs(argv, { flags: ["main-only"], options: ["out"] });
  if (!options.out)
    throw new Error("Usage: node .github/pipeline/compose.ts [--main-only] --out <dir>");
  const repo = repository();
  const ref = process.env.GITHUB_REF;
  if (ref && ref !== `refs/heads/${MAIN}`)
    throw new Refusal(
      `Staging only shows main, and this run is on ${ref.replace("refs/heads/", "")}. Start it on main.`,
    );
  const out = path.resolve(options.out);
  const main = git(["rev-parse", "HEAD"]).trim();
  const off: Reason | undefined = flags["main-only"]
    ? "main-only"
    : readSettings().compose
      ? undefined
      : "compose-off";

  const open = pages<PullRequest>(`repos/${repo}/pulls`, {
    state: "open",
    sort: "created",
    direction: "asc",
  }).filter(labelled);
  const skipped: Skipped[] = [];
  const ready: Ready[] = [];
  const auth = open.length && !off ? fetchEnv() : {};
  if (open.length && !off && git(["rev-parse", "--is-shallow-repository"]).trim() === "true")
    git(["fetch", "--quiet", "--no-tags", "--unshallow", "origin"], { env: auth });
  const folders = git(["ls-tree", "-r", "-z", "--name-only", main])
    .split("\0")
    .filter((file) => JOURNAL.test(file))
    .map((file) => path.posix.dirname(path.posix.dirname(file)));

  for (const pull of open) {
    const why = off ? { reason: off } : notEligible(pull, repo);
    if (why) {
      skipped.push({ ...about(pull), ...why });
      continue;
    }
    // Step 2. The runs are read newest commit first, each one's jobs only until one says Checks passed.
    const commits = pages<{ sha: string }>(`repos/${repo}/pulls/${pull.number}/commits`, {}).map(
      (commit) => commit.sha,
    );
    const runs = workflowRuns(repo, "ci.yml", { event: "pull_request", branch: pull.head.ref }, 2);
    const jobs: Record<number, Job[]> = {};
    let head: string | undefined;
    for (const run of checksRuns(pull, commits, runs, repo).slice(0, 10)) {
      jobs[run.id] = runJobs(repo, run.id);
      head = pickHead(pull, commits, runs, jobs, repo);
      if (head) break;
    }
    if (!head) {
      skipped.push({ ...about(pull), reason: "checks" });
      continue;
    }
    // Step 3, on the commit that will be merged: what it changed since it left main.
    git(
      [
        "fetch",
        "--quiet",
        "--no-tags",
        "origin",
        `+refs/pull/${pull.number}/head:refs/remotes/pull/${pull.number}`,
      ],
      { env: auth },
    );
    if (!commitOf(head))
      throw new Error(
        `The commit ${short(head)} of pull request #${pull.number} couldn't be fetched.`,
      );
    const changed = gitTry(["diff", "--no-renames", "--name-only", "-z", `${main}...${head}`]);
    if (changed.status !== 0) {
      // No commit in common with main: nothing to merge it onto.
      skipped.push({ ...about(pull), reason: "conflict", head, with: "main", paths: [] });
      continue;
    }
    const found = touched(changed.stdout.split("\0").filter(Boolean), folders);
    if (found.kinds.length) {
      skipped.push({
        ...about(pull),
        reason: "paths",
        head,
        kinds: found.kinds,
        paths: found.paths.slice(0, 10),
      });
      continue;
    }
    ready.push({ pull, head });
  }

  const merged = assemble(main, ready, mergeTree);
  for (const conflict of merged.conflicts) {
    skipped.push({
      ...about(conflict.ready.pull),
      reason: "conflict",
      head: conflict.ready.head,
      with: conflict.with,
      paths: conflict.paths.slice(0, 10),
    });
  }
  const staging = describe(main, merged.included, skipped);

  // The merged source, written from git's own archive: file modes and links as they are in the repository.
  const src = path.join(out, "src");
  const tar = path.join(out, "src.tar");
  rmSync(src, { recursive: true, force: true });
  mkdirSync(src, { recursive: true });
  git(["archive", "--format=tar", "-o", tar, merged.commit], { env: { GIT_LFS_SKIP_SMUDGE: "1" } });
  const unpacked = spawnSync("tar", ["-xf", tar, "-C", src], { encoding: "utf8" });
  if (unpacked.status !== 0)
    throw new Error(
      `The merged source couldn't be written to ${src}: ${unpacked.stderr || unpacked.error?.message}`,
    );
  rmSync(tar);
  writeFileSync(path.join(out, "staging.json"), `${JSON.stringify(staging, null, 2)}\n`);

  setOutput("composition", staging.composition);
  setOutput("tag", staging.tag);
  setOutput("main", main);
  setOutput("included", JSON.stringify(staging.included.map((pull) => pull.number)));
  setOutput("skipped", JSON.stringify(staging.skipped.map((pull) => pull.number)));
  setOutput("included_count", String(staging.included.length));
  console.log(
    `Staging shows main (${short(main)})${staging.included.length ? ` and ${staging.included.map((pull) => `#${pull.number}`).join(", ")}` : " only"}.`,
  );
  for (const pull of staging.skipped) console.log(`Left out: #${pull.number} (${pull.reason}).`);
}

if (import.meta.main) command(() => composeCommand(process.argv.slice(2)));

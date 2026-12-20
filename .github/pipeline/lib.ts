// What the pipeline scripts share (.github/pipeline/*.ts). They take every decision on the road to
// production (docs/DEPLOY.md); the workflows only call them. No dependencies: Node runs the TypeScript
// directly, as it does the hooks in .claude/hooks/.
//
// Each script is a set of pure functions (data in, decision out) and a small command around them:
//
//   - It reads GitHub through `gh api` (the token in GH_TOKEN) and the repository through git, always
//     with a list of arguments and never a shell, so a title, a branch name or a label is never part of
//     a command line.
//   - It writes its outputs to $GITHUB_OUTPUT and what a person reads to $GITHUB_STEP_SUMMARY (to the
//     terminal when they aren't set, so a command can be tried on a computer).
//   - It exits 0 when done, 1 on an error (GitHub's API, git, a wrong argument) and 2 when it refuses,
//     with an `::error::` line that says why in plain words.
//
// Workflows run them from main's checkout, never from a pull request's code.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import path from "node:path";

export const MAIN = "main";
/** The label that asks staging to show a pull request. */
export const STAGING_LABEL = "staging";
/** Its presence means the project has a staging stage. */
export const STAGING_VARS = "infra/staging.tfvars.json";

/** `release-2026-12-01-7`: the tag Publish puts on what it published (notes.ts). The number is the Publish run's. */
export const RELEASE_TAG = /^release-\d{4}-\d{2}-\d{2}-(\d+)$/;

export const BROWSERS = ["chromium", "firefox", "webkit"] as const;
export type Browser = (typeof BROWSERS)[number];

/** `pipeline` in itaca.json. */
export type Settings = {
  /** Browsers whose failure fails the release suite. Chromium always is one. */
  blocking: Browser[];
  /** Whether staging shows the pull requests labelled `staging` beside main. */
  compose: boolean;
};

/** A workflow run, as GitHub's API lists it (the fields the pipeline reads). */
export type WorkflowRun = {
  id: number;
  /** The workflow's file: `.github/workflows/suite.yml`. */
  path: string;
  event: string;
  head_branch: string | null;
  head_sha: string;
  status: string | null;
  conclusion: string | null;
  run_attempt: number;
  run_number: number;
  html_url: string;
  display_title?: string;
  created_at?: string;
  head_repository?: { full_name: string } | null;
};

/** A job of a run. One inside a called workflow is named `<the calling job> / <its name>`. */
export type Job = { name: string; status: string; conclusion: string | null; html_url?: string };

export type RunWithJobs = { run: WorkflowRun; jobs: Job[] };

// --- Decisions shared by several scripts ---

/** The settings a project has: one without a `pipeline` key blocks on Chromium only and composes staging. */
export function pipelineSettings(manifest: unknown): Settings {
  const pipeline =
    ((manifest ?? {}) as { pipeline?: { blocking?: unknown; compose?: unknown } }).pipeline ?? {};
  const listed = pipeline.blocking ?? ["chromium"];
  if (!Array.isArray(listed) || listed.some((browser) => !BROWSERS.includes(browser as Browser))) {
    throw new Error(
      `itaca.json: "pipeline.blocking" must be a list with any of ${BROWSERS.map((b) => `"${b}"`).join(", ")}. It is ${JSON.stringify(listed)}.`,
    );
  }
  return {
    blocking: BROWSERS.filter((browser) => browser === "chromium" || listed.includes(browser)),
    compose: pipeline.compose !== false,
  };
}

/**
 * Whether a run is main's own run of a workflow on a commit: that workflow file, started on `main` at
 * that commit, in this repository, by an event that reads the file from the commit itself. This is what
 * can't be faked from a branch: a run on another branch uses that branch's file, and a pull request's run
 * (even one from `main` into another branch, which also says `head_branch: main`) uses the merged one.
 */
export function onMain(
  run: WorkflowRun,
  where: { repo: string; workflow: string; sha: string; events: string[] },
): boolean {
  return (
    String(run.path).split("@")[0] === `.github/workflows/${where.workflow}` &&
    run.head_branch === MAIN &&
    run.head_sha === where.sha &&
    where.events.includes(run.event) &&
    run.head_repository?.full_name.toLowerCase() === where.repo.toLowerCase()
  );
}

/**
 * The run that proves the release suite passed on a commit: a `suite.yml` run of main's own, successful
 * on its first attempt. A later attempt never counts: re-running the jobs that failed until they pass
 * proves nothing. `suite.ts plan` and `gate.ts publish` both ask this, so they can't disagree.
 */
export function greenSuite(
  runs: WorkflowRun[],
  repo: string,
  sha: string,
): WorkflowRun | undefined {
  return runs.find(
    (run) =>
      onMain(run, {
        repo,
        workflow: "suite.yml",
        sha,
        events: ["schedule", "workflow_dispatch"],
      }) &&
      run.status === "completed" &&
      run.conclusion === "success" &&
      run.run_attempt === 1,
  );
}

/** The jobs with this name, also inside a called workflow (`Deploy / Deploy to staging`). */
export function jobsNamed(jobs: Job[], name: string): Job[] {
  return jobs.filter((job) => job.name === name || job.name.endsWith(` / ${name}`));
}

export function jobSucceeded(jobs: Job[], name: string): boolean {
  return jobsNamed(jobs, name).some((job) => job.conclusion === "success");
}

// --- Words ---

export const isSha = (value: string): boolean => /^[0-9a-f]{40}$/.test(value);
export const short = (sha: string): string => sha.slice(0, 7);

/**
 * Someone else's text (a pull request's title) made safe to show in Markdown: one line, cut to `max`
 * characters, with nothing that could become a tag, a link, formatting or a mention.
 */
export function plain(text: string, max = 100): string {
  const line = text.replace(/[\s\p{Cc}]+/gu, " ").trim();
  return (line.length > max ? `${line.slice(0, max - 1)}…` : line)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[\\`*_[\]|~]/g, "\\$&")
    .replace(/@/g, "@&#8203;");
}

/** `a`, `a and b`, `a, b and c`. */
export function list(items: string[]): string {
  return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

// --- Refusals and errors ---

export type Problem = { reason: string; file?: string };

/** What a script throws when it refuses (exit 2). Anything else thrown is an error (exit 1). */
export class Refusal extends Error {
  problems: Problem[];
  constructor(problems: Problem[] | string) {
    const all = typeof problems === "string" ? [{ reason: problems }] : problems;
    super(all.map((problem) => problem.reason).join("\n"));
    this.problems = all;
  }
}

const escapeData = (text: string) =>
  text.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
const escapeProperty = (text: string) => escapeData(text).replace(/:/g, "%3A").replace(/,/g, "%2C");

/** The line GitHub Actions shows as an error, on a file of the pull request when it names one. */
export function errorLine({ reason, file }: Problem): string {
  return file
    ? `::error file=${escapeProperty(file)}::${escapeData(reason)}`
    : `::error::${escapeData(reason)}`;
}

/** Runs a command's body and turns what it throws into the exit code and the `::error::` lines. */
export function command(body: () => void): void {
  try {
    body();
  } catch (error) {
    if (error instanceof Refusal) {
      for (const problem of error.problems) console.log(errorLine(problem));
      summary(
        `### ✗ Refused\n\n${error.problems.map((problem) => `- ${problem.file ? `\`${problem.file}\`: ` : ""}${problem.reason}`).join("\n")}`,
      );
      process.exitCode = 2;
    } else {
      console.log(errorLine({ reason: error instanceof Error ? error.message : String(error) }));
      process.exitCode = 1;
    }
  }
}

// --- Arguments, environment, outputs ---

export type Args = {
  flags: Record<string, boolean>;
  options: Record<string, string>;
  rest: string[];
};

/**
 * Reads a command's arguments. A flag is `--urgent`, `--urgent=true` or `--urgent false`, so a workflow
 * can pass an input as it is; an option is `--out dir` or `--out=dir`, and one given empty counts as not
 * given (`--rollback ""`).
 */
export function parseArgs(argv: string[], known: { flags?: string[]; options?: string[] }): Args {
  const args: Args = { flags: {}, options: {}, rest: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      if (arg) args.rest.push(arg);
      continue;
    }
    const equals = arg.indexOf("=");
    const name = arg.slice(2, equals < 0 ? undefined : equals);
    const inline = equals < 0 ? undefined : arg.slice(equals + 1);
    if (known.flags?.includes(name)) {
      const value = inline ?? (/^(true|false)$/.test(argv[i + 1] ?? "") ? argv[++i] : "true");
      if (!/^(true|false|)$/.test(value))
        throw new Error(`--${name} is true or false, not "${value}".`);
      args.flags[name] = value === "true";
    } else if (known.options?.includes(name)) {
      const value = inline ?? argv[++i];
      if (value === undefined || value.startsWith("--"))
        throw new Error(`--${name} needs a value.`);
      if (value) args.options[name] = value;
    } else {
      throw new Error(`Unknown argument --${name}.`);
    }
  }
  return args;
}

/** An environment variable that must be set. */
export function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set.`);
  return value;
}

/** `owner/name`, from GITHUB_REPOSITORY. */
export function repository(): string {
  const repo = env("GITHUB_REPOSITORY");
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo))
    throw new Error(`GITHUB_REPOSITORY isn't "owner/name": ${repo}`);
  return repo;
}

export const serverUrl = (): string => process.env.GITHUB_SERVER_URL ?? "https://github.com";

/** This run's page, when there is a run. */
export function runUrl(): string | undefined {
  const { GITHUB_REPOSITORY, GITHUB_RUN_ID } = process.env;
  return GITHUB_REPOSITORY && GITHUB_RUN_ID
    ? `${serverUrl()}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`
    : undefined;
}

/** Sets a step output, and shows it in the log. */
export function setOutput(name: string, value: string): void {
  console.log(`output ${name}=${value}`);
  const file = process.env.GITHUB_OUTPUT;
  if (!file) return;
  const mark = `itaca-${randomUUID()}`;
  appendFileSync(
    file,
    value.includes("\n") ? `${name}<<${mark}\n${value}\n${mark}\n` : `${name}=${value}\n`,
  );
}

/** Adds Markdown to the run's summary. */
export function summary(markdown: string): void {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (file) appendFileSync(file, `${markdown}\n\n`);
  else console.log(`\n${markdown}\n`);
}

export function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8"));
}

/** The project's pipeline settings, from itaca.json in `dir`. A checkout without the file gets the defaults. */
export function readSettings(dir = process.cwd()): Settings {
  let manifest: unknown;
  try {
    manifest = readJson(path.join(dir, "itaca.json"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
      throw new Error(`itaca.json can't be read: ${(error as Error).message}`, { cause: error });
  }
  return pipelineSettings(manifest);
}

// --- GitHub's API, through `gh api` ---

export class ApiError extends Error {
  status: number | undefined;
  constructor(message: string, status: number | undefined) {
    super(message);
    this.status = status;
  }
}

function pause(milliseconds: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

/**
 * One call to GitHub's API. `query` goes in the address and `body` is sent as JSON. Values travel as
 * arguments and standard input, never through a shell, and always as raw text (`-f`: gh's `-F` would read
 * a value that starts with `@` as a file). A read that fails on GitHub's side is tried three times.
 */
export function api<T>(
  route: string,
  {
    method = "GET",
    query = {},
    body,
  }: { method?: string; query?: Record<string, string>; body?: unknown } = {},
): T {
  const args = [
    "api",
    "--method",
    method,
    "-H",
    "Accept: application/vnd.github+json",
    "-H",
    "X-GitHub-Api-Version: 2022-11-28",
    route,
  ];
  for (const [key, value] of Object.entries(query)) args.push("-f", `${key}=${value}`);
  if (body !== undefined) args.push("--input", "-");
  for (let attempt = 1; ; attempt++) {
    const result = spawnSync("gh", args, {
      encoding: "utf8",
      input: body === undefined ? "" : JSON.stringify(body),
      maxBuffer: 256 * 1024 * 1024,
    });
    if (result.status === 0)
      return (result.stdout.trim() ? JSON.parse(result.stdout) : undefined) as T;
    const said = `${result.stderr ?? ""}`.trim() || result.error?.message || "no answer";
    const status = Number(said.match(/\(HTTP (\d{3})\)/)?.[1]) || undefined;
    if (method === "GET" && status && status >= 500 && attempt < 3) {
      pause(attempt * 2000);
      continue;
    }
    throw new ApiError(`GitHub's API: ${method} ${route} failed: ${said.split("\n")[0]}`, status);
  }
}

/** Like `api`, for something that may not exist: nothing when GitHub answers 404. */
export function find<T>(route: string, query: Record<string, string> = {}): T | undefined {
  try {
    return api<T>(route, { query });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return undefined;
    throw error;
  }
}

/** Every item of a list GitHub returns in pages of 100, up to `limit` pages. `pick` takes the items out of a page. */
export function pages<T>(
  route: string,
  query: Record<string, string>,
  pick: (page: unknown) => T[] = (page) => page as T[],
  limit = 10,
): T[] {
  const all: T[] = [];
  for (let page = 1; page <= limit; page++) {
    const items = pick(
      api<unknown>(route, { query: { ...query, per_page: "100", page: String(page) } }),
    );
    all.push(...items);
    if (items.length < 100) break;
  }
  return all;
}

/** Runs of one workflow file (`suite.yml`), newest first. */
export function workflowRuns(
  repo: string,
  workflow: string,
  query: Record<string, string>,
  limit = 3,
): WorkflowRun[] {
  return pages<WorkflowRun>(
    `repos/${repo}/actions/workflows/${workflow}/runs`,
    query,
    (page) => (page as { workflow_runs: WorkflowRun[] }).workflow_runs,
    limit,
  );
}

/** The jobs of a run's latest attempt. */
export function runJobs(repo: string, run: number): Job[] {
  return pages<Job>(
    `repos/${repo}/actions/runs/${run}/jobs`,
    { filter: "latest" },
    (page) => (page as { jobs: Job[] }).jobs,
  );
}

/** Whether a commit is in main's history (main is at `tip`). */
export function inHistory(repo: string, sha: string, tip: string): boolean {
  if (sha === tip) return true;
  const compared = find<{ status: string }>(`repos/${repo}/compare/${sha}...${tip}`, {
    per_page: "1",
  });
  return compared?.status === "ahead" || compared?.status === "identical";
}

// --- git ---

export type GitOptions = { cwd?: string; env?: Record<string, string> };

/** Runs git and returns what it prints, with the status it ended with (some answers are a status). */
export function gitTry(
  args: string[],
  { cwd, env: extra = {} }: GitOptions = {},
): { status: number; stdout: string; stderr: string } {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, ...extra },
    maxBuffer: 256 * 1024 * 1024,
  });
  if (result.error) throw new Error(`git ${args[0]} couldn't start: ${result.error.message}`);
  return { status: result.status ?? 1, stdout: result.stdout, stderr: result.stderr };
}

/** Runs git and returns what it prints. Fails when git does. */
export function git(args: string[], options: GitOptions = {}): string {
  const result = gitTry(args, options);
  if (result.status !== 0)
    throw new Error(
      `git ${args[0]} failed: ${result.stderr.trim().split("\n").slice(-3).join(" ")}`,
    );
  return result.stdout;
}

/** The commit a name stands for, or nothing when this checkout doesn't have it. */
export function commitOf(name: string, options: GitOptions = {}): string | undefined {
  const result = gitTry(
    ["rev-parse", "--verify", "--quiet", "--end-of-options", `${name}^{commit}`],
    options,
  );
  return result.status === 0 ? result.stdout.trim() : undefined;
}

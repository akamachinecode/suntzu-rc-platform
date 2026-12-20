// The gate of a publish: whether main's commit, or a rollback's target, may go to production
// (.github/workflows/publish.yml, job "Check the release"; docs/DEPLOY.md). It only trusts what a branch
// can't fake: runs of main's own workflow files, on main, at the exact commit.
//
//   node .github/pipeline/gate.ts publish [--urgent] [--rollback <commit or release tag>]
//   node .github/pipeline/gate.ts attempt --suite <reuse|run>
//
// publish
//   --urgent      skips the staging check, and only that one (also `--urgent=true`, `--urgent false`).
//   --rollback    a commit (7 to 40 hexadecimal characters) or a release tag (`release-2026-12-01-7`) that
//                 production already ran. Empty counts as not given.
//   Reads:        whether `infra/staging.tfvars.json` exists in the current folder (the project has staging).
//   Environment:  GITHUB_REPOSITORY, GITHUB_REF, GITHUB_SHA, GITHUB_RUN_ATTEMPT, GITHUB_RUN_ID.
//                 GH_TOKEN with `actions: read` (runs and their jobs) and `contents: read` (commits, tags).
//   Refuses (exit 2, one `::error::` per reason) unless:
//     - the run is on main (GITHUB_REF is refs/heads/main);
//     - a publish: the commit either has a green release suite (a `suite.yml` run on main at that commit,
//       started by its schedule or by hand, successful on its first attempt), or this is the Publish run's
//       first attempt, so the suite it runs itself counts;
//     - a publish of a project with staging, without --urgent: a `staging.yml` run on main at that commit
//       has a successful "Deploy to staging" job;
//     - a rollback: the target is in main's history and a `publish.yml` run on main at that commit has a
//       successful "Deploy to production" job (or a `deploy.yml` run on main, for commits published before
//       this pipeline). A Publish run that was itself a rollback doesn't count for its own commit: it's
//       known by its title ("Rollback…", when publish.yml sets `run-name`) or by its release tag being on
//       another commit.
//   Outputs:
//     sha       the commit to deploy: main's (GITHUB_SHA), or the rollback's target.
//     suite     `run` when Publish must run the release suite before it deploys; `reuse` when it must not
//               (the commit has a green one, or it's a rollback).
//     staging   `passed` (checked), `urgent` (skipped with --urgent) or `none` (not checked: the project
//               has no staging, or it's a rollback).
//     previous  the commit production runs now, for the release notes. Empty when nothing was published.
//     mode      `publish` or `rollback`.
//
// attempt
//   A step for "Deploy to production", before anything else. "Re-run failed jobs" doesn't run the gate
//   again, so a suite that failed inside this run could be repeated until it passes: this refuses (exit 2)
//   when --suite is `run` and GITHUB_RUN_ATTEMPT isn't 1. No token.
//
// Exit: 0, 2 when it refuses, 1 on an error (GitHub's API, a wrong argument).
import { existsSync } from "node:fs";
import {
  ApiError,
  MAIN,
  RELEASE_TAG,
  Refusal,
  STAGING_VARS,
  api,
  command,
  env,
  find,
  greenSuite,
  inHistory,
  jobSucceeded,
  onMain,
  parseArgs,
  repository,
  runJobs,
  setOutput,
  short,
  summary,
  workflowRuns,
  type RunWithJobs,
  type WorkflowRun,
} from "./lib.ts";

export const DEPLOY_STAGING = "Deploy to staging";
export const DEPLOY_PRODUCTION = "Deploy to production";

const COMMIT = /^[0-9a-f]{7,40}$/;

export type Tag = { name: string; sha: string };
export type Decision = {
  mode: "publish" | "rollback";
  sha: string;
  suite: "reuse" | "run";
  staging: "passed" | "none" | "urgent";
  notes: string[];
};

function requireMain(ref: string): void {
  if (ref !== `refs/heads/${MAIN}`) {
    throw new Refusal(
      `Publish only runs on main, and this run is on ${ref.replace("refs/heads/", "")}. Start it again and choose the branch main.`,
    );
  }
}

const suiteOnMain = (repo: string, sha: string) => (run: WorkflowRun) =>
  onMain(run, { repo, workflow: "suite.yml", sha, events: ["schedule", "workflow_dispatch"] });
const stagingOnMain = (repo: string, sha: string) => (run: WorkflowRun) =>
  onMain(run, { repo, workflow: "staging.yml", sha, events: ["push", "workflow_dispatch"] });

/**
 * Whether main's commit may be published. `suiteRuns` and `stagingRuns` are the runs of `suite.yml` and
 * `staging.yml` on that commit (staging's with their jobs), `attempt` the Publish run's attempt.
 */
export function publish(input: {
  repo: string;
  ref: string;
  sha: string;
  attempt: number;
  urgent: boolean;
  hasStaging: boolean;
  inMain: boolean;
  suiteRuns: WorkflowRun[];
  stagingRuns: RunWithJobs[];
}): Decision {
  const { repo, sha } = input;
  requireMain(input.ref);
  if (!input.inMain)
    throw new Refusal(`The commit ${short(sha)} isn't in main's history. Start a new Publish.`);

  const reasons: string[] = [];
  const notes: string[] = [];
  const green = greenSuite(input.suiteRuns, repo, sha);
  const last = input.suiteRuns.find(suiteOnMain(repo, sha));
  if (green) {
    notes.push(
      `The release suite passed on this commit ([run ${green.run_number}](${green.html_url})): it isn't run again.`,
    );
  } else if (input.attempt > 1) {
    reasons.push(
      `The release suite hasn't passed on ${short(sha)} in a run of its own, and this is attempt ${input.attempt} of this Publish run. A suite that runs inside Publish only counts on the first attempt, so that jobs can't be repeated until they pass. Start a new Publish (Actions → Publish → Run workflow).`,
    );
  } else if (!last) {
    notes.push("The release suite hasn't run on this commit: this publish runs it first.");
  } else if (last.status !== "completed") {
    notes.push(
      `A release suite is still running on this commit ([run ${last.run_number}](${last.html_url})): this publish doesn't wait for it and runs its own.`,
    );
  } else {
    notes.push(
      `The release suite has no green first attempt on this commit (its last run: [${last.conclusion}, attempt ${last.run_attempt}](${last.html_url})): this publish runs it again, whole.`,
    );
  }

  let staging: Decision["staging"] = "none";
  if (!input.hasStaging) {
    notes.push(
      `The project has no staging, so there's nothing to check there${input.urgent ? ' ("urgent" changes nothing)' : ""}.`,
    );
  } else if (input.urgent) {
    staging = "urgent";
    notes.push(
      `⚠️ **Urgent:** \`${short(sha)}\` goes to production without the check that staging deployed it.`,
    );
  } else {
    const own = input.stagingRuns.filter(({ run }) => stagingOnMain(repo, sha)(run));
    const passed = own.find(({ jobs }) => jobSucceeded(jobs, DEPLOY_STAGING));
    if (passed) {
      staging = "passed";
      notes.push(
        `Staging deployed this commit ([run ${passed.run.run_number}](${passed.run.html_url})).`,
      );
    } else {
      const newest = own.at(0)?.run;
      const what = !newest
        ? `Staging hasn't deployed main's commit ${short(sha)}: no Staging run on main is on it. Wait for the one the merge started, or start it on main (Actions → Staging → Run workflow).`
        : newest.status !== "completed"
          ? `Staging is still deploying main's commit ${short(sha)} (${newest.html_url}). Wait for it to end, then start Publish again.`
          : `Staging's deploy of main's commit ${short(sha)} didn't succeed (${newest.html_url}). Fix it, or run Staging again on main.`;
      reasons.push(
        `${what} To publish without this check, start Publish with "urgent" checked: the summary will say so.`,
      );
    }
  }

  if (reasons.length) throw new Refusal(reasons.map((reason) => ({ reason })));
  return { mode: "publish", sha, suite: green ? "reuse" : "run", staging, notes };
}

/**
 * The commit a Publish run put in production, or nothing when it deployed nothing: its "Deploy to
 * production" job must have succeeded. A rollback deployed its target, not the commit it ran on: the
 * target is the commit of the run's release tag, and unknown when a run titled "Rollback…" left no tag.
 */
export function publishedCommit(
  { run, jobs }: RunWithJobs,
  repo: string,
  tags: Tag[],
): string | undefined {
  if (
    !onMain(run, {
      repo,
      workflow: "publish.yml",
      sha: run.head_sha,
      events: ["workflow_dispatch"],
    })
  )
    return undefined;
  if (!jobSucceeded(jobs, DEPLOY_PRODUCTION)) return undefined;
  const tag = tags.find(
    (candidate) => candidate.name.match(RELEASE_TAG)?.[1] === String(run.run_number),
  );
  if (tag) return tag.sha;
  return /^rollback/i.test(run.display_title ?? "") ? undefined : run.head_sha;
}

/** The commit a `deploy.yml` run put in production, in projects from before this pipeline. */
export function deployedCommit({ run, jobs }: RunWithJobs, repo: string): string | undefined {
  const own = onMain(run, {
    repo,
    workflow: "deploy.yml",
    sha: run.head_sha,
    events: ["push", "workflow_dispatch"],
  });
  return own && jobSucceeded(jobs, DEPLOY_PRODUCTION) ? run.head_sha : undefined;
}

/** What `--rollback` may be: `tag`, `commit`, or nothing for anything else. */
export function rollbackKind(wanted: string): "tag" | "commit" | undefined {
  return RELEASE_TAG.test(wanted) ? "tag" : COMMIT.test(wanted) ? "commit" : undefined;
}

/**
 * Whether production may go back to a commit. `target` is the commit `wanted` names (nothing when it names
 * none), `published` the `publish.yml` runs on that commit and `deployed` the `deploy.yml` ones, with their jobs.
 */
export function rollback(input: {
  repo: string;
  ref: string;
  wanted: string;
  target: string | undefined;
  inMain: boolean;
  published: RunWithJobs[];
  deployed: RunWithJobs[];
  tags: Tag[];
}): Decision {
  const { repo, target } = input;
  requireMain(input.ref);
  if (!rollbackKind(input.wanted)) {
    throw new Refusal(
      `A rollback takes a commit (7 to 40 characters, 0-9 and a-f) or a release tag (release-2026-12-01-7), not ${JSON.stringify(input.wanted.slice(0, 80))}. The releases page lists both.`,
    );
  }
  if (!target)
    throw new Refusal(
      `${input.wanted} isn't a commit or a release tag of this repository. The releases page lists the ones production ran.`,
    );
  const ran =
    input.published.some((entry) => publishedCommit(entry, repo, input.tags) === target) ||
    input.deployed.some((entry) => deployedCommit(entry, repo) === target);
  if (!input.inMain || !ran) {
    throw new Refusal(
      `The commit ${short(target)} was never published: no Publish run on main deployed it to production. A rollback only goes back to a commit production already ran (the releases page lists them). To publish something new, start Publish without a rollback.`,
    );
  }
  return {
    mode: "rollback",
    sha: target,
    suite: "reuse",
    staging: "none",
    notes: [
      `Production goes back to \`${short(target)}\`, which it already ran, with main's \`infra/\`. The release suite and the staging check are skipped.`,
    ],
  };
}

/** The commit production runs now: what the newest run that deployed it put there. `history` and `old` are newest first. */
export function previous(
  history: RunWithJobs[],
  old: RunWithJobs[],
  repo: string,
  tags: Tag[],
): string {
  for (const entry of history) {
    const commit = publishedCommit(entry, repo, tags);
    if (commit) return commit;
  }
  for (const entry of old) {
    const commit = deployedCommit(entry, repo);
    if (commit) return commit;
  }
  return "";
}

/** The check "Deploy to production" makes: a suite that ran inside this Publish run only counts on its first attempt. */
export function checkAttempt(suite: string, attempt: number): void {
  if (suite !== "run" && suite !== "reuse")
    throw new Error(`--suite is "run" or "reuse" (the gate's output), not "${suite}".`);
  if (suite === "run" && attempt > 1) {
    throw new Refusal(
      `The release suite ran inside this Publish run, and this is attempt ${attempt}. It only counts on the first attempt, so that the jobs that failed can't be repeated until they pass. Start a new Publish (Actions → Publish → Run workflow).`,
    );
  }
}

// --- The command: reads GitHub, asks the functions above ---

const withJobs = (repo: string, runs: WorkflowRun[]): RunWithJobs[] =>
  runs.map((run) => ({ run, jobs: runJobs(repo, run.id) }));

/** A workflow's runs, or none when the project doesn't have that workflow. */
function runsOf(
  repo: string,
  workflow: string,
  query: Record<string, string>,
  limit?: number,
): WorkflowRun[] {
  try {
    return workflowRuns(repo, workflow, query, limit);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return [];
    throw error;
  }
}

/** The repository's release tags and the commit each is on. */
function releaseTags(repo: string): Tag[] {
  return api<{ ref: string; object: { sha: string; type: string } }[]>(
    `repos/${repo}/git/matching-refs/tags/release-`,
  )
    .filter((tag) => tag.object.type === "commit")
    .map((tag) => ({ name: tag.ref.replace("refs/tags/", ""), sha: tag.object.sha }));
}

/** The commit a rollback names, or nothing. */
function resolve(repo: string, wanted: string): string | undefined {
  const kind = rollbackKind(wanted);
  if (kind === "tag") {
    const ref = find<{ object: { sha: string; type: string } }>(
      `repos/${repo}/git/ref/tags/${wanted}`,
    );
    if (ref?.object.type === "tag")
      return find<{ object: { sha: string } }>(`repos/${repo}/git/tags/${ref.object.sha}`)?.object
        .sha;
    return ref?.object.sha;
  }
  if (kind !== "commit") return undefined;
  try {
    return api<{ sha: string }>(`repos/${repo}/commits/${wanted}`).sha;
  } catch (error) {
    // 422: GitHub's answer for a commit id that names nothing.
    if (error instanceof ApiError && (error.status === 404 || error.status === 422))
      return undefined;
    throw error;
  }
}

/** The newest runs of a workflow on main, with their jobs, read one by one until `deployed` finds a commit. */
function newestDeploy(
  repo: string,
  workflow: string,
  query: Record<string, string>,
  deployed: (entry: RunWithJobs) => string | undefined,
): RunWithJobs[] {
  const runs = runsOf(repo, workflow, { branch: MAIN, ...query }, 1).filter(
    (run) => String(run.id) !== process.env.GITHUB_RUN_ID && run.status === "completed",
  );
  for (const run of runs.slice(0, 20)) {
    const entry = { run, jobs: runJobs(repo, run.id) };
    if (deployed(entry)) return [entry];
  }
  return [];
}

function publishCommand(argv: string[]): void {
  const { flags, options } = parseArgs(argv, { flags: ["urgent"], options: ["rollback"] });
  const repo = repository();
  const ref = env("GITHUB_REF");
  const sha = env("GITHUB_SHA");
  const wanted = options.rollback;
  requireMain(ref);

  // A name that can't be a commit or a release tag is refused before anything is asked of GitHub.
  const tags = wanted && !rollbackKind(wanted) ? [] : releaseTags(repo);
  let decision: Decision;
  if (wanted) {
    const target = resolve(repo, wanted);
    const published = target
      ? withJobs(repo, runsOf(repo, "publish.yml", { branch: MAIN, head_sha: target }))
      : [];
    const ran = target && published.some((entry) => publishedCommit(entry, repo, tags) === target);
    const deployed =
      target && !ran
        ? withJobs(repo, runsOf(repo, "deploy.yml", { branch: MAIN, head_sha: target }))
        : [];
    decision = rollback({
      repo,
      ref,
      wanted,
      target,
      inMain: target ? inHistory(repo, target, sha) : false,
      published,
      deployed,
      tags,
    });
  } else {
    const urgent = flags.urgent ?? false;
    const hasStaging = existsSync(STAGING_VARS);
    decision = publish({
      repo,
      ref,
      sha,
      attempt: Number(process.env.GITHUB_RUN_ATTEMPT ?? 1),
      urgent,
      hasStaging,
      inMain: inHistory(
        repo,
        sha,
        find<{ commit: { sha: string } }>(`repos/${repo}/branches/${MAIN}`)?.commit.sha ?? sha,
      ),
      suiteRuns: runsOf(repo, "suite.yml", { branch: MAIN, head_sha: sha }),
      stagingRuns:
        hasStaging && !urgent
          ? withJobs(repo, runsOf(repo, "staging.yml", { branch: MAIN, head_sha: sha }))
          : [],
    });
  }

  const history = newestDeploy(repo, "publish.yml", { event: "workflow_dispatch" }, (entry) =>
    publishedCommit(entry, repo, tags),
  );
  // Before this pipeline, production was deployed by a merge (a project without staging) or by hand.
  const old = history.length
    ? []
    : ["workflow_dispatch", "push"]
        .flatMap((event) =>
          newestDeploy(repo, "deploy.yml", { event }, (entry) => deployedCommit(entry, repo)),
        )
        .sort((a, b) => String(b.run.created_at).localeCompare(String(a.run.created_at)));
  const before = previous(history, old, repo, tags);

  setOutput("sha", decision.sha);
  setOutput("suite", decision.suite);
  setOutput("staging", decision.staging);
  setOutput("previous", before);
  setOutput("mode", decision.mode);
  summary(
    [
      decision.mode === "rollback"
        ? `### Rollback to \`${short(decision.sha)}\``
        : `### Publish \`${short(decision.sha)}\``,
      "",
      ...decision.notes.map((note) => `- ${note}`),
      `- ${before ? `Production runs \`${short(before)}\` now.` : "Nothing was published before: this is the first one."}`,
    ].join("\n"),
  );
}

if (import.meta.main) {
  command(() => {
    const [action, ...rest] = process.argv.slice(2);
    if (action === "publish") publishCommand(rest);
    else if (action === "attempt")
      checkAttempt(
        parseArgs(rest, { options: ["suite"] }).options.suite ?? "",
        Number(process.env.GITHUB_RUN_ATTEMPT ?? 1),
      );
    else
      throw new Error(
        "Usage: node .github/pipeline/gate.ts publish [--urgent] [--rollback <commit or release tag>] | attempt --suite <reuse|run>",
      );
  });
}

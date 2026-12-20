// The release suite's decisions (.github/workflows/suite.yml; docs/DEPLOY.md, "The release suite").
//
//   node .github/pipeline/suite.ts plan
//   node .github/pipeline/suite.ts scan [--from <commit>]
//
// plan: whether the suite has to run, and which browsers stop a publish (job "Suite: plan").
// Reads:        itaca.json in the current folder ("pipeline.blocking"; without it, ["chromium"]).
// Environment:  GITHUB_EVENT_NAME, GITHUB_SHA, GITHUB_REPOSITORY.
//               GH_TOKEN with `actions: read`, used on a schedule only.
// Outputs:      run       "true" or "false". "false" only on a schedule, when main's own suite already passed
//                         on this commit on a first attempt: a quiet project runs nothing. Started by hand or
//                         called by Publish, it always runs.
//               blocking  the browsers whose failure fails the suite, as a JSON list: ["chromium","firefox"].
//                         Chromium is always in it.
//               sha       the commit the plan is for (GITHUB_SHA).
//
// scan: which commits the secret scan reads (job "Suite: checks"): the ones after the last release
// (`release-*`, the tag Publish puts on what it published), since a suite read everything before it on the
// way to that release; before the first release, main's whole history.
// --from        a commit to start after instead, when it comes later than the last release: for a false
//               positive in history that no new commit can remove. Its full id, written in suite.yml in a
//               pull request Itaca engineering reviews, with the reason in docs/DECISIONS.md.
// Reads:        the checkout's history and tags, which must be whole (`fetch-depth: 0`).
// Environment:  GITHUB_SHA.
// Outputs:      scan      "true", or "false" when there is nothing new to read: the commit is that release.
//               base      where the scan starts (TruffleHog's `base`): a commit, or empty for the whole history.
//
// Exit:         0, or 1 on an error (GitHub's API, a browser itaca.json names that doesn't exist, a shallow
//               checkout, a --from that isn't in the history of the commit being tested).
import {
  BROWSERS,
  MAIN,
  RELEASE_TAG,
  command,
  commitOf,
  env,
  git,
  gitTry,
  greenSuite,
  isSha,
  list,
  parseArgs,
  readSettings,
  repository,
  setOutput,
  short,
  summary,
  workflowRuns,
  type Browser,
  type Settings,
  type WorkflowRun,
} from "./lib.ts";

export type Plan = { run: boolean; blocking: Browser[]; green?: WorkflowRun };

/** The plan for a commit. `runs` are the suite's runs on it, and only matter on a schedule. */
export function plan({
  event,
  repo,
  sha,
  settings,
  runs,
}: {
  event: string;
  repo: string;
  sha: string;
  settings: Settings;
  runs: WorkflowRun[];
}): Plan {
  const green = event === "schedule" ? greenSuite(runs, repo, sha) : undefined;
  return { run: !green, blocking: settings.blocking, ...(green ? { green } : {}) };
}

function planCommand(): void {
  const event = env("GITHUB_EVENT_NAME");
  const sha = env("GITHUB_SHA");
  const repo = repository();
  const settings = readSettings();
  const runs =
    event === "schedule"
      ? workflowRuns(repo, "suite.yml", { head_sha: sha, branch: MAIN, status: "success" })
      : [];
  const planned = plan({ event, repo, sha, settings, runs });

  setOutput("run", String(planned.run));
  setOutput("blocking", JSON.stringify(planned.blocking));
  setOutput("sha", sha);
  if (planned.green) {
    summary(
      `\`${short(sha)}\` already passed the release suite ([run ${planned.green.run_number}](${planned.green.html_url})): nothing to run.`,
    );
    return;
  }
  const reported = BROWSERS.filter((browser) => !planned.blocking.includes(browser));
  summary(
    `Testing \`${short(sha)}\`. A failure in ${list(planned.blocking)} stops a publish` +
      (reported.length
        ? `; one in ${list(reported)} is reported and doesn't (\`pipeline.blocking\` in itaca.json).`
        : "."),
  );
}

// --- What the secret scan reads ---

/** A release tag and the commit it's on. */
export type Release = { tag: string; sha: string };

/** Whether to scan, from where (`base`; none: the whole history), and what that is in words. */
export type ScanRange = { scan: boolean; base?: string; reads: string };

/**
 * Which commits the secret scan reads, up to `head`. `release` is the nearest release in head's history;
 * `from` is the commit suite.yml names, and `fromIsLater` whether that release is in from's history.
 */
export function scanRange({
  head,
  release,
  from,
  fromIsLater = false,
}: {
  head: string;
  release?: Release;
  from?: string;
  fromIsLater?: boolean;
}): ScanRange {
  const start =
    from && (!release || fromIsLater)
      ? { sha: from, name: `\`${short(from)}\` (\`--from\` in suite.yml)` }
      : release
        ? { sha: release.sha, name: release.tag }
        : undefined;
  if (!start)
    return {
      scan: true,
      reads: `main's whole history up to \`${short(head)}\`: there is no release in it yet`,
    };
  if (start.sha === head)
    return {
      scan: false,
      reads: `nothing: \`${short(head)}\` is ${start.name}, and a suite already read everything up to it`,
    };
  return {
    scan: true,
    base: start.sha,
    reads: `the commits after ${start.name} up to \`${short(head)}\``,
  };
}

/** The nearest release in a commit's history, from the checkout's tags. */
function lastRelease(head: string): Release | undefined {
  const found = gitTry(["describe", "--tags", "--abbrev=0", "--match", "release-[0-9]*", head]);
  const tag = found.stdout.trim();
  if (found.status !== 0 || !RELEASE_TAG.test(tag)) return undefined;
  const sha = commitOf(`refs/tags/${tag}`);
  return sha ? { tag, sha } : undefined;
}

const isAncestor = (older: string, newer: string): boolean =>
  gitTry(["merge-base", "--is-ancestor", older, newer]).status === 0;

function scanCommand(argv: string[]): void {
  const { options } = parseArgs(argv, { options: ["from"] });
  const head = env("GITHUB_SHA");
  if (git(["rev-parse", "--is-shallow-repository"]).trim() !== "false") {
    throw new Error(
      "The secret scan needs main's whole history and its tags: check out with `fetch-depth: 0`.",
    );
  }
  if (commitOf(head) !== head) throw new Error(`${head} isn't a commit in this checkout.`);
  const from = options.from;
  if (from !== undefined) {
    if (!isSha(from))
      throw new Error(
        `--from takes a commit's full id (40 characters, 0-9 and a-f), not ${JSON.stringify(from.slice(0, 80))}.`,
      );
    if (commitOf(from) !== from || !isAncestor(from, head))
      throw new Error(
        `--from ${short(from)} isn't in the history of ${short(head)}, the commit being tested.`,
      );
  }
  const release = lastRelease(head);
  const range = scanRange({
    head,
    release,
    from,
    fromIsLater: Boolean(from && release && isAncestor(release.sha, from)),
  });

  setOutput("scan", String(range.scan));
  setOutput("base", range.base ?? "");
  const count = range.scan
    ? Number(git(["rev-list", "--count", range.base ? `${range.base}..${head}` : head]).trim())
    : 0;
  summary(
    `The secret scan reads ${range.reads}${range.scan ? ` (${count} commit${count === 1 ? "" : "s"})` : ""}.`,
  );
}

if (import.meta.main) {
  command(() => {
    const [action, ...rest] = process.argv.slice(2);
    if (action === "plan") planCommand();
    else if (action === "scan") scanCommand(rest);
    else throw new Error("Usage: node .github/pipeline/suite.ts plan | scan [--from <commit>]");
  });
}

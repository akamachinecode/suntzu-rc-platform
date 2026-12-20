// The release notes of a publish: which pull requests it put in production, the release tag and the
// GitHub release (.github/workflows/publish.yml, job "Release notes"; docs/DEPLOY.md).
//
//   node .github/pipeline/notes.ts --sha <commit> [--previous <commit>]
//
// --sha         the commit production runs now: the output `sha` of `gate.ts publish`.
// --previous    the commit it ran before: the output `previous` of `gate.ts publish`. Empty or missing on
//               the first publish.
// Environment:  GITHUB_REPOSITORY, GITHUB_RUN_NUMBER.
//               GH_TOKEN with `contents: write` (the tag and the release) and `pull-requests: read`.
//               GITHUB_RUN_ID and GITHUB_SERVER_URL, for the links.
// Does:         lists the pull requests merged into main between the two commits, then creates the tag
//               `release-<YYYY-MM-DD>-<run number>` (the date in UTC) on --sha and the GitHub release with
//               that list. When --sha is behind --previous (a rollback), the list is what left production.
//               Run again in the same Publish run, it edits that release instead of adding one.
//               It reads the 500 closed pull requests updated last: an older one isn't listed.
// Outputs:      tag  the release tag.
//               url  the release's page.
// Exit:         0, or 1 on an error (GitHub's API, a commit that isn't 40 hexadecimal characters).
import {
  MAIN,
  RELEASE_TAG,
  api,
  command,
  env,
  find,
  isSha,
  pages,
  parseArgs,
  plain,
  repository,
  runUrl,
  serverUrl,
  setOutput,
  short,
  summary,
} from "./lib.ts";

/** A pull request, as GitHub lists it (the fields the notes read). An open one has no `merged_at`. */
export type Pull = {
  number: number;
  title: string;
  html_url: string;
  merged_at: string | null;
  merge_commit_sha: string | null;
};

/** What a publish did to production, compared with the publish before it. */
export type Direction = "first" | "forward" | "same" | "rollback";

/** `release-2026-12-01-7`: the day (UTC) and the Publish run's number. */
export function releaseTag(date: Date, runNumber: string | number): string {
  return `release-${date.toISOString().slice(0, 10)}-${runNumber}`;
}

/** The tag a Publish run already made, among the repository's tags. */
export function tagOfRun(tags: string[], runNumber: string | number): string | undefined {
  return tags.find((tag) => tag.match(RELEASE_TAG)?.[1] === String(runNumber));
}

/** The pull requests whose merge is one of these commits, in the order they were merged. */
export function mergedIn(commits: string[], pulls: Pull[]): Pull[] {
  const range = new Set(commits);
  return pulls
    .filter((pull) => pull.merged_at && pull.merge_commit_sha && range.has(pull.merge_commit_sha))
    .sort((a, b) => String(a.merged_at).localeCompare(String(b.merged_at)) || a.number - b.number);
}

/** The text of the release. Titles are other people's text: they're shown as plain words. */
export function releaseNotes({
  sha,
  previous,
  direction,
  pulls,
  repoUrl,
  run,
}: {
  sha: string;
  previous?: string;
  direction: Direction;
  pulls: Pull[];
  repoUrl: string;
  run?: string;
}): string {
  const lines: string[] = [];
  const listed = pulls.map((pull) => `- [#${pull.number}](${pull.html_url}) ${plain(pull.title)}`);
  if (direction === "first") {
    lines.push(
      `The first publish from this pipeline. Production runs \`${short(sha)}\`, with everything \`main\` had up to it.`,
    );
  } else if (direction === "same") {
    lines.push(
      `Production runs \`${short(sha)}\`, the same commit as the publish before: nothing new.`,
    );
  } else if (direction === "rollback") {
    lines.push(
      `Production went back to \`${short(sha)}\` ([what changed after it](${repoUrl}/compare/${sha}...${previous})).`,
      "",
    );
    lines.push(
      listed.length
        ? "These pull requests are in `main` and no longer in production. They go out again with the next publish, unless they're reverted first:"
        : "No pull request was merged between the two commits.",
      "",
      ...listed,
    );
  } else {
    lines.push(
      `Production runs \`${short(sha)}\` ([what changed since the publish before](${repoUrl}/compare/${previous}...${sha})).`,
      "",
    );
    lines.push(
      listed.length
        ? "Pull requests published:"
        : "No pull request was merged since the publish before.",
      "",
      ...listed,
    );
  }
  if (run) lines.push("", `Published by [this run](${run}).`);
  return lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

type Comparison = { status: string; commits: string[] };

/** The commits `head` has and `base` doesn't (up to 1000), and how the two stand. */
function compare(repo: string, base: string, head: string): Comparison {
  let status = "";
  const commits = pages<string>(`repos/${repo}/compare/${base}...${head}`, {}, (page) => {
    const answer = page as { status: string; commits: { sha: string }[] };
    status = answer.status;
    return answer.commits.map((commit) => commit.sha);
  });
  return { status, commits };
}

function notesCommand(argv: string[]): void {
  const { options } = parseArgs(argv, { options: ["sha", "previous"] });
  const { sha, previous } = options;
  if (!sha || !isSha(sha) || (previous && !isSha(previous)))
    throw new Error(
      "Usage: node .github/pipeline/notes.ts --sha <commit> [--previous <commit>], with whole commit ids (40 characters).",
    );
  const repo = repository();
  const runNumber = env("GITHUB_RUN_NUMBER");

  let direction: Direction = "first";
  let commits: string[] = [];
  if (previous === sha) direction = "same";
  else if (previous) {
    const forward = compare(repo, previous, sha);
    direction =
      forward.status === "behind"
        ? "rollback"
        : forward.status === "identical"
          ? "same"
          : "forward";
    commits = direction === "rollback" ? compare(repo, sha, previous).commits : forward.commits;
  }
  const closed = commits.length
    ? pages<Pull>(
        `repos/${repo}/pulls`,
        { state: "closed", base: MAIN, sort: "updated", direction: "desc" },
        undefined,
        5,
      )
    : [];
  const pulls = mergedIn(commits, closed);
  const body = releaseNotes({
    sha,
    previous,
    direction,
    pulls,
    repoUrl: `${serverUrl()}/${repo}`,
    run: runUrl(),
  });

  const tags = api<{ ref: string }[]>(`repos/${repo}/git/matching-refs/tags/release-`).map((tag) =>
    tag.ref.replace("refs/tags/", ""),
  );
  const tag = tagOfRun(tags, runNumber) ?? releaseTag(new Date(), runNumber);
  const name = direction === "rollback" ? `${tag} (rollback)` : tag;
  const existing = find<{ id: number }>(`repos/${repo}/releases/tags/${tag}`);
  const release = existing
    ? api<{ html_url: string }>(`repos/${repo}/releases/${existing.id}`, {
        method: "PATCH",
        body: { name, body },
      })
    : api<{ html_url: string }>(`repos/${repo}/releases`, {
        method: "POST",
        body: { tag_name: tag, target_commitish: sha, name, body, make_latest: "true" },
      });

  setOutput("tag", tag);
  setOutput("url", release.html_url);
  summary(`### Release [${tag}](${release.html_url})\n\n${body}`);
}

if (import.meta.main) command(() => notesCommand(process.argv.slice(2)));

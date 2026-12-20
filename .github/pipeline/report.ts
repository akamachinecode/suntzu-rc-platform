// What staging shows, told to each pull request and to the run (.github/workflows/staging.yml, job
// "Report", which runs whatever the other jobs did; docs/DEPLOY.md).
//
//   node .github/pipeline/report.ts --staging <dir>/staging.json --deploy <result> [--website <result>] [--images <result>]
//
// --staging     the file compose.ts wrote.
// --deploy      the result of "Deploy to staging". --website and --images: the results of "Build the
//               website" and "Build the images", for the ones the stack has. Each as GitHub gives it in
//               `needs.<job>.result`: success, failure, cancelled or skipped.
// Reads:        infra/staging.tfvars.json in the current folder ("hosts": staging's addresses).
// Environment:  GITHUB_REPOSITORY. GH_TOKEN with `pull-requests: write`.
//               GITHUB_RUN_ID and GITHUB_SERVER_URL, for the link to the run.
// Does:
//   - Writes the composition in the run's summary: what is on staging, what was left out and why.
//   - Keeps one comment on each labelled pull request, found by its hidden first line
//     (`<!-- itaca:staging state=<state> -->`, written by a bot) and edited in place. It says the pull
//     request is on staging, with the addresses and what it's shown beside; or why it isn't (waiting for
//     Checks, touches `infra/`, conflicts…); or that the build or the deploy failed with it in, and
//     staging goes back to main.
//   - Edits the comment of a pull request that was on staging and isn't labelled or open any more.
//   - A cancelled run (a newer one replaced it) writes the summary and leaves the comments alone.
// Exit: 0, or 1 on an error (GitHub's API, no staging.json), after writing every comment it could.
import { existsSync } from "node:fs";
import {
  STAGING_LABEL,
  STAGING_VARS,
  api,
  command,
  list,
  pages,
  parseArgs,
  plain,
  readJson,
  repository,
  runUrl,
  short,
  summary,
} from "./lib.ts";
import { labelled, type Composition, type PullRequest, type Skipped } from "./compose.ts";

/** How the run ended for staging: the composition is on it, it failed (building or deploying), or it was cancelled. */
export type Verdict = { state: "on" | "failed" | "cancelled"; step?: "build" | "deploy" };
/** A comment on a pull request, as GitHub lists it. */
export type Comment = {
  id: number;
  body: string;
  user: { type: string } | null;
  issue_url?: string;
};
/** The comment a pull request should have. `state` goes in its hidden first line. */
export type Wanted = { state: string; body: string };
export type Context = { hosts: string[]; run?: string };

const MARKER = /<!-- itaca:staging state=([\w-]+) -->/;

/** The verdict, from the jobs' results. Only a successful deploy puts the composition on staging. */
export function verdict(results: { website?: string; images?: string; deploy?: string }): Verdict {
  if (results.website === "failure" || results.images === "failure")
    return { state: "failed", step: "build" };
  if (results.deploy === "failure") return { state: "failed", step: "deploy" };
  return results.deploy === "success" ? { state: "on" } : { state: "cancelled" };
}

/** The state a comment of ours says, or nothing for anyone else's comment. */
export function stateOf(comment: Comment): string | undefined {
  return comment.user?.type === "Bot" ? comment.body.match(MARKER)?.[1] : undefined;
}

/** Our comment among a pull request's: the first one a bot wrote with the marker. */
export function ownComment(comments: Comment[]): Comment | undefined {
  return comments.find((comment) => stateOf(comment));
}

const pulls = (numbers: number[]): string => list(numbers.map((number) => `#${number}`));

const KINDS: Record<string, string> = {
  ".github/": "the workflows and their scripts (`.github/`)",
  "infra/": "the infrastructure (`infra/`)",
  Dockerfile: "a `Dockerfile`",
  ".dockerignore": "a `.dockerignore`",
  migrations: "a database migration",
};

const files = (paths: string[] | undefined): string =>
  paths?.length ? `\n\n${paths.map((file) => `- ${plain(file, 200)}`).join("\n")}` : "";

/** Why a pull request was left out, for its comment. */
function why(skipped: Skipped, staging: Composition): { title: string; text: string } {
  const before = staging.included
    .filter((pull) => pull.number < skipped.number)
    .map((pull) => pull.number);
  switch (skipped.reason) {
    case "checks":
      return {
        title: "Not on staging yet",
        text: "It's waiting for Checks: staging takes the newest commit of a pull request that passed them, and none has yet. It's shown by itself when they pass.",
      };
    case "paths":
      return {
        title: "Not on staging",
        text:
          `This pull request changes ${list((skipped.kinds ?? []).map((kind) => KINDS[kind] ?? kind))}, and staging takes those from \`main\` only. It's shown on staging once it's merged.` +
          (skipped.kinds?.includes("migrations")
            ? " A change that needs a migration is sent in two steps: the migration first, adding only, in a pull request of its own."
            : "") +
          files(skipped.paths),
      };
    case "conflict":
      return skipped.with === "pulls"
        ? {
            title: "Not on staging",
            text: `It conflicts with the pull requests shown before it (${pulls(before)}), though not with \`main\`. It's shown when one of them is merged or taken off staging, or when the branches no longer conflict.${files(skipped.paths)}`,
          }
        : {
            title: "Not on staging",
            text: `It conflicts with \`main\`. Bring \`main\` into the branch and resolve it: it's shown when Checks pass again.${files(skipped.paths)}`,
          };
    case "fork":
      return {
        title: "Not on staging",
        text: "It comes from another repository (a fork). Staging only shows branches of this repository.",
      };
    case "bot":
      return {
        title: "Not on staging",
        text: "It was opened by a bot. Staging only shows pull requests a person opened.",
      };
    case "base":
      return {
        title: "Not on staging",
        text: `It goes into the branch ${plain(skipped.base ?? "")}, not \`main\`. Staging shows \`main\` plus the pull requests into it.`,
      };
    case "compose-off":
      return {
        title: "Not on staging",
        text: 'This project\'s staging shows `main` only (`"compose": false` under `pipeline` in `itaca.json`).',
      };
    default:
      return {
        title: "Not on staging",
        text: "This Staging run was asked to show `main` only. The next one that isn't (after a merge, or a change of this label) shows it again.",
      };
  }
}

function page(state: string, title: string, text: string, context: Context): Wanted {
  const foot = `<sub>Written by the Staging workflow${context.run ? ` ([this run](${context.run}))` : ""}, and edited each time staging changes.</sub>`;
  return {
    state,
    body: `<!-- itaca:staging state=${state} -->\n### ${title}\n\n${text}\n\n${foot}`,
  };
}

/** The comment of a pull request of the composition. Nothing when the run was cancelled: a newer one will say. */
export function commentFor(
  number: number,
  staging: Composition,
  result: Verdict,
  context: Context,
): Wanted | undefined {
  if (result.state === "cancelled") return undefined;
  const skipped = staging.skipped.find((pull) => pull.number === number);
  if (skipped) {
    const { title, text } = why(skipped, staging);
    return page(skipped.reason, title, text, context);
  }
  const shown = staging.included.find((pull) => pull.number === number);
  if (!shown) return undefined;
  const others = staging.included
    .filter((pull) => pull.number !== number)
    .map((pull) => pull.number);
  if (result.state === "failed") {
    return page(
      "failed",
      result.step === "deploy"
        ? "Not on staging: the deploy failed"
        : "Not on staging: the build failed",
      `Staging couldn't be ${result.step === "deploy" ? "deployed" : "built"} with this pull request in it${others.length ? `, together with ${pulls(others)}` : ""}${context.run ? `: [the run](${context.run}) shows what failed` : ""}. Staging goes back to \`main\` by itself.\n\nTo try again: push a fix (it's picked up when Checks pass), or remove the \`${STAGING_LABEL}\` label and add it again.`,
      context,
    );
  }
  return page(
    "on",
    "On staging",
    `Commit \`${short(shown.head)}\` of this pull request is on staging, on top of \`main\`${others.length ? ` and together with ${pulls(others)}` : ""}.` +
      (context.hosts.length ? `\n\n${context.hosts.map((host) => `- ${host}`).join("\n")}` : "") +
      `\n\nStaging shows \`main\` plus every open pull request labelled \`${STAGING_LABEL}\`, so a change is seen beside the others. Production only gets what is merged into \`main\` and published.`,
    context,
  );
}

/** The comment of a pull request that has one from before and is no longer labelled and open. Nothing while it still is. */
export function goneComment(pull: PullRequest, context: Context): Wanted | undefined {
  if (pull.merged)
    return page(
      "gone",
      "Merged",
      "This pull request is part of `main` now, which staging always shows.",
      context,
    );
  if (pull.state !== "open")
    return page(
      "gone",
      "Not on staging",
      "This pull request was closed, so staging stopped showing it.",
      context,
    );
  if (labelled(pull)) return undefined;
  return page(
    "gone",
    "Not on staging",
    `This pull request no longer has the \`${STAGING_LABEL}\` label, so staging stopped showing it.`,
    context,
  );
}

/**
 * What to do with a pull request's comment. One that says the build failed stays through the run that
 * puts staging back on main, which would only say "main only".
 */
export function change(
  existing: Comment | undefined,
  wanted: Wanted | undefined,
): "create" | "update" | "keep" {
  if (!wanted) return "keep";
  if (!existing) return "create";
  if (existing.body === wanted.body) return "keep";
  return stateOf(existing) === "failed" && wanted.state === "main-only" ? "keep" : "update";
}

/** Among the repository's recent comments: ours on pull requests that aren't in this composition and don't say "gone" yet. */
export function stale(
  recent: Comment[],
  inComposition: number[],
): { number: number; comment: Comment }[] {
  const seen = new Set(inComposition);
  const found: { number: number; comment: Comment }[] = [];
  for (const comment of recent) {
    const number = Number(comment.issue_url?.match(/\/issues\/(\d+)$/)?.[1]);
    const state = stateOf(comment);
    if (!number || seen.has(number) || !state) continue;
    seen.add(number);
    if (state !== "gone") found.push({ number, comment });
  }
  return found;
}

const SHORT_WHY: Record<string, string> = {
  checks: "waiting for Checks",
  fork: "from a fork",
  bot: "opened by a bot",
  base: "doesn't go into main",
  "compose-off": '"compose" is false in itaca.json',
  "main-only": "this run shows main only",
};

/** The run's summary: the composition, how the run ended, and the addresses. */
export function runSummary(staging: Composition, result: Verdict, hosts: string[]): string {
  const count = staging.included.length;
  const what = `\`main\`${count ? ` and ${count} pull request${count > 1 ? "s" : ""}` : " only"}`;
  const title =
    result.state === "on"
      ? `### Staging shows ${what}`
      : result.state === "failed"
        ? `### ✗ Staging wasn't updated: the ${result.step} failed with ${what}${count ? ". It goes back to `main` by itself" : ""}`
        : `### Staging: this run didn't deploy (${what})`;
  const rows = [
    ...staging.included.map(
      (pull) =>
        `| [#${pull.number}](${pull.url}) ${plain(pull.title, 80)} | ${result.state === "on" ? "on staging" : "in this composition"}, at \`${short(pull.head)}\` |`,
    ),
    ...staging.skipped.map((pull) => {
      const reason =
        pull.reason === "paths"
          ? `changes ${(pull.kinds ?? []).join(", ")}`
          : pull.reason === "conflict"
            ? `conflicts with ${pull.with === "pulls" ? "the pull requests before it" : "main"}`
            : (SHORT_WHY[pull.reason] ?? pull.reason);
      return `| [#${pull.number}](${pull.url}) ${plain(pull.title, 80)} | left out: ${reason} |`;
    }),
  ];
  return [
    title,
    "",
    ...(rows.length
      ? ["| Pull request | |", "| --- | --- |", ...rows, ""]
      : [`No open pull request has the \`${STAGING_LABEL}\` label.`, ""]),
    ...(result.state === "on" && hosts.length ? [hosts.join(" · "), ""] : []),
    `\`main\` at \`${short(staging.main)}\` · composition \`${staging.composition}\` · image tag \`${staging.tag}\``,
  ].join("\n");
}

// --- The command: reads GitHub, asks the functions above, writes the comments ---

function stagingHosts(): string[] {
  if (!existsSync(STAGING_VARS)) return [];
  const hosts = (readJson(STAGING_VARS) as { hosts?: Record<string, unknown> }).hosts ?? {};
  return Object.values(hosts).flatMap((host) =>
    typeof host === "string" && host ? [`https://${host}`] : [],
  );
}

function write(
  repo: string,
  number: number,
  existing: Comment | undefined,
  wanted: Wanted | undefined,
): void {
  const todo = change(existing, wanted);
  if (todo === "create")
    api(`repos/${repo}/issues/${number}/comments`, {
      method: "POST",
      body: { body: wanted?.body },
    });
  else if (todo === "update")
    api(`repos/${repo}/issues/comments/${existing?.id}`, {
      method: "PATCH",
      body: { body: wanted?.body },
    });
  console.log(
    `#${number}: comment ${todo === "keep" ? "left as it is" : `${todo}d`}${wanted ? ` (${wanted.state})` : ""}.`,
  );
}

function reportCommand(argv: string[]): void {
  const { options } = parseArgs(argv, { options: ["staging", "website", "images", "deploy"] });
  if (!options.staging || !options.deploy)
    throw new Error(
      "Usage: node .github/pipeline/report.ts --staging <dir>/staging.json --deploy <result> [--website <result>] [--images <result>]",
    );
  if (!existsSync(options.staging))
    throw new Error(
      `${options.staging} isn't there: the composition wasn't made, so there's nothing to report.`,
    );
  const staging = readJson(options.staging) as Composition;
  const result = verdict(options);
  const context: Context = { hosts: stagingHosts(), run: runUrl() };
  summary(runSummary(staging, result, context.hosts));
  if (result.state === "cancelled") return;

  const repo = repository();
  const numbers = [...staging.included, ...staging.skipped].map((pull) => pull.number);
  const errors: string[] = [];
  const attempt = (what: string, body: () => void) => {
    try {
      body();
    } catch (error) {
      errors.push(`${what}: ${(error as Error).message}`);
    }
  };
  for (const number of numbers) {
    attempt(`#${number}`, () =>
      write(
        repo,
        number,
        ownComment(pages<Comment>(`repos/${repo}/issues/${number}/comments`, {})),
        commentFor(number, staging, result, context),
      ),
    );
  }
  // Pull requests that were on staging and left it: unlabelled, closed or merged since.
  attempt("pull requests that left staging", () => {
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const recent = pages<Comment>(
      `repos/${repo}/issues/comments`,
      { sort: "updated", direction: "desc", since },
      undefined,
      3,
    );
    for (const { number, comment } of stale(recent, numbers)) {
      attempt(`#${number}`, () =>
        write(
          repo,
          number,
          comment,
          goneComment(api<PullRequest>(`repos/${repo}/pulls/${number}`), context),
        ),
      );
    }
  });
  if (errors.length) throw new Error(`Some comments couldn't be written. ${errors.join(" ")}`);
}

if (import.meta.main) command(() => reportCommand(process.argv.slice(2)));

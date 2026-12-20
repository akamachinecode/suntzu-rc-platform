// Whether a pull request's event should start Staging: its Checks just passed, or its `staging` label
// changed (.github/workflows/ci.yml, job "Show on staging", and staging-label.yml; docs/DEPLOY.md).
//
//   node .github/pipeline/request.ts [<number>]
//
// The pull request:  the argument, or PR_NUMBER, or the one of the event that started the run.
// The event:         GITHUB_EVENT_PATH (a `pull_request` event), read for its action and its label only.
//                    The pull request itself is read from GitHub now, never from the event, so a label
//                    added while Checks ran counts.
// Reads:             itaca.json in the current folder, when it's there ("pipeline.compose").
// Environment:       GITHUB_REPOSITORY. GH_TOKEN with `pull-requests: read`.
// Output:
//   dispatch   "true" when Staging should run. The workflow then starts it, on main, in a step of its own
//              with `actions: write`: `gh workflow run staging.yml --ref main`.
//   reason     why, in a sentence.
// It says "true" when the pull request is from this repository, into main and not opened by a bot, the
// project composes staging, and:
//   - `labeled` or `unlabeled`: the label is `staging` and the pull request is open;
//   - `closed`: it has the label and wasn't merged (a merge is a push to main, which starts Staging itself);
//   - anything else (Checks passed on a push): it's open and has the label now.
// Exit: 0, or 1 on an error (GitHub's API, no pull request number).
import { existsSync } from "node:fs";
import {
  STAGING_LABEL,
  api,
  command,
  parseArgs,
  readJson,
  readSettings,
  repository,
  setOutput,
} from "./lib.ts";
import { labelled, notEligible, type PullRequest } from "./compose.ts";

/** What started the run: the event's action, and the label it was about. */
export type Trigger = { action?: string; label?: string };

/** Whether to start Staging for this pull request, and why. `pull` is the pull request as it is now. */
export function request({
  pull,
  trigger,
  repo,
  compose,
}: {
  pull: PullRequest;
  trigger: Trigger;
  repo: string;
  compose: boolean;
}): { dispatch: boolean; reason: string } {
  const no = (reason: string) => ({ dispatch: false, reason });
  const yes = (reason: string) => ({ dispatch: true, reason });
  if (!compose)
    return no('This project\'s staging shows main only ("compose": false in itaca.json).');
  const out = notEligible(pull, repo)?.reason;
  if (out === "fork")
    return no(
      "The pull request comes from another repository: staging only shows this one's branches.",
    );
  if (out === "bot") return no("The pull request was opened by a bot: staging doesn't show those.");
  if (out) return no("The pull request doesn't go into main.");

  const open = pull.state === "open";
  if (trigger.action === "labeled" || trigger.action === "unlabeled") {
    if (trigger.label !== STAGING_LABEL) return no(`The label isn't \`${STAGING_LABEL}\`.`);
    if (!open) return no("The pull request is closed.");
    return yes(
      trigger.action === "labeled"
        ? `It got the \`${STAGING_LABEL}\` label.`
        : `It lost the \`${STAGING_LABEL}\` label: staging stops showing it.`,
    );
  }
  if (trigger.action === "closed") {
    if (pull.merged) return no("It was merged: the push to main starts Staging.");
    return labelled(pull)
      ? yes("It was closed while on staging: staging stops showing it.")
      : no(`It doesn't have the \`${STAGING_LABEL}\` label.`);
  }
  if (!open) return no("The pull request is closed.");
  return labelled(pull)
    ? yes(`Checks passed and it has the \`${STAGING_LABEL}\` label.`)
    : no(`It doesn't have the \`${STAGING_LABEL}\` label.`);
}

function requestCommand(argv: string[]): void {
  const { rest } = parseArgs(argv, {});
  const eventFile = process.env.GITHUB_EVENT_PATH;
  const event = (eventFile && existsSync(eventFile) ? readJson(eventFile) : {}) as {
    action?: string;
    label?: { name?: string };
    number?: number;
    pull_request?: { number?: number };
  };
  const number = String(
    rest[0] ?? process.env.PR_NUMBER ?? event.pull_request?.number ?? event.number ?? "",
  );
  if (!/^\d+$/.test(number))
    throw new Error(
      "Usage: node .github/pipeline/request.ts <pull request number> (or PR_NUMBER, or a pull_request event).",
    );
  const repo = repository();
  const pull = api<PullRequest>(`repos/${repo}/pulls/${number}`);
  const decision = request({
    pull,
    trigger: { action: event.action, label: event.label?.name },
    repo,
    compose: readSettings().compose,
  });
  setOutput("dispatch", String(decision.dispatch));
  setOutput("reason", decision.reason);
}

if (import.meta.main) command(() => requestCommand(process.argv.slice(2)));

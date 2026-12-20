// Limits for AI agents (AGENTS.md, "Limits"). A PreToolUse hook on Bash, with no dependencies; Node runs
// the TypeScript directly. `.claude/settings.json` has the rules Claude Code checks itself (reading
// `.env` files asks first; npm, yarn and bun installs are denied). This hook covers what those rules
// can't express, in every form a command can take (`git -C . push`, `terraform -chdir=infra apply`,
// several commands joined with `&&`):
//
//   - npm, yarn and bun installs: blocked. pnpm only (golden rule 2).
//   - commands that read a `.env` file (`cat .env`, `grep KEY apps/api/.env.local`): ask the person first.
//     The Read rule in settings.json doesn't see shell commands. Writing one (`cp .env.example .env`,
//     `echo X=1 >> .env`) is fine.
//   - force pushes, and pushes that reach `main`: ask the person first.
//   - terraform / tofu apply, destroy and import: ask the person first.
//   - merging a pull request (`gh pr merge`, GitHub's API): ask the person first. A person approves every merge.
//   - starting the Publish workflow, which deploys production (`gh workflow run publish.yml`, GitHub's
//     API): blocked. A person presses that button.
//   - running a workflow again (`gh run rerun`): ask the person first. It can publish again, and a check
//     that failed is fixed at its cause.
//
// It only sees Bash commands in a Claude Code session opened in this project. Another tool, a session
// opened somewhere else or the GitHub website under the person's login aren't covered: GitHub can't
// tell an agent using a person's login from that person (docs/GITHUB.md, "What the limits don't cover").
//
// A project that needs an exception records it in `.claude/limits.json`, with the reason, in a pull
// request of its own reviewed by Itaca engineering:
//   { "allow": { "terraform": "<why the agent may apply without asking, and until when>" } }
// Keys: "installs", "env", "push", "terraform", "merge", "publish", "rerun".
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

export type Limit = "installs" | "env" | "push" | "terraform" | "merge" | "publish" | "rerun";
export type Verdict = { limit: Limit; decision: "deny" | "ask"; reason: string };

const MERGE: Verdict = {
  limit: "merge",
  decision: "ask",
  reason:
    "Merging is a person's decision: a person approves every merge, and only approved work goes into `main` (AGENTS.md, \"Git & GitHub\"). Ask the person before running it, and give them the pull request's link, its proof and anything still open.",
};
const PUBLISH: Verdict = {
  limit: "publish",
  decision: "deny",
  reason:
    "Publishing to production is a button a person presses: Actions → Publish → Run workflow (docs/DEPLOY.md). Give the person the link and say what would go out. Don't start it yourself.",
};
const RERUN: Verdict = {
  limit: "rerun",
  decision: "ask",
  reason:
    'Running a workflow again can publish again if it\'s a Publish run, and a check that failed is fixed at its cause, not run again until it passes (AGENTS.md, "How we work"). Ask the person first, and say which run and why.',
};

/** GraphQL mutations that merge a pull request, wherever they sit in a `gh api graphql` or `curl` line. */
const MERGE_MUTATION = /\b(mergePullRequest|enablePullRequestAutoMerge)\b/;

/** The Publish workflow, by file or by name. */
const isPublish = (word: string) => /^(.*\/)?publish(\.ya?ml)?$/i.test(word);

/** A call to GitHub's REST API (`gh api …`, `curl https://api.github.com/…`) that merges, publishes or runs a workflow again. */
function githubApi(args: string[], tool: "gh" | "curl"): Verdict | null {
  const text = args.join(" ");
  if (/\/actions\/workflows\/[^/\s]*publish[^/\s]*\/dispatches\b/i.test(text)) return PUBLISH;
  if (/\/actions\/(runs|jobs)\/\d+\/rerun(-failed-jobs)?\b/.test(text)) return RERUN;
  // Reading `…/pulls/12/merge` only asks GitHub whether it's merged: a call merges when it sends something.
  const sends =
    tool === "gh"
      ? args.some(
          (a, i) =>
            /^(-f|-F|--field|--raw-field|--input)(=|$)/.test(a) ||
            (/^(-X|--method)$/.test(a) && /^(PUT|POST)$/i.test(args[i + 1] ?? "")) ||
            /^(-X|--method=)(PUT|POST)$/i.test(a),
        )
      : args.some(
          (a, i) =>
            /^(-d|--data(-raw|-binary|-urlencode)?|--json)(=|$)/.test(a) ||
            (/^(-X|--request)$/.test(a) && /^(PUT|POST)$/i.test(args[i + 1] ?? "")) ||
            /^(-X|--request=)(PUT|POST)$/i.test(a),
        );
  if (sends && /\/pulls\/\d+\/merge\b|\/merges\b/.test(text)) return MERGE;
  return null;
}

const projectDir = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();

/** Wrappers that run the command after them (`timeout 60 terraform apply`). */
const WRAPPERS = new Set([
  "sudo",
  "command",
  "builtin",
  "nohup",
  "nice",
  "time",
  "timeout",
  "env",
  "exec",
  "stdbuf",
]);

/** The words of one simple command, without leading `VAR=value` assignments and wrappers. */
function words(part: string): string[] {
  const all = part
    .trim()
    .replace(/^[({\s]+/, "")
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.replace(/^["']|["']$/g, ""));
  let i = 0;
  while (i < all.length) {
    const w = all[i];
    if (/^\w+=/.test(w)) i++;
    else if (WRAPPERS.has(w)) {
      i++;
      // timeout's duration, nice's -n 10, env's options
      while (
        i < all.length &&
        (/^-/.test(all[i]) || /^\d+[smhd]?$/.test(all[i]) || /^\w+=/.test(all[i]))
      )
        i++;
    } else break;
  }
  return all.slice(i);
}

/** `.env` files with real values. `.env.example` is the documented, value-free copy. */
const ENV_FILE = /^\.env(\.local|\.[\w-]+\.local|\.(development|production|staging|test))?$/;

/** The `.env` files a command reads: every argument naming one, except where it's only written to. */
function readsEnv(w: string[]): boolean {
  const name = path.basename(w[0] ?? "");
  return w.some((word, i) => {
    if (i === 0) return false;
    const target = word.replace(/^\d?>>?/, "");
    if (!ENV_FILE.test(path.basename(target))) return false;
    const written = /^\d?>>?/.test(word) || /^\d?>>?$/.test(w[i - 1] ?? "");
    const destination = /^(cp|mv|install|touch)$/.test(name) && i === w.length - 1;
    return !written && !destination;
  });
}

function judgeWords(w: string[], branch: string | null): Verdict | null {
  const [program] = w;
  if (!program) return null;
  const name = path.basename(program);

  if (readsEnv(w)) {
    return {
      limit: "env",
      decision: "ask",
      reason:
        "This command reads a `.env` file, and its values would go to the AI provider as part of the conversation. Ask the person first, or use `.env.example`, which lists the names without the values.",
    };
  }

  if (
    (name === "npm" && /^(install|i|ci|add|isntall)$/.test(w[1] ?? "")) ||
    name === "yarn" ||
    (name === "bun" && /^(install|i|add)$/.test(w[1] ?? ""))
  ) {
    return {
      limit: "installs",
      decision: "deny",
      reason:
        "This project installs packages with pnpm only (AGENTS.md, golden rule 2): `pnpm add <package>`, or `pnpm add -D <package>` for development tools. npm, yarn and bun skip its supply-chain protections and leave a second lockfile.",
    };
  }

  if (name === "git") {
    let i = 1;
    while (i < w.length && w[i].startsWith("-"))
      i += /^-[Cc]$|^--(git-dir|work-tree|namespace)$/.test(w[i]) ? 2 : 1;
    if (w[i] !== "push") return null;
    const args = w.slice(i + 1);
    const options = args.filter((a) => a.startsWith("-"));
    const positional = args.filter((a) => !a.startsWith("-"));
    const force =
      options.some(
        (o) =>
          /^(-f|--force|--force-with-lease(=.*)?|--force-if-includes|--mirror)$/.test(o) ||
          /^-[a-zA-Z]*f/.test(o),
      ) || positional.some((p) => p.startsWith("+"));
    const refspecs = positional.slice(1);
    const toMain =
      options.some((o) => o === "--all" || o === "--mirror") ||
      refspecs.some((r) => /^\+?(?:[^:]*:)?(?:refs\/heads\/)?main$/.test(r)) ||
      (refspecs.length === 0 && branch === "main");
    if (!force && !toMain) return null;
    return {
      limit: "push",
      decision: "ask",
      reason: force
        ? "A force push rewrites history on GitHub and can throw away other people's work. Ask the person before running it, and say which branch it overwrites and why."
        : "This push reaches `main`, which holds approved work only: what's in `main` goes out at the next publish. Changes go to `main` through a pull request a person approves. Ask the person before running it, and say why it can't be a pull request.",
    };
  }

  if (name === "terraform" || name === "tofu") {
    let i = 1;
    while (i < w.length && w[i].startsWith("-")) i++;
    if (!/^(apply|destroy|import)$/.test(w[i] ?? "")) return null;
    return {
      limit: "terraform",
      decision: "ask",
      reason: `\`${name} ${w[i]}\` changes real infrastructure from this computer. Deploys run from GitHub (docs/DEPLOY.md). Ask the person before running it: say what it will change (show the plan) and why it can't wait for the deploy.`,
    };
  }

  if (name === "gh") {
    let i = 1;
    while (i < w.length && w[i].startsWith("-")) i += /^(-R|--repo|--hostname)$/.test(w[i]) ? 2 : 1;
    const [group, action] = [w[i], w[i + 1]];
    const rest = w.slice(i + 2);
    if (group === "pr" && action === "merge") return MERGE;
    if (group === "workflow" && action === "run" && rest.some(isPublish)) return PUBLISH;
    if (group === "run" && action === "rerun") return RERUN;
    if (group === "api") return githubApi(w.slice(i + 1), "gh");
    return null;
  }

  if (/^(curl|wget)$/.test(name) && w.some((a) => /api\.github\.com|\/api\/v3\//.test(a)))
    return githubApi(w.slice(1), "curl");
  return null;
}

/** The strictest verdict for a whole command line: every command joined by `&&`, `||`, `;`, `|` or newlines. */
export function judge(command: string, branch: string | null): Verdict | null {
  // A GraphQL mutation is quoted text with braces and parentheses in it, so it's looked for in the whole line.
  let found: Verdict | null =
    /\b(gh|curl|wget)\b/.test(command) && MERGE_MUTATION.test(command) ? MERGE : null;
  for (const part of command.split(/&&|\|\||[;|&\n]|\$\(|`/)) {
    const verdict = judgeWords(words(part), branch);
    if (verdict?.decision === "deny") return verdict;
    found ??= verdict;
  }
  return found;
}

function exceptions(): Partial<Record<Limit, string>> {
  try {
    const allow =
      (
        JSON.parse(readFileSync(path.join(projectDir, ".claude", "limits.json"), "utf8")) as {
          allow?: Record<string, unknown>;
        }
      ).allow ?? {};
    return Object.fromEntries(
      Object.entries(allow).filter(([, why]) => typeof why === "string" && why.trim()),
    ) as Partial<Record<Limit, string>>;
  } catch {
    return {};
  }
}

function currentBranch(): string | null {
  try {
    return (
      execFileSync("git", ["branch", "--show-current"], {
        cwd: projectDir,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim() || null
    );
  } catch {
    return null;
  }
}

if (import.meta.main) {
  let input: { tool_input?: { command?: unknown } } = {};
  try {
    input = JSON.parse(readFileSync(0, "utf8")) as typeof input;
  } catch {
    // no input: nothing to judge
  }
  const command = String(input.tool_input?.command ?? "");
  const verdict = command ? judge(command, currentBranch()) : null;
  if (verdict && !exceptions()[verdict.limit]) {
    console.log(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: verdict.decision,
          permissionDecisionReason: `Limit (AGENTS.md, "Limits"): ${verdict.reason}`,
        },
      }),
    );
  }
}

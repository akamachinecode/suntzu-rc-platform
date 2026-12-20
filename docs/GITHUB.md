# GitHub

Repository: `akamachinecode/suntzu-rc-platform` (renamed from `rc-landing`; **public** since 2026-11-09, so the ruleset, environment protection and security features below are on), in the owner's personal GitHub account rather than the Itaca organisation (`DECISIONS.md`, 2026-10-29 and 2026-11-09).

## 1. Create the repository (if `create-itaca` didn't)

```bash
gh auth login
gh repo create akamachinecode/rc-landing --private --source . --remote origin --push
```

## 2. Protect `main`

`main` holds approved work only: what goes out at the next publish ([`DEPLOY.md`](./DEPLOY.md)). Require pull requests and a green CI before merging. The required checks are CI's two jobs, `Checks` and `End-to-end tests`. In a personal account, rulesets on a private repository need **GitHub Pro**; on GitHub Free the call below answers 403 and `main` stays unprotected. Applied on 2026-11-09, when the repository went public.

```bash
gh api -X POST repos/akamachinecode/suntzu-rc-platform/rulesets --input - <<'JSON'
{
  "name": "main",
  "target": "branch",
  "enforcement": "active",
  "conditions": { "ref_name": { "include": ["~DEFAULT_BRANCH"], "exclude": [] } },
  "rules": [
    { "type": "deletion" },
    { "type": "non_fast_forward" },
    { "type": "pull_request", "parameters": { "required_approving_review_count": 0, "dismiss_stale_reviews_on_push": true, "require_code_owner_review": false, "require_last_push_approval": false, "required_review_thread_resolution": false } },
    { "type": "required_status_checks", "parameters": { "strict_required_status_checks_policy": false, "required_status_checks": [{ "context": "Checks" }, { "context": "End-to-end tests" }] } }
  ]
}
JSON
```

**With the stack upgrade to create-itaca 0.16.0,** CI's jobs are `Checks` and `End-to-end tests`, so the existing ruleset (ID `26865524`) must require those two instead of the old names ("Format, lint, typecheck, build", "Static analysis", "Secret scan"). That's a repository setting, so it's the owner's step, once the upgrade's pull request is green and just before merging it: the same JSON with `gh api -X PUT repos/akamachinecode/suntzu-rc-platform/rulesets/26865524 --input -`. Consider "Accessibility (axe in four browsers)" too.

Raise `required_approving_review_count` to `1` once an Itaca engineer is assigned to the project.

**Code owners.** `.github/CODEOWNERS` names who reviews the files that judge or deploy every change: `.claude/` (the agents' skills and hooks), `REVIEW.md`, `docs/CHECKS.md`, `.github/`, `infra/`, `pnpm-workspace.yaml` and `.semgrepignore`. The template gives them to `@ITACA-TECHNOLOGIES/engineering`; this repository is in the owner's personal account, so they're the owner's. `require_code_owner_review` stays **off** on purpose: GitHub never counts the author's own approval, and the owner (or an agent working as the owner) opens most pull requests, so turning it on would block them. Turn it on when a second maintainer or an Itaca engineer joins (`docs/DECISIONS.md`, 2026-11-18).

## 3. Security features

In **Settings → Advanced Security** (or `Code security`):

- Dependabot alerts and Dependabot security updates: **on** (version updates are configured in `.github/dependabot.yml`).
- Secret scanning and push protection: **on** where the plan allows it. CI also runs TruffleHog on every push.
- Code scanning (CodeQL) default setup: **on** where the plan allows it.
- Private vulnerability reporting: **on**. `SECURITY.md` sends reporters there.

## 4. Community (spec 0007)

Set up on 2026-11-10 so anyone can take part (`CONTRIBUTING.md`):

- **Licence:** `LICENSE` (MIT); GitHub shows it in the sidebar. Content and brand terms are in the README, "Licence".
- **Discussions: on**, for questions and ideas (`gh api -X PATCH repos/akamachinecode/suntzu-rc-platform -F has_discussions=true`). Issues are for bugs.
- **Issue forms:** `.github/ISSUE_TEMPLATE/` has the bug report; blank issues are off, and questions and security reports are sent to Discussions and private reporting.
- **Reviewers:** `.github/CODEOWNERS` asks `akamachinecode` to review every pull request. It doesn't block merging (`require_code_owner_review` is off in the ruleset).
- **Reported content:** in **Settings → Moderation options → Reported content**, accept reports from everyone, so the code of conduct's "Report to repository admins" reaches the maintainers. There's no API for it: set it by hand.

## 5. Docs portal on GitHub Pages (spec 0007)

Turned on 2026-11-10: **Settings → Pages → Source: GitHub Actions** (`gh api -X POST repos/akamachinecode/suntzu-rc-platform/pages -f build_type=workflow`). That also created the **`github-pages`** environment, which only `main` can deploy. `.github/workflows/docs.yml` builds `apps/docs` and publishes it at https://akamachinecode.github.io/suntzu-rc-platform/. The repository's **About → Website** points there.

## 6. Deployment secrets and variables

Deploys use three roles and one GitHub environment per stage, `staging` and `production`, each accepting only `main` (see [`DEPLOY.md`](./DEPLOY.md), step 3):

| Name                   | Type     | Where                    | Value                                                                                                                                                                                                                                                                                             |
| ---------------------- | -------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AWS_BUILD_ROLE_ARN`   | variable | repository               | The build role (`build_role_arn` of `infra/bootstrap`): builds staging's images, can't deploy ([guide](./AWS-GITHUB-OIDC.md))                                                                                                                                                                     |
| `AWS_DEPLOY_ROLE_ARN`  | variable | `staging` environment    | Staging's deploy role (`staging_deploy_role_arn`)                                                                                                                                                                                                                                                 |
| `AWS_DEPLOY_ROLE_ARN`  | variable | `production` environment | Production's deploy role (`deploy_role_arn`)                                                                                                                                                                                                                                                      |
| `CLOUDFLARE_API_TOKEN` | secret   | both environments        | Token with Zone Read, DNS Edit, Zone Settings Edit and Access: Apps and Policies Edit on the zone, and Access: Service Tokens Edit on the account. Only Terraform uses it: it creates staging's smoke-test service token, which the deploy reads from SSM ([`DEPLOY.md`](./DEPLOY.md), "Staging") |

**The label `staging`** shows a pull request on staging ([`DEPLOY.md`](./DEPLOY.md), "What staging shows"). Create it once: `gh label create staging --force --color FBCA04 --description "Show this pull request on staging"`.

## CI

`.github/workflows/ci.yml` runs on every pull request, never on a push to `main`: the whole of `main` is tested again by the release suite before it's published. Two jobs check the change, so each push starts at most two machines, and a third, short one asks staging to show it.

| Job              | Blocks merge | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Checks           | yes          | One step after another, each run even if one before it failed, so a lint error never hides a security finding: **Static analysis** (Semgrep CE, `p/default`; fix the finding, or mark a false positive with `nosemgrep: <rule>` and the reason), **Secret scan** (TruffleHog over the git history), **Format, lint, typecheck, build** (`pnpm check`: also the bits check and unit tests), **Migration order** (a migration the pull request adds must be newer than the newest on `main`, and one `main` already has is never edited), **Dependency audit** (`pnpm audit --prod --audit-level high`), and **Verification stamps** (each commit's `Verified-by:` trailer in the run summary; never fails) |
| End-to-end tests | yes          | `pnpm test:e2e`: one Playwright test per bit, in Chromium. Only once "Checks" passed. Skipped for a draft (marking it ready runs it) and for a pull request that only changes documentation (`docs/` or `*.md`). A skipped job counts as passed                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Accessibility    | no (yet)     | `pnpm test:a11y` in four browsers (SunTzu RC's own job, spec 0010)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Show on staging  | no           | Once "Checks" passed, reads the pull request's labels and, if it has `staging`, asks the Staging workflow to run on `main`. The only job that may start a workflow; it only has `main`'s scripts, never the pull request's code                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

**The other workflows,** all run from `main`'s own copy: `suite.yml` (the release suite: every night, and before a publish), `staging.yml` (staging; with `staging-label.yml` for the labelled pull requests, `staging-sleep.yml` to put staging to sleep when nobody uses it, and `staging-off.yml` to delete it by hand), `publish.yml` (production, from its button) and `deploy.yml` (called by the last two), `infra.yml` (pull requests that change `infra/`), `stack.yml` (the weekly stack check), and SunTzu RC's own `task.yml` (run a scheduled job by hand, **Actions → Run a task**) and `docs.yml` (the docs portal). [`DEPLOY.md`](./DEPLOY.md) explains them.

**The runner.** GitHub's (`ubuntu-latest`) by default. To run CI on RunsOn runners in the project's AWS account, set the repository or organization variable `RUNS_ON_RUNNER` (for example `runner=2cpu-linux-x64/extras=s3-cache`). Every workflow picks it up. With `extras=s3-cache`, the caches (pnpm's store, the Next.js build cache, staging's image layers) stay in RunsOn's bucket in that account: each job that caches starts with `runs-on/action`, which does nothing on GitHub's runners. `RUNS_ON_RUNNER_E2E`, when it's set too, names a larger machine for the end-to-end tests (in CI and in the release suite), for example `runner=4cpu-linux-x64`. The deploy, staging's sleep and deleting staging add `spot=false` themselves, because an interrupted run can leave Terraform's state locked or staging half asleep; don't put `spot` in the variable. The other jobs run on Spot instances, which AWS can take back halfway through. A Spot interruption shows RunsOn's annotation and is retried automatically after the run ends; don't re-run it by hand, and if it fails on a third attempt, treat it as a real failure. That needs RunsOn v2.6.0 or later, and its GitHub App allowed to write Actions (it re-runs the job).

## What the limits don't cover

`AGENTS.md` ("Limits") lists what an agent may not do alone: merging asks the person, starting Publish is blocked, running a workflow again asks. In Claude Code, `.claude/hooks/limits.ts` enforces them. That is a soft control:

- **The hook only sees shell commands in a Claude Code session opened in this project.** Another tool (Cursor, Codex…), a session opened in another folder, a GitHub connector, or the GitHub website used under the person's login aren't covered.
- **GitHub can't tell an agent from the person whose login it uses.** Whatever that person may do (merge, press Publish), an agent with their login can too.
- **Required reviewers on an environment** (an approval before each publish) aren't available for private repositories on GitHub's Team plan.

The hard control is a separate GitHub identity for agents, with fewer permissions than a person's. It isn't part of the stack yet; until then, the ruleset on `main`, the environments that accept only `main`, and Publish's checks are the lines that hold whatever runs them.

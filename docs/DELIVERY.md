# From code to production

How a change travels from a pull request to the live site, and who does what on the way: GitHub checks and builds, AWS stores and runs. Written for anyone, developer or not. The details live in [`DEPLOY.md`](./DEPLOY.md), [`TERRAFORM.md`](./TERRAFORM.md), [`AWS-GITHUB-OIDC.md`](./AWS-GITHUB-OIDC.md) and [`GITHUB.md`](./GITHUB.md).

```text
 pull request ──► CI: Checks ──► End-to-end tests ──► review ──► merge to main
      │ label `staging`                                               │
      ▼                                                               ▼
 Staging workflow: main + labelled pull requests             Staging workflow: main
   build images (build role, staging's registries)            (and the docs portal → GitHub Pages)
   Terraform applies infra/ (staging's deploy role)
   ECS swaps, smoke test (behind Cloudflare Access)
      │
      ▼
 www-staging.suntzurc.com            nightly: release suite on main (3 browsers)
                                                   │
                     a person: Actions → Publish ──┘
                                     │
                                     ▼
   build images from main (production's role and registries), Terraform, ECS, smoke test, release tag
                                     │
                                     ▼
              www.suntzurc.com, api.suntzurc.com
              + scheduled jobs started by AWS on their own clock
```

## The words, first

- **CI (continuous integration):** a robot that checks every change before it reaches `main`. On every pull request GitHub starts a clean Linux machine, installs the project and runs the checks. Red means "don't merge".
- **CD (continuous delivery):** a robot that publishes what's on `main`. Here, merging to `main` deploys **staging**; production is published when a person presses **Publish**.
- **GitHub Actions:** the GitHub feature that runs both robots. Each robot is a YAML file in [`.github/workflows/`](../.github/workflows), called a **workflow**; each workflow has **jobs**, and each job runs **steps** on a fresh machine (a **runner**).
- **Environment:** a whole running copy of SunTzu RC (its site, API, database and members). We have three: **local** (your computer), **staging** (`www-staging.suntzurc.com`, private behind Cloudflare Access, for trying things on real AWS) and **production** (`www.suntzurc.com`, not created yet). On GitHub, an environment is also a named target with its own settings and rules: each accepts only `main`, and each has its own AWS role.
- **Release suite:** every test, in three browsers, on the exact commit that will be published. It runs every night and before a publish.
- **Docker image:** a sealed package of an app together with everything it needs to run (Node, libraries, the built code). It runs the same on any machine.
- **Terraform:** the tool that creates and changes the AWS pieces (network, database, servers, alarms) from the files in [`infra/`](../infra). It compares the files with what exists and changes only the difference.

## 1. Checks on every pull request (CI)

[`ci.yml`](../.github/workflows/ci.yml) runs on pull requests only (a push to `main` starts no CI: the release suite tests `main`). At most a few machines per push:

| Job              | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Blocks the merge                 |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| Checks           | One after the other, each running even if one before it failed: Semgrep (static analysis; a false positive is marked on its line with the reason, `.semgrepignore` only lists what isn't our code), TruffleHog (secret scan), `pnpm check` (formatting, lint, TypeScript, the architecture diagram, the bits check, every unit test and a full build), the migration order, the privacy page notice, `pnpm audit` and the verification stamps (how each commit was verified, `AGENTS.md`) | yes                              |
| End-to-end tests | `pnpm test:e2e`: one Playwright test per bit (`e2e/`), both apps as production builds against a database of their own, in Chromium. Only after Checks pass, and not for a draft or a change to the docs only                                                                                                                                                                                                                                                                              | yes                              |
| Accessibility    | `pnpm test:a11y` in WebKit and Firefox: axe-core checks every public page against WCAG 2.2 AA, with both apps on a throwaway PostgreSQL and the starting data. Like the end-to-end tests, after Checks                                                                                                                                                                                                                                                                                    | no (not required by the ruleset) |
| Show on staging  | For a pull request labelled `staging`, once Checks pass: asks the Staging workflow to show it (section 2). It only has `main`'s scripts, never the pull request's code                                                                                                                                                                                                                                                                                                                    | no                               |

[`infra.yml`](../.github/workflows/infra.yml) adds one more job when a pull request touches `infra/`: `terraform fmt` and `terraform validate`, without any access to AWS.

GitHub also runs, on its own and outside these files:

- **CodeQL** analyses our code for security flaws, on every pull request and once a week.
- **Dependabot** watches our libraries ([`.github/dependabot.yml`](../.github/dependabot.yml)): it opens pull requests with updates (once a month for npm, GitHub Actions and Terraform, never versions younger than 7 days; security updates right away) and alerts when one is vulnerable.

`main` only accepts changes through pull requests, and the blocking checks must be green ([`GITHUB.md`](./GITHUB.md), step 2). Pull requests from forks run CI without any of the project's secrets, so outside code never touches our servers.

## 2. The deploys (CD): staging, then a button for production

**Staging** ([`staging.yml`](../.github/workflows/staging.yml)) runs when `main` changes, and when a pull request labelled `staging` passes its Checks or the label changes. It merges `main` and the labelled pull requests, then:

1. **Builds two Docker images** following [`apps/app/Dockerfile`](../apps/app/Dockerfile) (the site) and [`apps/api/Dockerfile`](../apps/api/Dockerfile) (the API), in a job that holds only the **build role**, which can push to staging's registries (`rc-landing-<image>-staging`) and nothing else. The site's public settings (its addresses, Turnstile's site key, whether Google sign-in shows; all from `infra/staging.tfvars.json`) are baked into its image.
2. **Deploys** ([`deploy.yml`](../.github/workflows/deploy.yml), "Deploy to staging"), with **staging's deploy role**, which can't touch production (section 3): wakes staging up if it was asleep, applies `main`'s `infra/` with Terraform (the plan is in the run's summary), and ECS swaps versions.
3. **ECS swaps versions.** ECS Fargate (AWS's service that runs containers without us managing servers) starts the new version next to the old one. Each new task first runs the **migrations**, in a container of its own with the database owner's credentials; then the API starts, connected as `app_runtime`, a role that reads and writes rows and nothing else. Only when the new version answers its health check does traffic move and the old one stop. If it never becomes healthy, ECS rolls back by itself (the deployment circuit breaker in [`infra/modules/service`](../infra/modules/service)).
4. **Checks:** which version ECS really runs, then the smoke test: every address answers with Cloudflare Access's service token, and without it every address but the API's sends you to Access's sign-in. A comment on each labelled pull request says whether it's on staging.

Staging **sleeps** after `sleep_days` (3) days without a deploy: its containers, database, alarms' actions and scheduled jobs stop, and its addresses answer 503 ([`staging-sleep.yml`](../.github/workflows/staging-sleep.yml)). Any staging deploy wakes it. Deleting it is by hand only (**Actions → Delete staging**).

**Production** ([`publish.yml`](../.github/workflows/publish.yml)) only changes when a person presses **Actions → Publish → Run workflow** on `main`. It refuses unless the release suite ([`suite.yml`](../.github/workflows/suite.yml), every night and on demand) passed on that exact commit and staging deployed it; then it builds production's images from `main` with **production's deploy role**, into production's own registries, applies Terraform, runs the smoke test and writes a release (`release-<date>-<run>`) listing what it brought. **Urgent fix** skips the staging check only.

GitHub never copies code onto a server: it leaves images in ECR and tells AWS which one to run. To undo a publish, run **Publish** with **Roll back** set to an earlier release tag: that version's images go out again ([`DEPLOY.md`](./DEPLOY.md), "Publish").

## 3. How GitHub gets into AWS: OIDC

The old way was to store a permanent AWS access key in GitHub. If it leaked, someone had the AWS account until anybody noticed. SunTzu RC stores no key at all. OIDC (OpenID Connect) works like a single-use ID card:

1. **Once**, when the account was set up ([`infra/bootstrap`](../infra/bootstrap)), AWS was told to trust the ID cards that GitHub signs (`token.actions.githubusercontent.com`), and three roles were created, each for one place only: `rc-landing-github-build` (a job on `main` with no environment: it may only push staging's images), `rc-landing-github-deploy-staging` (the `staging` environment) and `rc-landing-github-deploy` (the `production` environment).
2. When a deploy starts, GitHub hands the workflow a signed token that says, in effect, "I am a workflow of `akamachinecode/suntzu-rc-platform`, running in the `staging` environment".
3. The workflow shows that token to AWS (STS). AWS checks GitHub's signature and that the repository and environment match the role's condition.
4. If everything matches, AWS returns credentials that **expire within the hour**. When the run ends they're useless.

That's why a pull request from a fork can't deploy: it doesn't run in either environment, so AWS refuses it. Both environments accept only `main`, and **staging's role is walled off from production** (`rc-landing-staging-guard`): even a staging job that went wrong can't read production's secrets or change its resources ([`TERRAFORM.md`](./TERRAFORM.md), "The wall between the stages"). Step-by-step setup: [`AWS-GITHUB-OIDC.md`](./AWS-GITHUB-OIDC.md).

## 4. The scheduled jobs: AWS's own clock

Some work runs on its own, without anyone pressing a button. It's defined in [`infra/jobs.tf`](../infra/jobs.tf) (times in Florida):

| Job        | When                            | What it does                                                                      |
| ---------- | ------------------------------- | --------------------------------------------------------------------------------- |
| **engine** | 4 times a day (5, 11, 17, 23 h) | Reads every active source, merges duplicates and publishes events                 |
| **notify** | Every hour, at quarter past     | Change alerts; inside it, the weekly digest (Thursday) and club reports (the 1st) |
| **census** | Once a month (the 2nd, 4 h)     | Reloads the FAA registers and Census ZIP codes                                    |
| **setup**  | Only by hand, once per stage    | The starting data, the census and a first read of every source                    |

**GitHub doesn't run them.** Everything happens inside AWS:

1. **EventBridge Scheduler**, AWS's clock, reaches the time.
2. It asks ECS Fargate to start a container **from the same image as the API**, with a different command (`node dist/engine.js` instead of the server).
3. The container does its work, writes to the database and stops. We only pay for those minutes.
4. If it fails, an EventBridge rule sends a warning alert ([`OPERATIONS.md`](./OPERATIONS.md), "job failed"), and the job runs again at its next time.

While staging sleeps, its schedules are off; they come back when it wakes.

GitHub's only part is a button: [`task.yml`](../.github/workflows/task.yml) (**Actions → Run a task**) asks AWS to start one of these jobs now and waits to see whether it finishes well.

**Are the jobs checked?** Yes, when their code changes, not when they run. Their code is part of the API ([`apps/api/src/engine.ts`](../apps/api/src/engine.ts), `notify.ts`, `census.ts`) and ships in the same image, so every change to them goes through a pull request with CI, CodeQL and Dependabot like any other. At 5 in the morning, AWS starts the image that was last deployed to that stage: on production, the last one published, which already passed all of that and the release suite.

## 5. The docs portal

[`docs.yml`](../.github/workflows/docs.yml) builds this portal ([`apps/docs`](../apps/docs)) from the repository's own documents whenever one changes on `main`, and publishes it on GitHub Pages. It needs no AWS or Cloudflare access. A document that can't be published already fails `pnpm check` in its pull request.

## 6. What it costs

- **GitHub Actions minutes are free** for public repositories, with no limit. SunTzu RC used about 700–900 minutes a month during busy development (a CI run bills about 4 minutes, a deploy 8–16); the nightly release suite (three browsers) adds to that, so measure it again before the repository ever goes private.
- Dependabot, CodeQL, secret scanning and GitHub Pages are free for public repositories too.
- The real cost is AWS: the servers, the database and the network that run each stage ([`DEPLOY.md`](./DEPLOY.md)). Staging costs a fraction of that while it sleeps. Production has a budget alarm at 150 USD a month.

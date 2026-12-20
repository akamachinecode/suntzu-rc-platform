# Deploy — AWS via Terraform

Production URL: https://www.suntzurc.com · AWS region `us-east-2` (the AWS project's only region) · DNS and proxy in Cloudflare.

The AWS region was chosen when the project was created and is recorded in `itaca.json` (`awsRegion`: `us-east-2`). Everything the project creates in AWS lives there, so moving it means rebuilding it; don't change it by editing files. Amazon SES production access is granted per region: request it in `us-east-2`. Route 53's health checks and their alarms are always in `us-east-1`, because AWS requires it (the project has no CloudFront).

Infrastructure is code: [`infra/`](../infra), explained in [`TERRAFORM.md`](./TERRAFORM.md). Production isn't deployed yet: going live is the owner's checklist in [`LAUNCH.md`](./LAUNCH.md).

**What runs where:** `infra/` deploys everything, behind Cloudflare, in `us-east-2` (no CloudFront; only the uptime checks and their alarms are in `us-east-1`, where AWS requires them).

| Part           | Production URL                                            | Runs on                                                                                                                                                                                 | Terraform                                       |
| -------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `apps/app`     | https://www.suntzurc.com (`suntzurc.com` redirects there) | Next.js standalone server in a Docker container on AWS Fargate                                                                                                                          | `infra/main.tf`                                 |
| `apps/api`     | https://api.suntzurc.com                                  | NestJS in a Docker container on AWS Fargate                                                                                                                                             | `infra/main.tf`                                 |
| Scheduled jobs | —                                                         | the API's image on Fargate, started by EventBridge Scheduler: engine, notify, census (and setup)                                                                                        | `infra/jobs.tf`                                 |
| Database       | —                                                         | Amazon RDS for PostgreSQL 18 in private subnets, reachable only from the API and the jobs                                                                                               | `infra/main.tf`                                 |
| Email          | —                                                         | Amazon SES, sending from `no-reply@notifications.suntzurc.com` (staging: `no-reply@staging.notifications.suntzurc.com`) with DKIM in Cloudflare; DMARC on the bare domain (see "Email") | `infra/modules/email`, `infra/email.tf` (DMARC) |
| Snapshots      | —                                                         | a private S3 bucket with the raw pages and feeds the engine reads                                                                                                                       | `infra/storage.tf`                              |
| Network        | —                                                         | one VPC; the app and the API share a load balancer that accepts only Cloudflare                                                                                                         | `infra/modules/`                                |
| Permissions    | —                                                         | the API and the jobs may use the snapshots bucket, SES and Claude on Bedrock, and nothing else                                                                                          | `infra/permissions.tf`                          |

Images are stored in Amazon ECR (`rc-landing-app` and `rc-landing-api` for production, the same names ending in `-staging` for staging) and logs go to CloudWatch (`/ecs/rc-landing-<stage>/<app|api|engine|notify|census|setup>`, 30 days).

**Domains are required for every stage**, because the app and the API must share a parent domain for the sign-in cookie (`cookie_domain` in `infra/<stage>.tfvars.json`): production uses `www.` / `api.suntzurc.com`, staging uses `www-staging.` / `api-staging.suntzurc.com`. All stages share the cookie domain, and each names its own sign-in cookie (`AUTH_COOKIE_PREFIX`, set by `infra/`: `better-auth` in production, `better-auth-staging` on staging), so a session on staging never replaces one on production.

**Paths the bare domain keeps** (`keep_on_apex` in `infra/<stage>.tfvars.json`, for example `["/email-signature/*"]`): every hostname in `redirects` sends visitors to `www.suntzurc.com`, except these paths, which the app serves there directly (from `apps/app/public/`). Use it for files other people already point at on the bare domain and that can't follow a redirect, such as the images in email signatures already sent. Up to 8 rules' worth of patterns.

**Database migrations** run in each new task before the API starts: a `migrate` container (`node dist/migrate.js`, `apps/api/src/migrate.ts`) applies them, then creates or updates the API's own database role, `app_runtime`, which can read and write rows and nothing else. Only that container gets the owner's credentials (`database-admin-url` in SSM); the API connects as `app_runtime`. Tasks starting together take turns (an advisory lock). A failed migration stops the new task from starting, the previous version keeps serving, and the deploy fails ("Deployment failed" in [`OPERATIONS.md`](./OPERATIONS.md)). **During a deploy old tasks keep serving while new ones migrate,** so every migration must work with the previous version of the code too: add first (a new column, nullable or with a default), start using it in the next release, remove the old one after that (expand, then contract). Never rename or drop in one step.

**Scheduled jobs** (times in Florida): the engine at 5:00, 11:00, 17:00 and 23:00; notify every hour at :15 (the digest on Thursdays and club reports on the 1st run inside it); the census at 4:00 on the 2nd of each month. Each one runs the image deployed at that moment. `setup` has no schedule: run it by hand (below).

**Running a job by hand:** **Actions → Run a task → Run workflow**, pick the stage and the task (`setup`, `engine`, `notify` or `census`). It runs with the version deployed now, waits for it to finish and fails if the task fails.

**Email:** each stage sends from its own domain (`email` in `infra/<stage>.tfvars.json`: production `suntzurc.com`, staging `staging.suntzurc.com`), with its own SES identity and DKIM and DMARC records in Cloudflare. Until SES production access is granted ([`LAUNCH.md`](./LAUNCH.md)), SES only sends to verified addresses.

**Cost:** each stage has a fixed floor even without users: the load balancer, the RDS instance, the app and API containers and their public IPs (roughly 75 USD a month), plus the jobs, SES, S3 and Bedrock by use. Delete stages you don't use.

**More than one app container:** each container keeps its own page cache. Before raising the count, ask Itaca engineering to add a shared cache handler.

**Monitoring is part of every stage:** alarms on the site, the API, the scheduled jobs, the load balancer and the database, uptime checks from the internet and traces of every request. Before the first deploy of a stage, set who receives the alarms (`alerts` in `infra/<stage>.tfvars.json`; a stage with nobody to alert refuses to deploy) and run `infra/bootstrap` once per AWS account so traces are stored. See "Monitoring" in [`OPERATIONS.md`](./OPERATIONS.md). Monitoring adds about 10–15 USD a month per stage.

## How a change reaches production

Three places, each with one job:

- **Staging shows.** It runs `main` plus every open pull request labelled `staging` whose Checks passed, merged together. It may hold experiments that are never published.
- **`main` keeps** approved work only: what may go out at the next publish. An experiment never enters `main`.
- **Production publishes** `main` when a person presses a button, after the whole of it passed the release suite on that exact commit.

Step by step:

1. **Open a pull request.** CI checks it: Checks, then the end-to-end tests in Chromium ([`GITHUB.md`](./GITHUB.md), "CI").
2. **To show it on staging, add the label `staging`.** When its Checks pass, staging is built again with it, and a comment on the pull request says it's there, with the addresses and which other pull requests are shown beside it, or why it isn't. Remove the label, or close the pull request, and staging is built again without it.
3. **Merge only what is approved.** Merging deploys staging again (the new `main`, plus the labelled pull requests). It never deploys production.
4. **Publish:** **Actions → Publish → Run workflow**, on `main`. A person presses it; an agent gives the person the link (`.claude/hooks/limits.ts` stops an agent that tries). Publish in batches, when a group of changes is ready to go live together.

Every workflow runs from `main`'s own copy: [`ci.yml`](../.github/workflows/ci.yml) (pull requests), [`suite.yml`](../.github/workflows/suite.yml) (the release suite), [`staging.yml`](../.github/workflows/staging.yml) and [`staging-label.yml`](../.github/workflows/staging-label.yml) (staging), [`staging-sleep.yml`](../.github/workflows/staging-sleep.yml) (staging asleep when nobody uses it) and [`staging-off.yml`](../.github/workflows/staging-off.yml) (deleting staging, by hand), [`publish.yml`](../.github/workflows/publish.yml) (production), and [`deploy.yml`](../.github/workflows/deploy.yml), which the last two call. Each decision they take is a small script in [`.github/pipeline/`](../.github/pipeline).

## Publish

**Check the release** refuses, with the reason in the run's summary, unless:

- the run is on `main`;
- the release suite passed on this exact commit (the nightly run, or one started by hand). With none, Publish runs the suite first, and only deploys if it passes;
- `main`'s commit was deployed to staging successfully, when the project has a staging.

Then it builds the website and the images with production's addresses, into production's own registries (without a build cache, so it takes longer than staging's build), applies `infra/` with `infra/production.tfvars.json`, checks the new version is running, opens every public address (the smoke test), and writes the release: a tag `release-<YYYY-MM-DD>-<run number>` and a GitHub release that lists the pull requests published since the last one. The plan, the test and the notes are in the run's summary.

- **Urgent fix:** check **Urgent fix** to publish a commit that hasn't passed staging yet. It skips that check only, never the suite, and the summary says so. Use it only when production is broken.
- **A Publish that failed:** fix the cause on `main` and start a new Publish. "Re-run failed jobs" on a Publish that ran the suite itself is refused: a suite only counts on the run's first attempt.
- **After a publish,** or a rollback, run `/status`: it records the release on the project's page in Itaca's Notion (it skips in one line when `itaca.json` has no Notion page).
- **Rollback:** start Publish with **Roll back** set to a commit or a release tag (`release-2026-12-01-7`) that was in production before. That version's images go out again with `main`'s `infra/`, and its website is built again from that commit. It skips the suite and the staging check, and its release lists what left production. It only takes a commit production ran, and its images must still be in the registry (production keeps its last 30). It never applies old Terraform: a change to `infra/` since then stays. For a version that is gone, revert the change on `main` and publish that.
- **Without staging** (no `infra/staging.tfvars.json`): merging deploys nothing, Publish checks the suite only, and **Urgent fix** does nothing.
- **Production is protected:** the database and the load balancer refuse deletion, a deleted database leaves a final snapshot, and the snapshots bucket is never emptied. A container that never passes its health check is rolled back automatically, and the run fails with a link to its logs.

## The release suite

[`suite.yml`](../.github/workflows/suite.yml) tests the whole of `main`, on the exact commit a publish takes: the steps of Checks, and every end-to-end test in Chromium, Firefox and WebKit (as an iPhone 15), one job each.

- **Every night,** at a time between 02:00 and 05:59 UTC taken from the project's name (so projects don't all start at once). A night when `main` hasn't changed since the last green run ends at once. By morning, Publish only has to deploy.
- **From Publish,** when the commit has no green run yet, and **by hand:** **Actions → Release suite → Run workflow**, on `main`.
- **Which browsers stop a publish** is `pipeline.blocking` in `itaca.json`. Chromium always does. A failure in another browser leaves the run green: it's in the run's summary and in one issue, "The nightly suite failed on main", which the next green run closes. Add Firefox or WebKit to `pipeline.blocking`, in a pull request, once that issue stays closed.
- **The secret scan reads what's new since the last release:** the commits after the newest `release-*` tag in `main`'s history (a suite read everything before it, on the way to that release), or `main`'s whole history before the first. The run's summary says which. A false positive in old history that no new commit can remove would stop every Publish: in a pull request Itaca engineering reviews, add `--from <commit>` to `node .github/pipeline/suite.ts scan` in `suite.yml`, the full id of a commit after which history has no such result, with the reason in `docs/DECISIONS.md`. It counts until a release comes after it. Never make a `release-*` tag by hand: Publish makes them, and the scan trusts them.
- **On your computer:** `pnpm exec playwright install firefox webkit` once, then `E2E_BROWSERS=firefox pnpm test:e2e` (or `webkit`, or `chromium,firefox,webkit`). Without `E2E_BROWSERS` the tests run in Chromium, as in a pull request.

## Staging

A copy of the project on real AWS, with its own database and secrets, where the team sees changes before production. Its data comes from its own `setup` task and scheduled jobs ("Reset staging's data" below). Awake, it costs about the same as production (see the cost above); asleep, when nobody uses it, a fraction of that ("Staging asleep and awake" below). Without it, see "Stages" in [`TERRAFORM.md`](./TERRAFORM.md).

- **Private:** Cloudflare Access stands in front of its addresses (`infra/staging.tf`). Only the emails in `staging_access` (`infra/staging.tfvars.json`) get in, with a one-time code sent to them; search engines never see it. An API address, where there is one, stays outside: it has its own sign-in.
- **The deploy's smoke test gets in with a service token,** "rc-landing-staging deploy smoke test", that Terraform creates in Cloudflare Access with the deploy's `CLOUDFLARE_API_TOKEN`, valid for a year (`infra/staging.tf`), and keeps in SSM as `/rc-landing/staging/access-client-id` and `/rc-landing/staging/access-client-secret`. [`deploy.yml`](../.github/workflows/deploy.yml) reads those two (the smoke test, and "Pictures cached at Cloudflare") and sends them as `CF-Access-Client-Id` and `CF-Access-Client-Secret`; nothing else holds the token, and GitHub has no copy. The smoke test then asks every address but the API's again without them, and fails unless Access sends it to its sign-in.
- **No personal data.** A person's data never leaves production (`AGENTS.md`, golden rule 11; `docs/PRIVACY.md`). On this stack nothing of production's goes to staging.
- **Its own alarms,** where the stack has them, sent to the team only (`alerts.emails` in `infra/staging.tfvars.json`).

### What staging shows

[`staging.yml`](../.github/workflows/staging.yml) runs when `main` changes, when a pull request labelled `staging` passes its Checks ("Show on staging" in CI), and when the label is added or removed or a labelled pull request is closed ([`staging-label.yml`](../.github/workflows/staging-label.yml)). It merges `main` and the labelled pull requests, in the order of their numbers, then builds and deploys the result. The run's summary lists what is on staging; each labelled pull request gets one comment, edited in place.

A labelled pull request is left out, and its comment says why (the `reason` in the run's `staging.json`):

| `reason`                   | Why                                                                                                                                                   | What to do                                                             |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `checks`                   | None of its commits has passed Checks yet. (While a newer push is in Checks, the last commit that passed is shown)                                    | Nothing: it's added when Checks pass                                   |
| `paths`                    | It changes `.github/`, `infra/`, a `Dockerfile` or `.dockerignore`, or a migration. Those run where the credentials are, so they're shown once merged | Send that part in a pull request of its own, reviewed and merged first |
| `conflict`                 | It conflicts with `main` or with a labelled pull request numbered before it                                                                           | Update the branch from `main`, or remove one of the labels             |
| `fork`, `bot`, `base`      | It comes from another repository, was opened by a bot, or doesn't go into `main`                                                                      | Open it from a branch of this repository, into `main`                  |
| `compose-off`, `main-only` | Staging shows `main` only: `"compose": false` in `itaca.json`, or a run started with **Show main alone**                                              | —                                                                      |

- **A composition that fails** to build or to deploy is replaced by `main` alone: staging starts again by itself ("Back to main"), and each pull request's comment says what failed.
- **Nothing from a pull request runs where the credentials are.** The jobs that build it can't deploy and can only push to staging's own registries (`rc-landing-<image>-staging`); "Deploy to staging" applies `main`'s `infra/` with `main`'s workflow and only takes what they built. Production never pulls from staging's registries.
- **Show `main` alone:** **Actions → Staging → Run workflow** with **Show main alone**. To keep it that way, set `"compose": false` under `pipeline` in `itaca.json` (for example while staging holds data a client is checking).

### Reset staging's data

The stack's switch to copy production's content to staging (**Actions → Staging → Run workflow** with **Reset staging's data**) isn't on the `app-platform` stack yet: the job says "Data not reset" and changes nothing. Staging's data comes from its own `setup` task and scheduled jobs: the engine reads the same public sources as production's. A person's data never leaves production.

### Staging asleep and awake

Staging is awake while there's work to show, and asleep the rest of the time. Asleep, it keeps everything; it only stops what costs by the hour.

- **What sleeps:** its containers (each ECS service at 0), its database (stopped), the actions of its alarms and its database's event notices (so nobody is told that a sleeping staging is down), and its scheduled jobs (engine, notify and census, started by EventBridge Scheduler: they'd fail without the database). [`staging-sleep.yml`](../.github/workflows/staging-sleep.yml) changes only what's still awake, with staging's deploy role, and never during a staging deploy. It finds staging by the tags Terraform puts on everything (`Stage = staging`), and refuses, changing nothing, if anything it finds looks like production's.
- **What stays on, and its cost:** the load balancer and its public addresses, the database's disk and backups, DNS, Access, the secrets and the data. Asleep it costs only what stays on, against the roughly 75 USD a month of an awake stage (the cost above). Waking it up doesn't rebuild anything, and AWS Config, which records every change in the account, only records the few resources that sleep and wake.
- **While it sleeps, its addresses answer 503** (the load balancer has no container behind it), after the Access sign-in. Tell the client: to see staging, someone wakes it first.
- **When it sleeps:** every night, at the project's nightly time, once `sleep_days` days have passed without a successful staging deploy (`infra/staging.tfvars.json`, 3 by default; the count starts when the last "Deploy to staging" ended). It stays awake while there's activity: every successful deploy starts the count again, and it never sleeps while a Staging run is going on. To change the days, edit `sleep_days` in a pull request; `0` keeps staging awake (for example while a client reviews a long migration). The run's summary says what it decided and why, and what it changed. Each night after that it checks again, and stops the database if AWS started it (AWS starts a stopped database after 7 days).
- **Asleep now, by hand:** **Actions → Staging sleep → Run workflow**, on `main`.
- **Awake:** any staging deploy wakes it: a push to `main`, adding or removing the `staging` label, or **Actions → Staging → Run workflow** on `main`. "Deploy to staging" starts the database and waits until it's available before Terraform and the migrations; Terraform's apply brings back the containers, the alarm actions, the event notices and the schedules, and the scheduled rules come back after it. About 8–10 minutes more than a normal deploy, and the smoke test proves it's awake. The run's summary says "Staging was asleep: waking it up". Alarms that were in alarm while it slept may send one "OK" when it's back.
- **Publishing while it sleeps:** a commit that passed staging can still be published. The check reads Staging's earlier runs, not whether staging is awake now. A newer commit on `main` wakes staging by itself, since the push deploys it.
- **Deleting staging is by hand only:** **Actions → Delete staging → Run workflow**, on `main`, typing `delete-staging` ([`staging-off.yml`](../.github/workflows/staging-off.yml)). Terraform deletes what `infra/` created for staging: its database and its data, containers, load balancer, DNS records and Access; production isn't touched. The next staging deploy creates it again (about 20 minutes). Values you created by hand under `/rc-landing/staging/` (`aws ssm put-parameter`) stay; what Terraform created is new, including staging's origin lock value (`origin-verify-header`), which comes back as `off`: if you had set one, set it again (the command in [`CLOUDFLARE.md`](./CLOUDFLARE.md), with `staging` in the name) and run Staging. Sleeping keeps that value.
- **Anyone who can push may put it to sleep or wake it,** without an approval: it holds no personal data. The Actions history shows who did it and when.

### What staging proves, and what protects production

- **Staging proves** that `main`'s infrastructure and migrations ran on real AWS, and that the client saw the change. It doesn't prove the image that ships: staging can run `main` plus pull requests, and production's image is built from `main` when it's published.
- **What protects production:** the release suite on the exact commit that goes out, ECS's health check with its automatic rollback, the smoke test on the public addresses, then the alarms ([`OPERATIONS.md`](./OPERATIONS.md)).
- **A client approves a change seen beside others.** Tell them which ones are on staging with it: the pull request's comment and the run's summary list them.

### Experiments, feature flags and data

- **A redesign or an experiment lives on a branch with the label,** not behind a feature flag. A flag keeps unfinished code in `main` and in production's pages, and a whole new design changes shared components a flag can't fence off. A branch can. Use a flag for a feature that would otherwise live on a branch for more than about a week.
- **The known limit:** an experiment that changes data can't be shown before its migration is on `main`, and from then on the migration goes out with the next publish, even if the experiment is dropped. Send the migration first, adding only (a new table, a new column that may be empty), in a pull request of its own.
- **Migrations in two steps:** add now; remove what the old version used in a later publish. Checks fail when a pull request adds a migration older than the newest on `main`, or edits one `main` already has.

## One-time setup

1. **AWS account:** the state bucket and the roles, steps 1 and 2 of [`TERRAFORM.md`](./TERRAFORM.md).
2. **Cloudflare:** the zone for `suntzurc.com` must exist in Itaca's Cloudflare account (see [`CLOUDFLARE.md`](./CLOUDFLARE.md)). Create an account-owned API token with, restricted to that zone, **Zone → Zone → Read**, **Zone → DNS → Edit**, **Zone → Zone Settings → Edit** (Tiered Cache, `infra/cache.tf`) and **Zone → Access: Apps and Policies → Edit**; and, for that account, **Account → Access: Service Tokens → Edit**, with which Terraform creates the service token staging's smoke test signs in with ("Staging" above). There is no zone-level permission for service tokens. This API token goes into GitHub as the secret `CLOUDFLARE_API_TOKEN` of each environment (step 3); only Terraform uses it.
3. **GitHub:** the build role, the two environments, each accepting only `main` so no other branch can deploy there even if someone edits a workflow, each with its own deploy role, and the label:

   ```bash
   gh variable set AWS_BUILD_ROLE_ARN --body "$(terraform -chdir=infra/bootstrap output -raw build_role_arn)"
   for env in staging production; do
     gh api -X PUT repos/akamachinecode/suntzu-rc-platform/environments/$env \
       -F 'deployment_branch_policy[protected_branches]=false' -F 'deployment_branch_policy[custom_branch_policies]=true'
     gh api -X POST repos/akamachinecode/suntzu-rc-platform/environments/$env/deployment-branch-policies -f name=main -f type=branch
     gh secret set CLOUDFLARE_API_TOKEN --env $env   # paste the token when prompted
   done
   gh variable set AWS_DEPLOY_ROLE_ARN --env staging --body "$(terraform -chdir=infra/bootstrap output -raw staging_deploy_role_arn)"
   gh variable set AWS_DEPLOY_ROLE_ARN --env production --body "$(terraform -chdir=infra/bootstrap output -raw deploy_role_arn)"
   gh label create staging --force --color FBCA04 --description "Show this pull request on staging"
   ```

   Where GitHub's plan allows it (required reviewers on environments aren't available for private repositories on the Team plan), add required reviewers in **Settings → Environments → production**, so every publish also needs an approval.

4. **Who may open staging:** the emails of the team in `staging_access`, in `infra/staging.tfvars.json`.
5. **Settings and secrets** of each stage, below.
6. **First deploy:** merge to `main`, or **Actions → Staging → Run workflow** on `main`, deploys staging. Then **Actions → Publish → Run workflow** (it runs the release suite first if no nightly run has yet). The first deploy of each stage creates the certificates, the DNS records and every AWS resource; RDS takes about 10 minutes. If a hostname already has a DNS record in Cloudflare (an old site, for example), delete it first: Terraform won't overwrite records it didn't create. Then run the `setup` task once in that stage (**Actions → Run a task**).

## Email

Each stage sends from its own address, never from the bare domain, which carries the client's own mail: `no-reply@notifications.<domain>` in production and `no-reply@<stage>.notifications.<domain>` in the others (`no-reply@staging.notifications.<domain>`), where `<domain>` is the domain in Cloudflare. Bounces and complaints then build that subdomain's reputation, not the client's.

`infra/modules/email` makes it with each stage: the SES identity, its DKIM keys (2048-bit), its bounce domain `bounce.<subdomain>`, their records in Cloudflare ([`CLOUDFLARE.md`](./CLOUDFLARE.md#email-amazon-ses)) and the permission to send from that address only. The API receives it as `EMAIL_SENDER` (`module "email"` in `infra/main.tf`); SES refuses any other sender.

- **After a stage's first deploy**, SES verifies the address by itself within minutes, and refuses to send from it until then. To check: `aws sesv2 get-email-identity --email-identity notifications.suntzurc.com` (or `staging.notifications.suntzurc.com`) shows `"VerifiedForSendingStatus": true`.
- **The SES sandbox:** a new AWS account only delivers to verified addresses until AWS grants production access, once per account and region (`us-east-2`): **SES → Account dashboard → Request production access** ([`LAUNCH.md`](./LAUNCH.md)). It usually takes about a day, and AWS can say no. A new stage needs no new request.

**SunTzu RC:** since 2026-12-21 the API and its jobs send from `EMAIL_SENDER` only, as "SunTzu RC" (`apps/api/src/mail/mail.ts`; the API refuses to start with `MAIL_TRANSPORT=ses` and no `EMAIL_SENDER`), and the code's own permission (`infra/permissions.tf`) is limited to that address, as the module's is. The old identities (`suntzurc.com`, `staging.suntzurc.com`, `hello@…`) are gone. `infra/email.tf` keeps only each stage's `_dmarc` record, from `email` in `infra/<stage>.tfvars.json`.

## Secrets and configuration

Secrets live in AWS Systems Manager Parameter Store, under `/rc-landing/<stage>/`. Containers read them when they start, so they never appear in the code, the images or the task definitions.

- **Created by Terraform:** `database-url`, `better-auth-secret` and `origin-verify-header` (starts as `off`, see [`CLOUDFLARE.md`](./CLOUDFLARE.md)), and on staging `access-client-id` and `access-client-secret`, the Cloudflare Access service token the deploy's smoke test signs in with ("Staging" above). These values are also in Terraform's state.
- **Optional, set by you** (`infra/secrets.tf`): each one turns a feature on once it exists, from the next deploy. Their values never pass through Terraform.

  | Parameter              | Type           | Turns on                                                       |
  | ---------------------- | -------------- | -------------------------------------------------------------- |
  | `crew-emails`          | `SecureString` | the crew role for these comma-separated emails (`CREW_EMAILS`) |
  | `crew-inbox`           | `SecureString` | email to the crew about new messages and try-it requests       |
  | `turnstile-secret-key` | `SecureString` | Cloudflare Turnstile checks on public forms (the API side)     |
  | `google-client-id`     | `SecureString` | "Continue with Google" (the API side)                          |
  | `google-client-secret` | `SecureString` | "Continue with Google" (the API side)                          |

  ```bash
  aws ssm put-parameter --type SecureString --name /rc-landing/production/crew-emails --value 'ana@suntzurc.com,ben@suntzurc.com'
  ```

  A new parameter reaches the API at the next deploy. To change the value of one that already exists, add `--overwrite`, then restart the API so it reads it (the jobs read it at their next run):

  ```bash
  aws ecs update-service --cluster rc-landing-production --service api --force-new-deployment
  ```

  The two public values live in `infra/<stage>.tfvars.json`, under `app_public`: `turnstile_site_key` (the widget on public forms) and `google_sign_in` (`true` shows "Continue with Google", once both Google parameters exist). They're baked into the app image when it's built, so they take effect with the next commit deployed. They're not secrets, and the job that builds staging's images has no access to SSM.

- **A new secret** (an API key, for example): create it the same way, add it to `optional_secrets` in `infra/secrets.tf` (or `secrets` of the service in `infra/main.tf`), and deploy. A variable the app requires (in its `env.ts`, without a default, or marked "Required in production") and that `infra/` doesn't pass fails `pnpm test` (`e2e/infra-env.test.ts`): otherwise the container would refuse to start after the deploy.
- **A setting only some stages have** (an integration not set up yet in one of them): give it `null` in the stages without it, in `environment` or in `secrets`, and the container there doesn't get it. Only for what the app's `env.ts` treats as optional: `e2e/infra-env.test.ts` counts the name as passed either way.
- **Public values** (`NEXT_PUBLIC_*`) are baked into the app image at build time, from the hostnames in `infra/<stage>.tfvars.json` and the two optional public settings above.

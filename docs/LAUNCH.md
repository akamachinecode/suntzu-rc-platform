# Launch checklist: SunTzu RC 1.0

Everything in specs 0001–0005 is built and checked locally (`pnpm check` green, each bit marked in `docs/bits/`). What's left needs the owner: accounts, money, the name and the domain. Do the steps in order; each one says how to check it worked.

**Where it stands:** staging has run on AWS since November 2026 (`www-staging.suntzurc.com`); production doesn't exist yet. Since create-itaca 0.16.0 (`docs/DECISIONS.md`, 2026-12-20) nothing reaches production by merging: merging deploys staging, and production is published by a person with **Actions → Publish** ([`DEPLOY.md`](./DEPLOY.md), "How a change reaches production"). Steps 1–5 are done for staging; step 6 is what the upgrade needs once, and step 7 creates production.

## 0. What's ready, and what isn't verified

| Ready and verified locally                                        | Written but not verified (needs AWS, Google or a domain)       |
| ----------------------------------------------------------------- | -------------------------------------------------------------- |
| Events engine, resolve, crew console, calendars and feeds         | `infra/` in production (applied on staging only)               |
| Places, clubs, "Can I fly here?" (FAA data loaded)                | Emails through Amazon SES (locally they're printed)            |
| Search: the box (⌘K, `/`), `/search`, "searched, not found"       | Search's PostgreSQL extensions on RDS (created by a migration) |
| Accounts with email links, follows, "going", private calendar     | "Continue with Google" (needs an OAuth client)                 |
| Organisers: claim, verify, publish, widget                        | AI reading of pasted flyers (needs Bedrock model access)       |
| Alerts, digest and reports (printed locally), try-it, submissions | Turnstile on public forms (needs keys)                         |

## 1. Put the code on GitHub — done

The code is at `akamachinecode/suntzu-rc-platform` (public since 2026-11-09), `main` is protected by a ruleset, and CI runs on every pull request ([`GITHUB.md`](./GITHUB.md)). Merging to `main` deploys **staging**, never production.

## 2. The name and the domain (C3) — chosen

The owner chose **SunTzu RC** at **suntzurc.com** on 2026-11-03, and it is already in the code: the hostnames, `redirects`, `cookie_domain` and `email` in `infra/production.tfvars.json` and `infra/staging.tfvars.json` (staging sends from `staging.suntzurc.com`), `SITE` in `apps/app/src/lib/site.ts`, the wordmark, and `domain` in `itaca.json`.

The domain is registered with Cloudflare Registrar (since 2025-04-05) and already uses Cloudflare's name servers, so its zone exists. Check in step 3 that it is in **the account the API token will belong to**.

**Check:** `pnpm check` is green.

## 3. Cloudflare

1. Add the domain to Cloudflare in **the right account** (moving it later is painful) and apply the baseline in [`CLOUDFLARE.md`](./CLOUDFLARE.md).
2. Create an account-owned API token with the permissions in step 2 of "One-time setup" in [`DEPLOY.md`](./DEPLOY.md): on the zone **Zone → Zone → Read**, **Zone → DNS → Edit**, **Zone → Zone Settings → Edit** and **Zone → Access: Apps and Policies → Edit**; on the account **Account → Access: Service Tokens → Edit**. Keep it for GitHub (`CLOUDFLARE_API_TOKEN`, step 4). A token made before 2026-12-20 has only the first two: add the others (step 6).
3. **Turnstile:** create a widget for the domain (Managed mode), with `www.suntzurc.com` and `www-staging.suntzurc.com` as its hostnames. Keep the site key and the secret for step 5.
4. **Rate limiting** (Security → WAF → Rate limiting rules). Public forms reach the API through the site's server, so the API sees the server's address, not the visitor's: limit on the **site's** host, where the visitor connects. **On the Free plan (SunTzu RC today) only one rule fits, counted per 10 seconds:** `Sign-in codes` exists (5 per 10 s per IP, 2026-12-21); the other two wait for a paid plan (`docs/DECISIONS.md`, 2026-12-21).
   - `POST` requests to `www.<domain>` (forms are Server Actions): 30 per minute per IP.
   - `POST /auth/sign-in/magic-link` and `POST /auth/sign-in/email-otp` on `api.<domain>` (the browser calls them directly): 5 per minute per IP.
   - `POST /search/misses` on `api.<domain>` (the browser reports searches that found nothing): 20 per minute per IP. `GET /search` only reads and is cached for 5 minutes; whether it needs a limit too is Itaca engineering's call (spec 0005).
   - The API also limits per member (10 events and 20 corrections an hour; a new club code every 5 minutes, 8 guesses per claim, ever).
5. Leave **Bot Fight Mode off** on the zone: it can't be skipped for the API, and the calendar feeds are read by calendar apps, not browsers.
6. **The cache rule for the app's pictures:** "Caching the app's pictures" in [`CLOUDFLARE.md`](./CLOUDFLARE.md). Every deploy checks it ("Pictures cached at Cloudflare") and fails without it.

**Check:** the zone shows "Active" and SSL/TLS is Full (strict).

## 4. AWS

1. Sign in: `aws login --profile suntzu-rc-admin` (add `--remote` on a machine without a browser). The account is `352587389937`, in **us-east-2**, with advanced features active since 2026-11-10 (`DECISIONS.md`).
2. Check the credit and the month's spend in Billing and Cost Management (there is no spend limit any more; production's `monthly_budget` warns instead). Each stage runs an RDS database and two Fargate containers (site and API) behind a load balancer, roughly 75 USD a month awake, plus the scheduled jobs, S3, SES and Bedrock by use: estimate it with the AWS Pricing Calculator before the first publish. Staging sleeps after `sleep_days` (3) days without a deploy and costs a fraction of that asleep ([`DEPLOY.md`](./DEPLOY.md), "Staging asleep and awake"); deleting it is **Actions → Delete staging**, by hand.
3. **SES:** request production access (SES console → Account dashboard → Request production access). It takes about a day; until then SES only sends to verified addresses.
4. **Bedrock:** in the Bedrock console of us-east-2, turn on model access for Claude Opus 5.5 and Claude Opus 4.8 (the fallback). Without it, pasted flyers go to the crew's inbox instead.
5. **Terraform state, roles and image registries:** install [Terraform](https://developer.hashicorp.com/terraform/install) 1.17 or newer, then follow steps 1 and 2 of [`TERRAFORM.md`](./TERRAFORM.md) with `export AWS_PROFILE=suntzu-rc-admin`. `infra/bootstrap` creates the three roles GitHub uses (build, staging's deploy role and production's), the registries of each stage and the wall that keeps staging's role away from production; it also turns on CloudWatch Transaction Search, where traces are stored (`infra/bootstrap/traces.tf`).
6. **GitHub:** the build role, both environments (`staging` and `production`, each accepting only `main`, each with its own deploy role) and the `staging` label: step 3 of "One-time setup" in [`DEPLOY.md`](./DEPLOY.md).

**Check:** `aws sts get-caller-identity --profile suntzu-rc-admin` answers with the project's account (`352587389937`, also `aws_account_id` in `infra/<stage>.tfvars.json`: Terraform refuses any other), and `terraform -chdir=infra/bootstrap output` shows `build_role_arn`, `staging_deploy_role_arn` and `deploy_role_arn`.

## 5. Settings and secrets, for each stage (`staging` first, then `production`)

They live in AWS Parameter Store under `/rc-landing/<stage>/` (see "Secrets and configuration" in [`DEPLOY.md`](./DEPLOY.md)). The database password and the sign-in secret are created by Terraform; these are yours, with `export AWS_PROFILE=suntzu-rc-admin`:

```bash
aws ssm put-parameter --type SecureString --name /rc-landing/staging/crew-emails --value "you@yourdomain,partner@yourdomain"
```

```bash
aws ssm put-parameter --type SecureString --name /rc-landing/staging/crew-inbox --value "crew@yourdomain"
```

```bash
aws ssm put-parameter --type SecureString --name /rc-landing/staging/turnstile-secret-key --value "<secret>"
```

Turnstile's **site key** is public, so it goes in the code, not in SSM: `"app_public": { "turnstile_site_key": "<site key>" }` in `infra/staging.tfvars.json` (and in `infra/production.tfvars.json`), in a pull request. It's baked into the app's image at the next deploy ([`DEPLOY.md`](./DEPLOY.md), "Secrets and configuration"). Without it, the public forms show no Turnstile, and the API, which has the secret, refuses them.

Optional, for "Continue with Google" (Google Cloud console → Credentials → OAuth client ID, web; authorised redirect URI `https://api-staging.<domain>/auth/callback/google`); then `"google_sign_in": true` under `app_public` in the stage's file shows the button:

```bash
aws ssm put-parameter --type SecureString --name /rc-landing/staging/google-client-id --value "<client id>"
```

```bash
aws ssm put-parameter --type SecureString --name /rc-landing/staging/google-client-secret --value "<client secret>"
```

**Check:** `aws ssm get-parameters-by-path --path /rc-landing/staging --query 'Parameters[].Name'` lists them.

## 5b. Who gets the alarms

Every stage needs someone to alert, or it refuses to deploy. In `infra/staging.tfvars.json` and `infra/production.tfvars.json`, fill `alerts` (details in "Monitoring" in [`OPERATIONS.md`](./OPERATIONS.md)):

- `"emails": ["you@example.com"]`: AWS sends one confirmation email per alert topic; click **Confirm subscription** in each after the stage's first deploy, and after a deploy that adds a topic (an address that hasn't confirmed receives nothing).
- Optional Slack: authorize the workspace once in the AWS console → **Amazon Q Developer in chat applications**, then add `"slack": { "team_id": "T…", "channel_id": "C…" }` and invite `@Amazon Q` to the channel.
- `monthly_budget` (production only, 150 USD): a warning when the month's AWS bill is forecast to pass it.
- In Cloudflare, keep **Bot Fight Mode** off (Security → Bots): it blocks the uptime checks.
- Staging has no uptime checks (`"uptime": false`): Cloudflare Access would turn them away.

## 5c. Who may open staging

Staging is private: Cloudflare Access lets in only the emails in `staging_access` (`infra/staging.tfvars.json`), each with a one-time code sent to them. The API's address stays outside, with its own sign-in. Add the team there, in a pull request.

## 6. The road to production, once (create-itaca 0.16.0)

The upgrade to create-itaca 0.16.0 changes how staging and production are deployed. These steps go in this order, in a quiet moment, without other merges in between; the commands are in [`DEPLOY.md`](./DEPLOY.md) ("One-time setup") and [`TERRAFORM.md`](./TERRAFORM.md) (step 2, "Running it again").

- [ ] **Re-apply `infra/bootstrap`**, from the upgrade's branch, before merging it, with `suntzu-rc-admin`. Read the plan before answering `yes`: it adds the build role, staging's own deploy role, the `-staging` registries and the staging guard and boundary (`rc-landing-staging-guard`, `rc-landing-staging-boundary`), updates the deploy role's trust in place and replaces the registries' expiry rules. Any replace or destroy of an `aws_iam_role` or an `aws_ecr_repository` is a stop: answer `no` and ask Itaca engineering. From this moment until the merge, staging can't deploy: keep it short.
- [ ] **GitHub:** the repository variable `AWS_BUILD_ROLE_ARN` (`build_role_arn`); the label `staging`; in the `staging` environment, `AWS_DEPLOY_ROLE_ARN` = `staging_deploy_role_arn` (the new role; `production` keeps `deploy_role_arn`); both environments accept only `main`.
- [ ] **Cloudflare token:** add **Zone → Access: Apps and Policies → Edit**, **Account → Access: Service Tokens → Edit** and **Zone → Zone Settings → Edit** to the token in `CLOUDFLARE_API_TOKEN` (step 3.2). Without them, the first staging deploy fails creating Access or the Tiered Cache.
- [ ] **Cloudflare cache rule** for `/_next/image`: "Caching the app's pictures" in [`CLOUDFLARE.md`](./CLOUDFLARE.md) (step 3.6).
- [ ] **Turnstile's site key** in `app_public.turnstile_site_key` of each `infra/<stage>.tfvars.json` (step 5), so staging's forms keep working.
- [ ] **`staging_access`** has the team's emails (step 5c).
- [ ] **The ruleset on `main`** requires the checks **Checks** and **End-to-end tests** (the old "Format, lint, typecheck, build", "Static analysis" and "Secret scan" no longer report): change it right before merging the upgrade ([`GITHUB.md`](./GITHUB.md)).
- [ ] **Merge the upgrade.** It deploys staging: into its new registries, behind Access, with its roles walled off from production. Everyone signed in to staging is signed out once (its cookie changes name).
- [ ] **Confirm the alert emails:** click **Confirm subscription** in every "AWS Notification - Subscription Confirmation" email the deploy sends.
- [ ] **Check staging:**
  - the run's summary shows the smoke test passed, including "without the token: Cloudflare Access's sign-in";
  - `https://www-staging.suntzurc.com` asks for Access's code, then loads, and `/events`, `/places` and `/clubs` show data; `https://api-staging.suntzurc.com/health` answers `ok`;
  - signing in at `/sign-in` with a crew address sends an email that arrives, and `/crew` opens;
  - a public form (`/contact`) shows Turnstile and sends;
  - `/places/can-i-fly-here` answers for a point near Miami, and `/search?q=markam park` puts Markham Park first;
  - the wall holds: staging's role is refused production's secrets. The answer must be `explicitDeny`:
    `aws iam simulate-principal-policy --policy-source-arn arn:aws:iam::352587389937:role/rc-landing-github-deploy-staging --action-names ssm:GetParameter --resource-arns arn:aws:ssm:us-east-2:352587389937:parameter/rc-landing/production/x --query 'EvaluationResults[].EvalDecision' --profile suntzu-rc-admin`;
  - CloudWatch → Alarms lists the `rc-landing-staging-` alarms in `OK`; rehearse one (`aws cloudwatch set-alarm-state --alarm-name rc-landing-staging-api-5xx --state-value ALARM --state-reason Rehearsal --profile suntzu-rc-admin`) and check it arrives;
  - once per account, keep spans 30 days: `aws logs put-retention-policy --log-group-name aws/spans --retention-in-days 30 --profile suntzu-rc-admin`.
- [ ] **Try the sleep once:** **Actions → Staging sleep → Run workflow**, read its summary (what it stopped), then **Actions → Staging → Run workflow** and check the summary says it woke staging and the smoke test passed.

The first time a stage is created from nothing (staging after **Delete staging**, or production), its first deploy takes 15–25 minutes (database, network, certificates), and the `setup` task loads its data once: **Actions → Run a task**, with the stage and task `setup` (seed, FAA census, a first read of every source). Then, in `/crew`, approve the RCSignup races and anything else waiting (RCSignup is a listing, not the organiser, so its races wait for a person).

Everything runs in us-east-2 (there is no CloudFront, so no certificate in us-east-1), except the uptime checks' alarms and their alert topic, which AWS keeps in us-east-1. If a resource is refused, check the spend limit and the plan in AWS Settings, then ask Itaca engineering.

## 7. Production

Production is created by its first **Publish**. Nothing else ever deploys it.

0. **DMARC:** `_dmarc.suntzurc.com` exists already, made by hand on 2026-11-10 with the content Terraform writes (`email.dmarc_reports` in `infra/production.tfvars.json`). Nothing to do: an `import` block in `infra/email.tf` adopts it at the first Publish (2026-12-21).
1. Set the parameters of step 5 under `/rc-landing/production/` (Google's redirect URI becomes `https://api.<domain>/auth/callback/google`), and `app_public` in `infra/production.tfvars.json`.
2. **Publish:** **Actions → Publish → Run workflow**, on `main`. It runs the release suite first if no nightly run passed on that commit, checks that the commit passed staging, then creates production (15–25 minutes the first time), runs the smoke test and writes the release (`release-<date>-<run>`). Read the plan in its summary. Then run `setup` once, as in step 6, with stage `production`, and confirm the alert emails of production's topics.
3. **Check** as on staging (step 6), on `https://www.suntzurc.com` (public, no Access): `suntzurc.com` redirects to `www.`, the uptime checks are green, and the budget alarm exists.
4. **Origin lock:** once everything works, follow "Origin lock" in [`CLOUDFLARE.md`](./CLOUDFLARE.md).
5. **Email:** SES production access (step 4.3) must be granted before members outside the team can sign in. After two weeks of clean DMARC reports, move DMARC from `p=none` to `p=quarantine`.
6. **From then on:** publish in batches, when a group of changes merged to `main` is ready to go live together. To undo a publish, run **Publish** with **Roll back** set to an earlier release tag ([`DEPLOY.md`](./DEPLOY.md), "Publish").

## 8. Before you announce it

- Have someone read [`/privacy`](<../apps/app/src/app/(site)/privacy/page.tsx>) and [`/terms`](<../apps/app/src/app/(site)/terms/page.tsx>), ideally a lawyer: they were written in plain language for launch, without legal review.
- Write to the first clubs (AMPS, Markham Park Pilots, Palm Beach RC, the Sarasota clubs): their pages exist already, and claiming them takes a minute (`/organise`).
- Ask DeLand RC and the other Google Calendar clubs for their feeds (C6), and Horizon Hobby and MultiGP for permission to read their calendars (`DECISIONS.md`).

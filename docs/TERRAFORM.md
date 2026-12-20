# Infrastructure as code (Terraform)

Everything this project runs on in AWS and Cloudflare is described in [`infra/`](../infra) with Terraform (it also runs on OpenTofu). How it deploys is in [`DEPLOY.md`](./DEPLOY.md).

| Path                        | What it is                                                                                                                                       |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `infra/*.tf`                | The stack. CI applies it on every deploy. `main.tf` (app, API, database), `jobs.tf`, `email.tf`, `storage.tf`, `permissions.tf` and `secrets.tf` |
| `infra/<stage>.tfvars.json` | One file per stage with its hostnames and email domain. `production` and `staging` come with the project.                                        |
| `infra/modules/`            | Local modules used by the stack (`task` is SunTzu RC's own, for the scheduled jobs). No modules are downloaded from a registry.                  |
| `infra/bootstrap/`          | One-time setup of the AWS account, run by an admin.                                                                                              |
| `infra/.terraform.lock.hcl` | Checksums of the providers, so every machine runs the same code. Committed.                                                                      |

- **Every change shows its plan first:** exactly what will be created, changed or deleted. The deploy workflow writes it in the run's summary; pull requests that change `infra/` are checked by [`.github/workflows/infra.yml`](../.github/workflows/infra.yml) (format and validation, no AWS access).
- **State** (what Terraform created) lives in the S3 bucket `rc-landing-tfstate-<account-id>`: versioned, encrypted and private. It holds the secrets Terraform generates, so access to it is access to them.
- **Stages** (production, staging, …) are Terraform workspaces, each with its own state, resources and `infra/<stage>.tfvars.json`.

## One-time setup of the AWS account

You need the AWS CLI signed in with an admin profile (`aws sso login --profile <profile> && export AWS_PROFILE=<profile>`), [Terraform](https://developer.hashicorp.com/terraform/install) 1.16 or newer, and `gh`.

### 1. State bucket

```bash
BUCKET=rc-landing-tfstate-$(aws sts get-caller-identity --query Account --output text)
aws s3 mb "s3://$BUCKET" --region us-east-2
```

Then write the account's 12 digits (`aws sts get-caller-identity --query Account --output text`) as `"aws_account_id"` in every `infra/<stage>.tfvars.json`, and commit them: they aren't a secret. Terraform then refuses to plan or apply with another account's credentials, such as a wrong SSO profile on a laptop, before it touches anything.

### 2. Roles and container registries

`infra/bootstrap` creates GitHub's OIDC provider, the three roles GitHub Actions uses, the container registries and the read-only role Grafana Cloud uses (`grafana.tf`, see `OPERATIONS.md`, "Grafana"), and secures the state bucket. It does steps 1 and 3 of [`AWS-GITHUB-OIDC.md`](./AWS-GITHUB-OIDC.md), which explains the roles; use step 2 of that guide to find the repository's subject.

```bash
export AWS_CA_BUNDLE=$HOME/.aws/ca-bundle.pem  # only if your AWS profile sets ca_bundle with ~
terraform -chdir=infra/bootstrap init -backend-config="bucket=$BUCKET"
terraform -chdir=infra/bootstrap apply -var 'github_subject=repo:akamachinecode@57374133/suntzu-rc-platform@1438712475'
```

Its outputs are the three roles. Each one goes in one place in GitHub ([`DEPLOY.md`](./DEPLOY.md) has the commands):

| Output                    | Role                               | Only works from                     | Goes in                                               |
| ------------------------- | ---------------------------------- | ----------------------------------- | ----------------------------------------------------- |
| `build_role_arn`          | `rc-landing-github-build`          | a job on `main` with no environment | the repository variable `AWS_BUILD_ROLE_ARN`          |
| `staging_deploy_role_arn` | `rc-landing-github-deploy-staging` | the `staging` environment           | `AWS_DEPLOY_ROLE_ARN` in the `staging` environment    |
| `deploy_role_arn`         | `rc-landing-github-deploy`         | the `production` environment        | `AWS_DEPLOY_ROLE_ARN` in the `production` environment |

- **The build role** is for the jobs that build staging's images, which can include pull requests nobody has merged. It can sign in to the registry and push to staging's registries. It can't deploy, and it can't reach production's registries. The `ec2` target doesn't use it yet.
- **The two deploy roles** get `AdministratorAccess`, which is fine in a dedicated account (one per client or project). In a shared account, ask Itaca engineering for a scoped policy and pass `-var deploy_policy_arn=<arn>`; staging's role gets the same one unless you also pass `-var staging_deploy_policy_arn=<arn>`. Whichever it gets, staging's role can't reach production: see "The wall between the stages" below.
- **The registries.** A tag can't be overwritten. On the `terraform` target each image has two registries: `rc-landing-<image>` for production, which keeps its last 30 `production-` images, and `rc-landing-<image>-staging` for every other stage, which keeps the last 10. Staging's builds can't push to production's, so they can neither replace nor expire the image production runs. On the `ec2` target each image has one registry for now, with the same rule for production's images.
- If the account already has GitHub's OIDC provider, add `-var create_oidc_provider=false`.
- **Running it again.** When a stack upgrade changes `infra/bootstrap` (its note says so), run both commands again with the same variables, and read the plan before you answer `yes`. It may create things, update a role in place or a policy (`aws_iam_policy`) in place, and replace a registry's expiry rules (`aws_ecr_lifecycle_policy`: Terraform can only change them by replacing them, and no image is touched). It must never replace or destroy a role (`aws_iam_role`) or a registry (`aws_ecr_repository`).

Then continue with the Cloudflare and GitHub steps in [`DEPLOY.md`](./DEPLOY.md).

### The wall between the stages

Staging's deploy role deploys staging, and any stage in `staging_environments`, and nothing else. It keeps the permissions it needs to create a whole stage, and [`infra/bootstrap/staging-guard.tf`](../infra/bootstrap/staging-guard.tf) takes production away from it with two policies:

- **`rc-landing-staging-guard`,** on staging's role: an explicit deny, which no other permission overrides, of everything that is production's. Production is told apart by its names (`rc-landing-production-…`, `/rc-landing/production/…` in SSM, `env:/production/` and the bootstrap's state in the state bucket) and by the tag `Stage=production` that `infra/providers.tf` puts on everything it creates. The guard also denies writing to production's container registries, changing the state bucket's settings, changing GitHub's roles or the guard itself, creating users or access keys, assuming other roles, stopping CloudTrail, and changing where the account's traces go or how they're encrypted.
- **`rc-landing-staging-boundary`,** the permissions boundary of every role a stage creates (its containers', its tasks', its alarms' chat): the most those roles can do, with the same denies and no IAM changes. Staging's role is refused any role without it, so it can't make itself a role with more permissions and step around the guard.

What that means for you:

- **A role you add to `infra/`** sets `permissions_boundary = local.permissions_boundary` ([`infra/boundary.tf`](../infra/boundary.tf); `null` in production). A role in a module of your own takes a `permissions_boundary` variable, and its call passes it. Without it, staging's deploy fails with `AccessDenied` on `iam:CreateRole`. Name it after its stage (`local.name`, cut to no fewer than 26 characters), or staging's role can't pass it to a service. `pnpm test` checks both, and the ARNs in your policies, before any deploy (`e2e/infra-boundary.test.ts`).
- **A service `infra/` doesn't use yet:** production's resources in it are told apart by the `Stage=production` tag only, until the service joins `production_services` in the guard, or `production_global_services` if its ARNs have no region (IAM refuses a policy whose ARNs leave the service out, or give a global service a region).
- **Order:** the bootstrap first (it creates the boundary), then the stage's deploy. The same for a new stage in `staging_environments`.
- **The one exception:** where the project has the content refresh, staging's role may start production's content export and read its record (`infra/content.tf`), and only that.
- **Not covered:** Cloudflare (staging's environment holds a token for the same zone as production's, so a staging job could still change production's records); on the `ec2` target, production's images (every stage pushes to the same registries there, so the guard leaves that statement out); production's monitoring where AWS gives it no name or tag to go by: its uptime checks (Route 53 names health checks by number and doesn't look at tags) and, on the platforms, the account's log policy that lets X-Ray store traces. What AWS names by number alone (security groups, certificates, CloudFront distributions, encryption keys) is told apart by the `Stage=production` tag only. The guard is about AWS, in this project's account.
- **If the bootstrap refuses** with "too long for staging's guard" or "longer than AWS allows a policy": the project's name, or the number of stages in `staging_environments`, doesn't fit in the guard's patterns or in AWS's 6,144 characters for a policy. Ask Itaca engineering.

## Stages

Each stage is a Terraform workspace with its own `infra/<stage>.tfvars.json` and a GitHub environment of the same name. Merging to `main` never deploys production: a person publishes it with a button ([`DEPLOY.md`](./DEPLOY.md)).

- **With `infra/staging.tfvars.json`,** merging deploys staging (`docs/DEPLOY.md`, "Staging"), and Publish checks that `main` passed it. Staging also shows the pull requests labelled `staging`. Use first-level subdomains for staging, such as `www-staging.suntzurc.com` and `api-staging.suntzurc.com`: Cloudflare's free certificate doesn't cover deeper levels.
- **Staging asleep and awake:** staging sleeps at night after `sleep_days` days without a successful staging deploy (`infra/staging.tfvars.json`, 3 by default; `0` never), or from **Actions → Staging sleep**: its containers go to 0 and its database stops, its scheduled jobs (engine, notify, census) are switched off, and everything else stays. The next staging deploy wakes it (`docs/DEPLOY.md`, "Staging asleep and awake"). Change `sleep_days` in a pull request.
- **Without staging** (if the owner doesn't want to pay for it even asleep): delete `infra/staging.tfvars.json`, and merging deploys nothing. Delete what staging had first, with **Actions → Delete staging** (type `delete-staging`). Record the decision in `docs/DECISIONS.md`.
- **Another stage** (a demo, for example): copy `infra/staging.tfvars.json` and change the hostnames and the email domain. Create its GitHub environment, make it accept only `main`, and give it staging's role (`staging_deploy_role_arn`), with the stage's optional settings ([`DEPLOY.md`](./DEPLOY.md)). Then run the bootstrap again with `-var 'staging_environments=["demo"]'`: until then AWS refuses that environment, and staging's guard refuses the stage's roles. It reads its images from staging's registries. No workflow deploys it yet (Staging and Publish deploy `staging` and `production` only): ask Itaca engineering for one that calls `.github/workflows/deploy.yml` with its name. Once it's deployed, run **Actions → Run a task** with `setup`.

Production refuses to be deleted.

## Running Terraform from your machine

To preview a change before merging it:

```bash
export CLOUDFLARE_API_TOKEN=<token>
cd infra
terraform init -backend-config="bucket=rc-landing-tfstate-$(aws sts get-caller-identity --query Account --output text)"
terraform workspace select production
terraform plan -var-file=production.tfvars.json
```

If it asks for `image_tag`, pass the tag currently deployed (`-var image_tag=production-<commit>`): the deploy workflow sets it.

Don't `apply` production from a laptop except in an emergency — the workflow is the source of truth. After editing `infra/`, run `terraform fmt -recursive` and `terraform validate`.

## Upgrading Terraform and providers

Dependabot opens pull requests for provider updates in `infra/` and `infra/bootstrap/` (never versions younger than 7 days) and updates `.terraform.lock.hcl`. Read the provider's changelog, merge, and check the plan in the Deploy run's summary. To upgrade Terraform itself, change `terraform_version` in the workflows.

# AWS access for GitHub Actions (OIDC)

The workflows get **short-lived AWS credentials** from IAM roles through GitHub's OIDC provider. No AWS access keys are stored in GitHub or anywhere else.

Recommended: give each client/project its own AWS account (AWS Organizations). The deploy roles can then be broad inside that account without being able to touch anything else.

## Three roles, three subjects

GitHub signs every job's token with a **subject** that says where the job runs. Each role's trust policy names the subject it accepts, so a role only works from that kind of job:

| Role                               | Subject it accepts                    | The jobs that have it           |
| ---------------------------------- | ------------------------------------- | ------------------------------- |
| `rc-landing-github-build`          | `<repository>:ref:refs/heads/main`    | on `main`, with no environment  |
| `rc-landing-github-deploy-staging` | `<repository>:environment:staging`    | in the `staging` environment    |
| `rc-landing-github-deploy`         | `<repository>:environment:production` | in the `production` environment |

- **Code that isn't on `main` gets no role.** A pull request's jobs have the subject `<repository>:pull_request`, and another branch's jobs `<repository>:ref:refs/heads/<branch>`. No role accepts those.
- **Both environments must accept only `main`** (step 4). A job that names an environment gets that environment's subject whatever its branch, so this GitHub setting is what stops a branch that edits a workflow from deploying.
- **The build role can't deploy.** It's for the jobs that build staging's images, which can include pull requests nobody has merged. It can sign in to the registry and push to staging's registries (`rc-landing-<image>-staging`), never to the ones production pulls from. On the `ec2` target nothing uses it yet.
- **Staging's deploy role can't reach production.** It has the permissions it needs to create a whole stage, and `infra/bootstrap/staging-guard.tf` denies it everything of production's ([`TERRAFORM.md`](./TERRAFORM.md), "The wall between the stages").

`infra/bootstrap` creates the provider and the three roles ([`TERRAFORM.md`](./TERRAFORM.md), step 2). Steps 1 and 3 below are what it does, for when it has to be done by hand; step 2 is always needed, and step 4 is also in [`DEPLOY.md`](./DEPLOY.md).

## 1. OIDC provider (once per AWS account)

```bash
aws iam create-open-id-connect-provider \
  --url https://token.actions.githubusercontent.com \
  --client-id-list sts.amazonaws.com
```

## 2. The repository's OIDC subject

Every subject starts with the repository. Repositories created (or renamed/transferred) after 2026-07-15 include immutable owner and repository IDs:

```bash
OWNER_ID=$(gh api users/akamachinecode --jq .id)
REPO_ID=$(gh api repos/akamachinecode/suntzu-rc-platform --jq .id)
echo "repo:akamachinecode@${OWNER_ID}/suntzu-rc-platform@${REPO_ID}"
```

Older repositories that haven't opted in use `repo:akamachinecode/suntzu-rc-platform`.

This is `github_subject` for `infra/bootstrap`, with nothing after it. Each role adds its own ending: `:ref:refs/heads/main`, `:environment:staging` or `:environment:production`.

## 3. The roles

Save as `trust-policy.json`, replacing `<ACCOUNT_ID>`, and `<SUBJECT>` with the repository's subject followed by the role's ending:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": {
        "Federated": "arn:aws:iam::<ACCOUNT_ID>:oidc-provider/token.actions.githubusercontent.com"
      },
      "Action": "sts:AssumeRoleWithWebIdentity",
      "Condition": {
        "StringEquals": {
          "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
          "token.actions.githubusercontent.com:sub": "<SUBJECT>"
        }
      }
    }
  ]
}
```

Create each of the three roles with its own subject in the file:

```bash
aws iam create-role \
  --role-name rc-landing-github-deploy \
  --assume-role-policy-document file://trust-policy.json
```

Then give each role its permissions. The deploy roles need to create everything `infra/` describes: `AdministratorAccess` in a dedicated account (one per client or project), a scoped policy from Itaca engineering in a shared one. The build role gets only what `infra/bootstrap` gives it: `ecr:GetAuthorizationToken`, and push and pull on staging's registries. `infra/bootstrap` does steps 1 and 3 for you: see [`TERRAFORM.md`](./TERRAFORM.md).

## 4. Tell GitHub which role to use

The build role is a repository variable. Each deploy role belongs to its environment, and both environments accept only `main` (a project without staging has only `production`):

```bash
gh variable set AWS_BUILD_ROLE_ARN --body "arn:aws:iam::<ACCOUNT_ID>:role/rc-landing-github-build"

for env in staging production; do
  gh api -X PUT repos/akamachinecode/suntzu-rc-platform/environments/$env \
    -F 'deployment_branch_policy[protected_branches]=false' -F 'deployment_branch_policy[custom_branch_policies]=true'
  gh api -X POST repos/akamachinecode/suntzu-rc-platform/environments/$env/deployment-branch-policies -f name=main -f type=branch
done

gh variable set AWS_DEPLOY_ROLE_ARN --env staging \
  --body "arn:aws:iam::<ACCOUNT_ID>:role/rc-landing-github-deploy-staging"
gh variable set AWS_DEPLOY_ROLE_ARN --env production \
  --body "arn:aws:iam::<ACCOUNT_ID>:role/rc-landing-github-deploy"
```

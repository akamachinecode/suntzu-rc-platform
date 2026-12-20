data "aws_caller_identity" "current" {}

locals {
  project      = "rc-landing"
  state_bucket = "${local.project}-tfstate-${data.aws_caller_identity.current.account_id}"
}

# The state bucket: versioned (every previous state can be recovered), encrypted and private.
resource "aws_s3_bucket_versioning" "state" {
  bucket = local.state_bucket

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "state" {
  bucket = local.state_bucket

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "state" {
  bucket                  = local.state_bucket
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# GitHub's OpenID Connect provider: lets workflows get short-lived AWS credentials, no access keys.
resource "aws_iam_openid_connect_provider" "github" {
  count = var.create_oidc_provider ? 1 : 0

  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

data "aws_iam_openid_connect_provider" "github" {
  count = var.create_oidc_provider ? 0 : 1

  url = "https://token.actions.githubusercontent.com"
}

locals {
  oidc_provider_arn = var.create_oidc_provider ? aws_iam_openid_connect_provider.github[0].arn : data.aws_iam_openid_connect_provider.github[0].arn
}

# Three roles for GitHub Actions (docs/AWS-GITHUB-OIDC.md). GitHub signs each job's token with a
# subject that says where the job runs, and each role accepts one kind of job:
#   build           a job on main with no environment
#   deploy_staging  a job in the staging environment, or in one of var.staging_environments
#   deploy          a job in the production environment
# A pull request's jobs and another branch's jobs have other subjects, so they get no role. Which
# branch may use an environment is GitHub's setting, not AWS's: both environments must accept only
# main (docs/DEPLOY.md).
locals {
  github_subjects = {
    build          = ["${var.github_subject}:ref:refs/heads/main"]
    deploy_staging = [for environment in concat(["staging"], var.staging_environments) : "${var.github_subject}:environment:${environment}"]
    deploy         = ["${var.github_subject}:environment:production"]
  }
}

data "aws_iam_policy_document" "github" {
  for_each = local.github_subjects

  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [local.oidc_provider_arn]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = each.value
    }
  }
}

# Production's deploy role. Its address here, its name and its ARN never change, so a project created
# when one role served every stage keeps its role: only who may assume it narrows to production.
resource "aws_iam_role" "deploy" {
  name               = "${local.project}-github-deploy"
  assume_role_policy = data.aws_iam_policy_document.github["deploy"].json
}

resource "aws_iam_role_policy_attachment" "deploy" {
  role       = aws_iam_role.deploy.name
  policy_arn = var.deploy_policy_arn
}

# The deploy role of staging and of any other stage that isn't production. It has the permissions it needs
# to create a whole stage (by default the same as production's), and staging-guard.tf takes production away
# from it: it deploys its stages and nothing else.
resource "aws_iam_role" "deploy_staging" {
  name               = "${local.project}-github-deploy-staging"
  assume_role_policy = data.aws_iam_policy_document.github["deploy_staging"].json
}

resource "aws_iam_role_policy_attachment" "deploy_staging" {
  role       = aws_iam_role.deploy_staging.name
  policy_arn = coalesce(var.staging_deploy_policy_arn, var.deploy_policy_arn)
}

# The build role, for jobs that build images and must never hold a deploy role. Here it can only sign
# in to the registry, which isn't tied to one repository. Where a project has registries for staging,
# staging-images.tf lets it push to those and to nothing else.
resource "aws_iam_role" "build" {
  name               = "${local.project}-github-build"
  assume_role_policy = data.aws_iam_policy_document.github["build"].json
}

data "aws_iam_policy_document" "build" {
  statement {
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "build" {
  name   = "registry-sign-in"
  role   = aws_iam_role.build.id
  policy = data.aws_iam_policy_document.build.json
}

# Container images: one registry per image, named <project>-<image>. A tag can't be overwritten, and
# it starts with its stage (production-<commit>). Each stage's images expire by their own rule, so
# what another stage pushes here never expires the image production runs: production keeps its last
# 30, staging's go 14 days after they were pushed, and untagged ones after 7.
resource "aws_ecr_repository" "image" {
  for_each = toset(local.images)

  name                 = "${local.project}-${each.key}"
  image_tag_mutability = "IMMUTABLE"

  image_scanning_configuration {
    scan_on_push = true
  }
}

resource "aws_ecr_lifecycle_policy" "image" {
  for_each = aws_ecr_repository.image

  repository = each.value.name
  policy = jsonencode({
    rules = [
      {
        rulePriority = 1
        description  = "Keep the last 30 production images"
        selection = {
          tagStatus     = "tagged"
          tagPrefixList = ["production-"]
          countType     = "imageCountMoreThan"
          countNumber   = 30
        }
        action = { type = "expire" }
      },
      {
        rulePriority = 2
        description  = "Expire staging images 14 days after they were pushed"
        selection = {
          tagStatus     = "tagged"
          tagPrefixList = ["staging-"]
          countType     = "sinceImagePushed"
          countUnit     = "days"
          countNumber   = 14
        }
        action = { type = "expire" }
      },
      {
        rulePriority = 3
        description  = "Expire untagged images after 7 days"
        selection = {
          tagStatus   = "untagged"
          countType   = "sinceImagePushed"
          countUnit   = "days"
          countNumber = 7
        }
        action = { type = "expire" }
      },
    ]
  })
}

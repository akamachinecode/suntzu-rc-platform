# Staging's deploy role deploys staging and nothing else (docs/TERRAFORM.md, "The wall between the stages").
# The role keeps the permissions it needs to create a whole stage (deploy_staging in main.tf), and two
# policies take production away from it:
#
#   <project>-staging-guard     on the role itself: an explicit deny of everything that is production's,
#                               which no other permission can override.
#   <project>-staging-boundary  the permissions boundary of every role a stage other than production creates
#                               (infra/boundary.tf): the most those roles can do, with the same denies.
#                               Without it, staging's role could make itself a role with more permissions
#                               and step around the guard, so the guard refuses any role that doesn't
#                               carry it.
#
# Production is told apart by its names (<project>-production-…, /<project>/production/…, its state) and by
# the tag Stage=production that infra/providers.tf puts on everything production creates. The one exception
# is the content refresh, where a project has it: staging's role starts production's export and reads its
# record (infra/content.tf).
#
# Apply this before the first staging deploy that sets permissions_boundary on staging's roles: that deploy
# needs the boundary policy to exist.

locals {
  account = data.aws_caller_identity.current.account_id

  # The stages that deploy with staging's role: their resources are named <project>-<stage>-….
  staging_stages = distinct(concat(["staging"], var.staging_environments))

  staging_guard_arn       = "arn:aws:iam::${local.account}:policy/${local.project}-staging-guard"
  staging_boundary_arn    = "arn:aws:iam::${local.account}:policy/${local.project}-staging-boundary"
  staging_deploy_role_arn = "arn:aws:iam::${local.account}:role/${local.project}-github-deploy-staging"

  # Most patterns below leave the account out (*): they name this project's resources, and a managed policy
  # holds at most 6,144 characters.

  # Names in infra/ are cut to fit AWS's limits: a role's to 26 characters or more before its suffix (the
  # alarms' chat role's to 26, a service's to 32), the website's bucket to 30. These are cut the same way, so
  # they still match when the project's name is long.
  staging_role_prefixes    = [for stage in local.staging_stages : substr("${local.project}-${stage}-", 0, 26)]
  production_bucket_prefix = substr("${local.project}-production", 0, 30)

  # The services whose resources infra/ names after their stage (<project>-production-…). A service infra/
  # starts to use joins one of these lists. IAM refuses, at CreatePolicy, an ARN that leaves its service out
  # (arn:aws:*:…), gives a global service a region, or doesn't say which kind of IAM resource it is, though
  # the policy simulator and Access Analyzer accept all three: so each service is named, the global ones
  # with no region, and IAM's roles and policies, S3 and SSM are listed below.
  production_services        = ["cloudwatch", "ecs", "elasticloadbalancing", "events", "logs", "rds", "sns", "states"]
  production_global_services = ["budgets", "chatbot", "cloudfront"]

  # What staging must never touch: production's resources, secrets and state, the files laptops read, and
  # the identities and policies that keep the stages apart.
  production_resources = concat(
    [for service in local.production_services : "arn:aws:${service}:*:*:*${local.project}-production*"],
    [for service in local.production_global_services : "arn:aws:${service}::*:*${local.project}-production*"],
    [
      "arn:aws:iam::*:role/${local.project}-production*",
      "arn:aws:iam::*:policy/${local.project}-production*",
      "arn:aws:s3:::${local.production_bucket_prefix}*",
      # GetParametersByPath names the path itself, without the last slash.
      "arn:aws:ssm:*:*:parameter/${local.project}/production",
      "arn:aws:ssm:*:*:parameter/${local.project}/production/*",
      "arn:aws:s3:::${local.state_bucket}/env:/production/*",
      "arn:aws:s3:::${local.state_bucket}/bootstrap.tfstate*",
      "arn:aws:s3:::${local.state_bucket}/terraform.tfstate*",
      "arn:aws:s3:::${local.project}-content-exports-${local.account}/published/*",
      "arn:aws:iam::*:role/${local.project}-github-deploy",
      "arn:aws:iam::*:role/${local.project}-github-build",
      "arn:aws:iam::*:policy/${local.project}-staging-guard",
      "arn:aws:iam::*:policy/${local.project}-staging-boundary",
      "arn:aws:iam::*:policy/${local.project}-content-export-start",
      "arn:aws:iam::*:policy/${local.project}-content-published-read",
    ],
  )

  # Production's container registries (<project>-<image>) take no image or change from staging. Staging's
  # are local.staging_registries: staging-images.tf on the terraform target; on ec2, where every stage shares
  # production's, it's empty (shared-registries.tf) and the statement is left out.
  registry_writes = [
    "ecr:BatchDeleteImage",
    "ecr:CompleteLayerUpload",
    "ecr:Delete*",
    "ecr:InitiateLayerUpload",
    "ecr:Put*",
    "ecr:SetRepositoryPolicy",
    "ecr:TagResource",
    "ecr:UntagResource",
    "ecr:UploadLayerPart",
  ]

  # The state bucket and the content exports bucket are shared: staging writes its own objects, never
  # their settings.
  shared_buckets = [
    "arn:aws:s3:::${local.state_bucket}",
    "arn:aws:s3:::${local.project}-content-exports-${local.account}",
  ]
  staging_exports = [
    "arn:aws:s3:::${local.project}-content-exports-${local.account}",
    "arn:aws:s3:::${local.project}-content-exports-${local.account}/staging/*",
  ]
  bucket_settings = [
    "s3:DeleteBucket*",
    "s3:PutBucket*",
    "s3:PutEncryptionConfiguration",
    "s3:PutLifecycleConfiguration",
    "s3:PutReplicationConfiguration",
  ]

  # Account-wide switches that would weaken production too: the password policy, the audit trail, the
  # account, its traces. Users, groups and sign-in providers are users_and_sign_in below.
  account_wide = [
    "cloudtrail:DeleteTrail",
    "cloudtrail:PutEventSelectors",
    "cloudtrail:StopLogging",
    "cloudtrail:UpdateTrail",
    "guardduty:DeleteDetector",
    "guardduty:DisassociateFromAdministratorAccount",
    "guardduty:DisassociateFromMasterAccount",
    "iam:DeleteAccountPasswordPolicy",
    "iam:DeleteRolePermissionsBoundary",
    "iam:UpdateAccountPasswordPolicy",
    "organizations:LeaveOrganization",
    # Performance Insights names databases by id and can show their queries: staging needs none of it.
    "pi:*",
    "s3:PutAccountPublicAccessBlock",
    "sts:AssumeRole",
    # X-Ray's destination and encryption are one setting for the whole account: production's traces too.
    "xray:PutEncryptionConfig",
    "xray:UpdateTraceSegmentDestination",
  ]

  # Users, groups and sign-in providers (GitHub's OIDC provider among them) are the account's, never a
  # stage's: staging's role touches none of them.
  users_and_sign_in = [
    "arn:aws:iam::*:group/*",
    "arn:aws:iam::*:oidc-provider/*",
    "arn:aws:iam::*:saml-provider/*",
    "arn:aws:iam::*:user/*",
  ]

  # Staging's own roles and policies.
  staging_roles    = [for prefix in local.staging_role_prefixes : "arn:aws:iam::*:role/${prefix}*"]
  staging_policies = [for stage in local.staging_stages : "arn:aws:iam::*:policy/${local.project}-${stage}-*"]

  # The content refresh's reach into production (infra/content.tf, content_export_start), and the only
  # resources where staging's role may use these three actions: that, and its own stages'.
  refresh_actions = ["states:StartExecution", "states:DescribeExecution", "logs:GetLogEvents"]
  refresh_resources = concat(
    [
      "arn:aws:states:*:*:stateMachine:${local.project}-production-content-export",
      "arn:aws:states:*:*:execution:${local.project}-production-content-export:*",
      "arn:aws:logs:*:*:log-group:/ecs/${local.project}-production/content-export:*",
    ],
    flatten([for stage in local.staging_stages : [
      "arn:aws:states:*:*:stateMachine:${local.project}-${stage}-*",
      "arn:aws:states:*:*:execution:${local.project}-${stage}-*",
      "arn:aws:logs:*:*:log-group:/ecs/${local.project}-${stage}/*",
    ]]),
  )
}

data "aws_iam_policy_document" "staging_guard" {
  statement {
    sid         = "NothingOfProduction"
    effect      = "Deny"
    not_actions = local.refresh_actions
    resources   = local.production_resources
  }

  statement {
    sid         = "NothingTaggedProduction"
    effect      = "Deny"
    not_actions = local.refresh_actions
    resources   = ["*"]

    condition {
      test     = "StringEquals"
      variable = "aws:ResourceTag/Stage"
      values   = ["production"]
    }
  }

  statement {
    sid       = "NothingPosingAsProduction"
    effect    = "Deny"
    actions   = ["*"]
    resources = ["*"]

    condition {
      test     = "StringEquals"
      variable = "aws:RequestTag/Stage"
      values   = ["production"]
    }
  }

  statement {
    sid           = "OnlyTheRefreshInProduction"
    effect        = "Deny"
    actions       = local.refresh_actions
    not_resources = local.refresh_resources
  }

  dynamic "statement" {
    for_each = length(local.staging_registries) > 0 ? [1] : []

    content {
      sid           = "NoImagesForProduction"
      effect        = "Deny"
      actions       = local.registry_writes
      not_resources = local.staging_registries
    }
  }

  statement {
    sid       = "SharedBucketsKeepTheirSettings"
    effect    = "Deny"
    actions   = local.bucket_settings
    resources = local.shared_buckets
  }

  statement {
    sid       = "AccountWideStaysAsItIs"
    effect    = "Deny"
    actions   = local.account_wide
    resources = ["*"]
  }

  statement {
    sid       = "NoUsersOrSignIn"
    effect    = "Deny"
    actions   = ["iam:*"]
    resources = local.users_and_sign_in
  }

  # Every role staging creates or changes carries the boundary. Its own role is the one exception, below.
  statement {
    sid    = "RolesCarryTheBoundary"
    effect = "Deny"
    actions = [
      "iam:AttachRolePolicy",
      "iam:CreateRole",
      "iam:DeleteRolePolicy",
      "iam:DetachRolePolicy",
      "iam:PutRolePermissionsBoundary",
      "iam:PutRolePolicy",
    ]
    not_resources = [local.staging_deploy_role_arn]

    condition {
      test     = "StringNotEquals"
      variable = "iam:PermissionsBoundary"
      values   = [local.staging_boundary_arn]
    }
  }

  # Its own role: a stage's Terraform may attach that stage's policies to it (the content refresh's
  # infra/reset.tf does), and nothing else.
  statement {
    sid         = "ItsOwnRoleTakesOnlyStagingPolicies"
    effect      = "Deny"
    not_actions = ["iam:AttachRolePolicy", "iam:DetachRolePolicy", "iam:Get*", "iam:List*"]
    resources   = [local.staging_deploy_role_arn]
  }

  statement {
    sid       = "OnlyStagingPoliciesOnItsOwnRole"
    effect    = "Deny"
    actions   = ["iam:AttachRolePolicy", "iam:DetachRolePolicy"]
    resources = [local.staging_deploy_role_arn]

    condition {
      test     = "ArnNotLike"
      variable = "iam:PolicyARN"
      values   = local.staging_policies
    }
  }

  statement {
    sid       = "TheGuardStays"
    effect    = "Deny"
    actions   = ["iam:DetachRolePolicy"]
    resources = ["*"]

    condition {
      test     = "ArnEquals"
      variable = "iam:PolicyARN"
      values   = [local.staging_guard_arn]
    }
  }

  statement {
    sid    = "OnlyStagingRoles"
    effect = "Deny"
    actions = [
      "iam:DeleteRole",
      "iam:PassRole",
      "iam:TagRole",
      "iam:UntagRole",
      "iam:UpdateAssumeRolePolicy",
      "iam:UpdateRole",
      "iam:UpdateRoleDescription",
    ]
    not_resources = local.staging_roles
  }
}

data "aws_iam_policy_document" "staging_boundary" {
  statement {
    sid       = "AsMuchAsItsOwnPolicies"
    actions   = ["*"]
    resources = ["*"]
  }

  statement {
    sid       = "NothingOfProduction"
    effect    = "Deny"
    actions   = ["*"]
    resources = local.production_resources
  }

  # Production's workspace creates the content exports bucket, so it carries Stage=production: staging's
  # load reads its own staging/ files from it (infra/reset.tf), and the bucket's settings are covered below.
  statement {
    sid           = "NothingTaggedProduction"
    effect        = "Deny"
    actions       = ["*"]
    not_resources = local.staging_exports

    condition {
      test     = "StringEquals"
      variable = "aws:ResourceTag/Stage"
      values   = ["production"]
    }
  }

  statement {
    sid       = "NothingPosingAsProduction"
    effect    = "Deny"
    actions   = ["*"]
    resources = ["*"]

    condition {
      test     = "StringEquals"
      variable = "aws:RequestTag/Stage"
      values   = ["production"]
    }
  }

  dynamic "statement" {
    for_each = length(local.staging_registries) > 0 ? [1] : []

    content {
      sid           = "NoImagesForProduction"
      effect        = "Deny"
      actions       = local.registry_writes
      not_resources = local.staging_registries
    }
  }

  statement {
    sid       = "SharedBucketsKeepTheirSettings"
    effect    = "Deny"
    actions   = local.bucket_settings
    resources = local.shared_buckets
  }

  # A running task or job never changes identities: no IAM writes at all.
  statement {
    sid    = "NoIdentityChanges"
    effect = "Deny"
    actions = concat(local.account_wide, [
      "iam:Add*",
      "iam:Attach*",
      "iam:Change*",
      "iam:Create*",
      "iam:Deactivate*",
      "iam:Delete*",
      "iam:Detach*",
      "iam:Enable*",
      "iam:Put*",
      "iam:Remove*",
      "iam:Reset*",
      "iam:Resync*",
      "iam:Set*",
      "iam:Tag*",
      "iam:Untag*",
      "iam:Update*",
      "iam:Upload*",
    ])
    resources = ["*"]
  }

  statement {
    sid           = "PassOnlyStagingRoles"
    effect        = "Deny"
    actions       = ["iam:PassRole"]
    not_resources = local.staging_roles
  }
}

resource "aws_iam_policy" "staging_boundary" {
  name        = "${local.project}-staging-boundary"
  description = "The most any role staging creates can do: nothing of production's (infra/bootstrap/staging-guard.tf)."
  policy      = data.aws_iam_policy_document.staging_boundary.json
}

resource "aws_iam_policy" "staging_guard" {
  name        = "${local.project}-staging-guard"
  description = "Staging's deploy role deploys staging only: an explicit deny of production's (infra/bootstrap/staging-guard.tf)."
  policy      = data.aws_iam_policy_document.staging_guard.json

  lifecycle {
    # A name cut too short would make staging's patterns match production's (or the reverse).
    precondition {
      condition = alltrue(concat(
        [for prefix in local.staging_role_prefixes : !startswith("${local.project}-production-", prefix) && !startswith("${local.project}-github-", prefix)],
        [for stage in local.staging_stages : !startswith("${local.project}-${stage}", local.production_bucket_prefix)],
      ))
      error_message = "The project's name (or a stage's in staging_environments) is too long for staging's guard: cut to fit AWS's limits, staging's names would match production's. Ask Itaca engineering."
    }

    # AWS counts a managed policy's characters without white space. Each stage in staging_environments adds
    # about 290: an 18-letter project name fits two, a 22-letter one fits one.
    precondition {
      condition     = length(replace(data.aws_iam_policy_document.staging_guard.json, "/\\s/", "")) <= 6144
      error_message = "Staging's guard is longer than AWS allows a policy (6,144 characters): too many stages in staging_environments, or too long a project name. Ask Itaca engineering."
    }
  }
}

resource "aws_iam_role_policy_attachment" "staging_guard" {
  role       = aws_iam_role.deploy_staging.name
  policy_arn = aws_iam_policy.staging_guard.arn
}

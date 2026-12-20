# Every role a stage other than production creates carries staging's permissions boundary
# (infra/bootstrap/staging-guard.tf): nothing staging runs, its deploy role included, can reach production.
# Staging's deploy role is refused any role without it, so a role you add here sets
# `permissions_boundary = local.permissions_boundary` (a module's roles: its `permissions_boundary`
# variable), and the bootstrap is applied before a stage's first deploy (docs/TERRAFORM.md).

data "aws_caller_identity" "boundary" {}

locals {
  permissions_boundary = local.is_production ? null : "arn:aws:iam::${data.aws_caller_identity.boundary.account_id}:policy/${local.project}-staging-boundary"
}

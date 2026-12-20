# The AWS account every stage lives in, from infra/<stage>.tfvars.json (docs/TERRAFORM.md, "One-time
# setup"). Terraform then refuses to run with credentials of any other account, so a wrong SSO profile
# on a laptop can't touch another project's resources. Empty: no check.
variable "aws_account_id" {
  description = "The AWS account this stage lives in (12 digits, not a secret). Empty: any account."
  type        = string
  default     = ""

  validation {
    condition     = can(regex("^([0-9]{12})?$", var.aws_account_id))
    error_message = "aws_account_id is the account's 12 digits, or empty."
  }
}

provider "aws" {
  region              = "us-east-2"
  allowed_account_ids = var.aws_account_id == "" ? null : [var.aws_account_id]

  default_tags {
    tags = {
      Project   = "rc-landing"
      Stage     = terraform.workspace
      ManagedBy = "terraform"
    }
  }
}

# No us-east-1 provider: SunTzu RC has no CloudFront website (apps/app is the public site, on the load
# balancer), so every resource lives in the AWS project's only region (docs/DECISIONS.md, 2026-10-29).

# Uses the CLOUDFLARE_API_TOKEN environment variable (a GitHub secret in CI).
provider "cloudflare" {}

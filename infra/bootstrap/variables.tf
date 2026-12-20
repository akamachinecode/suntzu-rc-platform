variable "github_subject" {
  description = "OIDC subject of the repository, with nothing after it: repo:<org>@<org-id>/<repo>@<repo-id> (docs/AWS-GITHUB-OIDC.md, step 2)."
  type        = string
}

variable "staging_environments" {
  description = "Other GitHub environments that deploy with staging's role (a demo stage, for example). The staging environment always can; production has its own role."
  type        = list(string)
  default     = []

  validation {
    condition     = !contains(var.staging_environments, "production")
    error_message = "production has its own deploy role and can't be one of staging_environments."
  }
}

variable "create_oidc_provider" {
  description = "Set to false when this AWS account already has GitHub's OIDC provider."
  type        = bool
  default     = true
}

variable "deploy_policy_arn" {
  description = "Permissions of production's deploy role. AdministratorAccess is fine in a dedicated account (one per client or project); in a shared account, ask Itaca engineering for a scoped policy."
  type        = string
  default     = "arn:aws:iam::aws:policy/AdministratorAccess"
}

variable "grafana_account_id" {
  description = "Grafana Cloud's AWS account, the one that assumes the Grafana role (shown in the CloudWatch data source's settings, 'Grafana Assume Role')."
  type        = string
  default     = "008923505280"
}

variable "grafana_external_id" {
  description = "External ID of our Grafana Cloud stack (alejandroelbaz.grafana.net), shown next to the account. Not a secret: it only proves which Grafana stack is asking. Empty removes the role."
  type        = string
  default     = "1160921"
}

variable "staging_deploy_policy_arn" {
  description = "Permissions of staging's deploy role. Leave it unset to give it the same as production's (deploy_policy_arn). Either way staging-guard.tf denies it everything of production's."
  type        = string
  default     = null
}

# Stages other than production are private (docs/DEPLOY.md, "Staging"): Cloudflare Access stands in
# front of their hostnames. The team and the client sign in with a one-time code sent to their email;
# the deploy's smoke test gets in with a service token kept in SSM. Search engines never see them.
# An `api` hostname stays outside: the app calls it from the browser and the server, and it requires
# its own sign-in for anything private.

variable "staging_access" {
  description = "Who may open a stage that isn't production: the emails of the team and the client."
  type        = list(string)
  default     = []
}

# Read by .github/workflows/staging-sleep.yml, not by Terraform: declared so the key in
# infra/staging.tfvars.json is a known variable (docs/DEPLOY.md, "Staging asleep and awake").
variable "sleep_days" {
  description = "Days without a successful staging deploy after which staging sleeps at night; 0 never."
  type        = number
  default     = 3

  validation {
    condition     = var.sleep_days >= 0 && floor(var.sleep_days) == var.sleep_days
    error_message = "sleep_days is a whole number of days, 0 or more (0: staging never sleeps on its own)."
  }
}

# "Reset staging's data" (docs/DATA.md): false keeps this stage's data as it is, whoever asks. Set it in
# infra/<stage>.tfvars.json when the stage holds data that mustn't be replaced. Production never resets.
variable "reset_allowed" {
  description = "Whether \"Reset staging's data\" may replace this stage's content with production's and make up its people (infra/reset.tf, where the stack has it)."
  type        = bool
  default     = true
}

locals {
  private_stage   = !local.is_production
  private_hosts   = local.private_stage ? { for name, host in var.hosts : name => host if name != "api" } : {}
  access_lifetime = "24h"
}

resource "cloudflare_zero_trust_access_service_token" "smoke_test" {
  count = local.private_stage ? 1 : 0

  zone_id  = module.zone.id
  name     = "${local.name} deploy smoke test"
  duration = "8760h"
}

resource "cloudflare_zero_trust_access_application" "stage" {
  for_each = local.private_hosts

  zone_id          = module.zone.id
  name             = "${local.name} ${each.key}"
  domain           = each.value
  type             = "self_hosted"
  session_duration = local.access_lifetime
  policies = [
    {
      name       = "Team and client"
      decision   = "allow"
      precedence = 1
      include    = [for email in var.staging_access : { email = { email = email } }]
    },
    {
      name       = "Deploy smoke test"
      decision   = "non_identity"
      precedence = 2
      include    = [{ service_token = { token_id = cloudflare_zero_trust_access_service_token.smoke_test[0].id } }]
    },
  ]

  lifecycle {
    precondition {
      condition     = length(var.staging_access) > 0
      error_message = "Set staging_access in infra/${local.stage}.tfvars.json: the emails that may open this stage (docs/DEPLOY.md, \"Staging\")."
    }
  }
}

# The smoke test's credentials, read by the deploy workflow.
resource "aws_ssm_parameter" "smoke_test_client_id" {
  count = local.private_stage ? 1 : 0

  name  = "/${local.project}/${local.stage}/access-client-id"
  type  = "SecureString"
  value = cloudflare_zero_trust_access_service_token.smoke_test[0].client_id
}

resource "aws_ssm_parameter" "smoke_test_client_secret" {
  count = local.private_stage ? 1 : 0

  name  = "/${local.project}/${local.stage}/access-client-secret"
  type  = "SecureString"
  value = cloudflare_zero_trust_access_service_token.smoke_test[0].client_secret
}

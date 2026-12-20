variable "domain" {
  description = "The domain in Cloudflare (client.com). The sender is a subdomain of it, never the domain itself."
  type        = string
}

variable "stage" {
  description = "The stage (production, staging…): production sends from notifications.<domain>, any other from <stage>.notifications.<domain>."
  type        = string

  validation {
    condition     = can(regex("^[a-z0-9]([a-z0-9-]*[a-z0-9])?$", var.stage))
    error_message = "The stage names a DNS label (<stage>.notifications.<domain>): lowercase letters, digits and hyphens only."
  }
}

variable "zone_id" {
  description = "Cloudflare zone that holds the domain."
  type        = string
}

variable "role_name" {
  description = "Role of the code that sends (the service's task role): it may send from the stage's address only."
  type        = string
}

variable "alarms" {
  description = "Alarms on the account's sending reputation (alarms.tf): the prefix of their names (<project>-<stage>) and the SNS topic (modules/alerts) they go to; null for none. SES counts the whole account, so only production sets it."
  type = object({
    name    = string
    warning = string
  })
  default = null
}

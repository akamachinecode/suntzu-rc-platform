# The stage's email sender in Amazon SES: no-reply@notifications.<domain> in production and
# no-reply@<stage>.notifications.<domain> in every other stage, never the bare domain. The bare domain
# usually carries the client's own mail (Microsoft 365, Google…): the system's emails (sign-in codes,
# invitations, notices) build this subdomain's reputation, not the client's, whatever bounces or
# complaints they cause. Each stage has its own because the stages share one AWS account, where an
# identity exists once.
#
# Signed with its own DKIM keys, and bounces come back to bounce.<subdomain>, so SPF and DKIM both
# align with the sender and DMARC passes either way; the bare domain's DMARC policy covers its
# subdomains. SES verifies the identity by itself a few minutes after these records exist, and refuses
# to send from it until then. Production access (leaving the SES sandbox) is per account and region,
# so a new identity needs no new request to AWS.
terraform {
  required_providers {
    aws = {
      source = "hashicorp/aws"
    }
    cloudflare = {
      source = "cloudflare/cloudflare"
    }
  }
}

data "aws_region" "current" {}

locals {
  domain  = var.stage == "production" ? "notifications.${var.domain}" : "${var.stage}.notifications.${var.domain}"
  address = "no-reply@${local.domain}"
  bounce  = "bounce.${local.domain}"
}

resource "aws_sesv2_email_identity" "sender" {
  email_identity = local.domain

  dkim_signing_attributes {
    next_signing_key_length = "RSA_2048_BIT"
  }
}

# Easy DKIM: three CNAMEs to the keys SES holds and rotates. DNS only: a proxied record can't be verified.
resource "cloudflare_dns_record" "dkim" {
  count = 3

  zone_id = var.zone_id
  name    = "${aws_sesv2_email_identity.sender.dkim_signing_attributes[0].tokens[count.index]}._domainkey.${local.domain}"
  type    = "CNAME"
  content = "${aws_sesv2_email_identity.sender.dkim_signing_attributes[0].tokens[count.index]}.dkim.amazonses.com"
  ttl     = 3600
  proxied = false
}

# Bounces and complaints come back to bounce.<subdomain> (the envelope sender), which SPF covers. Until
# SES sees its MX it falls back to amazonses.com and keeps sending (DKIM still aligns).
resource "aws_sesv2_email_identity_mail_from_attributes" "sender" {
  email_identity         = aws_sesv2_email_identity.sender.email_identity
  mail_from_domain       = local.bounce
  behavior_on_mx_failure = "USE_DEFAULT_VALUE"
}

resource "cloudflare_dns_record" "bounce_mx" {
  zone_id  = var.zone_id
  name     = local.bounce
  type     = "MX"
  content  = "feedback-smtp.${data.aws_region.current.region}.amazonses.com"
  priority = 10
  ttl      = 3600
}

resource "cloudflare_dns_record" "bounce_spf" {
  zone_id = var.zone_id
  name    = local.bounce
  type    = "TXT"
  content = "\"v=spf1 include:amazonses.com -all\""
  ttl     = 3600
}

# The code may send from this stage's address only. Every identity as the resource, with the sender in
# the condition, because in the SES sandbox the permission is also checked against each (verified)
# recipient's identity.
data "aws_iam_policy_document" "send" {
  statement {
    sid       = "SendFromTheStageSender"
    actions   = ["ses:SendEmail", "ses:SendRawEmail"]
    resources = ["*"]

    condition {
      test     = "StringEquals"
      variable = "ses:FromAddress"
      values   = [local.address]
    }
  }
}

resource "aws_iam_role_policy" "send" {
  name   = "send-email"
  role   = var.role_name
  policy = data.aws_iam_policy_document.send.json
}

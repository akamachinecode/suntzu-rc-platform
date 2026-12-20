output "address" {
  description = "The only address this stage may send from: no-reply@notifications.<domain> (production) or no-reply@<stage>.notifications.<domain>."
  value       = local.address
}

output "domain" {
  description = "The SES identity: notifications.<domain> or <stage>.notifications.<domain>."
  value       = aws_sesv2_email_identity.sender.email_identity
}

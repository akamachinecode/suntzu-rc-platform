# Email: each stage sends from its own notifications subdomain (module.email in main.tf:
# no-reply@notifications.suntzurc.com, no-reply@staging.notifications.suntzurc.com), never from the
# bare domain. Until 2026-12-21 the API sent from an identity of its own here (suntzurc.com and
# staging.suntzurc.com, hello@…); it's gone (docs/DECISIONS.md). What stays is DMARC.

# DMARC starts at p=none (report only); move it to p=quarantine once the reports are clean. There must
# be exactly one _dmarc record per domain: two cancel each other out, so reports go in this one. In
# production it's the bare domain's, which also covers the notifications subdomain.
locals {
  dmarc_rua = length(var.email.dmarc_reports) > 0 ? " rua=${join(",", [for address in var.email.dmarc_reports : "mailto:${address}"])}" : ""
}

resource "cloudflare_dns_record" "dmarc" {
  zone_id = module.zone.id
  name    = "_dmarc.${var.email.domain}"
  type    = "TXT"
  content = "\"v=DMARC1; p=none;${local.dmarc_rua}\""
  ttl     = 1
  proxied = false
}

# Production's _dmarc record existed before Terraform: made by hand in Cloudflare on 2026-11-10, with
# the content above (checked 2026-12-21). The first Publish adopts it instead of adding a second record,
# which would cancel both. Once it's in production's state, this block does nothing.
import {
  for_each = local.is_production ? { dmarc = "04f34d0df6a3e80c7ea2f397b57763e5/fd9b5b1347611bd38042ab16caf03b94" } : {}
  to       = cloudflare_dns_record.dmarc
  id       = each.value
}

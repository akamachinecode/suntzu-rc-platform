# Cloudflare's Tiered Cache (Smart topology): a picture or file one Cloudflare location fetched from AWS
# is served to the others from Cloudflare, so the origin sees one request per file, not one per location.
# It matters most for the app's resized pictures (/_next/image), which the container resizes again after
# every deploy (docs/CLOUDFLARE.md, "Caching the app's pictures"). One setting per zone: only the
# production stage manages it, so removing staging never turns it off. The API token needs
# Zone → Zone Settings → Edit (docs/DEPLOY.md).
resource "cloudflare_argo_tiered_caching" "on" {
  count   = local.is_production ? 1 : 0
  zone_id = module.zone.id
  value   = "on"
}

resource "cloudflare_tiered_cache" "smart" {
  count   = local.is_production ? 1 : 0
  zone_id = module.zone.id
  value   = "on"
}

# A zone can already have this setting (Smart Tiered Cache turned on before, by hand or by Cloudflare).
# Creating it then fails with "The zone setting already exists" (code 1145), as a project's first
# production apply on stack 0.15.0 did. Adopting it instead lets the apply set it to "on" with an edit.
# Once it's in the state, this block does nothing.
import {
  for_each = local.is_production ? { smart = module.zone.id } : {}
  to       = cloudflare_tiered_cache.smart[0]
  id       = each.value
}

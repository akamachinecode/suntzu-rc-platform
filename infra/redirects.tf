# The bare domain (and any other hostname in `redirects`) sends visitors to the app's hostname,
# keeping the path and the query: suntzurc.com/events → https://www.suntzurc.com/events.
# The load balancer answers these itself; they never reach the app, except the paths in
# `keep_on_apex` below.
resource "aws_lb_listener_rule" "redirect" {
  count = length(var.redirects) > 0 ? 1 : 0

  listener_arn = module.load_balancer.https_listener_arn
  # After the keep_on_apex rules (1–8), before the app and the API (10, 20).
  priority = 9

  condition {
    host_header {
      values = var.redirects
    }
  }

  action {
    type = "redirect"

    redirect {
      host        = var.hosts.app
      port        = "443"
      protocol    = "HTTPS"
      status_code = "HTTP_301"
    }
  }
}

# Paths the bare domain keeps serving instead of redirecting: files other people already point at
# there and that can't follow a redirect, such as the images of email signatures already sent
# ("/email-signature/*"). The app serves them (apps/app/public/). Patterns as the load balancer
# takes them: "*" and "?" wildcards, at most 8 rules' worth (priorities 1 to 8).
variable "keep_on_apex" {
  description = "Path patterns the hostnames in `redirects` keep serving from the app instead of redirecting (for example \"/email-signature/*\")."
  type        = list(string)
  default     = []

  validation {
    condition     = alltrue([for path in var.keep_on_apex : startswith(path, "/")])
    error_message = "Each keep_on_apex pattern starts with \"/\"."
  }
}

locals {
  # A rule matches at most 5 values across its conditions: the hostnames, the origin-lock header and
  # the paths share them, so the paths go in groups of what's left.
  keep_on_apex_group = max(1, 5 - length(var.redirects) - (local.origin_lock ? 1 : 0))
  keep_on_apex       = length(var.redirects) > 0 ? chunklist(var.keep_on_apex, local.keep_on_apex_group) : []
}

resource "aws_lb_listener_rule" "keep_on_apex" {
  count = length(local.keep_on_apex)

  listener_arn = module.load_balancer.https_listener_arn
  priority     = count.index + 1

  lifecycle {
    precondition {
      condition     = length(local.keep_on_apex) <= 8
      error_message = "keep_on_apex needs more than 8 rules: list fewer, broader patterns."
    }
  }

  condition {
    host_header {
      values = var.redirects
    }
  }

  condition {
    path_pattern {
      values = local.keep_on_apex[count.index]
    }
  }

  # The same origin lock as every rule that reaches a service (modules/service).
  dynamic "condition" {
    for_each = local.origin_lock ? [1] : []

    content {
      http_header {
        http_header_name = "X-Origin-Verify"
        values           = [local.origin_verify_header]
      }
    }
  }

  action {
    type             = "forward"
    target_group_arn = module.app.target_group_arn
  }
}

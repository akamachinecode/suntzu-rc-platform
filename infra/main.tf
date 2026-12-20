# apps/app: the public site and the app. Next.js (standalone server) in a container on AWS Fargate.
# apps/api: NestJS in a container on AWS Fargate. The database migrations run first in each of its
# tasks, in a container of their own (the only one with the database owner's credentials).
# Scheduled jobs (jobs.tf): the API's image, one command each. Email (email.tf), engine snapshots
# (storage.tf) and the code's AWS permissions (permissions.tf) have their own files.
# Database: PostgreSQL on Amazon RDS in private subnets, reachable only from the API and the jobs.
# The app and the API share one load balancer; everything sits behind Cloudflare.
# Monitoring (docs/OPERATIONS.md, "Monitoring"): alarms on the app, the API, the scheduled jobs, the
# load balancer, the database and, in production, the sending of email go to the stage's alert
# recipients, the site and the API are checked from the internet, and both send their traces through
# an OpenTelemetry Collector.

data "aws_region" "current" {}

data "aws_caller_identity" "current" {}

module "zone" {
  source = "./modules/zone"
  domain = var.hosts.app
}

locals {
  # OpenTelemetry Collector (contrib distribution), next to the app and the API. Pinned by digest.
  collector_image = "otel/opentelemetry-collector-contrib:0.164.0@sha256:340c9ca6a36617084c6661bdc4f0fe92b7cda5a805d61673ec8db375fddc522b"
}

module "alerts" {
  source = "./modules/alerts"

  name         = local.name
  cluster_name = aws_ecs_cluster.main.name
  emails       = var.alerts.emails
  slack        = var.alerts.slack
  teams        = var.alerts.teams
  # The budget covers the whole AWS account, so only production sets it.
  monthly_budget = local.is_production ? var.alerts.monthly_budget : null

  permissions_boundary = local.permissions_boundary
}

# The site and the API, checked from the internet through Cloudflare every 30 seconds.
module "uptime" {
  source = "./modules/uptime"
  count  = var.alerts.uptime ? 1 : 0

  name  = local.name
  topic = module.alerts.critical_us_east_1
  checks = {
    app = { host = var.hosts.app, path = "/api/health" }
    api = { host = var.hosts.api, path = "/health" }
  }
}

module "network" {
  source = "./modules/network"
  name   = local.name
}

module "load_balancer" {
  source = "./modules/load-balancer"

  name       = local.name
  vpc_id     = module.network.vpc_id
  vpc_cidr   = module.network.vpc_cidr
  subnet_ids = module.network.public_subnet_ids
  hosts      = concat([var.hosts.app, var.hosts.api], var.redirects)
  zone_id    = module.zone.id
  protect    = local.is_production
  alarms     = { critical = module.alerts.critical }
}

resource "aws_ecs_cluster" "main" {
  name = local.name
}

module "database" {
  source = "./modules/database"

  name             = local.name
  vpc_id           = module.network.vpc_id
  subnet_ids       = module.network.private_subnet_ids
  parameter_prefix = local.parameter_prefix
  engine_version   = "18"
  protect          = local.is_production
  alarms           = { critical = module.alerts.critical, warning = module.alerts.warning }
}

# Created once by infra/bootstrap. Production reads its own, the other stages the -staging ones.
data "aws_ecr_repository" "app" {
  name = "${local.project}-app${local.registry_suffix}"
}

data "aws_ecr_repository" "api" {
  name = "${local.project}-api${local.registry_suffix}"
}

locals {
  service_alarms = {
    critical      = module.alerts.critical
    warning       = module.alerts.warning
    load_balancer = module.load_balancer.arn_suffix
  }
  telemetry = {
    collector_image = local.collector_image
    environment     = local.stage
    sample_ratio    = var.alerts.trace_sample_ratio
  }
}

# The sign-in cookie's name. Production keeps Better Auth's default; every other stage gets its own,
# because they share cookie_domain and would otherwise read and overwrite each other's session.
locals {
  cookie_prefix = local.is_production ? "better-auth" : "better-auth-${local.stage}"
}

locals {
  api_image = "${data.aws_ecr_repository.api.repository_url}:${var.image_tag}"

  # What the API and its scheduled jobs (jobs.tf) share: the settings, and the secrets in secrets.tf.
  # The API's module lists them name by name (e2e/infra-env.test.ts reads them there): a new one goes
  # in both places.
  api_environment = {
    API_URL = "https://${var.hosts.api}"
    APP_URL = "https://${var.hosts.app}"
    # The app and the API share this parent domain, so the sign-in cookie works for both.
    COOKIE_DOMAIN = var.cookie_domain
    # Staging shares that domain too: its own cookie name keeps the two stages' sessions apart.
    AUTH_COOKIE_PREFIX  = local.cookie_prefix
    AWS_REGION          = data.aws_region.current.region
    MAIL_TRANSPORT      = "ses"
    MAIL_FROM           = var.email.from
    ENGINE_SNAPSHOT_DIR = "s3://${aws_s3_bucket.snapshots.bucket}"
    # AI extraction of pasted flyers (Claude on Bedrock). Needs model access in the Bedrock console
    # of this region; until then submissions fall back to the crew's inbox.
    BEDROCK_MODEL_ID          = "anthropic.claude-opus-5-5"
    BEDROCK_FALLBACK_MODEL_ID = "anthropic.claude-opus-4-8"
    # The stack's sender for this stage (module.email below). The code still sends from MAIL_FROM
    # until this address is verified in every stage (docs/DECISIONS.md, 2026-12-20).
    EMAIL_SENDER = module.email.address
  }
}

module "app" {
  source = "./modules/service"

  name                  = local.name
  permissions_boundary  = local.permissions_boundary
  service               = "app"
  cluster_arn           = aws_ecs_cluster.main.arn
  vpc_id                = module.network.vpc_id
  subnet_ids            = module.network.public_subnet_ids
  listener_arn          = module.load_balancer.https_listener_arn
  alb_security_group_id = module.load_balancer.security_group_id
  host                  = var.hosts.app
  priority              = 10
  origin_lock           = local.origin_lock
  origin_verify_header  = local.origin_verify_header
  image                 = "${data.aws_ecr_repository.app.repository_url}:${var.image_tag}"
  port                  = 3000
  health_check_path     = "/api/health"
  cpu                   = 512
  memory                = 1024
  alarms                = local.service_alarms
  telemetry             = local.telemetry
  # Server-only variables. NEXT_PUBLIC_* values are baked into the image at build time (deploy.yml).
  environment = {
    API_URL            = "https://${var.hosts.api}"
    AUTH_COOKIE_PREFIX = local.cookie_prefix
  }
}

module "api" {
  source = "./modules/service"

  name                  = local.name
  permissions_boundary  = local.permissions_boundary
  service               = "api"
  cluster_arn           = aws_ecs_cluster.main.arn
  vpc_id                = module.network.vpc_id
  subnet_ids            = module.network.public_subnet_ids
  security_group_ids    = [module.database.client_security_group_id]
  listener_arn          = module.load_balancer.https_listener_arn
  alb_security_group_id = module.load_balancer.security_group_id
  host                  = var.hosts.api
  priority              = 20
  origin_lock           = local.origin_lock
  origin_verify_header  = local.origin_verify_header
  image                 = local.api_image
  port                  = 3001
  health_check_path     = "/health"
  cpu                   = 256
  # The API and its Collector share this memory.
  memory    = 1024
  alarms    = local.service_alarms
  telemetry = local.telemetry
  environment = {
    API_URL                   = local.api_environment.API_URL
    APP_URL                   = local.api_environment.APP_URL
    COOKIE_DOMAIN             = local.api_environment.COOKIE_DOMAIN
    AUTH_COOKIE_PREFIX        = local.api_environment.AUTH_COOKIE_PREFIX
    AWS_REGION                = local.api_environment.AWS_REGION
    MAIL_TRANSPORT            = local.api_environment.MAIL_TRANSPORT
    MAIL_FROM                 = local.api_environment.MAIL_FROM
    ENGINE_SNAPSHOT_DIR       = local.api_environment.ENGINE_SNAPSHOT_DIR
    BEDROCK_MODEL_ID          = local.api_environment.BEDROCK_MODEL_ID
    BEDROCK_FALLBACK_MODEL_ID = local.api_environment.BEDROCK_FALLBACK_MODEL_ID
    EMAIL_SENDER              = local.api_environment.EMAIL_SENDER
  }
  # Read from SSM Parameter Store when the container starts (secrets.tf, docs/DEPLOY.md). The optional
  # ones are null, and left out, until their parameter exists.
  secrets = {
    DATABASE_URL         = local.api_secrets.DATABASE_URL
    BETTER_AUTH_SECRET   = local.api_secrets.BETTER_AUTH_SECRET
    CREW_EMAILS          = lookup(local.api_secrets, "CREW_EMAILS", null)
    CREW_INBOX           = lookup(local.api_secrets, "CREW_INBOX", null)
    GOOGLE_CLIENT_ID     = lookup(local.api_secrets, "GOOGLE_CLIENT_ID", null)
    GOOGLE_CLIENT_SECRET = lookup(local.api_secrets, "GOOGLE_CLIENT_SECRET", null)
    TURNSTILE_SECRET_KEY = lookup(local.api_secrets, "TURNSTILE_SECRET_KEY", null)
  }
  # The migrations run first in each task, in their own container: the only one that gets the database
  # owner's credentials (DATABASE_ADMIN_URL). This container only gets app_runtime's (rows only).
  migrate = {
    command = ["node", "dist/migrate.js"]
    secrets = {
      DATABASE_ADMIN_URL = module.database.admin_url_parameter_arn
      DATABASE_URL       = module.database.url_parameter_arn
    }
  }
}

resource "aws_iam_role_policy_attachment" "api" {
  role       = module.api.task_role_name
  policy_arn = aws_iam_policy.code.arn
}

# Email: the stage's own sender in Amazon SES, on a subdomain of the domain in Cloudflare (suntzurc.com):
# no-reply@notifications.suntzurc.com in production, no-reply@<stage>.notifications.suntzurc.com in
# every other stage, never the domain itself (modules/email; docs/DEPLOY.md, "Email"). The API may send
# from that address only. The project's own identity (email.tf) stays until the code switches to it.
module "email" {
  source = "./modules/email"

  domain    = module.zone.name
  stage     = local.stage
  zone_id   = module.zone.id
  role_name = module.api.task_role_name
  # SES counts bounces and complaints for the whole AWS account, which the stages share: production watches them.
  alarms = local.is_production ? { name = local.name, warning = module.alerts.warning } : null
}

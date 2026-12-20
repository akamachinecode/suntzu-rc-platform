# The sending reputation (docs/OPERATIONS.md): the share of emails that bounced or were reported as spam.
# AWS reviews the account at 5% bounces or 0.1% complaints and may pause its sending at 10% or 0.5%, and
# then nobody gets a sign-in code or an invitation. The thresholds are the ones AWS recommends alarming
# on. SES counts them for the whole account in this region, every stage's emails together, so only one
# stage (production) sets var.alarms.
locals {
  alarms = var.alarms != null ? { on = var.alarms } : {}
}

resource "aws_cloudwatch_metric_alarm" "bounce_rate" {
  for_each = local.alarms

  alarm_name          = "${each.value.name}-email-bounce-rate"
  alarm_description   = "5% or more of the emails this AWS account sent bounced; AWS may pause its sending at 10%. Runbook: docs/OPERATIONS.md#email-bounce-rate"
  namespace           = "AWS/SES"
  metric_name         = "Reputation.BounceRate"
  statistic           = "Maximum"
  period              = 3600
  evaluation_periods  = 1
  threshold           = 0.05
  comparison_operator = "GreaterThanOrEqualToThreshold"
  # SES publishes the rate only while the account sends: no data keeps the last state (AWS's advice).
  treat_missing_data = "ignore"
  alarm_actions      = [each.value.warning]
  ok_actions         = [each.value.warning]
}

resource "aws_cloudwatch_metric_alarm" "complaint_rate" {
  for_each = local.alarms

  alarm_name          = "${each.value.name}-email-complaint-rate"
  alarm_description   = "0.1% or more of the emails this AWS account sent were reported as spam; AWS may pause its sending at 0.5%. Runbook: docs/OPERATIONS.md#email-complaint-rate"
  namespace           = "AWS/SES"
  metric_name         = "Reputation.ComplaintRate"
  statistic           = "Maximum"
  period              = 3600
  evaluation_periods  = 1
  threshold           = 0.001
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "ignore"
  alarm_actions       = [each.value.warning]
  ok_actions          = [each.value.warning]
}

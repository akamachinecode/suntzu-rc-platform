output "build_role_arn" {
  description = "Value of the repository variable AWS_BUILD_ROLE_ARN."
  value       = aws_iam_role.build.arn
}

output "staging_deploy_role_arn" {
  description = "Value of the AWS_DEPLOY_ROLE_ARN variable in the staging environment, and in any other that isn't production."
  value       = aws_iam_role.deploy_staging.arn
}

output "deploy_role_arn" {
  description = "Value of the AWS_DEPLOY_ROLE_ARN variable in the production environment."
  value       = aws_iam_role.deploy.arn
}

output "state_bucket" {
  value = local.state_bucket
}

output "grafana_role_arn" {
  description = "Paste into 'Assume Role ARN' of Grafana's CloudWatch and Application Signals data sources."
  value       = try(aws_iam_role.grafana["on"].arn, null)
}

output "url_parameter_arn" {
  description = "SSM parameter with DATABASE_URL, as the app's own role (app_runtime: rows only)."
  value       = aws_ssm_parameter.url.arn
}

output "admin_url_parameter_arn" {
  description = "SSM parameter with the owner's URL (DATABASE_ADMIN_URL): for the migrate container only."
  value       = aws_ssm_parameter.admin_url.arn
}

output "client_security_group_id" {
  description = "Security group that may connect to the database."
  value       = aws_security_group.client.id
}

output "endpoint" {
  description = "Host, port and database name, for another role's URL (the content export's, infra/content.tf)."
  value = {
    host = aws_db_instance.database.address
    port = aws_db_instance.database.port
    name = aws_db_instance.database.db_name
  }
}

output "task_definition_arn" {
  description = "Version the deploy workflow expects to be running after the rollout."
  value       = aws_ecs_task_definition.service.arn
}

output "task_role_name" {
  description = "Role of the running code: attach the AWS permissions it needs here."
  value       = aws_iam_role.task.name
}

output "task_role_arn" {
  description = "Role of the running code (scheduled jobs pass it to the tasks they start)."
  value       = aws_iam_role.task.arn
}

output "execution_role_arn" {
  description = "Role ECS uses to start the task (scheduled jobs pass it too)."
  value       = aws_iam_role.execution.arn
}

output "target_group_arn" {
  description = "Where the load balancer sends this service's requests: for extra listener rules (infra/redirects.tf, keep_on_apex)."
  value       = aws_lb_target_group.service.arn
}

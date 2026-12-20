# PostgreSQL on Amazon RDS, in the private subnets. Only members of the "client" security group
# (the API) can connect, always over TLS.
terraform {
  required_providers {
    aws = {
      source = "hashicorp/aws"
    }
    random = {
      source = "hashicorp/random"
    }
  }
}

# Attach this group to whatever needs the database.
resource "aws_security_group" "client" {
  name_prefix = "${var.name}-db-client-"
  description = "Members can connect to the database"
  vpc_id      = var.vpc_id

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_security_group" "database" {
  name_prefix = "${var.name}-db-"
  description = "PostgreSQL from database clients only"
  vpc_id      = var.vpc_id

  ingress {
    description     = "PostgreSQL from database clients"
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.client.id]
  }

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_db_subnet_group" "database" {
  name_prefix = "${var.name}-"
  subnet_ids  = var.subnet_ids
}

# Letters and numbers only: it goes into a URL. It is kept in the encrypted, private state bucket.
resource "random_password" "database" {
  length  = 32
  special = false
}

# The running app's own role, `app_runtime`: it can read and write rows, nothing else (spec 0007). The
# migrations create it and set this password, connected as the owner (`app`).
resource "random_password" "runtime" {
  length  = 32
  special = false
}

# Semgrep: no PostgreSQL log export to CloudWatch yet; the API logs every query's trace and errors.
# Itaca engineering decides per project whether to enable `enabled_cloudwatch_logs_exports` (cost).
# nosemgrep: terraform.aws.security.aws-db-instance-no-logging.aws-db-instance-no-logging
resource "aws_db_instance" "database" {
  identifier_prefix          = "${substr(var.name, 0, 36)}-"
  engine                     = "postgres"
  engine_version             = var.engine_version
  auto_minor_version_upgrade = true
  instance_class             = "db.t4g.micro"
  allocated_storage          = 20
  max_allocated_storage      = 100
  storage_type               = "gp3"
  storage_encrypted          = true
  db_name                    = "app"
  username                   = "app"
  password                   = random_password.database.result
  db_subnet_group_name       = aws_db_subnet_group.database.name
  vpc_security_group_ids     = [aws_security_group.database.id]
  publicly_accessible        = false
  backup_retention_period    = 7
  copy_tags_to_snapshot      = true
  # Production can't be deleted by accident and leaves a final snapshot if it is deleted on purpose.
  deletion_protection       = var.protect
  skip_final_snapshot       = !var.protect
  final_snapshot_identifier = var.protect ? "${var.name}-final" : null
}

# The running app's DATABASE_URL, as `app_runtime`. TLS is verified against the RDS certificate bundle
# baked into the image (apps/api/Dockerfile).
resource "aws_ssm_parameter" "url" {
  name  = "${var.parameter_prefix}/database-url"
  type  = "SecureString"
  value = "postgres://app_runtime:${random_password.runtime.result}@${aws_db_instance.database.address}:${aws_db_instance.database.port}/${aws_db_instance.database.db_name}?sslmode=verify-full"
}

# The owner's URL (`app`, RDS's master user): only the migrate container gets it (DATABASE_ADMIN_URL).
resource "aws_ssm_parameter" "admin_url" {
  name  = "${var.parameter_prefix}/database-admin-url"
  type  = "SecureString"
  value = "postgres://${aws_db_instance.database.username}:${random_password.database.result}@${aws_db_instance.database.address}:${aws_db_instance.database.port}/${aws_db_instance.database.db_name}?sslmode=verify-full"
}

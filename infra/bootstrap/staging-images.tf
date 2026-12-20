# Where the images of every stage but production go: <project>-<image>-staging, beside production's
# <project>-<image> (main.tf).
#
# Staging can show pull requests nobody has merged, so its images are built by jobs that hold the
# build role and nothing else, and that role can push here and nowhere else. A tag can't be
# overwritten, so whoever pushes production-<commit> first decides what production runs for that
# commit: with one registry for every stage, a build of a pull request could push that tag. Production
# never pulls from these.
#
# They're also the only registries staging's deploy role may write to (staging-guard.tf).
locals {
  staging_registries = ["arn:aws:ecr:*:${data.aws_caller_identity.current.account_id}:repository/${local.project}-*-staging"]
}

resource "aws_ecr_repository" "staging" {
  for_each = toset(local.images)

  name                 = "${local.project}-${each.key}-staging"
  image_tag_mutability = "IMMUTABLE"

  image_scanning_configuration {
    scan_on_push = true
  }
}

# Staging is built again on every push, so only its last 10 images are kept. The rule counts tags,
# because a build also pushes untagged parts beside its tag: those stay as long as the tag does.
resource "aws_ecr_lifecycle_policy" "staging" {
  for_each = aws_ecr_repository.staging

  repository = each.value.name
  policy = jsonencode({
    rules = [
      {
        rulePriority = 1
        description  = "Keep the last 10 staging images"
        selection = {
          tagStatus     = "tagged"
          tagPrefixList = ["staging-"]
          countType     = "imageCountMoreThan"
          countNumber   = 10
        }
        action = { type = "expire" }
      },
      {
        rulePriority = 2
        description  = "Expire untagged images after 7 days"
        selection = {
          tagStatus   = "untagged"
          countType   = "sinceImagePushed"
          countUnit   = "days"
          countNumber = 7
        }
        action = { type = "expire" }
      },
    ]
  })
}

# What the build role may do: push to these registries, pull from them, and ask whether a tag is
# already there. A website with no images has no registries, and the role can do nothing.
data "aws_iam_policy_document" "build_staging_images" {
  count = length(local.images) > 0 ? 1 : 0

  statement {
    actions = [
      "ecr:BatchCheckLayerAvailability",
      "ecr:BatchGetImage",
      "ecr:CompleteLayerUpload",
      "ecr:DescribeImages",
      "ecr:GetDownloadUrlForLayer",
      "ecr:InitiateLayerUpload",
      "ecr:PutImage",
      "ecr:UploadLayerPart",
    ]
    resources = [for repository in aws_ecr_repository.staging : repository.arn]
  }
}

resource "aws_iam_role_policy" "build_staging_images" {
  count = length(local.images) > 0 ? 1 : 0

  name   = "push-staging-images"
  role   = aws_iam_role.build.id
  policy = data.aws_iam_policy_document.build_staging_images[0].json
}

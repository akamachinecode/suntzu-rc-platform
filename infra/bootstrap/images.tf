# The images the workflows build. Each gets two registries: <project>-<image> for production
# (main.tf) and <project>-<image>-staging for every other stage (staging-images.tf).
locals {
  images = ["app", "api"]
}

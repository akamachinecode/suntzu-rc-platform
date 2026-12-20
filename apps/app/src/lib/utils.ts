// The monorepo has one `cn`, packages/ui's (packages/ui/src/lib/utils.ts), which knows the theme's own
// font sizes: a size the theme adds is listed there. This app's `@/lib/utils` is that same `cn`
// (e2e/cn.test.ts checks).
export { cn } from "@workspace/ui/lib/utils";

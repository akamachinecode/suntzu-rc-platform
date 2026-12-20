import path from "node:path";
import { defineConfig, devices } from "@playwright/test";
import {
  API,
  APP,
  CREW_EMAILS_ENV,
  CREW_INBOX,
  DATABASE_ADMIN_URL,
  DATABASE_URL,
  MAIL_DIR,
} from "./env.ts";

// End-to-end tests: one file per bit, e2e/<area>.<action>.e2e.ts. Run them with `pnpm test:e2e`
// (it starts the local database and builds everything first), or one bit with
// `pnpm test:e2e --grep events.list`. The site-wide checks in apps/app/e2e (accessibility, motion,
// speed) are separate: `pnpm test:a11y`.
//
// The apps run as production builds against a database of their own (`e2e`, next to the local
// `app`), emptied, migrated and seeded at every start (database.ts), with test-only settings:
// emails land in e2e/.mail as files (mail.ts) and crew@example.test is the crew. Tests sign up their
// own people (people.ts), so they never share data. No retries on purpose: a flaky test hides a
// real problem. Fix its cause instead.
//
// Locally, stop the dev servers first (`dekit stop suntzu-rc/app suntzu-rc/api`): they use the same
// ports, and with them running Playwright would test them instead, without the test settings.
const root = path.resolve(import.meta.dirname, "..");

// The browsers the tests run in: E2E_BROWSERS, a comma-separated list of chromium, firefox and webkit.
// Unset, it's Chromium alone; the release suite runs each of the three (.github/workflows/suite.yml).
// WebKit runs as a phone (iPhone 15), so the tests also cover a small screen and touch.
const DEVICES = {
  chromium: devices["Desktop Chrome"],
  firefox: devices["Desktop Firefox"],
  webkit: devices["iPhone 15"],
};
const browsers = (process.env.E2E_BROWSERS || "chromium").split(",").map((entry) => {
  const browser = entry.trim();
  if (!Object.keys(DEVICES).includes(browser)) {
    throw new Error(`E2E_BROWSERS: "${browser}" isn't a browser. Use chromium, firefox or webkit.`);
  }
  return browser as keyof typeof DEVICES;
});

export default defineConfig({
  testDir: ".",
  testMatch: "**/*.e2e.ts",
  outputDir: "test-results",
  forbidOnly: !!process.env.CI,
  retries: 0,
  // Two minutes a test instead of Playwright's 30 seconds, for one test: the stack's whole-site check
  // (e2e/accessibility.e2e.ts) runs axe on every page of the sitemap in a single test, about 45 pages
  // here (every club, place and event has its own), and the guides' figures take seconds each on CI's
  // two cores (it stopped at the 16th page). A time budget, not a quality bar: every check is the same.
  timeout: 120_000,
  reporter: process.env.CI
    ? [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]]
    : "list",
  globalSetup: "./global-setup.ts",
  use: { baseURL: APP, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: browsers.map((browser) => ({ name: browser, use: { ...DEVICES[browser] } })),
  webServer: [
    {
      command: "node e2e/database.ts && pnpm --filter @workspace/api start",
      cwd: root,
      url: `${API}/health`,
      timeout: 120_000,
      reuseExistingServer: !!process.env.E2E_REUSE_SERVER,
      env: {
        NODE_ENV: "test",
        // As in production: the API (and the jobs, data.ts) as app_runtime, which reads and writes rows
        // and nothing else; the migrations (`start` runs them first) as the database's owner.
        DATABASE_URL,
        DATABASE_ADMIN_URL,
        BETTER_AUTH_SECRET: "end-to-end-tests-only-secret-0123456789",
        API_URL: API,
        APP_URL: APP,
        MAIL_TRANSPORT: "file",
        MAIL_DIR,
        CREW_EMAILS: CREW_EMAILS_ENV,
        CREW_INBOX,
        ENGINE_SNAPSHOT_DIR: path.join(root, "e2e", ".snapshots"),
        OTEL_SDK_DISABLED: "true",
      },
    },
    {
      command: "pnpm --filter @workspace/app start --port 3000",
      cwd: root,
      url: `${APP}/api/health`,
      timeout: 120_000,
      reuseExistingServer: !!process.env.E2E_REUSE_SERVER,
      env: { API_URL: API, OTEL_SDK_DISABLED: "true" },
    },
  ],
});

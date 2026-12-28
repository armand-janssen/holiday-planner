import { defineConfig, devices } from "@playwright/test";

// Runs against the test stack (docker-compose.test.yml), which must be up.
export default defineConfig({
  testDir: "tests",
  // A second test stack (COMPOSE_PROJECT_NAME, see CLAUDE.md) gets its own folder next to test-results, not
  // in it: a run empties its folder at the start and numbers its traces by worker.
  ...(process.env.COMPOSE_PROJECT_NAME && { outputDir: `test-results-${process.env.COMPOSE_PROJECT_NAME}` }),
  globalSetup: "./global-setup.ts",
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${process.env.TEST_WEB_PORT ?? 3720}`,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    // iOS Safari on a phone. On GitHub Actions a click on a page with a map takes it 1.5 to 4 s, so a long
    // test needs more than the usual 30 s in all; each check keeps its own limit.
    { name: "phone", timeout: 60_000, use: { ...devices["iPhone 13"], viewport: { width: 390, height: 844 } } },
  ],
});

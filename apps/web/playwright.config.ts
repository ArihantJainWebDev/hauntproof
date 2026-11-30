import { defineConfig, devices } from "@playwright/test";

/**
 * Two static servers: the labelled test-mode build (mocks on, for the shell flow)
 * and the production build (stubs only). Set PLAYWRIGHT_CHANNEL=chrome to use an
 * installed Google Chrome instead of Playwright's bundled Chromium.
 */
const channel = process.env.PLAYWRIGHT_CHANNEL || undefined;
const TEST_URL = "http://localhost:4173";
const PROD_URL = "http://localhost:4174";

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [["list"]],
  use: { ...devices["Desktop Chrome"], channel, trace: "retain-on-failure" },
  webServer: [
    {
      command: "vite build --mode test --outDir dist-test --logLevel warn && vite preview --outDir dist-test --port 4173 --strictPort --bypass-lock",
      url: TEST_URL,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: "vite build --logLevel warn && vite preview --port 4174 --strictPort --bypass-lock",
      url: PROD_URL,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
  projects: [
    { name: "test-build", testIgnore: /production\.spec\.ts/, use: { baseURL: TEST_URL } },
    { name: "production", testMatch: /production\.spec\.ts/, use: { baseURL: PROD_URL } },
  ],
});

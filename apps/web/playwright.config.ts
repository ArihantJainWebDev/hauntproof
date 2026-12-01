import { defineConfig, devices, type PlaywrightTestConfig } from "@playwright/test";

/**
 * Two static servers: the labelled test-mode build (mocks on, for the shell flow)
 * and the production build (stubs only). Set PLAYWRIGHT_CHANNEL=chrome to use an
 * installed Google Chrome instead of Playwright's bundled Chromium.
 *
 * HP_BASE=/hauntproof/ serves the production build under that path, as GitHub
 * Pages does. HP_DEPLOY_URL=https://…/ runs only the production suite against
 * an already deployed site and starts no local server.
 */
const channel = process.env.PLAYWRIGHT_CHANNEL || undefined;
const TEST_URL = "http://localhost:4173";
const BASE = process.env.HP_BASE ?? "/";
const PROD_URL = `http://localhost:4174${BASE}`;
const DEPLOY_URL = process.env.HP_DEPLOY_URL;
if (DEPLOY_URL && !/^https:\/\/[^\s]+\/$/.test(DEPLOY_URL)) throw new Error(`HP_DEPLOY_URL must be an https URL ending in "/", got ${JSON.stringify(DEPLOY_URL)}`);

const local: Pick<PlaywrightTestConfig, "webServer" | "projects"> = {
  webServer: [
    {
      command: "vite build --mode test --outDir dist-test --logLevel warn && vite preview --outDir dist-test --port 4173 --strictPort --bypass-lock",
      url: TEST_URL,
      reuseExistingServer: false,
      timeout: 120_000,
      // The test-mode shell suite navigates from "/", so it is always served at the root.
      env: { HP_BASE: "/" },
    },
    {
      command: "vite build --logLevel warn && vite preview --port 4174 --strictPort --bypass-lock",
      url: PROD_URL,
      reuseExistingServer: false,
      timeout: 120_000,
      env: { HP_BASE: BASE },
    },
  ],
  projects: [
    { name: "test-build", testIgnore: /production\.spec\.ts/, use: { baseURL: TEST_URL } },
    { name: "production", testMatch: /production\.spec\.ts/, use: { baseURL: PROD_URL } },
  ],
};

const deployed: Pick<PlaywrightTestConfig, "webServer" | "projects"> = {
  projects: [{ name: "deployed", testMatch: /production\.spec\.ts/, use: { baseURL: DEPLOY_URL } }],
};

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [["list"]],
  use: { ...devices["Desktop Chrome"], channel, trace: "retain-on-failure" },
  ...(DEPLOY_URL ? deployed : local),
});

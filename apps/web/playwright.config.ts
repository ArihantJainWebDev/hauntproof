import { defineConfig, devices, type PlaywrightTestConfig } from "@playwright/test";

/**
 * Two static servers: the labelled test-mode build (mocks on, for the shell flow)
 * and the production build (stubs only). Set PLAYWRIGHT_CHANNEL=chrome to use an
 * installed Google Chrome instead of Playwright's bundled Chromium.
 *
 * HP_BASE=/hauntproof/ serves the production build under that path, as GitHub
 * Pages does. HP_DEPLOY_URL=https://…/ runs only the production suite against
 * an already deployed site and starts no local server. HP_BENCH=1 runs only the
 * performance benchmark (`e2e/perf.bench.ts`), locally or against HP_DEPLOY_URL.
 * HP_BROWSERS=chromium,firefox,webkit picks the engines for the production suite.
 */
const channel = process.env.PLAYWRIGHT_CHANNEL || undefined;
const TEST_URL = "http://localhost:4173";
const BASE = process.env.HP_BASE ?? "/";
const PROD_URL = `http://localhost:4174${BASE}`;
const DEPLOY_URL = process.env.HP_DEPLOY_URL;
const BENCH = process.env.HP_BENCH === "1";
if (DEPLOY_URL && !/^https:\/\/[^\s]+\/$/.test(DEPLOY_URL)) throw new Error(`HP_DEPLOY_URL must be an https URL ending in "/", got ${JSON.stringify(DEPLOY_URL)}`);

type Servers = Exclude<PlaywrightTestConfig["webServer"], undefined | unknown[]>;
const testServer: Servers = {
  command: "vite build --mode test --outDir dist-test --logLevel warn && vite preview --outDir dist-test --port 4173 --strictPort --bypass-lock",
  url: TEST_URL,
  reuseExistingServer: false,
  timeout: 120_000,
  // The test-mode shell suite navigates from "/", so it is always served at the root.
  env: { HP_BASE: "/" },
};
const productionServer: Servers = {
  command: "vite build --logLevel warn && vite preview --port 4174 --strictPort --bypass-lock",
  url: PROD_URL,
  reuseExistingServer: false,
  timeout: 120_000,
  env: { HP_BASE: BASE },
};
const targetURL = DEPLOY_URL ?? PROD_URL;

function suite(): Pick<PlaywrightTestConfig, "webServer" | "projects"> {
  if (BENCH) return { webServer: DEPLOY_URL ? [] : [productionServer], projects: [{ name: "bench", testMatch: /perf\.bench\.ts/, use: { baseURL: targetURL } }] };
  // Release checklist (07 §6): the deployed URL works in Chrome, Firefox and Safari. HP_BROWSERS picks the
  // engines for the production suite; deployed runs default to all three, local runs to Chromium.
  const wanted = (process.env.HP_BROWSERS ?? (DEPLOY_URL ? "chromium,firefox,webkit" : "chromium")).split(",").map((name) => name.trim());
  const prefix = DEPLOY_URL ? "deployed" : "production";
  const production = [
    { name: prefix, engine: "chromium", device: { ...devices["Desktop Chrome"], channel } },
    { name: `${prefix}-firefox`, engine: "firefox", device: devices["Desktop Firefox"] },
    { name: `${prefix}-webkit`, engine: "webkit", device: devices["Desktop Safari"] },
  ].filter((browser) => wanted.includes(browser.engine))
    .map(({ name, device }) => ({ name, testMatch: /production\.spec\.ts/, use: { ...device, baseURL: DEPLOY_URL ?? PROD_URL } }));
  if (DEPLOY_URL) return { projects: production };
  return {
    webServer: [testServer, productionServer],
    projects: [{ name: "test-build", testIgnore: /production\.spec\.ts/, use: { baseURL: TEST_URL } }, ...production],
  };
}

export default defineConfig({
  testDir: "e2e",
  fullyParallel: !BENCH,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [["list"]],
  use: { ...devices["Desktop Chrome"], channel, trace: "retain-on-failure" },
  ...suite(),
});

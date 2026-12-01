import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { cpus, platform, release, totalmem } from "node:os";
import { dirname, resolve } from "node:path";
import { expect, test } from "@playwright/test";

/**
 * Performance benchmark (07 §1, ui-design performance budgets): Hollow House,
 * default budget, from "Hold a séance" to the completed result, in the
 * production build. Five runs, each in a fresh browser context, so every run
 * pays for the worker start. Run with `pnpm bench:perf` (local production build)
 * or with HP_DEPLOY_URL set (deployed site). Prints and writes the raw runs and
 * the median; nothing here is a target.
 */
const RUNS = 5;
const OUT = process.env.HP_BENCH_OUT;

interface Run {
  run: number;
  ms: number;
  ghosts: string[];
}

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function git(command: string) {
  try {
    return execSync(`git ${command}`, { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

test("Hollow House séance, default budget: 5 runs, median", async ({ browser, baseURL, browserName }) => {
  test.setTimeout(5 * 60_000);
  const runs: Run[] = [];
  for (let run = 1; run <= RUNS; run += 1) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto("./#/investigate?sample=hollow-house");
    await page.waitForLoadState("networkidle");
    const button = page.getByRole("button", { name: "Hold a séance" });
    await expect(button).toBeEnabled();
    // Time inside the page: from the click to the DOM showing the completed search.
    const ms = await page.evaluate(
      () =>
        new Promise<number>((resolveRun, reject) => {
          const target = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Hold a séance");
          if (!target) return reject(new Error("no séance button"));
          const done = () => /Search complete within \d+ sequences/.test(document.body.textContent ?? "");
          const start = performance.now();
          const observer = new MutationObserver(() => {
            if (!done()) return;
            observer.disconnect();
            resolveRun(performance.now() - start);
          });
          observer.observe(document.body, { childList: true, subtree: true, characterData: true });
          target.click();
        }),
    );
    const ghosts = await page.getByTestId("ghost-class").allTextContents();
    runs.push({ run, ms: Math.round(ms), ghosts });
    console.log(`run ${run}: ${Math.round(ms)} ms, ghosts: ${ghosts.join(", ")}`);
    await context.close();
  }

  const result = {
    benchmark: "Hollow House investigation, default budget (300 sequences, ≤20 events, seed 42), click to completed result",
    url: baseURL,
    commit: git("rev-parse HEAD"),
    dirty: git("status --porcelain") !== "",
    date: new Date().toISOString(),
    browser: `${browserName} ${browser.version()}`,
    machine: { cpu: cpus()[0]?.model ?? "unknown", cores: cpus().length, memoryGiB: Math.round(totalmem() / 2 ** 30), os: `${platform()} ${release()}` },
    runs,
    medianMs: median(runs.map((r) => r.ms)),
  };
  console.log(`median: ${result.medianMs} ms over ${RUNS} runs`);
  if (OUT) {
    const path = resolve(OUT);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(result, null, 2)}\n`);
    console.log(`wrote ${path}`);
  }
  // Seed 42 is deterministic: every run must reach the same two P0 ghosts, or the timing measured something else.
  for (const r of runs) expect([...r.ghosts].sort(), `run ${r.run}`).toEqual(["Phantom", "Poltergeist"]);
});

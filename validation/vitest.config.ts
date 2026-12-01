import { defineConfig } from "vitest/config";

/** The Agreement_Test writes the live REPORT.md, summary.json, fixtures/semantics/README.md and Sim_Side Run files. */
const AGREEMENT_TEST = "test/agreement.test.ts";

export default defineConfig({
  test: {
    environment: "node",
    // Property tests that do real file I/O on every run (e.g. Property 5 and
    // Property 7, 100 runs each) take several seconds and exceed Vitest's 5 s
    // default, so the per-test timeout is raised globally.
    testTimeout: 30_000,
    // Two projects in sequence: the Agreement_Test runs alone first (group 0)
    // and every other test file starts only after it has finished (group 1).
    // Files that read the live outputs (claims.test.ts reads summary.json and
    // fixtures/semantics/README.md, agreementFlow.test.ts copies the README,
    // secrets.test.ts scans results/) therefore never see a half-written file.
    projects: [
      {
        extends: true,
        test: { name: "agreement", include: [AGREEMENT_TEST], sequence: { groupOrder: 0 } },
      },
      {
        extends: true,
        test: {
          name: "unit",
          include: ["test/**/*.test.ts"],
          exclude: [AGREEMENT_TEST, "**/node_modules/**"],
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
});

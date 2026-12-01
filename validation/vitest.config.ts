import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    // Property tests that do real file I/O on every run (e.g. Property 5 and
    // Property 7, 100 runs each) take several seconds and exceed Vitest's 5 s
    // default, so the per-test timeout is raised globally.
    testTimeout: 30_000,
  },
});

import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    // The suite runs many property tests in parallel, one worker per file. Under that
    // load the 5 s default is too tight for the longer properties (for example the
    // explorer's determinism property), so tests get 30 s.
    testTimeout: 30_000,
  },
});

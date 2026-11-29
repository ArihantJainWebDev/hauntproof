import type { Parameters } from "fast-check";

/**
 * Shared fast-check configuration for all property tests.
 * verbose makes fast-check print the counterexample, and fast-check always
 * includes the failing seed and path in its error message so runs can be replayed.
 */
export const fcConfig: Parameters<unknown> = {
  numRuns: 100,
  verbose: 1,
};

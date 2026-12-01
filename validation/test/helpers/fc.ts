import type { Parameters } from "fast-check";

/**
 * Seed for every property test in the importing test file.
 * Taken from FC_SEED when set (to replay a failure), otherwise generated once
 * when this module is first evaluated. Vitest isolates test files, so each
 * file gets its own seed.
 */
function resolveSeed(): number {
  const raw = process.env.FC_SEED;
  if (raw !== undefined && raw.trim() !== "") {
    const parsed = Number(raw.trim());
    if (!Number.isSafeInteger(parsed)) {
      throw new Error(`FC_SEED must be an integer, got "${raw}"`);
    }
    return parsed | 0;
  }
  return (Math.random() * 0x1_0000_0000) | 0;
}

export const seed: number = resolveSeed();

/**
 * Shared fast-check configuration for all ha-agreement property tests.
 * verbose makes fast-check print the counterexample; fast-check also includes
 * the seed and path in its failure message so runs can be replayed with FC_SEED.
 */
export const fcConfig: Parameters<unknown> = {
  numRuns: 100,
  verbose: 1,
  seed,
};

/** Prints "<name> seed=<seed>" so the seed is visible even when a run passes. */
export function logSeed(name: string): void {
  console.log(`${name} seed=${seed}`);
}

/**
 * Explorer defaults (03 §3.4; X-01, X-15).
 */

import type { Budget } from "../types";

/** 03 §3.4 budget defaults; seed 42 for MWP-6. */
export const DEFAULT_BUDGET: Readonly<Budget> = Object.freeze({
  numRuns: 300,
  maxCommands: 20,
  timeoutMs: 8_000,
  seed: 42,
});

/**
 * The explorer's Advance deltas (03 §3.4), in this order so fast-check's shrinking of
 * `constantFrom` moves a delta toward 1 s (X-01). No other delta is generated.
 */
export const ADVANCE_DELTAS: ReadonlyArray<number | "to_next_timer"> = Object.freeze([
  1_000,
  5_000,
  30_000,
  120_000,
  600_000,
  "to_next_timer",
]);

/** Command-kind weights for the weighted oneof (X-01). */
export const COMMAND_WEIGHTS = Object.freeze({
  Advance: 4,
  Motion: 3,
  SetAmbient: 2,
  Door: 2,
  ManualToggle: 1,
  Presence: 1,
  FireOpaque: 1,
} as const);

/** Equals the `version` in packages/engine/package.json (checked by a test). */
export const ENGINE_VERSION = "0.0.0";

/** Prefix for unexpected errors the explorer reports (D-9). */
export const EXPLORER_INTERNAL_ERROR_PREFIX = "internal explorer error";

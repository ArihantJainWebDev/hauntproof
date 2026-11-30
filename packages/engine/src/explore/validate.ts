/**
 * Budget defaults and validation (Requirement 1.2, 1.4; D-8).
 *
 * Fields are checked in the order numRuns, maxCommands, timeoutMs, seed, and the first
 * invalid one is returned, so the error for a given input is deterministic.
 */

import type { Budget } from "../types";
import { DEFAULT_BUDGET } from "./defaults";
import type { ExploreError } from "./types";

const INT32_MIN = -(2 ** 31);
const INT32_MAX = 2 ** 31 - 1;

function isPositiveSafeInteger(v: unknown): boolean {
  return typeof v === "number" && Number.isSafeInteger(v) && v > 0;
}

export function resolveBudget(
  partial: Partial<Budget> | undefined,
): { ok: true; budget: Budget } | { ok: false; error: Extract<ExploreError, { code: "invalid_budget" }> } {
  const budget: Budget = { ...DEFAULT_BUDGET, ...stripUndefined(partial) };
  if (!isPositiveSafeInteger(budget.numRuns)) return invalid("numRuns", budget.numRuns);
  if (!isPositiveSafeInteger(budget.maxCommands)) return invalid("maxCommands", budget.maxCommands);
  if (typeof budget.timeoutMs !== "number" || !Number.isFinite(budget.timeoutMs) || budget.timeoutMs < 0) {
    return invalid("timeoutMs", budget.timeoutMs);
  }
  if (!Number.isInteger(budget.seed) || budget.seed < INT32_MIN || budget.seed > INT32_MAX) {
    return invalid("seed", budget.seed);
  }
  return { ok: true, budget };
}

function invalid(field: keyof Budget, value: unknown): { ok: false; error: Extract<ExploreError, { code: "invalid_budget" }> } {
  return { ok: false, error: { code: "invalid_budget", field, value } };
}

/** `{ seed: undefined }` must not override the default. */
function stripUndefined(partial: Partial<Budget> | undefined): Partial<Budget> {
  const out: Partial<Budget> = {};
  if (partial === undefined) return out;
  if (partial.numRuns !== undefined) out.numRuns = partial.numRuns;
  if (partial.maxCommands !== undefined) out.maxCommands = partial.maxCommands;
  if (partial.timeoutMs !== undefined) out.timeoutMs = partial.timeoutMs;
  if (partial.seed !== undefined) out.seed = partial.seed;
  return out;
}

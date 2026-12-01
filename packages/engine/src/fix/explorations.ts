/**
 * Fresh_Explorations of the re-verification step (Requirements 10.1, 10.2, 10.3, 10.5,
 * 12.1 to 12.6; F-15, F-16, F-20).
 * Source: .kiro/specs/fix-and-reverify/design.md, "Interaction with the explorer" and
 * "Data Models" (Reverify_Seeds).
 *
 * Four `explore` calls on Patched_IR, one per Reverify_Seed in order, each with the
 * Fix_Input budget (only the seed replaced), assumptions and injected clock. The explorer
 * reads the clock itself, so each exploration gets its own `Budget.timeoutMs` (12.3); with
 * no clock every exploration runs its full `numRuns` (12.6). The loop check runs inside
 * `explore` on every run (10.3). The explorations run sequentially; the first explorer
 * error ends the step as `explore_failed` with that Reverify_Seed (10.5).
 *
 * `aggregateBound` and `fanInProgress` are pure and exported separately so Property 15
 * can test them without running the explorer.
 *
 * Pure apart from the injected clock and the progress callback: no Date.now, no
 * Math.random, no throw, no catch.
 */

import { explore } from "../explore";
import { segmentSeed } from "../explore/seeds";
import type { Budget, ExploredBound, Finding, IR } from "../types";
import { FRESH_SEED_XOR } from "./constants";
import type { FixError, FixInput, FixProgress } from "./types";

/** Number of Fresh_Explorations (F-15). */
export const FRESH_EXPLORATION_COUNT = 4;

/** F-16: Fresh_Seed j (j = 1, 2, 3) derived from `base` = Budget.seed. */
export function freshSeed(base: number, j: number): number {
  return segmentSeed((base ^ FRESH_SEED_XOR) | 0, j);
}

/** Reverify_Seeds: `[base, freshSeed(base, 1), freshSeed(base, 2), freshSeed(base, 3)]`. */
export function reverifySeeds(base: number): number[] {
  return [base, freshSeed(base, 1), freshSeed(base, 2), freshSeed(base, 3)];
}

/** F-20: aggregate the per-exploration bounds, in Reverify_Seed order. */
export function aggregateBound(bounds: readonly ExploredBound[], maxCommands: number): ExploredBound {
  let sequences = 0;
  const seeds: number[] = [];
  let timedOut = false;
  for (const b of bounds) {
    sequences += b.sequences;
    seeds.push(...b.seeds);
    timedOut = timedOut || b.timedOut;
  }
  return { sequences, maxCommands, seeds, timedOut };
}

/**
 * 12.5: the Fix_Input progress value for a progress call of exploration `seedIndex`.
 * `priorSequences` is the sum of `bound.sequences` of the explorations already finished;
 * `sequences` is the run count the current exploration reported.
 */
export function fanInProgress(
  priorSequences: number,
  seedIndex: number,
  sequences: number,
  numRuns: number,
): FixProgress {
  return {
    sequences: priorSequences + sequences,
    seedIndex,
    totalRuns: FRESH_EXPLORATION_COUNT * numRuns,
  };
}

/** One finished Fresh_Exploration. */
export interface FreshExploration {
  /** The Reverify_Seed this exploration used as `Budget.seed`. */
  seed: number;
  /** 0..3, position in Reverify_Seeds. */
  seedIndex: number;
  findings: Finding[];
  bound: ExploredBound;
}

export type FreshExplorationsResult =
  | { ok: true; explorations: FreshExploration[]; bound: ExploredBound; seeds: number[] }
  | { ok: false; error: Extract<FixError, { code: "explore_failed" }> };

/** Runs the four Fresh_Explorations on `patchedIr` (10.1). */
export function runFreshExplorations(input: FixInput, patchedIr: IR): FreshExplorationsResult {
  const seeds = reverifySeeds(input.budget.seed);
  const explorations: FreshExploration[] = [];
  let priorSequences = 0;

  for (let seedIndex = 0; seedIndex < seeds.length; seedIndex += 1) {
    const seed = seeds[seedIndex] as number;
    const budget: Budget = { ...input.budget, seed };
    const onProgress = input.onProgress;
    const prior = priorSequences;
    const result = explore({
      ir: patchedIr,
      monitors: input.monitors,
      layout: input.layout,
      options: {
        budget,
        assumptions: input.assumptions,
        ...(input.clock !== undefined ? { clock: input.clock } : {}),
        ...(onProgress !== undefined
          ? { onProgress: (p) => onProgress(fanInProgress(prior, seedIndex, p.sequences, input.budget.numRuns)) }
          : {}),
      },
    });
    if (!result.ok) return { ok: false, error: { code: "explore_failed", error: result.error, seed } };
    explorations.push({ seed, seedIndex, findings: result.result.findings, bound: result.result.bound });
    priorSequences += result.result.bound.sequences;
  }

  return {
    ok: true,
    explorations,
    bound: aggregateBound(
      explorations.map((e) => e.bound),
      input.budget.maxCommands,
    ),
    seeds,
  };
}

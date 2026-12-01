/**
 * Property test for the explored-bound aggregation of the re-verification step (task 7.7).
 *
 * Feature: fix-and-reverify, Property 15: Explored-bound aggregation.
 * For any generated per-exploration bounds and progress event sequences, the aggregated
 * `ExploredBound.sequences` is their sum, `seeds` is their in-order concatenation,
 * `maxCommands` is `Budget.maxCommands`, `timedOut` is their disjunction, and the summed
 * progress total equals four times `Budget.numRuns`.
 *
 * **Validates: Requirements 12.1, 12.2, 12.4, 12.5**
 *
 * The property drives the pure `aggregateBound` and `fanInProgress` from
 * `src/fix/explorations.ts`. The progress part simulates the four Fresh_Explorations in
 * Reverify_Seed order: each exploration reports a non-decreasing subset of its run counts
 * (the explorer reports after every run, 1..sequences), and `priorSequences` is the sum of
 * the finished explorations' `bound.sequences`, as `runFreshExplorations` computes it.
 *
 * A fixed example then runs the real `runFreshExplorations` on the Hollow House with a small
 * budget and no clock, and checks that its bound and progress calls agree with the same
 * aggregation.
 *
 * Generator counts are logged for information only and never asserted (Requirement 16.7).
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env/assumptions";
import { DEFAULT_BUDGET } from "../../src/explore/defaults";
import {
  FRESH_EXPLORATION_COUNT,
  aggregateBound,
  fanInProgress,
  reverifySeeds,
  runFreshExplorations,
} from "../../src/fix/explorations";
import type { FixInput, FixProgress } from "../../src/fix/types";
import { parseAutomations } from "../../src/parse";
import type { ExploredBound, Finding, Layout } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { logCounts, tally } from "./arbitraries";

const TAG =
  "Feature: fix-and-reverify, Property 15: Explored-bound aggregation " +
  "(sequences summed, seeds concatenated in order, maxCommands from the budget, " +
  "timedOut is the disjunction, progress total is 4 x Budget.numRuns)";

/** One simulated Fresh_Exploration: its bound and the run counts its progress calls report. */
interface SimExploration {
  bound: ExploredBound;
  events: number[];
}

interface Scenario {
  numRuns: number;
  maxCommands: number;
  explorations: SimExploration[];
}

const int32 = fc.integer({ min: -0x80000000, max: 0x7fffffff });

/** One exploration with `sequences` in 0..numRuns and progress events a sorted subset of 1..sequences. */
function explorationArb(numRuns: number): fc.Arbitrary<SimExploration> {
  return fc
    .record({
      // Full runs are the no-clock case (12.6); shorter counts model a timeout.
      sequences: fc.oneof(fc.constant(numRuns), fc.integer({ min: 0, max: numRuns })),
      // Each exploration's own bound may carry any maxCommands; the aggregate must ignore it.
      maxCommands: fc.integer({ min: 0, max: 50 }),
      seeds: fc.array(int32, { maxLength: 5 }),
      // Weighted so the disjunction is not almost always true across four explorations.
      timedOut: fc.oneof({ arbitrary: fc.constant(false), weight: 5 }, { arbitrary: fc.constant(true), weight: 1 }),
    })
    .chain((bound) => {
      const all = Array.from({ length: bound.sequences }, (_, i) => i + 1);
      return fc.subarray(all).map((events) => ({ bound, events }));
    });
}

const scenarioArb: fc.Arbitrary<Scenario> = fc
  .record({
    numRuns: fc.integer({ min: 1, max: 40 }),
    maxCommands: fc.integer({ min: 1, max: 30 }),
  })
  .chain(({ numRuns, maxCommands }) =>
    fc
      .array(explorationArb(numRuns), {
        minLength: FRESH_EXPLORATION_COUNT,
        maxLength: FRESH_EXPLORATION_COUNT,
      })
      .map((explorations) => ({ numRuns, maxCommands, explorations })),
  );

const counts: Record<string, number> = {};

afterAll(() => {
  logCounts("Property 15 generated scenarios", counts);
});

describe(TAG, () => {
  it("aggregateBound and fanInProgress combine the four Fresh_Explorations", () => {
    fc.assert(
      fc.property(scenarioArb, (s) => {
        const bounds = s.explorations.map((e) => e.bound);
        const agg = aggregateBound(bounds, s.maxCommands);

        tally(counts, agg.timedOut ? "timedOut: true" : "timedOut: false");
        tally(counts, bounds.every((b) => b.sequences === s.numRuns) ? "all full runs" : "some short runs");

        // 12.1: summed sequences.
        expect(agg.sequences).toBe(bounds.reduce((n, b) => n + b.sequences, 0));
        // 12.2: maxCommands from the budget; seeds concatenated in Reverify_Seed order.
        expect(agg.maxCommands).toBe(s.maxCommands);
        expect(agg.seeds).toEqual(bounds.flatMap((b) => b.seeds));
        // 12.4: timedOut is the disjunction.
        expect(agg.timedOut).toBe(bounds.some((b) => b.timedOut));
        // The inputs are not mutated by aggregation.
        expect(s.explorations.map((e) => e.bound)).toEqual(bounds);

        // 12.5: progress fan-in across the four explorations.
        const progress: FixProgress[] = [];
        let prior = 0;
        s.explorations.forEach((e, seedIndex) => {
          for (const seq of e.events) progress.push(fanInProgress(prior, seedIndex, seq, s.numRuns));
          prior += e.bound.sequences;
        });

        let expectedPrior = 0;
        let cursor = 0;
        s.explorations.forEach((e, seedIndex) => {
          for (const seq of e.events) {
            const p = progress[cursor] as FixProgress;
            cursor += 1;
            expect(p.seedIndex).toBe(seedIndex);
            expect(p.sequences).toBe(expectedPrior + seq);
            expect(p.totalRuns).toBe(FRESH_EXPLORATION_COUNT * s.numRuns);
          }
          expectedPrior += e.bound.sequences;
        });

        // Monotone: summed sequences and seed index never decrease; never above the total.
        for (let i = 1; i < progress.length; i += 1) {
          const a = progress[i - 1] as FixProgress;
          const b = progress[i] as FixProgress;
          expect(b.sequences).toBeGreaterThanOrEqual(a.sequences);
          expect(b.seedIndex).toBeGreaterThanOrEqual(a.seedIndex);
        }
        for (const p of progress) expect(p.sequences).toBeLessThanOrEqual(p.totalRuns);
        // The last progress value never exceeds the aggregated bound.
        const last = progress[progress.length - 1];
        if (last !== undefined) expect(last.sequences).toBeLessThanOrEqual(agg.sequences);
      }),
      fcConfig,
    );
  });
});

// ---------------------------------------------------------------------------
// Fixed example: the real runFreshExplorations on the Hollow House, no clock
// ---------------------------------------------------------------------------

const sample = (name: string): string =>
  fs
    .readFileSync(fileURLToPath(new URL(`../../../../fixtures/samples/hollow-house/${name}`, import.meta.url)), "utf8")
    .replace(/\r\n/g, "\n");

function hollowInput(seed: number, onProgress: (p: FixProgress) => void): FixInput {
  const yaml = sample("automations.yaml");
  const ir = parseAutomations(yaml);
  const finding = { id: "poltergeist:spec:0@light.living_room" } as unknown as Finding;
  return {
    finding,
    findings: [finding],
    ir,
    yaml,
    monitors: [],
    layout: JSON.parse(sample("layout.json")) as Layout,
    budget: { ...DEFAULT_BUDGET, seed, numRuns: 5, maxCommands: 6 },
    assumptions: { ...DEFAULT_ASSUMPTIONS },
    onProgress,
  };
}

describe("runFreshExplorations agrees with the aggregation (Hollow House, small budget, no clock)", () => {
  for (const seed of [42, 7]) {
    it(`seed ${String(seed)}`, () => {
      const progress: FixProgress[] = [];
      const input = hollowInput(seed, (p) => progress.push(p));
      const out = runFreshExplorations(input, input.ir);
      if (!out.ok) throw new Error(`explore_failed: ${JSON.stringify(out.error)}`);

      expect(out.seeds).toEqual(reverifySeeds(seed));
      expect(out.explorations.map((e) => e.seed)).toEqual(out.seeds);
      expect(out.bound).toEqual(
        aggregateBound(
          out.explorations.map((e) => e.bound),
          input.budget.maxCommands,
        ),
      );
      // 12.6: with no clock every exploration runs its full numRuns.
      for (const e of out.explorations) expect(e.bound.sequences).toBe(input.budget.numRuns);
      expect(out.bound.sequences).toBe(FRESH_EXPLORATION_COUNT * input.budget.numRuns);
      expect(out.bound.timedOut).toBe(false);

      // 12.5: one progress call per run, summed across explorations.
      expect(progress).toEqual(
        Array.from({ length: FRESH_EXPLORATION_COUNT * input.budget.numRuns }, (_, i) => ({
          sequences: i + 1,
          seedIndex: Math.floor(i / input.budget.numRuns),
          totalRuns: FRESH_EXPLORATION_COUNT * input.budget.numRuns,
        })),
      );
    });
  }
});

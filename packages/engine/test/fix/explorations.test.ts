/**
 * Unit tests for the Fresh_Explorations (task 7.8).
 * Requirements 10.2, 10.5, 12.3, 12.5, 12.6, 16.6; F-15, F-16, F-20.
 *
 * Fixed examples:
 * - the F-16 fresh seeds for base 42 are pinned;
 * - clock fan-out: a counting clock that passes the deadline shows that each of the four
 *   explorations reads the injected clock and gets its own `timeoutMs` window;
 * - no clock: every exploration runs its full `numRuns`, with and without findings;
 * - progress: the Fix_Input callback sees sequences summed across explorations, the
 *   current seed index and `4 × numRuns`;
 * - `explore_failed` carries the Reverify_Seed that failed, both for the first seed and
 *   for a later one.
 *
 * Small houses from the explorer test helpers keep the runs fast.
 *
 * Hauntproof output, not an HA result.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env";
import { DEFAULT_BUDGET } from "../../src/explore";
import {
  FRESH_EXPLORATION_COUNT,
  freshSeed,
  reverifySeeds,
  runFreshExplorations,
  type FreshExplorationsResult,
} from "../../src/fix/explorations";
import type { FixInput, FixProgress } from "../../src/fix/types";
import type { Budget, Finding, IR } from "../../src/types";
import { scriptedClock } from "../explore/helpers/clock";
import { EMPTY_IR, luxLoopIr, luxLoopLayout } from "../explore/helpers/houses";

const PINNED_FRESH_SEEDS_42 = [247599964, 160894484, -889320678];

function placeholderFinding(): Finding {
  const violation = { sentence: "test sentence", monitor: "oscillation" as const, stepIndex: 0, time: 0 };
  return {
    id: "poltergeist:oscillation@light.living",
    ghostClass: "poltergeist",
    title: "placeholder",
    violation,
    involvedAutomationIds: [],
    counterexample: { seed: 42, path: "0", commands: [], trace: [], violation, assumptions: { ...DEFAULT_ASSUMPTIONS } },
  };
}

/** A Fix_Input whose finding and YAML are unused by `runFreshExplorations`. */
function inputWith(budget: Partial<Budget>, extra: Partial<FixInput> = {}): FixInput {
  const finding = placeholderFinding();
  return {
    finding,
    findings: [finding],
    ir: luxLoopIr(),
    yaml: "",
    monitors: [],
    layout: luxLoopLayout(),
    budget: { ...DEFAULT_BUDGET, ...budget },
    assumptions: { ...DEFAULT_ASSUMPTIONS },
    ...extra,
  };
}

function ok(result: FreshExplorationsResult) {
  if (!result.ok) throw new Error(`fresh explorations failed: ${JSON.stringify(result.error)}`);
  return result;
}

function logSeeds(label: string, result: { seeds: number[] }): void {
  console.info(`${label}: reverify seeds ${JSON.stringify(result.seeds)} (Hauntproof output, not an HA result)`);
}

describe("fresh seeds (Req 10.2, F-16)", () => {
  it("pins the three fresh seeds for base 42", () => {
    expect([1, 2, 3].map((j) => freshSeed(42, j))).toEqual(PINNED_FRESH_SEEDS_42);
  });

  it("Reverify_Seeds for base 42 are the base seed, then the pinned fresh seeds", () => {
    expect(reverifySeeds(42)).toEqual([42, ...PINNED_FRESH_SEEDS_42]);
    expect(reverifySeeds(42)).toHaveLength(FRESH_EXPLORATION_COUNT);
  });

  it("the explorations run on the Reverify_Seeds in order", () => {
    const result = ok(runFreshExplorations(inputWith({ numRuns: 3, seed: 42 }), EMPTY_IR));
    logSeeds("fresh seeds", result);
    expect(result.seeds).toEqual([42, ...PINNED_FRESH_SEEDS_42]);
    expect(result.explorations.map((e) => [e.seedIndex, e.seed])).toEqual(
      [42, ...PINNED_FRESH_SEEDS_42].map((s, i) => [i, s]),
    );
    // One Segment per exploration (no findings), so each bound seed is its Reverify_Seed.
    expect(result.bound.seeds).toEqual([42, ...PINNED_FRESH_SEEDS_42]);
  });
});

describe("clock fan-out (Req 12.3)", () => {
  it("each exploration reads the injected clock and gets its own timeoutMs window", () => {
    // The clock returns its read count in ms. An exploration reads it once at its start and
    // once before each search run, and stops at the first read 5 ms after its own start.
    // So each exploration runs exactly 4 sequences, then times out, and reads the clock
    // 6 times. A single shared window would leave the later explorations with no runs.
    let reads = 0;
    const clock = (): number => {
      reads += 1;
      return reads;
    };
    const result = ok(runFreshExplorations(inputWith({ numRuns: 50, timeoutMs: 5, seed: 42 }, { clock }), EMPTY_IR));
    logSeeds("clock fan-out", result);
    expect(result.explorations.map((e) => e.bound.sequences)).toEqual([4, 4, 4, 4]);
    expect(result.explorations.map((e) => e.bound.timedOut)).toEqual([true, true, true, true]);
    expect(reads).toBe(4 * 6);
    expect(result.bound).toEqual({
      sequences: 16,
      maxCommands: DEFAULT_BUDGET.maxCommands,
      seeds: [42, ...PINNED_FRESH_SEEDS_42],
      timedOut: true,
    });
  });

  it("a clock that never reaches the deadline is read by every exploration and changes nothing", () => {
    const clock = scriptedClock(Number.MAX_SAFE_INTEGER);
    const withClock = ok(runFreshExplorations(inputWith({ numRuns: 5, seed: 42 }, { clock }), luxLoopIr()));
    const without = ok(runFreshExplorations(inputWith({ numRuns: 5, seed: 42 }), luxLoopIr()));
    // At least one start read and one read per search run in each exploration.
    expect(clock.reads).toBeGreaterThanOrEqual(FRESH_EXPLORATION_COUNT * (1 + 5));
    expect(withClock).toEqual(without);
  });
});

describe("no clock (Req 12.6)", () => {
  it("every exploration runs its full numRuns on a house with no findings", () => {
    const result = ok(runFreshExplorations(inputWith({ numRuns: 7, seed: 42 }), EMPTY_IR));
    expect(result.explorations.map((e) => e.bound)).toEqual(
      [42, ...PINNED_FRESH_SEEDS_42].map((s) => ({ sequences: 7, maxCommands: 20, seeds: [s], timedOut: false })),
    );
    expect(result.bound).toMatchObject({ sequences: 28, timedOut: false });
  });

  it("every exploration runs its full numRuns on the lux-loop house, which has findings", () => {
    const result = ok(runFreshExplorations(inputWith({ numRuns: 20, seed: 42 }), luxLoopIr()));
    logSeeds("no clock, lux loop", result);
    console.info(
      `no clock, lux loop: findings per exploration ${JSON.stringify(result.explorations.map((e) => e.findings.map((f) => f.id)))} (information only)`,
    );
    expect(result.explorations.map((e) => e.bound.sequences)).toEqual([20, 20, 20, 20]);
    expect(result.explorations.every((e) => !e.bound.timedOut)).toBe(true);
    expect(result.bound.sequences).toBe(80);
    expect(result.bound.timedOut).toBe(false);
  });
});

describe("progress summing (Req 12.5)", () => {
  it("reports sequences summed across explorations, the current seed index and 4 × numRuns", () => {
    const numRuns = 10;
    const calls: FixProgress[] = [];
    const result = ok(
      runFreshExplorations(inputWith({ numRuns, seed: 42 }, { onProgress: (p) => calls.push({ ...p }) }), luxLoopIr()),
    );
    expect(result.bound.sequences).toBe(4 * numRuns);
    expect(calls).toEqual(
      Array.from({ length: 4 * numRuns }, (_, i) => ({
        sequences: i + 1,
        seedIndex: Math.floor(i / numRuns),
        totalRuns: 4 * numRuns,
      })),
    );
  });
});

describe("explore_failed carries the seed that failed (Req 10.5)", () => {
  it("an explorer rejection on the first exploration carries Budget.seed and runs nothing", () => {
    const calls: FixProgress[] = [];
    const result = runFreshExplorations(
      inputWith({ numRuns: 0, seed: 42 }, { onProgress: (p) => calls.push(p) }),
      luxLoopIr(),
    );
    expect(result).toEqual({
      ok: false,
      error: { code: "explore_failed", error: { code: "invalid_budget", field: "numRuns", value: 0 }, seed: 42 },
    });
    expect(calls).toEqual([]);
  });

  it("an environment rejection carries Budget.seed", () => {
    const result = runFreshExplorations(
      inputWith({ numRuns: 3, seed: 42 }, { assumptions: { ...DEFAULT_ASSUMPTIONS, deadbandLux: -1 } }),
      luxLoopIr(),
    );
    expect(result).toMatchObject({ ok: false, error: { code: "explore_failed", error: { code: "environment_rejected" }, seed: 42 } });
  });

  it("a rejection on the second exploration carries the second Reverify_Seed, after the first ran", () => {
    // The explorer's own errors do not depend on the seed, so this example makes the
    // budget's `timeoutMs` valid for the first exploration only: each exploration copies
    // the Fix_Input budget once, and the getter returns -1 from the second copy on.
    let timeoutReads = 0;
    const budget = { numRuns: 3, maxCommands: 20, seed: 42 } as Budget;
    Object.defineProperty(budget, "timeoutMs", {
      enumerable: true,
      get: () => {
        timeoutReads += 1;
        return timeoutReads === 1 ? 8_000 : -1;
      },
    });
    const calls: FixProgress[] = [];
    const input: FixInput = { ...inputWith({}), budget, onProgress: (p) => calls.push({ ...p }) };
    const result = runFreshExplorations(input, EMPTY_IR);
    expect(result).toEqual({
      ok: false,
      error: {
        code: "explore_failed",
        error: { code: "invalid_budget", field: "timeoutMs", value: -1 },
        seed: PINNED_FRESH_SEEDS_42[0],
      },
    });
    // The first exploration ran in full; the third and fourth never started.
    expect(calls.map((c) => c.seedIndex)).toEqual([0, 0, 0]);
    expect(timeoutReads).toBe(2);
  });
});

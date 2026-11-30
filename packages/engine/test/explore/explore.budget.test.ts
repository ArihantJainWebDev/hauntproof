/**
 * Budget, bound and timeout (task 7.5). Properties 9 and 10.
 * Requirements 1.4, 1.5, 9.1 to 9.7, 14.12, 14.13.
 *
 * Hauntproof output, not an HA result.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env";
import { explore } from "../../src/explore/explore";
import { replay } from "../../src/explore/replay";
import type { ExploreProgress, ExploreResult } from "../../src/explore/types";
import { scriptedClock } from "./helpers/clock";
import { EMPTY_IR, luxLoopIr, luxLoopLayout } from "./helpers/houses";

function ok(out: ExploreResult) {
  if (!out.ok) throw new Error(`explore failed: ${JSON.stringify(out.error)}`);
  return out;
}

describe("Feature: explorer, Property 9: timeout (Req 9.2, 14.12)", () => {
  // A full lux-loop exploration reads the clock 322 times (1 start, 300 runs, 18 shrink
  // candidates, 3 minimality re-runs), so every count here is below that.
  it.each([1, 4, 40, 200])("stops when a scripted clock passes the deadline after %d reads", (reads) => {
    const clock = scriptedClock(reads);
    const out = ok(explore({ ir: luxLoopIr(), monitors: [], layout: luxLoopLayout(), options: { clock } }));
    const { bound, findings } = out.result;
    console.info(
      `Property 9, deadline after ${reads} clock reads (Hauntproof output, not an HA result): bound ${JSON.stringify(bound)}, ` +
        `findings ${findings.length}, locallyMinimal ${JSON.stringify(findings.map((f) => f.counterexample.locallyMinimal ?? null))}, ` +
        `stats ${JSON.stringify(out.stats)}`,
    );
    expect(bound.timedOut).toBe(true);
    expect(bound.sequences).toBeLessThan(300);
    expect(out.stats.runsSkippedAfterDeadline + bound.sequences).toBeLessThanOrEqual(300);
    for (const f of findings) {
      const r = replay({ ir: luxLoopIr(), monitors: [], layout: luxLoopLayout(), seed: f.counterexample.seed, path: f.counterexample.path });
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.commands).toEqual(f.counterexample.commands);
    }
  });

  it("keeps a finding whose shrinking or minimality check was cut short, without locallyMinimal, and it replays", () => {
    const outcomes: string[] = [];
    for (let reads = 16; reads <= 40; reads += 1) {
      const out = ok(explore({ ir: luxLoopIr(), monitors: [], layout: luxLoopLayout(), options: { clock: scriptedClock(reads) } }));
      const f = out.result.findings[0];
      outcomes.push(`${reads}:${f === undefined ? "none" : String(f.counterexample.locallyMinimal ?? "unset")}`);
      if (f === undefined) continue;
      expect(out.result.bound.timedOut).toBe(true);
      const r = replay({ ir: luxLoopIr(), monitors: [], layout: luxLoopLayout(), seed: f.counterexample.seed, path: f.counterexample.path });
      expect(r.ok).toBe(true);
    }
    console.info(`Property 9, reads:locallyMinimal (information only): ${outcomes.join(" ")}`);
  });

  it.each<[number, boolean | undefined]>([
    [25, undefined], // deadline during shrinking: the finding is kept, the check does not run
    [34, undefined], // deadline during the minimality check: not set
    [35, true], // the check completes before the deadline
  ])("fixed example: deadline after %d reads gives locallyMinimal %s", (reads, expected) => {
    const out = ok(explore({ ir: luxLoopIr(), monitors: [], layout: luxLoopLayout(), options: { clock: scriptedClock(reads) } }));
    expect(out.result.findings).toHaveLength(1);
    expect(out.result.findings[0]!.counterexample.locallyMinimal).toBe(expected);
    expect(out.result.bound.timedOut).toBe(true);
  });

  it("with the deadline at the start, explores nothing", () => {
    const out = ok(explore({ ir: luxLoopIr(), monitors: [], layout: luxLoopLayout(), options: { clock: scriptedClock(1) } }));
    expect(out.result.bound).toMatchObject({ sequences: 0, timedOut: true });
    expect(out.result.findings).toEqual([]);
    expect(out.stats.runsSkippedAfterDeadline).toBe(300);
  });

  it("with a clock that never reaches the deadline, reads the clock and gives the same result as no clock", () => {
    const clock = scriptedClock(Number.MAX_SAFE_INTEGER);
    const withClock = ok(explore({ ir: luxLoopIr(), monitors: [], layout: luxLoopLayout(), options: { clock } }));
    const without = ok(explore({ ir: luxLoopIr(), monitors: [], layout: luxLoopLayout() }));
    expect(clock.reads).toBeGreaterThan(300);
    expect(withClock.result).toEqual(without.result);
  });

  it("with a timeout of 0 ms, stops at once", () => {
    const out = ok(
      explore({ ir: luxLoopIr(), monitors: [], layout: luxLoopLayout(), options: { clock: () => 0, budget: { timeoutMs: 0 } } }),
    );
    expect(out.result.bound).toMatchObject({ sequences: 0, timedOut: true });
  });
});

describe("Feature: explorer, Property 10: exact bound (Req 9.1, 9.5, 9.6, 14.13)", () => {
  it.each([1, 7, 300])("explores exactly numRuns = %d sequences when no finding is possible", (numRuns) => {
    const out = ok(explore({ ir: EMPTY_IR, monitors: [], layout: luxLoopLayout(), options: { budget: { numRuns } } }));
    expect(out.result.findings).toEqual([]);
    expect(out.result.bound).toEqual({ sequences: numRuns, maxCommands: 20, seeds: [42], timedOut: false });
  });

  it("explores exactly numRuns with findings, matching the onProgress count", () => {
    const calls: ExploreProgress[] = [];
    const out = ok(
      explore({ ir: luxLoopIr(), monitors: [], layout: luxLoopLayout(), options: { onProgress: (p) => calls.push({ ...p }) } }),
    );
    expect(out.result.findings.length).toBeGreaterThan(0);
    expect(out.result.bound.sequences).toBe(300);
    expect(calls).toHaveLength(300);
    expect(calls.map((c) => c.sequences)).toEqual(Array.from({ length: 300 }, (_, i) => i + 1));
    expect(calls.every((c) => c.numRuns === 300)).toBe(true);
    expect(out.result.bound.seeds[0]).toBe(42);
    expect(out.result.bound.seeds.length).toBe(out.stats.segments);
  });

  it("is not changed by an onProgress that mutates its argument", () => {
    const plain = ok(explore({ ir: luxLoopIr(), monitors: [], layout: luxLoopLayout() }));
    const meddled = ok(
      explore({
        ir: luxLoopIr(),
        monitors: [],
        layout: luxLoopLayout(),
        options: {
          onProgress: (p) => {
            p.sequences = -1;
            p.findings = 99;
            p.numRuns = 0;
          },
        },
      }),
    );
    expect(meddled.result).toEqual(plain.result);
  });

  it("reports the budget actually used, with defaults filled", () => {
    const out = ok(explore({ ir: EMPTY_IR, monitors: [], layout: luxLoopLayout(), options: { budget: { numRuns: 3, seed: 7 } } }));
    expect(out.result.budget).toEqual({ numRuns: 3, maxCommands: 20, timeoutMs: 8_000, seed: 7 });
    expect(out.result.bound.seeds).toEqual([7]);
    expect(out.result.engineVersion).toBe("0.0.0");
    expect(out.result.layout).toEqual(luxLoopLayout());
    expect(out.result.coverage).toEqual(EMPTY_IR.coverage);
  });
});

describe("input errors are returned before any Run (Req 1.4, 1.5)", () => {
  it("returns invalid_budget", () => {
    const progress: ExploreProgress[] = [];
    const out = explore({
      ir: luxLoopIr(),
      monitors: [],
      layout: luxLoopLayout(),
      options: { budget: { numRuns: 0 }, onProgress: (p) => progress.push(p) },
    });
    expect(out).toEqual({ ok: false, error: { code: "invalid_budget", field: "numRuns", value: 0 } });
    expect(progress).toEqual([]);
  });

  it("returns simulator_rejected for a duplicate automation id", () => {
    const ir = luxLoopIr();
    const dup = { ...ir, automations: [ir.automations[0]!, ir.automations[0]!] };
    const out = explore({ ir: dup, monitors: [], layout: luxLoopLayout() });
    expect(out).toMatchObject({ ok: false, error: { code: "simulator_rejected", error: { code: "duplicate_automation_id" } } });
  });

  it("returns environment_rejected for a negative light contribution", () => {
    const out = explore({ ir: luxLoopIr(), monitors: [], layout: luxLoopLayout(-5) });
    expect(out).toMatchObject({ ok: false, error: { code: "environment_rejected", error: { code: "invalid_parameter" } } });
  });

  it("returns environment_rejected for invalid assumptions", () => {
    const out = explore({
      ir: luxLoopIr(),
      monitors: [],
      layout: luxLoopLayout(),
      options: { assumptions: { ...DEFAULT_ASSUMPTIONS, deadbandLux: -1 } },
    });
    expect(out).toMatchObject({ ok: false, error: { code: "environment_rejected" } });
  });
});

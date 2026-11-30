/**
 * Property 4: the loop check agrees with a brute-force reference (task 2.4).
 * Requirements 10.2, 10.3, 10.7, 14.8.
 *
 * The generated-trace property never asserts that the generator produced a loop: per
 * the testing steering, "saw at least one" is covered by the fixed example traces below,
 * each also checked against the reference. The generated count is logged for
 * information only.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createLoopCheck } from "../../src/explore/loopCheck";
import type { EnvCommand, TraceStep } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { loopReference } from "./helpers/loopReference";
import { envStep, link, stateStep } from "./helpers/steps";

function loopCheckReports(steps: readonly TraceStep[]): Array<[string, number]> {
  const check = createLoopCheck();
  for (const s of steps) check.onStep(s);
  const violations = check.violations();
  return check.entities().map((e, k): [string, number] => [e, violations[k]!.stepIndex]);
}

// ---------------------------------------------------------------------------
// Generated traces
// ---------------------------------------------------------------------------

type Spec =
  | { kind: "write"; entity: string; old: string | null; next: string; run: number | undefined; uncaused: boolean }
  | { kind: "stimulus" }
  | { kind: "advance" };

/** Writes go mostly to one entity, so traces that reach the threshold are common. */
const entityArb = fc.oneof(
  { weight: 6, arbitrary: fc.constant("light.a") },
  { weight: 1, arbitrary: fc.constant("light.b") },
  { weight: 1, arbitrary: fc.constant("switch.c") },
);

const specArb: fc.Arbitrary<Spec> = fc.oneof(
  {
    weight: 10,
    arbitrary: fc.record({
      kind: fc.constant("write" as const),
      entity: entityArb,
      old: fc.constantFrom<string | null>("on", "off", "on", "off", null),
      next: fc.constantFrom("on", "off"),
      run: fc.option(fc.integer({ min: 0, max: 3 }), { nil: undefined, freq: 8 }),
      /** About one write in six has no cause (an environment or manual write). */
      uncaused: fc.integer({ min: 0, max: 5 }).map((n) => n === 0),
    }),
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("stimulus" as const) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("advance" as const) }) },
);

const caseArb = fc.record({
  specs: fc.array(specArb, { maxLength: 60, size: "max" }),
  gaps: fc.array(fc.integer({ min: 0, max: 3_600_000 }), { minLength: 60, maxLength: 60 }),
});

function build(specs: readonly Spec[], gaps: readonly number[]): TraceStep[] {
  let t = 0;
  return specs.map((s, i) => {
    t += gaps[i]!;
    if (s.kind === "stimulus") return envStep(i, t, { kind: "Motion", area: "x", on: true } satisfies EnvCommand);
    if (s.kind === "advance") return envStep(i, t, { kind: "Advance", deltaMs: 1_000 });
    const cause = s.uncaused ? undefined : link(`auto${s.run ?? 9}`, s.run === undefined ? undefined : 500 + s.run);
    return stateStep(i, t, s.entity, s.old, s.next, cause);
  });
}

describe("Feature: explorer, Property 4: loop check agrees with a brute-force reference (Req 10, 14.8)", () => {
  it("reports exactly the (entity, step) pairs the reference reports, on generated traces", () => {
    const counts = { traces: 0, tracesWithReport: 0, reports: 0 };
    fc.assert(
      fc.property(caseArb, ({ specs, gaps }) => {
        const steps = build(specs, gaps);
        const expected = loopReference(steps);
        expect(loopCheckReports(steps)).toEqual(expected);
        counts.traces += 1;
        if (expected.length > 0) counts.tracesWithReport += 1;
        counts.reports += expected.length;
      }),
      fcConfig,
    );
    console.info(`Property 4 generated traces (information only): ${JSON.stringify(counts)}`);
  });
});

// ---------------------------------------------------------------------------
// Fixed examples that trigger the check, each checked against the reference
// ---------------------------------------------------------------------------

/** Alternating on/off flips of `entity`, from runs A and B in turn. */
function alternatingFlips(n: number, i0: number, t0: number, gapMs: number, entity = "light.a"): TraceStep[] {
  const out: TraceStep[] = [];
  for (let k = 0; k < n; k += 1) {
    const run = k % 2 === 0 ? 100 : 200;
    out.push(stateStep(i0 + k, t0 + k * gapMs, entity, k % 2 === 0 ? "off" : "on", k % 2 === 0 ? "on" : "off", link(run === 100 ? "A" : "B", run)));
  }
  return out;
}

describe("Feature: explorer, Property 4: fixed loop traces agree with the reference (Req 10, 14.8)", () => {
  it("5 alternating automation flips from 2 runs, no outside command: reported at the 5th flip", () => {
    const steps = alternatingFlips(5, 0, 0, 2_000);
    const expected = loopReference(steps);
    expect(expected).toEqual([["light.a", 4]]);
    expect(loopCheckReports(steps)).toEqual(expected);
  });

  it("the same flips hours apart: still reported at the 5th flip (no time window)", () => {
    const steps = alternatingFlips(5, 0, 0, 3 * 60 * 60 * 1000);
    const expected = loopReference(steps);
    expect(expected).toEqual([["light.a", 4]]);
    expect(loopCheckReports(steps)).toEqual(expected);
  });

  it("a stimulus in the middle resets the count: reported only after 5 more flips", () => {
    const steps = [
      ...alternatingFlips(3, 0, 0, 2_000),
      envStep(3, 7_000, { kind: "Motion", area: "living", on: true }),
      ...alternatingFlips(5, 4, 8_000, 2_000),
    ];
    const expected = loopReference(steps);
    expect(expected).toEqual([["light.a", 8]]);
    expect(loopCheckReports(steps)).toEqual(expected);
  });

  it("a stimulus in the middle of 8 flips leaves fewer than 5 on each side: not reported", () => {
    const steps = [
      ...alternatingFlips(4, 0, 0, 2_000),
      envStep(4, 9_000, { kind: "SetAmbient", area: "living", level: "dark" }),
      ...alternatingFlips(4, 5, 10_000, 2_000),
    ];
    const expected = loopReference(steps);
    expect(expected).toEqual([]);
    expect(loopCheckReports(steps)).toEqual(expected);
  });
});

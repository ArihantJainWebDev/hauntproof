/**
 * Loop check unit cases (task 2.3). Requirements 10.2, 10.3, 10.5, 10.7, 14.8.
 */
import { describe, expect, it } from "vitest";
import {
  createLoopCheck,
  isLoopCheckViolation,
  LOOP_CHECK_MIN_FLIPS,
  LOOP_CHECK_SENTENCE_PREFIX,
} from "../../src/explore/loopCheck";
import { OSCILLATION_MAX_FLIPS } from "../../src/spec";
import type { TraceStep, Violation } from "../../src/types";
import { envStep, link, stateStep } from "./helpers/steps";

const L = "light.living";

/**
 * `n` flips of `entity`, alternating on/off, `gapMs` apart, starting at `t0` and index
 * `i0`. `runOf(k)` gives the causedByStep of flip k (its run's automation step).
 */
function flips(n: number, opts: { entity?: string; i0?: number; t0?: number; gapMs?: number; runOf?: (k: number) => number | undefined; withCause?: boolean } = {}): TraceStep[] {
  const { entity = L, i0 = 0, t0 = 0, gapMs = 2_000, runOf = (k) => 1_000 + k, withCause = true } = opts;
  const out: TraceStep[] = [];
  for (let k = 0; k < n; k += 1) {
    const old = k % 2 === 0 ? "off" : "on";
    const next = k % 2 === 0 ? "on" : "off";
    out.push(stateStep(i0 + k, t0 + k * gapMs, entity, old, next, withCause ? link(k % 2 === 0 ? "a" : "b", runOf(k)) : undefined));
  }
  return out;
}

function feed(steps: readonly TraceStep[]) {
  const check = createLoopCheck();
  for (const s of steps) check.onStep(s);
  return check;
}

describe("loop check (Req 10, X-07)", () => {
  it("needs OSCILLATION_MAX_FLIPS + 1 flips", () => {
    expect(LOOP_CHECK_MIN_FLIPS).toBe(OSCILLATION_MAX_FLIPS + 1);
    expect(LOOP_CHECK_MIN_FLIPS).toBe(5);
  });

  it.each([1, 120_000, 10 * 60 * 60 * 1000])("reports 5 flips from two runs at the 5th flip, %d ms apart (no window)", (gapMs) => {
    const steps = flips(5, { gapMs });
    const check = feed(steps);
    expect(check.entities()).toEqual([L]);
    const [v] = check.violations();
    expect(v).toEqual<Violation>({
      sentence: `${LOOP_CHECK_SENTENCE_PREFIX} ${L} flipped 5 times from automation writes with no outside command in between (no time window)`,
      monitor: "oscillation",
      stepIndex: 4,
      time: 4 * gapMs,
    });
  });

  it("does not report 4 flips", () => {
    expect(feed(flips(4)).violations()).toEqual([]);
  });

  it("resets on a stimulus: a Motion command after the 4th flip", () => {
    const steps = [
      ...flips(4),
      envStep(4, 7_000, { kind: "Motion", area: "living", on: true }),
      ...flips(4, { i0: 5, t0: 8_000 }),
    ];
    expect(feed(steps).violations()).toEqual([]);
  });

  it.each([
    { kind: "SetAmbient", area: "living", level: "dark" },
    { kind: "ManualToggle", light: "light.other" },
    { kind: "FireOpaque", automationId: "a", triggerIndex: 0 },
    { kind: "Door", entityId: "binary_sensor.d", open: true },
    { kind: "Presence", person: "sam", home: false },
  ] as const)("resets on every non-Advance command (%o)", (command) => {
    const steps = [...flips(4), envStep(4, 7_000, command), ...flips(4, { i0: 5, t0: 8_000 })];
    expect(feed(steps).violations()).toEqual([]);
  });

  it("does not reset on Advance", () => {
    const steps = [
      ...flips(4),
      envStep(4, 7_000, { kind: "Advance", deltaMs: 600_000 }),
      ...flips(1, { i0: 5, t0: 8_000, runOf: () => 77 }),
    ];
    const check = feed(steps);
    expect(check.violations().map((v) => v.stepIndex)).toEqual([5]);
  });

  it("does not report 5 flips from a single run (a blinking script)", () => {
    expect(feed(flips(5, { runOf: () => 9 })).violations()).toEqual([]);
    expect(feed(flips(12, { runOf: () => 9 })).violations()).toEqual([]);
  });

  it("reports when a second run joins after 5 single-run flips", () => {
    const steps = flips(7, { runOf: (k) => (k < 6 ? 9 : 10) });
    expect(feed(steps).violations().map((v) => v.stepIndex)).toEqual([6]);
  });

  it("does not count flips without a cause (environment or manual writes)", () => {
    expect(feed(flips(10, { withCause: false })).violations()).toEqual([]);
  });

  it("does not count writes from a null state, or writes of the same state", () => {
    const steps: TraceStep[] = [
      stateStep(0, 0, L, null, "on", link("a", 100)),
      stateStep(1, 1, L, "on", "on", link("b", 101)),
      ...flips(4, { i0: 2, t0: 2 }),
    ];
    expect(feed(steps).violations()).toEqual([]);
  });

  it("counts two entities independently", () => {
    const steps = [...flips(5, { entity: "light.a" }), ...flips(4, { entity: "light.b", i0: 5, t0: 20_000 })];
    const check = feed(steps);
    expect(check.entities()).toEqual(["light.a"]);
  });

  it("reports an entity once, even after 20 flips and a reset", () => {
    const steps = [
      ...flips(20),
      envStep(20, 50_000, { kind: "Motion", area: "living", on: true }),
      ...flips(10, { i0: 21, t0: 60_000 }),
    ];
    expect(feed(steps).violations()).toHaveLength(1);
  });

  it("returns copies, so callers cannot change its state", () => {
    const check = feed(flips(5));
    check.violations().pop();
    check.entities().pop();
    expect(check.violations()).toHaveLength(1);
    expect(check.entities()).toEqual([L]);
  });
});

describe("isLoopCheckViolation (X-08)", () => {
  it("is true for a loop-check violation", () => {
    const [v] = feed(flips(5)).violations();
    expect(isLoopCheckViolation(v!)).toBe(true);
  });

  it("is false for the windowed oscillation monitor and for spec monitors", () => {
    const oscillation: Violation = {
      sentence: "Built-in oscillation monitor: light.x flipped more than 4 times in 60 seconds with no outside event",
      monitor: "oscillation",
      stepIndex: 0,
      time: 0,
    };
    const stability: Violation = {
      sentence: `${LOOP_CHECK_SENTENCE_PREFIX} looks like one`,
      monitor: { kind: "Stability", entityId: L, maxFlips: 3, windowMs: 1, sentence: "s" },
      stepIndex: 0,
      time: 0,
    };
    expect(isLoopCheckViolation(oscillation)).toBe(false);
    expect(isLoopCheckViolation(stability)).toBe(false);
  });
});

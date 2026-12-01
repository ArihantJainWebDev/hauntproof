/**
 * Stability counter and the Stability and Invariant explanations (tasks 2.7, 2.8, 2.16).
 * Requirements 8.1, 9.1, 9.2, 9.5.
 */
import { describe, expect, it } from "vitest";
import { createFlipCounter } from "../../src/annotate/flips";
import { noteInvariantAnchor } from "../../src/annotate/text";
import { explainViolation, violationSource } from "../../src/annotate/violation";
import type { CausalLink, Monitor, TraceStep, Violation } from "../../src/types";

const LIGHT = "light.l";
const link: CausalLink = { automationId: "a", triggerIndex: 0, triggerDescription: "d", conditions: [], runOutcome: "started", causedByStep: 0 };

/** A trace of light flips at the given times; `manual` times have no cause. */
function flipTrace(times: number[], manual: number[] = []): TraceStep[] {
  let state = "off";
  return times.map((time, index) => {
    const next = state === "off" ? "on" : "off";
    const step: TraceStep = {
      index,
      time,
      channel: "state",
      event: { kind: "StateChanged", entityId: LIGHT, old: state, new: next },
      effect: { entityId: LIGHT, old: state, new: next },
      ...(manual.includes(time) ? {} : { cause: link }),
    };
    state = next;
    return step;
  });
}

const stability = (maxFlips: number, windowMs: number): Extract<Monitor, { kind: "Stability" }> => ({
  kind: "Stability",
  entityId: LIGHT,
  maxFlips,
  windowMs,
  sentence: `THE HOUSE SHALL NOT ${LIGHT} FLIP MORE THAN ${maxFlips} TIMES IN 1 minute`,
});

describe("Stability flip counter (Req 8.1)", () => {
  it("counts automation flips in (t - window, t] and slides between flips", () => {
    const trace = flipTrace([0, 1000, 2000, 61_000, 62_000]);
    const v: Violation = { sentence: "s", monitor: stability(10, 60_000), stepIndex: 4, time: 62_000 };
    const c = createFlipCounter(v, trace)!;
    expect(trace.map((s) => c.onStep(s).count)).toEqual([1, 2, 3, 2, 2]);
  });
  it("does not count manual toggles", () => {
    const trace = flipTrace([0, 1000, 2000], [1000]);
    const v: Violation = { sentence: "s", monitor: stability(1, 60_000), stepIndex: 2, time: 2000 };
    const c = createFlipCounter(v, trace)!;
    expect(trace.map((s) => c.onStep(s))).toEqual([
      { source: "stability", entityId: LIGHT, count: 1, limit: 1, windowMs: 60_000 },
      { source: "stability", entityId: LIGHT, count: 1, limit: 1, windowMs: 60_000 },
      { source: "stability", entityId: LIGHT, count: 2, limit: 1, windowMs: 60_000 },
    ]);
  });
  it("has no counter for Invariant, Response and runaway violations (Req 8.4)", () => {
    const inv: Monitor = { kind: "Invariant", guard: [], forbidden: { entityId: LIGHT, state: "off" }, toleranceMs: 0, sentence: "s" };
    const res: Monitor = { kind: "Response", trigger: [], required: { entityId: LIGHT, state: "on" }, withinMs: 0, sentence: "s" };
    for (const monitor of [inv, res, "runaway_loop" as const]) {
      expect(createFlipCounter({ sentence: "s", monitor, stepIndex: 0, time: 0 }, [])).toBeUndefined();
    }
  });
});

describe("explanations (Req 9.1, 9.2, 9.5)", () => {
  it("writes the Stability why from the count at the violation step", () => {
    const m = stability(10, 60_000);
    const v: Violation = { sentence: m.sentence, monitor: m, stepIndex: 0, time: 0 };
    const r = explainViolation({ cascadeBound: 1000, trace: flipTrace([0]), violation: v, flipsAtViolation: { source: "stability", entityId: LIGHT, count: 11, limit: 10, windowMs: 60_000 } });
    expect(r.explanation).toEqual({ source: "stability", sentence: m.sentence, stepIndex: 0, time: 0, entityId: LIGHT, anchorStep: 0, why: "flip 11 of 10 allowed in 1 minute" });
    expect(r.notes).toEqual([]);
  });
  it("anchors an Invariant at the last write of the forbidden state", () => {
    const m: Monitor = {
      kind: "Invariant",
      guard: [{ kind: "is", entityId: "binary_sensor.m", state: "on", negated: false }, { kind: "numeric", entityId: "sensor.lux", op: "below", value: 50 }],
      forbidden: { entityId: LIGHT, state: "off" },
      toleranceMs: 5000,
      sentence: "WHILE ... FOR LONGER THAN 5 seconds",
    };
    const trace = flipTrace([0, 60_000, 61_000, 62_000]);
    const v: Violation = { sentence: m.sentence, monitor: m, stepIndex: 2, time: 66_000 };
    const r = explainViolation({ cascadeBound: 1000, trace, violation: v, flipsAtViolation: undefined });
    expect(r.explanation.anchorStep).toBe(1);
    expect(r.explanation.why).toBe(
      "binary_sensor.m is on and sensor.lux is below 50 and light.l has been off since step 2 (t = 60 s); the rule allows 5 seconds, and the deadline passed at t = 66 s",
    );
  });
  it("names no starting step and adds a note when no write of the forbidden state exists", () => {
    const m: Monitor = { kind: "Invariant", guard: [{ kind: "is", entityId: "binary_sensor.m", state: "on", negated: true }], forbidden: { entityId: LIGHT, state: "dim" }, toleranceMs: 1000, sentence: "s" };
    const r = explainViolation({ cascadeBound: 1000, trace: flipTrace([0]), violation: { sentence: "s", monitor: m, stepIndex: 0, time: 1500 }, flipsAtViolation: undefined });
    expect(r.explanation.anchorStep).toBeNull();
    expect(r.explanation.why).toBe("binary_sensor.m is not on and light.l has been dim; the rule allows 1 second, and the deadline passed at t = 1.5 s");
    expect(r.notes).toEqual([noteInvariantAnchor()]);
  });
  it("detects every source", () => {
    const base = { sentence: "s", stepIndex: 0, time: 0 };
    expect(violationSource({ ...base, monitor: "runaway_loop" })).toBe("runaway");
    expect(violationSource({ ...base, monitor: "oscillation" })).toBe("oscillation");
    expect(violationSource({ ...base, sentence: "Built-in loop check: x", monitor: "oscillation" })).toBe("loop_check");
    expect(violationSource({ ...base, monitor: stability(1, 1000) })).toBe("stability");
  });
});

/**
 * Validation and setup (tasks 1.2, 1.3, 1.5). Requirements 1.3 to 1.6.
 * Traces are Hauntproof output, not an HA result.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env";
import { createSimulator } from "../../src/sim";
import { deepEqualData, firstDifference, setup } from "../../src/annotate/setup";
import { checkTrace } from "../../src/annotate/validate";
import type { TraceStep } from "../../src/types";
import { area, inputFor, irFrom } from "./helpers/build";

const HALL_YAML = `
- id: hall_light
  alias: Hall light
  mode: single
  triggers:
    - trigger: state
      entity_id: binary_sensor.hall_motion
      to: "on"
  actions:
    - action: light.turn_on
      target:
        entity_id: light.hall
`;
const layout = { areas: [area("hall", { lights: [{ entityId: "light.hall", contributionLux: 300 }], motionSensors: ["binary_sensor.hall_motion"] })] };
const base = () => inputFor({ ir: irFrom(HALL_YAML), layout, commands: [{ kind: "Motion", area: "hall", on: true }] });

describe("checkTrace (Req 1.3; Hauntproof output, not an HA result)", () => {
  const input = base();
  const trace = input.counterexample.trace;
  const v = input.counterexample.violation;

  it("accepts a simulator trace", () => {
    expect(checkTrace(trace, v)).toBeUndefined();
  });
  it("rejects an empty trace", () => {
    expect(checkTrace([], v)).toBe("The counterexample has no steps.");
  });
  it("rejects a step whose index differs from its position, 1-based in the message", () => {
    const bad = trace.map((s, i) => (i === 1 ? { ...s, index: 5 } : s));
    expect(checkTrace(bad, v)).toBe("Step 2 has index 5; steps must be numbered in order.");
  });
  it("rejects a non-finite time", () => {
    const bad = trace.map((s, i) => (i === 0 ? { ...s, time: Number.NaN } : s));
    expect(checkTrace(bad, v)).toBe("Step 1 has a time that is not a finite number.");
  });
  it("rejects time going backwards", () => {
    const bad = trace.map((s, i) => (i === 0 ? { ...s, time: 10 } : s));
    expect(checkTrace(bad, v)).toBe("Time goes backwards at step 2.");
  });
  it("rejects a violation index outside the trace or not an integer", () => {
    expect(checkTrace(trace, { ...v, stepIndex: trace.length })).toBe(
      `The violation points at step ${trace.length + 1}, outside the ${trace.length}-step trace.`,
    );
    expect(checkTrace(trace, { ...v, stepIndex: -1 })).toContain("outside the");
    expect(checkTrace(trace, { ...v, stepIndex: 0.5 })).toContain("outside the");
  });
});

describe("setup (Req 1.4 to 1.6; Hauntproof output, not an HA result)", () => {
  it("returns the simulator's initial states before any command", () => {
    const input = base();
    const r = setup(input);
    const sim = createSimulator(input.ir, { seed: 42, layout });
    if (!sim.ok) throw new Error("createSimulator failed");
    expect(r).toEqual({ ok: true, initialStates: sim.sim.snapshot().states });
  });
  it("applies the initialStates override, as the explorer did", () => {
    const input = inputFor({ ir: irFrom(HALL_YAML), layout, commands: [{ kind: "Motion", area: "hall", on: true }], initialStates: { "light.hall": "on" } });
    const r = setup(input);
    expect(r.ok && r.initialStates["light.hall"]).toBe("on");
  });
  it("returns environment_rejected for a negative report interval", () => {
    const input = base();
    const r = setup({ ...input, counterexample: { ...input.counterexample, assumptions: { ...DEFAULT_ASSUMPTIONS, reportIntervalMs: -1 } } });
    expect(r).toEqual({
      ok: false,
      error: { code: "environment_rejected", error: { code: "invalid_parameter", path: "assumptions.reportIntervalMs", value: -1 } },
    });
  });
  it("returns simulator_rejected for duplicate automation ids", () => {
    const input = base();
    const a = input.ir.automations[0]!;
    const r = setup({ ...input, ir: { ...input.ir, automations: [a, a] } });
    expect(r).toEqual({ ok: false, error: { code: "simulator_rejected", error: { code: "duplicate_automation_id", automationId: "hall_light" } } });
  });
  it("returns trace_mismatch for a changed step", () => {
    const input = base();
    const trace = input.counterexample.trace;
    const changed = trace.map((s, i) => (i === 3 ? { ...s, effect: { ...s.effect!, new: "off" } } : s));
    const r = setup({ ...input, counterexample: { ...input.counterexample, trace: changed } });
    expect(r).toEqual({
      ok: false,
      error: { code: "trace_mismatch", firstDifferentIndex: 3, storedLength: trace.length, replayedLength: trace.length },
    });
  });
  it("returns trace_mismatch for a truncated trace, at the stored length", () => {
    const input = base();
    const short = input.counterexample.trace.slice(0, 2);
    const r = setup({ ...input, counterexample: { ...input.counterexample, trace: short } });
    expect(r).toEqual({
      ok: false,
      error: { code: "trace_mismatch", firstDifferentIndex: 2, storedLength: 2, replayedLength: input.counterexample.trace.length },
    });
  });
  it("accepts a trace that went through JSON", () => {
    const input = base();
    const json = JSON.parse(JSON.stringify(input.counterexample.trace)) as TraceStep[];
    expect(setup({ ...input, counterexample: { ...input.counterexample, trace: json } }).ok).toBe(true);
  });
});

describe("deepEqualData and firstDifference (D-3)", () => {
  it("treats an absent field and undefined as equal", () => {
    expect(deepEqualData({ a: 1, b: undefined }, { a: 1 })).toBe(true);
    expect(deepEqualData({ a: 1 }, { a: 1, b: undefined })).toBe(true);
  });
  it("tells different values, arrays and shapes apart", () => {
    expect(deepEqualData({ a: 1 }, { a: 2 })).toBe(false);
    expect(deepEqualData([1, 2], [1, 2, 3])).toBe(false);
    expect(deepEqualData([1, { x: "a" }], [1, { x: "a" }])).toBe(true);
    expect(deepEqualData({ a: null }, { a: undefined })).toBe(false);
    expect(deepEqualData([], {})).toBe(false);
  });
  it("finds the first differing index", () => {
    const t = base().counterexample.trace;
    expect(firstDifference(t, t)).toBeUndefined();
    expect(firstDifference(t, t.slice(0, 1))).toBe(1);
  });
});

/**
 * Oscillation and loop-check counters and explanations (task 5.5).
 * Requirements 8.2, 8.3, 9.3, 9.4. Simulator traces are Hauntproof output, not an HA result.
 */
import { describe, expect, it } from "vitest";
import { annotateCounterexample } from "../../src/annotate";
import { createFlipCounter } from "../../src/annotate/flips";
import { createLoopCheck } from "../../src/explore/loopCheck";
import { createSimulator } from "../../src/sim";
import { runMonitors } from "../../src/spec";
import type { CausalLink, TraceStep, Violation } from "../../src/types";
import { COUNTERFACTUAL_COMMANDS, COUNTERFACTUAL_INITIAL_STATES, LIGHT, luxLoopIr, luxLoopLayout } from "../env/helpers/luxLoopHouse";
import { inputFor } from "./helpers/build";

const L = "light.l";
const run = (causedByStep: number | undefined): CausalLink => ({
  automationId: "a",
  triggerIndex: 0,
  triggerDescription: "d",
  conditions: [],
  runOutcome: "started",
  ...(causedByStep !== undefined ? { causedByStep } : {}),
});

/** Steps: "s" = stimulus (Motion), "a"/"b" = automation flips by run 100 / 200, "m" = manual flip. */
function trace(spec: Array<[number, "s" | "a" | "b" | "m"]>): TraceStep[] {
  let state = "off";
  return spec.map(([time, kind], index): TraceStep => {
    if (kind === "s") return { index, time, channel: "env", event: { kind: "EnvCommand", command: { kind: "Motion", area: "x", on: true } } };
    const next = state === "off" ? "on" : "off";
    const step: TraceStep = {
      index,
      time,
      channel: "state",
      event: { kind: "StateChanged", entityId: L, old: state, new: next },
      effect: { entityId: L, old: state, new: next },
      ...(kind === "m" ? {} : { cause: run(kind === "a" ? 100 : 200) }),
    };
    state = next;
    return step;
  });
}

const osc = (t: TraceStep[], at: number): Violation => ({ sentence: "Built-in oscillation monitor: x", monitor: "oscillation", stepIndex: at, time: t[at]!.time });
const loop = (t: TraceStep[], at: number): Violation => ({ sentence: "Built-in loop check: x", monitor: "oscillation", stepIndex: at, time: t[at]!.time });

describe("oscillation counter (Req 8.2)", () => {
  it("resets at a stimulus and counts within 60 seconds", () => {
    const t = trace([[0, "a"], [1000, "a"], [2000, "s"], [3000, "a"], [70_000, "a"], [71_000, "m"], [72_000, "a"]]);
    const c = createFlipCounter(osc(t, 6), t)!;
    const out = t.map((s) => c.onStep(s));
    expect(out.map((f) => f.count)).toEqual([1, 2, 0, 1, 1, 1, 2]);
    expect(out[6]).toEqual({ source: "oscillation", entityId: L, count: 2, limit: 4, windowMs: 60_000 });
  });
});

describe("loop-check counter (Req 8.3)", () => {
  it("counts since the last stimulus with no window and counts distinct runs", () => {
    const t = trace([[0, "a"], [1000, "s"], [2000, "a"], [600_000, "b"], [1_200_000, "a"], [1_300_000, "m"]]);
    const c = createFlipCounter(loop(t, 4), t)!;
    const out = t.map((s) => c.onStep(s));
    expect(out.map((f) => [f.count, f.runs])).toEqual([[1, 1], [0, 0], [1, 1], [2, 2], [3, 2], [3, 2]]);
    expect(out[4]).toEqual({ source: "loop_check", entityId: L, count: 3, limit: 4, windowMs: null, runs: 2 });
  });
  it("keys a flip without causedByStep as its own run", () => {
    const t: TraceStep[] = trace([[0, "a"], [1, "a"]]).map((s) => ({ ...s, cause: run(undefined) }));
    const c = createFlipCounter(loop(t, 1), t)!;
    expect(t.map((s) => c.onStep(s).runs)).toEqual([1, 2]);
  });
});

describe("oscillation and loop-check explanations on the lux-loop house (Req 9.3, 9.4; Hauntproof output, not an HA result)", () => {
  const ir = luxLoopIr();
  const layout = luxLoopLayout();
  const base = { ir, layout, commands: [...COUNTERFACTUAL_COMMANDS], initialStates: { ...COUNTERFACTUAL_INITIAL_STATES } };
  const sim = createSimulator(ir, { seed: 42, layout, initialStates: { ...COUNTERFACTUAL_INITIAL_STATES } });
  if (!sim.ok) throw new Error("createSimulator failed");
  const init = sim.sim.snapshot().states;

  it("explains the built-in oscillation monitor's violation", () => {
    const input = inputFor({ ...base, violation: (t) => runMonitors([], t, init).first! });
    const r = annotateCounterexample(input);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    const v = input.counterexample.violation;
    expect(r.annotation.violation.source).toBe("oscillation");
    const step = r.annotation.steps[v.stepIndex]!;
    expect(step.flips).toEqual({ source: "oscillation", entityId: LIGHT, count: 5, limit: 4, windowMs: 60_000 });
    const k = r.annotation.violation.anchorStep!;
    expect(r.annotation.steps[k]!.what.kind).toBe("env_command");
    expect(r.annotation.violation.why).toBe(`flip 5 of 4 allowed in 1 minute with no outside command since step ${k + 1}`);
  });
  it("explains the loop check's violation with its own counting", () => {
    const input = inputFor({
      ...base,
      violation: (t) => {
        const lc = createLoopCheck();
        for (const s of t) lc.onStep(s);
        return lc.violations()[0]!;
      },
    });
    const r = annotateCounterexample(input);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    expect(r.annotation.violation.source).toBe("loop_check");
    const f = r.annotation.steps[input.counterexample.violation.stepIndex]!.flips!;
    expect(f).toMatchObject({ source: "loop_check", entityId: LIGHT, count: 5, limit: 4, windowMs: null });
    const k = r.annotation.violation.anchorStep!;
    expect(r.annotation.violation.why).toBe(`flip 5 with no outside command since step ${k + 1}, from ${f.runs} separate runs; this check has no time window`);
  });
});

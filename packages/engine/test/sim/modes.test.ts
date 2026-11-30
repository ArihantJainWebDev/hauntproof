import { describe, expect, it } from "vitest";
import {
  createSimulator,
  type Action,
  type ApplyResult,
  type Automation,
  type AutomationMode,
  type CausalLink,
  type EnvCommand,
  type IR,
  type Layout,
  type QuiescentOutcome,
  type Simulator,
  type TraceStep,
  type Trigger,
} from "@hauntproof/engine";

// Simulator-level tests for modes (Requirement 9), through the public API with
// hand-built IRs. The pure decision layer is covered in modes.decision.test.ts.
//
// Register status, per design.md (none of the Inferred or Assumption rows is an HA fact):
// - R-14, R-15, R-16: Verified from HA docs and HA source at commit e8ded26. S2 and S5
//   still have to check them against real HA; a source reading is not a test result.
// - R-17: Inferred (a consequence of R-16).
// - R-19: Assumption (P0 approximation: `queued` and `parallel` simulated as `single`).
// - R-35: Inferred (one handleFire call per matching trigger, A-ORD-3 order).
// Expected traces also rely on assumption A-ORD-2 (a run executes inline up to its
// first `delay`) and A-ORD (b) (FIFO at one instant), not HA facts.
//
// The S2-shaped sequence below is motion on at t0, off at t3, on at t7, with a 10 s delay.

const SEED = 7;
const MOTION = "binary_sensor.hall_motion";
const LIGHT = "light.hall";
/** Condition entity, driven through `Door` (assumption R-27: on/off). */
const GUARD = "binary_sensor.guard";

const layout: Layout = {
  areas: [
    {
      id: "hall",
      name: "Hall",
      lights: [{ entityId: LIGHT, contributionLux: 350 }],
      luxSensors: [],
      motionSensors: [MOTION],
      doors: [GUARD],
    },
  ],
};

function ir(...automations: Automation[]): IR {
  return { automations, coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] };
}

function stateTo(entityId: string, to: string): Trigger {
  return { kind: "state", entityIds: [entityId], to: [to] };
}

function service(name: string, entityId: string): Action {
  return { kind: "service", service: name, entityIds: [entityId] };
}

/** S2 shape: motion on turns the light on, waits 10 s, turns it off. */
function motionLight(mode: AutomationMode, withGuard = false): Automation {
  return {
    id: "hall_motion_light",
    mode,
    ...(mode === "queued" || mode === "parallel" ? { modeApproximated: true } : {}),
    triggers: [stateTo(MOTION, "on")],
    conditions: withGuard ? [{ kind: "state", entityId: GUARD, state: ["on"] }] : [],
    actions: [service("light.turn_on", LIGHT), { kind: "delay", duration: 10_000 }, service("light.turn_off", LIGHT)],
  };
}

function make(input: IR): Simulator {
  const created = createSimulator(input, { seed: SEED, layout });
  if (!created.ok) throw new Error(`createSimulator failed (seed ${SEED}): ${JSON.stringify(created.error)}`);
  return created.sim;
}

function quiescent(result: ApplyResult): QuiescentOutcome {
  if (!result.ok || result.outcome.kind !== "quiescent") {
    throw new Error(`expected a quiescent outcome (seed ${SEED}), got ${JSON.stringify(result)}`);
  }
  return result.outcome;
}

/** Applies a command and returns the steps it added. */
function step(sim: Simulator, cmd: EnvCommand): TraceStep[] {
  const o = quiescent(sim.apply(cmd));
  return sim.trace.slice(o.firstStep, o.endStep);
}

function causes(steps: readonly TraceStep[]): CausalLink[] {
  return steps.filter((s) => s.channel === "automation").map((s) => s.cause!);
}

function lightSteps(steps: readonly TraceStep[]): TraceStep[] {
  return steps.filter((s) => s.channel === "state" && s.effect?.entityId === LIGHT);
}

const motion = (on: boolean): EnvCommand => ({ kind: "Motion", area: "hall", on });
const guard = (on: boolean): EnvCommand => ({ kind: "Door", entityId: GUARD, open: on });
const advance = (deltaMs: number | "to_next_timer"): EnvCommand => ({ kind: "Advance", deltaMs });

/** Runs the S2 sequence up to and including motion on at t7; returns the t7 steps. */
function s2UpToT7(sim: Simulator): TraceStep[] {
  step(sim, motion(true));
  step(sim, advance(3_000));
  step(sim, motion(false));
  step(sim, advance(4_000));
  return step(sim, motion(true));
}

describe("R-14: conditions are checked before the mode", () => {
  it("R-14: under single a failing condition with a live run is skipped_conditions_failed, never ignored_already_running", () => {
    const sim = make(ir(motionLight("single", true)));
    step(sim, guard(true));
    expect(causes(step(sim, motion(true))).map((c) => c.runOutcome)).toEqual(["started"]);
    step(sim, motion(false));
    step(sim, guard(false));

    const t = step(sim, motion(true));
    const outcomes = causes(t).map((c) => c.runOutcome);
    expect(outcomes).toEqual(["skipped_conditions_failed"]);
    expect(outcomes).not.toContain("ignored_already_running");
    expect(causes(t)[0]!.conditions).toEqual([{ description: expect.any(String), passed: false }]);
    expect(lightSteps(t)).toEqual([]);
    // The live run is untouched.
    expect(sim.snapshot().activeRuns).toHaveLength(1);
  });

  it("R-14: under single a failing condition with no live run is skipped_conditions_failed and starts no run", () => {
    const sim = make(ir(motionLight("single", true)));
    const t = step(sim, motion(true));
    expect(causes(t).map((c) => c.runOutcome)).toEqual(["skipped_conditions_failed"]);
    expect(lightSteps(t)).toEqual([]);
    expect(sim.snapshot().activeRuns).toEqual([]);
    expect(sim.snapshot().pendingTimers).toEqual([]);
    expect(sim.getState(LIGHT)).toBe("off");
  });

  it("R-14: under restart a failing condition does not restart and leaves the live run and its delay timer in place", () => {
    const sim = make(ir(motionLight("restart", true)));
    step(sim, guard(true));
    step(sim, motion(true));
    step(sim, advance(3_000));
    step(sim, motion(false));
    step(sim, guard(false));
    step(sim, advance(4_000));
    const before = sim.snapshot();
    expect(before.pendingTimers).toEqual([{ id: expect.any(String), at: 10_000, kind: "delay", owner: "hall_motion_light" }]);

    const t = step(sim, motion(true));
    expect(causes(t).map((c) => c.runOutcome)).toEqual(["skipped_conditions_failed"]);
    const after = sim.snapshot();
    expect(after.pendingTimers).toEqual(before.pendingTimers);
    expect(after.activeRuns).toEqual(before.activeRuns);

    // The original run continues and turns the light off at t10.
    step(sim, advance("to_next_timer"));
    expect(sim.now).toBe(10_000);
    expect(sim.getState(LIGHT)).toBe("off");
  });
});

describe("R-15: single re-trigger", () => {
  it("R-15: a re-trigger under single while a run is live is ignored_already_running with no state change", () => {
    const sim = make(ir(motionLight("single")));
    step(sim, motion(true));
    step(sim, advance(3_000));
    step(sim, motion(false));
    step(sim, advance(4_000));
    const pendingBefore = sim.snapshot();

    const t7 = step(sim, motion(true));
    expect(t7.map((s) => s.channel)).toEqual(["env", "state", "automation"]);
    expect(causes(t7).map((c) => c.runOutcome)).toEqual(["ignored_already_running"]);
    expect(lightSteps(t7)).toEqual([]);
    expect(sim.getState(LIGHT)).toBe("on");
    expect(sim.snapshot().pendingTimers).toEqual(pendingBefore.pendingTimers);
    expect(sim.snapshot().activeRuns).toEqual(pendingBefore.activeRuns);

    // The first run ends at t10 with motion still on.
    step(sim, advance("to_next_timer"));
    expect(sim.now).toBe(10_000);
    expect(sim.getState(LIGHT)).toBe("off");
    expect(sim.getState(MOTION)).toBe("on");
  });
});

describe("R-16 and R-17: restart stops the live run", () => {
  it("R-16: restart removes the pending delay timer from snapshot().pendingTimers", () => {
    const sim = make(ir(motionLight("restart")));
    step(sim, motion(true));
    step(sim, advance(3_000));
    step(sim, motion(false));
    step(sim, advance(4_000));
    const [oldTimer] = sim.snapshot().pendingTimers;
    expect(oldTimer).toMatchObject({ at: 10_000, kind: "delay", owner: "hall_motion_light" });
    const oldRunId = sim.snapshot().activeRuns[0]!.runId;

    const t7 = step(sim, motion(true));
    expect(causes(t7).map((c) => c.runOutcome)).toEqual(["restarted"]);

    const snap = sim.snapshot();
    expect(snap.pendingTimers).toHaveLength(1);
    expect(snap.pendingTimers[0]).toMatchObject({ at: 17_000, kind: "delay", owner: "hall_motion_light" });
    expect(snap.pendingTimers.map((p) => p.id)).not.toContain(oldTimer!.id);
    expect(snap.activeRuns).toHaveLength(1);
    expect(snap.activeRuns[0]!.runId).not.toBe(oldRunId);
    expect(snap.activeRuns[0]!.waitingOnTimer).toBe(snap.pendingTimers[0]!.id);
  });

  it("R-17: a stopped run executes no further action", () => {
    const sim = make(ir(motionLight("restart")));
    const restartIndex = s2UpToT7(sim).find((s) => s.channel === "automation")!.index;

    // The old run's delay was due at t10. Nothing happens there.
    const toNext = step(sim, advance("to_next_timer"));
    expect(sim.now).toBe(17_000);
    expect(toNext.filter((s) => s.time === 10_000)).toEqual([]);

    // Every light write after the restart comes from the restarted run.
    const later = lightSteps(sim.trace.slice(restartIndex));
    expect(later.map((s) => [s.time, s.effect!.new])).toEqual([[17_000, "off"]]);
    expect(later.every((s) => s.cause?.causedByStep === restartIndex)).toBe(true);
    expect(sim.trace.filter((s) => s.channel === "timer").map((s) => s.time)).toEqual([17_000]);
    expect(sim.snapshot().activeRuns).toEqual([]);
    expect(sim.snapshot().pendingTimers).toEqual([]);
  });
});

describe("R-19: queued and parallel", () => {
  it("R-19: queued and parallel are simulated as single (assumption), giving the single trace on the S2 sequence", () => {
    const run = (mode: AutomationMode): Simulator => {
      const sim = make(ir(motionLight(mode)));
      s2UpToT7(sim);
      step(sim, advance("to_next_timer"));
      step(sim, advance(20_000));
      return sim;
    };
    const single = run("single");
    expect(causes(single.trace).map((c) => c.runOutcome)).toEqual(["started", "ignored_already_running"]);

    for (const mode of ["queued", "parallel"] as const) {
      const sim = run(mode);
      expect(causes(sim.trace).map((c) => c.runOutcome)).toEqual(["started", "ignored_already_running"]);
      expect(lightSteps(sim.trace).map((s) => [s.time, s.effect!.new])).toEqual([
        [0, "on"],
        [10_000, "off"],
      ]);
      expect(JSON.stringify(sim.trace)).toBe(JSON.stringify(single.trace));
    }
  });
});

describe("R-35: one event matching two triggers of one automation", () => {
  /** Two triggers that both match motion off → on; the action toggles the light. */
  function twoTriggers(actions: Action[]): Automation {
    return {
      id: "double_trigger",
      mode: "single",
      triggers: [stateTo(MOTION, "on"), { kind: "state", entityIds: [MOTION], from: ["off"] }],
      conditions: [],
      actions,
    };
  }

  it("R-35: one event matching two triggers of a single automation with no delay runs it twice", () => {
    const sim = make(ir(twoTriggers([service("light.toggle", LIGHT)])));
    const t = step(sim, motion(true));

    const fired = causes(t);
    expect(fired.map((c) => [c.triggerIndex, c.runOutcome])).toEqual([
      [0, "started"],
      [1, "started"],
    ]);
    expect(t.every((s) => s.time === 0)).toBe(true);
    // The first run finished inline (A-ORD-2), so the second runs too: on, then off.
    expect(lightSteps(t).map((s) => s.effect!.new)).toEqual(["on", "off"]);
    expect(sim.snapshot().activeRuns).toEqual([]);
  });

  it("R-35: with a delay the first run is still live, so the second trigger is ignored under single", () => {
    const sim = make(ir(twoTriggers([service("light.toggle", LIGHT), { kind: "delay", duration: 1_000 }])));
    const t = step(sim, motion(true));

    expect(causes(t).map((c) => [c.triggerIndex, c.runOutcome])).toEqual([
      [0, "started"],
      [1, "ignored_already_running"],
    ]);
    expect(lightSteps(t).map((s) => s.effect!.new)).toEqual(["on"]);
  });
});

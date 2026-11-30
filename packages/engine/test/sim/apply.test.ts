import { describe, expect, it } from "vitest";
import {
  createSimulator,
  DEFAULT_CASCADE_BOUND,
  DEFAULT_HORIZON_MS,
  simulate,
  type Action,
  type ApplyResult,
  type Automation,
  type EnvCommand,
  type IR,
  type Layout,
  type QuiescentOutcome,
  type RunawayOutcome,
  type Simulator,
  type SimulatorOptions,
  type Trigger,
} from "@hauntproof/engine";

// Requirement 15.1 and 15.5: `apply` runs to quiescence and reports the half-open step
// range it added, the events it processed, the largest cumulative per-instant count
// (bound R-30, counted across apply calls) and whether the horizon clamped the clock
// (bound R-31). Requirement 15.4: `simulate` applies commands in order and stops at
// the first error or runaway with the earlier trace intact.
// Every import goes through the public `@hauntproof/engine` entry point.
//
// Expected event counts below follow the design's loop: a non-Advance command is queued
// as one EnvCommand at `now`, each committed write queues one StateChanged
// (assumption A-ORD (b), not an HA fact), and a run executes inline up to its first
// `delay` (assumption A-ORD-2, not an HA fact).

const SEED = 42;
const MOTION = "binary_sensor.hall_motion";
const LIGHT = "light.hall";

const layout: Layout = {
  areas: [
    {
      id: "hall",
      name: "Hall",
      lights: [{ entityId: LIGHT, contributionLux: 350 }],
      luxSensors: [],
      motionSensors: [MOTION],
      doors: [],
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

/** Motion on turns the hall light on, waits 10 s, then turns it off (S2 shape, single mode). */
const motionLight: Automation = {
  id: "hall_motion_light",
  mode: "single",
  triggers: [stateTo(MOTION, "on")],
  conditions: [],
  actions: [service("light.turn_on", LIGHT), { kind: "delay", duration: 10_000 }, service("light.turn_off", LIGHT)],
};

/** Planted zero-delay loop: on turns the light off, off turns it on, all at one instant. */
const LOOP_LIGHT = "light.loop";
const loopOff: Automation = {
  id: "loop_off_when_on",
  mode: "single",
  triggers: [stateTo(LOOP_LIGHT, "on")],
  conditions: [],
  actions: [service("light.turn_off", LOOP_LIGHT)],
};
const loopOn: Automation = {
  id: "loop_on_when_off",
  mode: "single",
  triggers: [stateTo(LOOP_LIGHT, "off")],
  conditions: [],
  actions: [service("light.turn_on", LOOP_LIGHT)],
};

function make(input: IR, options: SimulatorOptions = { seed: SEED, layout }): Simulator {
  const created = createSimulator(input, options);
  if (!created.ok) throw new Error(`createSimulator failed: ${JSON.stringify(created.error)}`);
  return created.sim;
}

function quiescent(result: ApplyResult): QuiescentOutcome {
  expect(result.ok).toBe(true);
  if (!result.ok || result.outcome.kind !== "quiescent") {
    throw new Error(`expected a quiescent outcome, got ${JSON.stringify(result)}`);
  }
  return result.outcome;
}

function runaway(result: ApplyResult | undefined): RunawayOutcome {
  if (result === undefined || !result.ok || result.outcome.kind !== "runaway") {
    throw new Error(`expected a runaway outcome, got ${JSON.stringify(result)}`);
  }
  return result.outcome;
}

const motionOn: EnvCommand = { kind: "Motion", area: "hall", on: true };

describe("apply: QuiescentOutcome (Requirements 15.1, 15.5)", () => {
  it("Motion on reports the steps it added, its 3 events and no horizon", () => {
    const sim = make(ir(motionLight));
    const outcome = quiescent(sim.apply(motionOn));

    // EnvCommand, StateChanged(motion), StateChanged(light). The delay timer is at 10 s.
    expect(outcome).toEqual({
      kind: "quiescent",
      firstStep: 0,
      endStep: 4,
      eventsProcessed: 3,
      maxSameInstantEvents: 3,
      horizonReached: false,
    });
    expect(sim.trace.map((s) => s.channel)).toEqual(["env", "state", "automation", "state"]);
    expect(sim.trace.length).toBe(outcome.endStep);
    expect(sim.now).toBe(0);
    expect(sim.getState(LIGHT)).toBe("on");
  });

  it("the step range of each command is half-open and continues from the previous one", () => {
    const sim = make(ir(motionLight));
    const first = quiescent(sim.apply(motionOn));
    const second = quiescent(sim.apply({ kind: "Advance", deltaMs: 5_000 }));
    const nowAfterSecond = sim.now;
    const third = quiescent(sim.apply({ kind: "Advance", deltaMs: "to_next_timer" }));

    expect([first.firstStep, first.endStep]).toEqual([0, 4]);
    // Advance(5 s): only its env step; the delay timer at 10 s is not reached.
    expect(second).toEqual({
      kind: "quiescent",
      firstStep: 4,
      endStep: 5,
      eventsProcessed: 0,
      maxSameInstantEvents: 0,
      horizonReached: false,
    });
    expect(nowAfterSecond).toBe(5_000);
    // to_next_timer: TimerFired, then StateChanged(light off), both at 10 s.
    expect(third).toEqual({
      kind: "quiescent",
      firstStep: 5,
      endStep: 8,
      eventsProcessed: 2,
      maxSameInstantEvents: 2,
      horizonReached: false,
    });
    expect(sim.trace.slice(third.firstStep, third.endStep).map((s) => s.channel)).toEqual(["env", "timer", "state"]);
    expect(sim.now).toBe(10_000);
    expect(sim.getState(LIGHT)).toBe("off");
  });

  it("R-30: maxSameInstantEvents includes events of earlier commands at the same instant", () => {
    const sim = make(ir(motionLight));
    quiescent(sim.apply(motionOn)); // 3 events at t = 0
    const toggle = quiescent(sim.apply({ kind: "ManualToggle", light: LIGHT })); // 2 more at t = 0

    expect(toggle.eventsProcessed).toBe(2);
    expect(toggle.maxSameInstantEvents).toBe(5);
    expect(sim.getState(LIGHT)).toBe("off");
  });

  it("R-30: an Advance to a later instant resets the per-instant count", () => {
    const sim = make(ir(motionLight));
    quiescent(sim.apply(motionOn));
    quiescent(sim.apply({ kind: "Advance", deltaMs: 1_000 }));
    const toggle = quiescent(sim.apply({ kind: "ManualToggle", light: LIGHT }));

    expect(toggle.eventsProcessed).toBe(2);
    expect(toggle.maxSameInstantEvents).toBe(2);
  });

  it("Advance(0) adds only its env step and processes no event", () => {
    const sim = make(ir(motionLight));
    const outcome = quiescent(sim.apply({ kind: "Advance", deltaMs: 0 }));
    expect(outcome).toEqual({
      kind: "quiescent",
      firstStep: 0,
      endStep: 1,
      eventsProcessed: 0,
      maxSameInstantEvents: 0,
      horizonReached: false,
    });
    expect(sim.now).toBe(0);
  });

  it("R-31: an Advance past the default 24 h horizon stops the clock there and reports horizonReached", () => {
    const sim = make(ir(motionLight));
    const outcome = quiescent(sim.apply({ kind: "Advance", deltaMs: DEFAULT_HORIZON_MS + 1 }));
    expect(outcome.horizonReached).toBe(true);
    expect(sim.now).toBe(DEFAULT_HORIZON_MS);
  });

  it("R-31: an Advance landing exactly on the horizon does not report horizonReached", () => {
    const sim = make(ir(motionLight));
    const outcome = quiescent(sim.apply({ kind: "Advance", deltaMs: DEFAULT_HORIZON_MS }));
    expect(outcome.horizonReached).toBe(false);
    expect(sim.now).toBe(DEFAULT_HORIZON_MS);
  });

  it("R-31: a timer after the horizon is not processed", () => {
    const sim = make(ir(motionLight), { seed: SEED, layout, bounds: { horizonMs: 5_000 } });
    quiescent(sim.apply(motionOn)); // delay timer at 10 s, beyond the 5 s horizon
    const outcome = quiescent(sim.apply({ kind: "Advance", deltaMs: 20_000 }));

    expect(outcome).toEqual({
      kind: "quiescent",
      firstStep: 4,
      endStep: 5,
      eventsProcessed: 0,
      maxSameInstantEvents: 0,
      horizonReached: true,
    });
    expect(sim.now).toBe(5_000);
    expect(sim.getState(LIGHT)).toBe("on");
  });
});

describe("simulate (Requirement 15.4)", () => {
  it("returns the same trace as applying the commands one by one", () => {
    const commands: EnvCommand[] = [motionOn, { kind: "Advance", deltaMs: 20_000 }];
    const res = simulate(ir(motionLight), commands, { seed: SEED, layout });

    const sim = make(ir(motionLight));
    let last: ApplyResult | undefined;
    for (const c of commands) last = sim.apply(c);

    expect(JSON.stringify(res.trace)).toBe(JSON.stringify(sim.trace));
    expect(res.last).toEqual(last);
    expect(res.finalState).toEqual(sim.snapshot().states);
    expect(res.finalState[LIGHT]).toBe("off");
  });

  it("stops at the first error, keeps the earlier trace and applies no later command", () => {
    const commands: EnvCommand[] = [
      motionOn,
      { kind: "Motion", area: "attic", on: true }, // not in the layout
      { kind: "Advance", deltaMs: 20_000 }, // would fire the delay and turn the light off
    ];
    const res = simulate(ir(motionLight), commands, { seed: SEED, layout });

    expect(res.last).toEqual({ ok: false, error: { code: "unknown_area", area: "attic" } });

    const reference = make(ir(motionLight));
    reference.apply(motionOn);
    expect(JSON.stringify(res.trace)).toBe(JSON.stringify(reference.trace));
    expect(res.trace).toHaveLength(4);
    // The Advance after the error never ran: no Advance env step, light still on.
    expect(res.trace.some((s) => s.event.kind === "EnvCommand" && s.event.command.kind === "Advance")).toBe(false);
    expect(res.finalState[LIGHT]).toBe("on");
  });

  it("stops at a runaway from a zero-delay on/off pair and keeps the earlier trace", () => {
    const commands: EnvCommand[] = [
      { kind: "Advance", deltaMs: 1_000 },
      { kind: "ManualToggle", light: LOOP_LIGHT },
      { kind: "Advance", deltaMs: 1_000 }, // must not run after the runaway
    ];
    const res = simulate(ir(loopOff, loopOn), commands, { seed: SEED });
    const outcome = runaway(res.last);

    expect(outcome.time).toBe(1_000);
    expect(outcome.eventsProcessed).toBe(DEFAULT_CASCADE_BOUND);
    expect(outcome.lastStepIndex).toBe(res.trace.length - 1);
    // ManualToggle turns the light on, so loop_off_when_on starts first.
    expect(outcome.involvedAutomationIds).toEqual(["loop_off_when_on", "loop_on_when_off"]);

    // The first command's step is intact at the front of the trace.
    expect(res.trace[0]).toEqual({
      index: 0,
      time: 0,
      channel: "env",
      event: { kind: "EnvCommand", command: { kind: "Advance", deltaMs: 1_000 } },
    });
    const advances = res.trace.filter((s) => s.event.kind === "EnvCommand" && s.event.command.kind === "Advance");
    expect(advances).toHaveLength(1);
    expect(res.trace.slice(1).every((s) => s.time === 1_000)).toBe(true);
  });

  it("returns a creation error as last with an empty trace", () => {
    const dup = { ...motionLight };
    const res = simulate(ir(motionLight, dup), [motionOn], { seed: SEED, layout });
    expect(res).toEqual({
      trace: [],
      warnings: [],
      last: { ok: false, error: { code: "duplicate_automation_id", automationId: "hall_motion_light" } },
      finalState: {},
    });
  });
});

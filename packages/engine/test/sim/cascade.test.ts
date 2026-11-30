import { describe, expect, it } from "vitest";
import { createSimulator } from "../../src/sim/simulator";
import type { ApplyResult, QuiescentOutcome, RunawayOutcome, Simulator, SimulatorOptions } from "../../src/sim/types";
import { DEFAULT_CASCADE_BOUND } from "../../src/sim/types";
import type { Automation, EnvCommand, IR } from "../../src/types";

// Property 6 (PB-8, bound R-30), unit cases. Requirements 10.1, 10.2, 10.4, 10.5.
// Source: .kiro/specs/temporal-simulator/design.md, R-30, R-41, "Event loop for one
// instant (cascade bound)" and "Property 6"; tasks.md, task 13.1.
//
// The cascade bound is a Hauntproof limit with no Home Assistant counterpart. Event
// counts below follow the design's loop: a non-Advance command is queued as one
// EnvCommand at `now`, each committed write queues one StateChanged (assumption
// A-ORD (b), not an HA fact), and a run executes inline up to its first `delay`
// (assumption A-ORD-2, not an HA fact).

const SEED = 7;
const LIGHT = "light.loop";
const SWITCH = "switch.loop";

function ir(...automations: Automation[]): IR {
  return { automations, coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] };
}

/** A: any light change toggles the switch (no from/to, so every change matches, R-06). */
const lightTogglesSwitch: Automation = {
  id: "light_toggles_switch",
  mode: "single",
  triggers: [{ kind: "state", entityIds: [LIGHT] }],
  conditions: [],
  actions: [{ kind: "service", service: "switch.toggle", entityIds: [SWITCH] }],
};

/** B: any switch change toggles the light. With A this is a zero-delay loop. */
const switchTogglesLight: Automation = {
  id: "switch_toggles_light",
  mode: "single",
  triggers: [{ kind: "state", entityIds: [SWITCH] }],
  conditions: [],
  actions: [{ kind: "service", service: "light.toggle", entityIds: [LIGHT] }],
};

function make(input: IR, options: SimulatorOptions = { seed: SEED }): Simulator {
  const created = createSimulator(input, options);
  if (!created.ok) throw new Error(`createSimulator failed: ${JSON.stringify(created.error)}`);
  return created.sim;
}

function quiescent(result: ApplyResult): QuiescentOutcome {
  if (!result.ok || result.outcome.kind !== "quiescent") {
    throw new Error(`expected a quiescent outcome, got ${JSON.stringify(result)}`);
  }
  return result.outcome;
}

function runaway(result: ApplyResult): RunawayOutcome {
  if (!result.ok || result.outcome.kind !== "runaway") {
    throw new Error(`expected a runaway outcome, got ${JSON.stringify(result)}`);
  }
  return result.outcome;
}

const toggleLight: EnvCommand = { kind: "ManualToggle", light: LIGHT };

describe("Property 6: planted zero-delay loop (PB-8, R-30)", () => {
  it("R-30: the planted loop returns runaway when the 1,001st event would be processed", () => {
    const sim = make(ir(lightTogglesSwitch, switchTogglesLight));
    const outcome = runaway(sim.apply(toggleLight));

    expect(outcome.time).toBe(0);
    expect(outcome.eventsProcessed).toBe(DEFAULT_CASCADE_BOUND);
    expect(outcome.lastStepIndex).toBe(sim.trace.length - 1);
    expect(outcome.involvedAutomationIds).toEqual(["light_toggles_switch", "switch_toggles_light"]);

    // Processed: 1 EnvCommand + 999 StateChanged. Each processed StateChanged started
    // one run that wrote once, so 1 + 999 state steps exist and the StateChanged of the
    // last write is the refused event number 1,001, still queued.
    const channels = sim.trace.map((s) => s.channel);
    expect(channels.filter((c) => c === "env")).toHaveLength(1);
    expect(channels.filter((c) => c === "automation")).toHaveLength(DEFAULT_CASCADE_BOUND - 1);
    expect(channels.filter((c) => c === "state")).toHaveLength(DEFAULT_CASCADE_BOUND);
    expect(sim.trace.every((s) => s.time === 0)).toBe(true);
    expect(sim.snapshot().halted).toBe(true);
  });

  it("R-30: after the runaway every apply returns halted with reason runaway and adds no step", () => {
    const sim = make(ir(lightTogglesSwitch, switchTogglesLight));
    runaway(sim.apply(toggleLight));
    const length = sim.trace.length;

    expect(sim.apply(toggleLight)).toEqual({ ok: false, error: { code: "halted", reason: "runaway" } });
    expect(sim.apply({ kind: "Advance", deltaMs: 1_000 })).toEqual({
      ok: false,
      error: { code: "halted", reason: "runaway" },
    });
    expect(sim.trace).toHaveLength(length);
    expect(sim.now).toBe(0);
  });
});

describe("Property 6: commands at the same instant share one count (R-30, R-41)", () => {
  // With only A, each ManualToggle of the light processes 3 events at the instant:
  // EnvCommand, StateChanged(light), StateChanged(switch). The run has no delay, so no
  // timer is queued, and there is no environment port, so no sensor report is queued.
  const BOUND = 7;
  const options: SimulatorOptions = { seed: SEED, bounds: { cascadeBound: BOUND } };
  const finite = ir(lightTogglesSwitch);

  it("R-30: each command alone processes 3 events and stays below the bound", () => {
    for (let i = 0; i < 3; i += 1) {
      const sim = make(finite, options);
      expect(quiescent(sim.apply(toggleLight))).toMatchObject({ eventsProcessed: 3, maxSameInstantEvents: 3 });
    }
  });

  it("R-30: commands at the same instant share one count", () => {
    const sim = make(finite, options);
    expect(quiescent(sim.apply(toggleLight))).toMatchObject({ eventsProcessed: 3, maxSameInstantEvents: 3 });
    expect(quiescent(sim.apply(toggleLight))).toMatchObject({ eventsProcessed: 3, maxSameInstantEvents: 6 });
    const outcome = runaway(sim.apply(toggleLight));
    // The third command processed 1 event (count 7); its second would be number 8.
    expect(outcome).toMatchObject({ time: 0, eventsProcessed: BOUND });
    expect(sim.apply(toggleLight)).toEqual({ ok: false, error: { code: "halted", reason: "runaway" } });
  });

  it("R-30: Advance(0) between the commands does not reset the count", () => {
    const sim = make(finite, options);
    quiescent(sim.apply(toggleLight));
    expect(quiescent(sim.apply({ kind: "Advance", deltaMs: 0 }))).toMatchObject({
      eventsProcessed: 0,
      maxSameInstantEvents: 0,
    });
    quiescent(sim.apply(toggleLight));
    quiescent(sim.apply({ kind: "Advance", deltaMs: 0 }));
    expect(sim.now).toBe(0);
    expect(runaway(sim.apply(toggleLight))).toMatchObject({ time: 0, eventsProcessed: BOUND });
  });

  it("R-30, R-41: Advance(to_next_timer) with no live scheduled event does not reset the count", () => {
    const sim = make(finite, options);
    quiescent(sim.apply(toggleLight));
    expect(sim.snapshot().pendingTimers).toEqual([]);
    expect(quiescent(sim.apply({ kind: "Advance", deltaMs: "to_next_timer" }))).toMatchObject({
      eventsProcessed: 0,
      maxSameInstantEvents: 0,
    });
    expect(sim.now).toBe(0);
    quiescent(sim.apply(toggleLight));
    quiescent(sim.apply({ kind: "Advance", deltaMs: "to_next_timer" }));
    expect(sim.now).toBe(0);
    expect(runaway(sim.apply(toggleLight))).toMatchObject({ time: 0, eventsProcessed: BOUND });
  });

  it("R-30: an Advance to a later instant resets the count", () => {
    const sim = make(finite, options);
    quiescent(sim.apply(toggleLight));
    quiescent(sim.apply(toggleLight)); // count 6 at t = 0
    quiescent(sim.apply({ kind: "Advance", deltaMs: 1_000 }));
    expect(sim.now).toBe(1_000);
    // A fresh count at t = 1 s: the same three commands again reach the bound only on the third.
    expect(quiescent(sim.apply(toggleLight))).toMatchObject({ eventsProcessed: 3, maxSameInstantEvents: 3 });
    expect(quiescent(sim.apply(toggleLight))).toMatchObject({ eventsProcessed: 3, maxSameInstantEvents: 6 });
    expect(runaway(sim.apply(toggleLight))).toMatchObject({ time: 1_000, eventsProcessed: BOUND });
  });
});

import { describe, expect, it } from "vitest";
import {
  createSimulator,
  type Action,
  type ApplyResult,
  type Automation,
  type Condition,
  type EnvCommand,
  type IR,
  type QuiescentOutcome,
  type Simulator,
  type Trigger,
} from "@hauntproof/engine";

// Task 11.1: action semantics at the simulator level (Requirements 8.1 to 8.7).
// IRs are built by hand and every import goes through the public `@hauntproof/engine`
// entry point.
//
// Status of the register rows covered here (none of them is stated as an HA fact):
// - R-28 is inferred: the service's domain decides the target value.
// - R-03 is verified: a write of the current value is not a change.
// - R-25 is a design decision: an opaque action is a no-op with a warning.
// - R-18 is verified (HA source): a zero `delay` neither waits nor yields; the run continues inline.
// - R-29 is an assumption: a write to an unseen entity creates it with old null.
// - A-ORD-2 (also R-21) is an assumption: a run executes inline up to its first `delay`.
//   HA runs actions as asynchronous tasks, so real interleaving may differ.
//
// Every automation is triggered by a `Door` command, which needs no layout and sets the
// door entity to `on` (assumption R-27).

const SEED = 7;
const DOOR = "binary_sensor.front_door";
const doorOpen: EnvCommand = { kind: "Door", entityId: DOOR, open: true };

function ir(...automations: Automation[]): IR {
  return { automations, coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] };
}

function stateTo(entityId: string, to: string): Trigger {
  return { kind: "state", entityIds: [entityId], to: [to] };
}

function service(name: string, ...entityIds: string[]): Action {
  return { kind: "service", service: name, entityIds };
}

function automation(id: string, trigger: Trigger, actions: Action[], conditions: Condition[] = []): Automation {
  return { id, mode: "single", triggers: [trigger], conditions, actions };
}

function make(input: IR, initialStates?: Record<string, string>): Simulator {
  const created = createSimulator(input, { seed: SEED, ...(initialStates ? { initialStates } : {}) });
  if (!created.ok) throw new Error(`createSimulator failed: ${JSON.stringify(created.error)}`);
  return created.sim;
}

function quiescent(result: ApplyResult): QuiescentOutcome {
  if (!result.ok || result.outcome.kind !== "quiescent") {
    throw new Error(`expected a quiescent outcome, got ${JSON.stringify(result)}`);
  }
  return result.outcome;
}

/** Index of the `state` step that wrote `entityId`, or -1. */
function stateStepIndex(sim: Simulator, entityId: string): number {
  return sim.trace.findIndex((s) => s.channel === "state" && s.effect?.entityId === entityId);
}

describe("R-28 (inferred): service action mapping (Requirement 8.1)", () => {
  const cases: Array<{ service: string; entityId: string; initial: string; expected: string }> = [];
  for (const domain of ["light", "switch", "input_boolean"]) {
    const entityId = `${domain}.target`;
    cases.push(
      { service: `${domain}.turn_on`, entityId, initial: "off", expected: "on" },
      { service: `${domain}.turn_off`, entityId, initial: "on", expected: "off" },
      { service: `${domain}.toggle`, entityId, initial: "off", expected: "on" },
      { service: `${domain}.toggle`, entityId, initial: "on", expected: "off" },
    );
  }
  cases.push(
    { service: "lock.lock", entityId: "lock.front", initial: "unlocked", expected: "locked" },
    { service: "lock.unlock", entityId: "lock.front", initial: "locked", expected: "unlocked" },
  );

  it.each(cases)(
    "R-28: $service sets $entityId from $initial to $expected (inferred mapping)",
    ({ service: name, entityId, initial, expected }) => {
      const sim = make(ir(automation("door_action", stateTo(DOOR, "on"), [service(name, entityId)])), {
        [entityId]: initial,
      });
      quiescent(sim.apply(doorOpen));

      expect(sim.trace.map((s) => s.channel)).toEqual(["env", "state", "automation", "state"]);
      expect(sim.trace[2]?.cause?.runOutcome).toBe("started");
      expect(sim.trace[3]?.effect).toEqual({ entityId, old: initial, new: expected });
      // The run's write points back to the run's automation step (Requirement 11.4).
      expect(sim.trace[3]?.cause?.automationId).toBe("door_action");
      expect(sim.trace[3]?.cause?.causedByStep).toBe(2);
      expect(sim.getState(entityId)).toBe(expected);
    },
  );

  it("R-28: a service on several entities writes them in entityIds order", () => {
    const sim = make(
      ir(automation("door_lights", stateTo(DOOR, "on"), [service("light.toggle", "light.b", "light.a")])),
      { "light.b": "on", "light.a": "off" },
    );
    quiescent(sim.apply(doorOpen));

    expect(sim.trace.slice(3).map((s) => s.effect)).toEqual([
      { entityId: "light.b", old: "on", new: "off" },
      { entityId: "light.a", old: "off", new: "on" },
    ]);
  });
});

describe("R-03 (verified): no-change writes", () => {
  it("R-03: a write of the current value adds no step", () => {
    const LIGHT = "light.hall";
    const sim = make(ir(automation("door_light", stateTo(DOOR, "on"), [service("light.turn_on", LIGHT)])), {
      [LIGHT]: "on",
    });
    const outcome = quiescent(sim.apply(doorOpen));

    // env, the door's state step and the automation step; no state step for the light.
    expect(sim.trace.map((s) => s.channel)).toEqual(["env", "state", "automation"]);
    expect(stateStepIndex(sim, LIGHT)).toBe(-1);
    // EnvCommand and StateChanged(door) only: the no-change write queued no StateChanged.
    expect(outcome.eventsProcessed).toBe(2);
    expect(sim.getState(LIGHT)).toBe("on");
    expect(sim.warnings).toEqual([]);
  });
});

describe("unsupported service (Requirement 8.6)", () => {
  it("an unsupported service records a warning and changes nothing", () => {
    const LIGHT = "light.hall";
    const MARKER = "input_boolean.after";
    const sim = make(
      ir(
        automation("door_blink", stateTo(DOOR, "on"), [
          service("light.blink", LIGHT),
          service("input_boolean.turn_on", MARKER),
        ]),
      ),
    );
    quiescent(sim.apply(doorOpen));

    expect(sim.warnings).toHaveLength(1);
    expect(sim.warnings[0]).toMatchObject({ code: "unsupported_service", automationId: "door_blink", time: 0 });
    expect(stateStepIndex(sim, LIGHT)).toBe(-1);
    expect(sim.getState(LIGHT)).toBe("off");
    // The run goes on to its next action.
    expect(sim.getState(MARKER)).toBe("on");
  });
});

describe("R-25 (design decision): opaque actions (Requirement 8.5)", () => {
  it("R-25: an opaque action is skipped with a warning and the run continues", () => {
    const LIGHT = "light.hall";
    const sim = make(
      ir(
        automation("door_opaque", stateTo(DOOR, "on"), [
          { kind: "opaque", reason: "notify.mobile_app is not supported" },
          service("light.turn_on", LIGHT),
        ]),
      ),
    );
    quiescent(sim.apply(doorOpen));

    expect(sim.warnings).toHaveLength(1);
    expect(sim.warnings[0]).toMatchObject({ code: "opaque_action_skipped", automationId: "door_opaque", time: 0 });
    expect(sim.warnings[0]?.detail).toContain("notify.mobile_app is not supported");
    // The opaque action wrote nothing; the next action ran in the same run.
    expect(sim.trace.map((s) => s.channel)).toEqual(["env", "state", "automation", "state"]);
    expect(sim.trace[3]?.effect).toEqual({ entityId: LIGHT, old: "off", new: "on" });
    expect(sim.trace[3]?.cause?.causedByStep).toBe(2);
  });
});

describe("R-18 (HA source): delay 0 continues inline (Requirement 8.3)", () => {
  it("R-18 (HA source): delay 0 continues inline, without a timer", () => {
    // A: door on -> light on, delay 0, switch on.
    // B: light on -> marker on.
    // HA's `_async_step_delay` returns at once for an empty delay (script.py lines
    // 1446-1457 at e8ded26), so A writes the switch inline right after the light, before
    // StateChanged(light) is processed and B runs (A-ORD-2, an assumption).
    const LIGHT = "light.hall";
    const SWITCH = "switch.fan";
    const MARKER = "input_boolean.b_ran";
    const b = automation("b_on_light", stateTo(LIGHT, "on"), [service("input_boolean.turn_on", MARKER)]);
    const sim = make(
      ir(
        automation("a_zero_delay", stateTo(DOOR, "on"), [
          service("light.turn_on", LIGHT),
          { kind: "delay", duration: 0 },
          service("switch.turn_on", SWITCH),
        ]),
        b,
      ),
    );
    const outcome = quiescent(sim.apply(doorOpen));

    expect(sim.trace.map((s) => s.channel)).toEqual([
      "env",
      "state", // door on
      "automation", // a_zero_delay started
      "state", // light on
      "state", // switch on, inline after the zero delay
      "automation", // b_on_light started
      "state", // marker on
    ]);
    expect(sim.trace[4]?.effect).toEqual({ entityId: SWITCH, old: "off", new: "on" });
    expect(sim.trace[4]?.cause?.automationId).toBe("a_zero_delay");
    expect(sim.trace[4]?.cause?.causedByStep).toBe(2);
    expect(sim.trace[5]?.cause?.automationId).toBe("b_on_light");
    expect(sim.trace[6]?.effect).toEqual({ entityId: MARKER, old: "off", new: "on" });
    expect(stateStepIndex(sim, SWITCH)).toBeLessThan(stateStepIndex(sim, MARKER));
    expect(sim.trace.every((s) => s.time === 0)).toBe(true);
    expect(sim.now).toBe(0);
    // EnvCommand, StateChanged(door), StateChanged(light), StateChanged(switch),
    // StateChanged(marker). No TimerFired.
    expect(outcome.eventsProcessed).toBe(5);
    expect(sim.snapshot().pendingTimers).toEqual([]);
    expect(sim.snapshot().activeRuns).toEqual([]);

    // The trace equals the trace of the same IR without the delay action.
    const twin = make(
      ir(
        automation("a_zero_delay", stateTo(DOOR, "on"), [
          service("light.turn_on", LIGHT),
          service("switch.turn_on", SWITCH),
        ]),
        b,
      ),
    );
    quiescent(twin.apply(doorOpen));
    expect(JSON.stringify(sim.trace)).toBe(JSON.stringify(twin.trace));
  });
});

describe("R-29 (assumption): writes to unseen entities (Requirement 8.7)", () => {
  // A run cannot reach this path through the public API: the store is seeded at creation
  // with every service-action target (task 2.5), as the second test shows. The same
  // `commitWrite` path is reached here by an environment write to an entity that no
  // automation, layout or initialStates mentions.
  it("R-29: a write to an unseen entity creates it with old null", () => {
    const UNSEEN = "binary_sensor.garage_door";
    const sim = make(ir());
    expect(sim.getState(UNSEEN)).toBeUndefined();

    quiescent(sim.apply({ kind: "Door", entityId: UNSEEN, open: true }));

    expect(sim.trace.map((s) => s.channel)).toEqual(["env", "state"]);
    expect(sim.trace[1]?.effect).toEqual({ entityId: UNSEEN, old: null, new: "on" });
    expect(sim.trace[1]?.cause).toBeUndefined();
    expect(sim.getState(UNSEEN)).toBe("on");
    expect(sim.warnings).toHaveLength(1);
    expect(sim.warnings[0]).toMatchObject({ code: "write_unknown_entity", time: 0 });
    expect(sim.warnings[0]?.automationId).toBeUndefined();
  });

  it("R-29: service-action targets are in the store from creation, so a run's write has an old state", () => {
    const TARGET = "switch.not_in_layout";
    const sim = make(ir(automation("door_switch", stateTo(DOOR, "on"), [service("switch.turn_on", TARGET)])));
    expect(sim.getState(TARGET)).toBe("off"); // R-26 default

    quiescent(sim.apply(doorOpen));

    expect(sim.trace[3]?.effect).toEqual({ entityId: TARGET, old: "off", new: "on" });
    expect(sim.warnings).toEqual([]);
  });
});

describe("A-ORD-2 / R-21 (assumption): inline execution up to the first delay (Requirement 8.2, 8.4)", () => {
  it("A-ORD-2: a run applies all actions up to its first delay before any other event is processed", () => {
    // A: door on -> light1 on, light2 on, delay 5 s, switch on.
    // B: light1 on, condition light2 is on -> marker on.
    // Under A-ORD-2 both of A's writes happen before StateChanged(light1) is processed,
    // so B's condition already reads light2 as on.
    const LIGHT1 = "light.one";
    const LIGHT2 = "light.two";
    const SWITCH = "switch.after_delay";
    const MARKER = "input_boolean.b_ran";
    const sim = make(
      ir(
        automation("a_inline", stateTo(DOOR, "on"), [
          service("light.turn_on", LIGHT1),
          service("light.turn_on", LIGHT2),
          { kind: "delay", duration: 5_000 },
          service("switch.turn_on", SWITCH),
        ]),
        automation(
          "b_sees_both",
          stateTo(LIGHT1, "on"),
          [service("input_boolean.turn_on", MARKER)],
          [{ kind: "state", entityId: LIGHT2, state: ["on"] }],
        ),
      ),
    );
    quiescent(sim.apply(doorOpen));

    expect(sim.trace.map((s) => s.channel)).toEqual([
      "env",
      "state", // door on
      "automation", // a_inline started
      "state", // light1 on
      "state", // light2 on, before any other event is processed
      "automation", // b_sees_both, reacting to light1
      "state", // marker on
    ]);
    expect(sim.trace[3]?.effect).toEqual({ entityId: LIGHT1, old: "off", new: "on" });
    expect(sim.trace[4]?.effect).toEqual({ entityId: LIGHT2, old: "off", new: "on" });
    expect(sim.trace[5]?.cause?.automationId).toBe("b_sees_both");
    expect(sim.trace[5]?.cause?.runOutcome).toBe("started");
    expect(sim.trace[5]?.cause?.conditions.every((c) => c.passed)).toBe(true);
    // A stopped at its delay: the switch is not written yet, and A waits on one delay timer.
    expect(sim.getState(SWITCH)).toBe("off");
    expect(sim.snapshot().activeRuns.map((r) => r.automationId)).toEqual(["a_inline"]);
    expect(sim.snapshot().pendingTimers).toHaveLength(1);

    // Requirement 8.2: the delay timer resumes the run at now + 5 s.
    quiescent(sim.apply({ kind: "Advance", deltaMs: "to_next_timer" }));
    const switchStep = sim.trace[stateStepIndex(sim, SWITCH)];
    expect(switchStep?.time).toBe(5_000);
    expect(switchStep?.cause?.automationId).toBe("a_inline");
    expect(sim.snapshot().activeRuns).toEqual([]);
  });
});

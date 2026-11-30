import { describe, expect, it } from "vitest";
import {
  createSimulator,
  DEFAULT_CASCADE_BOUND,
  DEFAULT_HORIZON_MS,
  type Action,
  type ApplyResult,
  type Automation,
  type EnvCommand,
  type IR,
  type Layout,
  type QuiescentOutcome,
  type RunawayOutcome,
  type SimEvent,
  type Simulator,
  type SimulatorOptions,
  type Trigger,
} from "@hauntproof/engine";
import { createStubPort } from "./helpers/stubPort";

// Task 10.1: simulator creation (Requirements 1.1, 1.2, 1.4 to 1.9).
// - Requirement 1.2: duplicate automation ids are rejected with the offending id.
// - Requirements 1.4, 1.5: the cascade bound (R-30) and the horizon (R-31) default to
//   1,000 events per instant and 24 simulated hours. Both are Hauntproof limits with no
//   Home Assistant counterpart. Invalid durations (Requirement 1.10) are covered in
//   simulator.validate.test.ts.
// - Requirements 1.6, 1.7: initialStates overrides the domain defaults of assumption R-26
//   (a Hauntproof modelling choice, not HA behaviour), and initialisation emits no step.
// - Requirement 1.8: the numeric_state armed table starts from the initial states (R-09,
//   verified from HA source; no real-HA scenario has been run).
// - Requirement 1.9: R-32 (timers lost on reload or restart) is an HA behaviour that the
//   simulator does not model: there is no reload event.

const SEED = 42;
const LUX = "sensor.living_lux";
const LIGHT = "light.living";

const layout: Layout = {
  areas: [
    {
      id: "living",
      name: "Living room",
      lights: [{ entityId: LIGHT, contributionLux: 350 }],
      luxSensors: [LUX],
      motionSensors: ["binary_sensor.living_motion"],
      doors: ["binary_sensor.front_door"],
    },
  ],
};

function automation(id: string, triggers: Trigger[], actions: Action[], mode: Automation["mode"] = "single"): Automation {
  return { id, mode, triggers, conditions: [], actions };
}

function ir(...automations: Automation[]): IR {
  return { automations, coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] };
}

const service = (name: string, entityId: string): Action => ({ kind: "service", service: name, entityIds: [entityId] });
const stateTo = (entityId: string, to: string, forMs?: number): Trigger => ({
  kind: "state",
  entityIds: [entityId],
  to: [to],
  ...(forMs !== undefined ? { for: forMs } : {}),
});

/** Calls createSimulator, asserting it does not throw (Requirement 1.1). */
function create(input: IR, options: SimulatorOptions): ReturnType<typeof createSimulator> {
  let result: ReturnType<typeof createSimulator> | undefined;
  expect(() => {
    result = createSimulator(input, options);
  }).not.toThrow();
  return result!;
}

function make(input: IR, options: SimulatorOptions = { seed: SEED, layout }): Simulator {
  const created = create(input, options);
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

/** Zero-delay loop on one light: on turns it off, off turns it on, all at one instant. */
const LOOP_LIGHT = "light.loop";
const loopIr = (): IR =>
  ir(
    automation("loop_off_when_on", [stateTo(LOOP_LIGHT, "on")], [service("light.turn_off", LOOP_LIGHT)]),
    automation("loop_on_when_off", [stateTo(LOOP_LIGHT, "off")], [service("light.turn_on", LOOP_LIGHT)]),
  );

describe("createSimulator: result shape (Requirement 1.1)", () => {
  it("returns { ok: true, sim } for a valid IR, including an empty one", () => {
    for (const input of [ir(), loopIr()]) {
      const result = create(input, { seed: SEED });
      expect(result.ok).toBe(true);
      if (result.ok) expect(typeof result.sim.apply).toBe("function");
    }
  });
});

describe("createSimulator: duplicate_automation_id (Requirement 1.2)", () => {
  it("rejects two automations sharing an id and names the offending id", () => {
    const result = create(
      ir(
        automation("hall_light", [stateTo("binary_sensor.hall_motion", "on")], [service("light.turn_on", "light.hall")]),
        automation("porch_light", [stateTo("binary_sensor.porch_motion", "on")], [service("light.turn_on", "light.porch")]),
        automation("hall_light", [stateTo("binary_sensor.hall_motion", "off")], [service("light.turn_off", "light.hall")]),
      ),
      { seed: SEED },
    );
    expect(result).toEqual({ ok: false, error: { code: "duplicate_automation_id", automationId: "hall_light" } });
  });

  it("accepts distinct ids that differ only in case", () => {
    const result = create(
      ir(
        automation("Hall", [stateTo("binary_sensor.hall_motion", "on")], []),
        automation("hall", [stateTo("binary_sensor.hall_motion", "on")], []),
      ),
      { seed: SEED },
    );
    expect(result.ok).toBe(true);
  });
});

describe("createSimulator: default bounds (Requirements 1.4, 1.5; R-30 and R-31 are Hauntproof bounds)", () => {
  it("exports a default cascade bound of 1,000 and a default horizon of 24 h", () => {
    expect(DEFAULT_CASCADE_BOUND).toBe(1_000);
    expect(DEFAULT_HORIZON_MS).toBe(24 * 60 * 60 * 1000);
  });

  it.each<[string, SimulatorOptions["bounds"]]>([
    ["no bounds option", undefined],
    ["bounds with only horizonMs", { horizonMs: 60_000 }],
  ])("R-30: with %s, a zero-delay loop runs away after 1,000 events at one instant", (_label, bounds) => {
    const sim = make(loopIr(), { seed: SEED, ...(bounds !== undefined ? { bounds } : {}) });
    const outcome = runaway(sim.apply({ kind: "ManualToggle", light: LOOP_LIGHT }));
    expect(outcome.time).toBe(0);
    expect(outcome.eventsProcessed).toBe(1_000);
  });

  it("R-30: an explicit cascadeBound replaces the default", () => {
    const sim = make(loopIr(), { seed: SEED, bounds: { cascadeBound: 7 } });
    expect(runaway(sim.apply({ kind: "ManualToggle", light: LOOP_LIGHT })).eventsProcessed).toBe(7);
  });

  it.each<[string, SimulatorOptions["bounds"]]>([
    ["no bounds option", undefined],
    ["bounds with only cascadeBound", { cascadeBound: 50 }],
  ])("R-31: with %s, Advance stops the clock at 24 h", (_label, bounds) => {
    const sim = make(ir(), { seed: SEED, ...(bounds !== undefined ? { bounds } : {}) });
    const outcome = quiescent(sim.apply({ kind: "Advance", deltaMs: 48 * 60 * 60 * 1000 }));
    expect(outcome.horizonReached).toBe(true);
    expect(sim.now).toBe(86_400_000);
  });

  it("R-31: an explicit horizonMs replaces the default", () => {
    const sim = make(ir(), { seed: SEED, bounds: { horizonMs: 5_000 } });
    expect(quiescent(sim.apply({ kind: "Advance", deltaMs: 60_000 })).horizonReached).toBe(true);
    expect(sim.now).toBe(5_000);
  });
});

describe("createSimulator: initial states (Requirements 1.6, 1.7; R-26 is an assumption)", () => {
  const overrides: Record<string, string> = {
    "light.ceiling": "on",
    "switch.fan": "on",
    "input_boolean.guest_mode": "on",
    "binary_sensor.motion": "on",
    "lock.front": "locked",
    "person.alice": "home",
    "sensor.lux": "42",
  };
  const referencing = ir(
    automation(
      "uses_all",
      [
        stateTo("binary_sensor.motion", "on"),
        stateTo("person.alice", "home"),
        { kind: "numeric_state", entityIds: ["sensor.lux"], below: 10 },
      ],
      [
        service("light.turn_on", "light.ceiling"),
        service("light.turn_on", "light.other"),
        service("switch.turn_on", "switch.fan"),
        service("input_boolean.turn_on", "input_boolean.guest_mode"),
        service("lock.lock", "lock.front"),
      ],
    ),
  );

  it("R-26 (assumption): without initialStates every referenced entity starts at its domain default", () => {
    const sim = make(referencing, { seed: SEED });
    expect(sim.snapshot().states).toEqual({
      "binary_sensor.motion": "off",
      "input_boolean.guest_mode": "off",
      "light.ceiling": "off",
      "light.other": "off",
      "lock.front": "unlocked",
      "person.alice": "not_home",
      "sensor.lux": "unknown",
      "switch.fan": "off",
    });
  });

  it("R-26 (assumption): initialStates overrides the default of every domain; other entities keep theirs", () => {
    const sim = make(referencing, { seed: SEED, initialStates: overrides });
    for (const [entityId, value] of Object.entries(overrides)) expect(sim.getState(entityId), entityId).toBe(value);
    expect(sim.getState("light.other")).toBe("off");
  });

  it("initialStates adds entities that neither the IR nor the layout references", () => {
    const sim = make(ir(), { seed: SEED, layout, initialStates: { "switch.extra": "on" } });
    expect(sim.snapshot().states).toEqual({
      "binary_sensor.front_door": "off",
      "binary_sensor.living_motion": "off",
      [LIGHT]: "off",
      [LUX]: "unknown",
      "switch.extra": "on",
    });
  });

  it("initialisation adds no trace step, starts no run or timer, and queues no event", () => {
    // Initial values that would match these triggers as transitions: motion "on" for a
    // `to: on` trigger (with and without for:), and an out-of-range lux that arms R-09.
    const sim = make(
      ir(
        automation("motion_light", [stateTo("binary_sensor.motion", "on")], [service("light.turn_on", "light.ceiling")]),
        automation("motion_for", [stateTo("binary_sensor.motion", "on", 5_000)], [service("switch.turn_on", "switch.fan")]),
        automation("dark", [{ kind: "numeric_state", entityIds: ["sensor.lux"], below: 10 }], [service("light.turn_on", LIGHT)]),
      ),
      { seed: SEED, initialStates: { "binary_sensor.motion": "on", "sensor.lux": "50" } },
    );

    expect(sim.trace).toEqual([]);
    expect(sim.warnings).toEqual([]);
    expect(sim.now).toBe(0);
    expect(sim.snapshot()).toMatchObject({ now: 0, halted: false, activeRuns: [], pendingTimers: [] });

    // No queued event: to_next_timer finds nothing, so only its env step is added.
    const outcome = quiescent(sim.apply({ kind: "Advance", deltaMs: "to_next_timer" }));
    expect(outcome).toMatchObject({ firstStep: 0, endStep: 1, eventsProcessed: 0 });
    expect(sim.now).toBe(0);
    quiescent(sim.apply({ kind: "Advance", deltaMs: 60_000 }));
    expect(sim.trace.map((s) => s.channel)).toEqual(["env", "env"]);
    expect(sim.getState("light.ceiling")).toBe("off");
    expect(sim.getState("switch.fan")).toBe("off");
  });
});

describe("createSimulator: numeric_state armed table from initial states (Requirement 1.8; R-09 verified from HA source)", () => {
  // above: 300, so "match" means a value strictly above 300 (R-10).
  const brightOff = (): IR =>
    ir(automation("bright_off", [{ kind: "numeric_state", entityIds: [LUX], above: 300 }], [service("light.turn_on", LIGHT)]));

  const automationSteps = (sim: Simulator) =>
    sim.trace.filter((s) => s.channel === "automation").map((s) => [s.time, s.cause?.automationId, s.cause?.runOutcome]);

  it("R-09: an in-range initial value is not armed and does not fire", () => {
    // SetAmbient day delivers 600 lx (in range) at t = 0. The stub script then delivers
    // 280 (out of range, arms) at 1 s and 330 (in range) at 2 s.
    const stub = createStubPort({
      layout,
      reports: [
        { at: 1_000, entityId: LUX, value: 280 },
        { at: 2_000, entityId: LUX, value: 330 },
      ],
    });
    const sim = make(brightOff(), { seed: SEED, layout, initialStates: { [LUX]: "400" }, environment: stub.port });

    quiescent(sim.apply({ kind: "SetAmbient", area: "living", level: "day" }));
    expect(sim.getState(LUX)).toBe("600");
    expect(automationSteps(sim)).toEqual([]);
    expect(sim.getState(LIGHT)).toBe("off");

    // The trigger is not dead: after an out-of-range value re-arms it, 330 fires.
    quiescent(sim.apply({ kind: "Advance", deltaMs: 5_000 }));
    expect(automationSteps(sim)).toEqual([[2_000, "bright_off", "started"]]);
    expect(sim.getState(LIGHT)).toBe("on");
  });

  it.each([
    ["unknown", "unknown"],
    ["unavailable", "unavailable"],
    ["out of range", "100"],
  ])("R-09: an %s initial value arms, so the first in-range value fires", (_label, initial) => {
    const stub = createStubPort({ layout });
    const sim = make(brightOff(), { seed: SEED, layout, initialStates: { [LUX]: initial }, environment: stub.port });

    quiescent(sim.apply({ kind: "SetAmbient", area: "living", level: "day" }));

    expect(sim.trace.find((s) => s.channel === "state" && s.effect?.entityId === LUX)?.effect).toEqual({
      entityId: LUX,
      old: initial,
      new: "600",
    });
    expect(automationSteps(sim)).toEqual([[0, "bright_off", "started"]]);
    expect(sim.getState(LIGHT)).toBe("on");
  });

  it("R-09: a non-numeric initial value (error) is not armed, so the first in-range value does not fire", () => {
    const stub = createStubPort({ layout });
    const sim = make(brightOff(), { seed: SEED, layout, initialStates: { [LUX]: "abc" }, environment: stub.port });
    quiescent(sim.apply({ kind: "SetAmbient", area: "living", level: "day" }));
    expect(sim.getState(LUX)).toBe("600");
    expect(automationSteps(sim)).toEqual([]);
  });
});

describe("R-32: no reload event exists (Requirement 1.9; HA loses timers on reload, which is not modelled)", () => {
  it("R-32: no reload event exists in the command or event kinds", () => {
    // Exhaustive records: adding a command or event kind breaks the typecheck here.
    const commandKinds: Record<EnvCommand["kind"], true> = {
      Motion: true,
      Presence: true,
      Door: true,
      SetAmbient: true,
      ManualToggle: true,
      FireOpaque: true,
      Advance: true,
    };
    const eventKinds: Record<SimEvent["kind"], true> = {
      StateChanged: true,
      TimerFired: true,
      SensorReport: true,
      EnvCommand: true,
    };
    for (const kind of [...Object.keys(commandKinds), ...Object.keys(eventKinds)]) {
      expect(kind).not.toMatch(/reload|restart/i);
    }
  });

  it("R-32: a pending wait and a pending delay survive every other command kind and fire on time", () => {
    const sim = make(
      ir(
        automation(
          "porch_delay",
          [stateTo("binary_sensor.front_door", "on")],
          [service("light.turn_on", "light.porch"), { kind: "delay", duration: 60_000 }, service("light.turn_off", "light.porch")],
        ),
        automation("motion_for", [stateTo("binary_sensor.living_motion", "on", 30_000)], [service("switch.turn_on", "switch.fan")]),
        automation("opaque", [{ kind: "opaque", reason: "template trigger" }], [service("input_boolean.turn_on", "input_boolean.flag")]),
      ),
    );

    quiescent(sim.apply({ kind: "Door", entityId: "binary_sensor.front_door", open: true }));
    quiescent(sim.apply({ kind: "Motion", area: "living", on: true }));
    const pending = sim.snapshot().pendingTimers;
    expect(pending).toEqual([
      { id: "t1", at: 60_000, kind: "delay", owner: "porch_delay" },
      { id: "t2", at: 30_000, kind: "wait", owner: "motion_for" },
    ]);

    const others: EnvCommand[] = [
      { kind: "Presence", person: "alice", home: true },
      { kind: "SetAmbient", area: "living", level: "dusk" },
      { kind: "ManualToggle", light: LIGHT },
      { kind: "FireOpaque", automationId: "opaque", triggerIndex: 0 },
      { kind: "Advance", deltaMs: 1_000 },
    ];
    for (const cmd of others) {
      quiescent(sim.apply(cmd));
      expect(sim.snapshot().pendingTimers, cmd.kind).toEqual(pending);
    }

    quiescent(sim.apply({ kind: "Advance", deltaMs: "to_next_timer" }));
    expect(sim.now).toBe(30_000);
    expect(sim.getState("switch.fan")).toBe("on");
    quiescent(sim.apply({ kind: "Advance", deltaMs: "to_next_timer" }));
    expect(sim.now).toBe(60_000);
    expect(sim.getState("light.porch")).toBe("off");
    expect(sim.snapshot().pendingTimers).toEqual([]);
  });
});

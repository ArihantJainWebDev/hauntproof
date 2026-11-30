import { describe, expect, it } from "vitest";
import {
  createSimulator,
  type Action,
  type ApplyResult,
  type Automation,
  type Condition,
  type EnvCommand,
  type IR,
  type Layout,
  type QuiescentOutcome,
  type Simulator,
  type TraceStep,
  type Trigger,
} from "@hauntproof/engine";
// Oracle only: the simulator is driven through `@hauntproof/engine`; this pure helper
// gives the value the keyed choice must have.
import { seededChoice } from "../../src/sim/seededChoice";
import { createStubPort } from "./helpers/stubPort";
import { simSeedMessage } from "./helpers/seed";

// Simulator-level tests for opaque triggers and opaque conditions (Requirements 7.7,
// 7.8, 15.3, 16.1, 16.2, 16.3), with hand-built IRs using the frozen `Opaque` node.
//
// Register status, per design.md. Neither row is an HA fact; both are design decisions
// with no HA counterpart (over-approximation of unsupported constructs):
// - R-23: an opaque trigger fires only through a `FireOpaque` command, so the
//   non-deterministic choice stays in the seeded command stream.
// - R-24: an opaque condition is resolved by a keyed seeded choice
//   (key "<automationId>#<conditionPath>") and recorded in `CausalLink.conditions`.
// Expected traces also rely on assumption A-ORD-2 (a run executes inline up to its
// first `delay`) and assumption R-27 (command to entity mapping), not HA facts.

const SEED = 11;
const MOTION = "binary_sensor.hall_motion";
const DOOR = "binary_sensor.front_door";
const LUX = "sensor.hall_lux";
const LIGHT = "light.hall";
const FLAG = "input_boolean.flag";
const FAN = "switch.fan";
const OPAQUE_CONDITION = "opaque condition (seeded choice)";

const layout: Layout = {
  areas: [
    {
      id: "hall",
      name: "Hall",
      lights: [{ entityId: LIGHT, contributionLux: 350 }],
      luxSensors: [LUX],
      motionSensors: [MOTION],
      doors: [DOOR],
    },
  ],
};

const opaqueTrigger: Trigger = { kind: "opaque", reason: "template trigger" };
const opaqueCondition: Condition = { kind: "opaque", reason: "template condition" };

function ir(...automations: Automation[]): IR {
  return { automations, coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] };
}

function service(name: string, entityId: string): Action {
  return { kind: "service", service: name, entityIds: [entityId] };
}

function automation(id: string, triggers: Trigger[], actions: Action[], conditions: Condition[] = []): Automation {
  return { id, mode: "single", triggers, conditions, actions };
}

function make(input: IR, seed = SEED, withPort = false): Simulator {
  const port = withPort ? createStubPort({ layout }).port : undefined;
  const created = createSimulator(input, { seed, layout, ...(port ? { environment: port } : {}) });
  if (!created.ok) throw new Error(`createSimulator failed (${simSeedMessage(seed)}): ${JSON.stringify(created.error)}`);
  return created.sim;
}

function quiescent(result: ApplyResult, seed = SEED): QuiescentOutcome {
  if (!result.ok || result.outcome.kind !== "quiescent") {
    throw new Error(`expected a quiescent outcome (${simSeedMessage(seed)}), got ${JSON.stringify(result)}`);
  }
  return result.outcome;
}

/** Applies a command and returns the steps it added. */
function step(sim: Simulator, cmd: EnvCommand, seed = SEED): TraceStep[] {
  const o = quiescent(sim.apply(cmd), seed);
  return sim.trace.slice(o.firstStep, o.endStep);
}

function automationSteps(steps: readonly TraceStep[], automationId: string): TraceStep[] {
  return steps.filter((s) => s.channel === "automation" && s.cause?.automationId === automationId);
}

const fire = (automationId: string, triggerIndex = 0): EnvCommand => ({ kind: "FireOpaque", automationId, triggerIndex });

/** Every non-FireOpaque command kind, against the layout above. */
const nonFireCommands: EnvCommand[] = [
  { kind: "Motion", area: "hall", on: true },
  { kind: "Door", entityId: DOOR, open: true },
  { kind: "ManualToggle", light: LIGHT },
  { kind: "Presence", person: "alex", home: true },
  { kind: "SetAmbient", area: "hall", level: "day" },
  { kind: "Advance", deltaMs: 5_000 },
  { kind: "Motion", area: "hall", on: false },
  { kind: "Door", entityId: DOOR, open: false },
  { kind: "SetAmbient", area: "hall", level: "dark" },
  { kind: "Advance", deltaMs: "to_next_timer" },
  { kind: "ManualToggle", light: LIGHT },
  { kind: "Advance", deltaMs: 60_000 },
];

describe("R-23 (design decision): opaque triggers (Requirements 15.3, 16.1, 16.2, 16.3)", () => {
  it("R-23: an opaque trigger fires only through FireOpaque", () => {
    const sim = make(ir(automation("opaque_flag", [opaqueTrigger], [service("input_boolean.turn_on", FLAG)])), SEED, true);

    for (const cmd of nonFireCommands) {
      const added = step(sim, cmd);
      expect(automationSteps(added, "opaque_flag"), `${simSeedMessage(SEED)}: ${JSON.stringify(cmd)}`).toEqual([]);
    }
    // The commands above did change entities, so the lack of a firing is not for want of events.
    expect(sim.trace.some((s) => s.channel === "state")).toBe(true);
    expect(sim.trace.some((s) => s.channel === "sensor" && s.event.kind === "SensorReport" && s.event.entityId === LUX)).toBe(true);
    expect(sim.getState(FLAG)).toBe("off");

    const added = step(sim, fire("opaque_flag"));
    const fired = automationSteps(added, "opaque_flag");
    expect(fired).toHaveLength(1);
    expect(fired[0]?.cause).toMatchObject({ automationId: "opaque_flag", triggerIndex: 0, runOutcome: "started", conditions: [] });
    expect(sim.getState(FLAG)).toBe("on");
  });

  it("R-23: an opaque trigger is never matched by state or numeric_state changes", () => {
    // One automation with an opaque trigger next to a state and a numeric_state trigger.
    // The state and numeric changes fire the other two triggers, never the opaque one.
    const mixed = automation(
      "mixed",
      [
        opaqueTrigger,
        { kind: "state", entityIds: [MOTION], to: ["on"] },
        { kind: "numeric_state", entityIds: [LUX], above: 300 },
      ],
      [service("switch.toggle", FAN)],
    );
    const sim = make(ir(mixed), SEED, true);

    for (const cmd of nonFireCommands) step(sim, cmd);

    const fired = automationSteps(sim.trace, "mixed");
    const indexes = fired.map((s) => s.cause!.triggerIndex);
    expect(indexes, simSeedMessage(SEED)).toContain(1); // motion on
    expect(indexes, simSeedMessage(SEED)).toContain(2); // lux 600 from SetAmbient day, through the stub port
    expect(indexes, simSeedMessage(SEED)).not.toContain(0);
    for (const s of fired) expect(s.event.kind).not.toBe("EnvCommand");

    const viaFire = automationSteps(step(sim, fire("mixed", 0)), "mixed");
    expect(viaFire.map((s) => s.cause!.triggerIndex)).toEqual([0]);
  });

  it("R-23: the automation step's event is the EnvCommand and causedByStep points to the env step", () => {
    const sim = make(ir(automation("opaque_flag", [opaqueTrigger], [service("input_boolean.turn_on", FLAG)])));
    step(sim, { kind: "Motion", area: "hall", on: true });
    step(sim, { kind: "Advance", deltaMs: 4_000 });

    const cmd = fire("opaque_flag");
    const added = step(sim, cmd);
    expect(added.map((s) => s.channel)).toEqual(["env", "automation", "state"]);
    const [env, auto, write] = added as [TraceStep, TraceStep, TraceStep];

    expect(env.event).toEqual({ kind: "EnvCommand", command: cmd });
    expect(auto.event).toEqual({ kind: "EnvCommand", command: cmd });
    expect(auto.time).toBe(4_000);
    expect(auto.cause?.causedByStep).toBe(env.index);
    expect(auto.cause?.triggerDescription).toContain("template trigger");

    // The run's write is linked to the automation step, not to the env step.
    expect(write.effect).toEqual({ entityId: FLAG, old: "off", new: "on" });
    expect(write.cause?.causedByStep).toBe(auto.index);
    expect(write.cause?.automationId).toBe("opaque_flag");
  });
});

describe("R-24 (design decision): opaque conditions (Requirements 7.7, 7.8)", () => {
  it("R-24: an opaque condition result appears in conditions[] as opaque condition (seeded choice)", () => {
    const id = "opaque_cond";
    const key = `${id}#0`;
    const seen = new Set<boolean>();

    for (let seed = 0; seed < 32; seed += 1) {
      const sim = make(ir(automation(id, [opaqueTrigger], [service("input_boolean.turn_on", FLAG)], [opaqueCondition])), seed);
      const msg = simSeedMessage(seed);

      // Two firings draw occurrences 0 and 1 of the same key.
      for (let occurrence = 0; occurrence < 2; occurrence += 1) {
        const before = sim.getState(FLAG);
        const fired = automationSteps(step(sim, fire(id), seed), id);
        const want = seededChoice(seed, key, occurrence);
        seen.add(want);

        expect(fired, msg).toHaveLength(1);
        expect(fired[0]?.cause?.conditions, `${msg}, occurrence ${occurrence}`).toEqual([
          { description: OPAQUE_CONDITION, passed: want },
        ]);
        expect(fired[0]?.cause?.runOutcome, `${msg}, occurrence ${occurrence}`).toBe(
          want ? "started" : "skipped_conditions_failed",
        );
        expect(sim.getState(FLAG), `${msg}, occurrence ${occurrence}`).toBe(want ? "on" : before);
      }
    }
    // Both branches are exercised over these seeds.
    expect([...seen].sort()).toEqual([false, true]);
  });

  it("R-24: a nested opaque condition is keyed by its condition path and recorded after the leaves before it", () => {
    const id = "door_gate";
    const conditions: Condition[] = [
      { kind: "state", entityId: DOOR, state: ["on"] },
      { kind: "and", conditions: [opaqueCondition] },
    ];
    for (let seed = 0; seed < 16; seed += 1) {
      const sim = make(ir(automation(id, [opaqueTrigger], [service("input_boolean.turn_on", FLAG)], conditions)), seed);
      step(sim, { kind: "Door", entityId: DOOR, open: true }, seed);
      const fired = automationSteps(step(sim, fire(id), seed), id);
      const results = fired[0]?.cause?.conditions ?? [];
      const want = seededChoice(seed, `${id}#1.0`, 0);

      expect(results, simSeedMessage(seed)).toHaveLength(2);
      expect(results[0]?.passed, simSeedMessage(seed)).toBe(true);
      expect(results[1], simSeedMessage(seed)).toEqual({ description: OPAQUE_CONDITION, passed: want });
    }
  });

  it("R-24: an opaque condition after a failing leaf is not evaluated and not recorded", () => {
    const id = "door_gate";
    const conditions: Condition[] = [{ kind: "state", entityId: DOOR, state: ["on"] }, opaqueCondition];
    const sim = make(ir(automation(id, [opaqueTrigger], [service("input_boolean.turn_on", FLAG)], conditions)));
    // The door stays off (R-26 default), so the state leaf fails first (R-38).
    const fired = automationSteps(step(sim, fire(id)), id);
    expect(fired[0]?.cause?.conditions).toHaveLength(1);
    expect(fired[0]?.cause?.conditions[0]?.passed).toBe(false);
    expect(fired[0]?.cause?.runOutcome).toBe("skipped_conditions_failed");
  });
});

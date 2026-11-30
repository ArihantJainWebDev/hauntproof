import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  createSimulator,
  type ApplyResult,
  type Automation,
  type AutomationMode,
  type CausalLink,
  type Condition,
  type EnvCommand,
  type IR,
  type Layout,
  type Simulator,
  type TraceStep,
} from "@hauntproof/engine";
import { fcConfig } from "../helpers/fc";
import { simSeedArb, simSeedMessage } from "./helpers/seed";
import { createStubPort, type ScriptedReport } from "./helpers/stubPort";

// Task 12.5, Property 13: conditions once (Requirement 7.1).
// Source: .kiro/specs/temporal-simulator/design.md, "Property 13: conditions once" and
// "Trace mapping"; register row R-12 (Verified, HA docs): conditions are evaluated once
// when the trigger matches and never again during the run.
//
// Shape: motion on fires `cond_light` (light on, delay D, light off). During the delay
// the condition entity changes so that the condition would now fail:
// - state kind: `binary_sensor.front_door` must be "off"; a Door command opens it.
// - numeric_state kind: `sensor.hall_lux` must be below 50; a stub-port sensor report
//   writes 400. The stub schedules its script on its first hook call (the Motion
//   command at t = 0), and every change time is >= 1 ms, so no report is processed
//   before the fire.
// The run's automation step is the only step carrying a condition record for the run;
// its state writes carry a copy of the run's link (same conditions content) with
// `causedByStep` set to the automation step (design "Trace mapping").
// Timing also relies on A-ORD-2 (assumption: a run executes inline up to its first
// `delay`), so the light-on write happens at t = 0 and the light-off write at t = D.

const AUTOMATION_ID = "cond_light";
const MOTION = "binary_sensor.hall_motion";
const LIGHT = "light.hall";
const LUX = "sensor.hall_lux";
const DOOR = "binary_sensor.front_door";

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

type ConditionKind = "state" | "numeric_state";

const CONDITION: Record<ConditionKind, Condition> = {
  state: { kind: "state", entityId: DOOR, state: ["off"] },
  numeric_state: { kind: "numeric_state", entityId: LUX, below: 50 },
};

const CONDITION_ENTITY: Record<ConditionKind, string> = { state: DOOR, numeric_state: LUX };

/** New value of the condition entity at the i-th change: odd changes make the condition false. */
function changedValue(kind: ConditionKind, i: number): string {
  const fails = i % 2 === 0;
  if (kind === "state") return fails ? "on" : "off";
  return fails ? "400" : "10";
}

function makeIr(kind: ConditionKind, delayMs: number, mode: AutomationMode): IR {
  const automation: Automation = {
    id: AUTOMATION_ID,
    mode,
    triggers: [{ kind: "state", entityIds: [MOTION], to: ["on"] }],
    conditions: [CONDITION[kind]],
    actions: [
      { kind: "service", service: "light.turn_on", entityIds: [LIGHT] },
      { kind: "delay", duration: delayMs },
      { kind: "service", service: "light.turn_off", entityIds: [LIGHT] },
    ],
  };
  return { automations: [automation], coverage: { supported: 4, total: 4, unsupported: [] }, diagnostics: [] };
}

interface Scenario {
  kind: ConditionKind;
  mode: AutomationMode;
  delayMs: number;
  /** Strictly increasing times in [1, delayMs - 1]. Empty for the control run. */
  changeTimes: number[];
  seed: number;
}

function okApply(sim: Simulator, cmd: EnvCommand, seed: number): ApplyResult {
  const res = sim.apply(cmd);
  expect(res.ok ? res.outcome.kind : JSON.stringify(res.error), simSeedMessage(seed, `apply ${JSON.stringify(cmd)}`)).toBe(
    "quiescent",
  );
  return res;
}

function advanceTo(sim: Simulator, time: number, seed: number): void {
  if (time > sim.now) okApply(sim, { kind: "Advance", deltaMs: time - sim.now }, seed);
  expect(sim.now, simSeedMessage(seed, `advance to ${time}`)).toBe(time);
}

interface Played {
  sim: Simulator;
  /** Deep copy of the run's automation step taken right after the fire. */
  firedCopy: TraceStep;
}

/** Runs the scenario: fire at t = 0, change the condition entity at each change time, end after the delay. */
function play(s: Scenario): Played | undefined {
  const reports: ScriptedReport[] =
    s.kind === "numeric_state" ? s.changeTimes.map((at, i) => ({ at, entityId: LUX, value: Number(changedValue(s.kind, i)) })) : [];
  const stub = createStubPort({ layout, reports });
  const made = createSimulator(makeIr(s.kind, s.delayMs, s.mode), {
    seed: s.seed,
    layout,
    initialStates: { [LUX]: "10", [DOOR]: "off" },
    environment: stub.port,
  });
  expect(made.ok ? "ok" : JSON.stringify(made.error), simSeedMessage(s.seed, "createSimulator")).toBe("ok");
  if (!made.ok) return undefined;
  const sim = made.sim;

  okApply(sim, { kind: "Motion", area: "hall", on: true }, s.seed);
  const fired = sim.trace.filter((t) => t.channel === "automation");
  expect(
    fired.map((t) => t.cause?.runOutcome),
    simSeedMessage(s.seed, "the Motion command fires the automation once"),
  ).toEqual(["started"]);
  const firedCopy = JSON.parse(JSON.stringify(fired[0])) as TraceStep;

  s.changeTimes.forEach((at, i) => {
    advanceTo(sim, at, s.seed);
    if (s.kind === "state") okApply(sim, { kind: "Door", entityId: DOOR, open: changedValue(s.kind, i) === "on" }, s.seed);
    expect(sim.getState(CONDITION_ENTITY[s.kind]), simSeedMessage(s.seed, `condition entity after change ${i} at ${at}`)).toBe(
      changedValue(s.kind, i),
    );
  });
  advanceTo(sim, s.delayMs + 1_000, s.seed);
  return { sim, firedCopy };
}

/** Steps that belong to the run: its automation step and the state writes it caused. */
function runSteps(trace: readonly TraceStep[]): Array<TraceStep & { cause: CausalLink }> {
  return trace.filter(
    (t): t is TraceStep & { cause: CausalLink } =>
      (t.channel === "automation" || t.channel === "state") && t.cause?.automationId === AUTOMATION_ID,
  );
}

/** Run steps without trace indexes, which shift when the condition change adds steps. */
function project(steps: ReadonlyArray<TraceStep & { cause: CausalLink }>) {
  return steps.map(({ time, channel, effect, cause }) => {
    const { causedByStep: _ignored, ...link } = cause;
    return { time, channel, effect, cause: link };
  });
}

/** Checks Property 13 on one scenario and returns the simulator for extra checks. */
function checkConditionsOnce(s: Scenario): Simulator | undefined {
  const played = play(s);
  if (played === undefined) return undefined;
  const { sim, firedCopy } = played;
  const where = (what: string) => simSeedMessage(s.seed, `${what} (${JSON.stringify({ ...s, seed: undefined })})`);

  // Exactly one condition record for the run: one automation step for the automation.
  const automationSteps = sim.trace.filter((t) => t.channel === "automation" && t.cause?.automationId === AUTOMATION_ID);
  expect(automationSteps.length, where("automation steps for the run")).toBe(1);
  const fired = automationSteps[0]!;

  // The recorded conditions are the trigger-time evaluation, and unchanged since the fire.
  expect(fired, where("automation step unchanged since the fire")).toEqual(firedCopy);
  const conditions = fired.cause!.conditions;
  expect(conditions.map((c) => c.passed), where("trigger-time condition results")).toEqual([true]);
  expect(conditions[0]!.description, where("condition description names the entity")).toContain(CONDITION_ENTITY[s.kind]);

  // Later steps of the run carry a copy of the run's link, pointing at the automation step.
  const writes = runSteps(sim.trace).filter((t) => t.channel === "state");
  expect(
    writes.map((t) => [t.time, t.effect]),
    where("run writes: light on at the fire, light off when the delay ends"),
  ).toEqual([
    [0, { entityId: LIGHT, old: "off", new: "on" }],
    [s.delayMs, { entityId: LIGHT, old: "on", new: "off" }],
  ]);
  for (const w of writes) {
    expect(w.cause, where(`cause of run write at step ${w.index}`)).toEqual({ ...fired.cause, causedByStep: fired.index });
  }

  // The run's trace is the same as in a control run without the condition change.
  const control = play({ ...s, changeTimes: [] });
  if (control !== undefined) {
    expect(project(runSteps(sim.trace)), where("run steps equal the control run without the change")).toEqual(
      project(runSteps(control.sim.trace)),
    );
  }
  return sim;
}

describe("Property 13: conditions once (R-12)", () => {
  for (const kind of ["state", "numeric_state"] as const) {
    it(`R-12: a ${kind} condition entity changed during the delay leaves the run's conditions[] and trace unchanged`, () => {
      const seed = 42;
      const sim = checkConditionsOnce({ kind, mode: "single", delayMs: 10_000, changeTimes: [4_000], seed });
      if (sim === undefined) return;

      // Non-vacuity: the change really makes the condition fail. A new fire after the
      // run ended records a fresh, failing evaluation and is skipped.
      okApply(sim, { kind: "Motion", area: "hall", on: false }, seed);
      okApply(sim, { kind: "Motion", area: "hall", on: true }, seed);
      const automationSteps = sim.trace.filter((t) => t.channel === "automation");
      expect(automationSteps.map((t) => t.cause?.runOutcome)).toEqual(["started", "skipped_conditions_failed"]);
      expect(automationSteps[1]!.cause!.conditions.map((c) => c.passed)).toEqual([false]);
      expect(sim.getState(LIGHT)).toBe("off");
    });
  }

  /** **Validates: Requirements 7.1** */
  it("R-12: over delay length, change times and condition kind, the run's single condition record is unchanged by changes during its delay", () => {
    const scenarioArb: fc.Arbitrary<Scenario> = fc
      .record({
        kind: fc.constantFrom<ConditionKind>("state", "numeric_state"),
        mode: fc.constantFrom<AutomationMode>("single", "restart"),
        delayMs: fc.integer({ min: 2, max: 600_000 }),
        seed: simSeedArb,
      })
      .chain((base) =>
        fc
          .uniqueArray(fc.integer({ min: 1, max: base.delayMs - 1 }), { minLength: 1, maxLength: 3 })
          .map((times) => ({ ...base, changeTimes: [...times].sort((a, b) => a - b) })),
      );

    fc.assert(
      fc.property(scenarioArb, (s) => {
        checkConditionsOnce(s);
      }),
      fcConfig,
    );
  });
});

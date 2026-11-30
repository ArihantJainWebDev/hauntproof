import { describe, expect, it } from "vitest";
import {
  createSimulator,
  type Action,
  type Automation,
  type Condition,
  type EnvCommand,
  type IR,
  type Layout,
  type Simulator,
  type SimulatorOptions,
  type TraceStep,
  type Trigger,
} from "@hauntproof/engine";
import { simSeedMessage } from "./helpers/seed";
import { createStubPort, type ScriptedReport } from "./helpers/stubPort";

// Task 12.1: `for:` waits at the simulator level (Requirements 3.7, 5.2, 5.4 to 5.8,
// 7.2, 11.6). Every import of the simulator goes through `@hauntproof/engine`.
//
// R-04, R-05, R-07, R-13 and R-34 are design register rows read from HA source; these
// tests check the simulator against the design, not against real Home Assistant.
// R-36 (step order inside one StateChanged) and R-37 (a `for:` expiry before a
// same-instant cancelling change) are Hauntproof assumptions, not HA facts. A-ORD (b)
// (FIFO at one instant) is an assumption too.
//
// The R-34 cases drive a sensor through the stub port. The stub writes `String(value)`
// for each sensor report, so the states are numeric strings standing for named states:
// "1" = on, "2" = off, "3" = unavailable (or dim, in the overlapping-waits case).
// The stub schedules its scripted reports on its first hook call, so each of those
// tests first applies a `Presence` command at t0 that touches no trigger entity.

const SEED = 42;
const SENSOR = "sensor.hall_state";
const DOOR = "binary_sensor.front_door";
const BACK_DOOR = "binary_sensor.back_door";
const MOTION = "binary_sensor.hall_motion";
const LIGHT = "light.hall";

const ON = "1";
const OFF = "2";
const UNAVAILABLE = "3";
const DIM = "3";

const layout: Layout = {
  areas: [
    {
      id: "hall",
      name: "Hall",
      lights: [{ entityId: LIGHT, contributionLux: 350 }],
      luxSensors: [],
      motionSensors: [MOTION],
      doors: [DOOR, BACK_DOOR],
    },
  ],
};

function automation(id: string, trigger: Trigger, conditions: Condition[] = []): Automation {
  const actions: Action[] = [{ kind: "service", service: "light.turn_on", entityIds: [LIGHT] }];
  return { id, mode: "single", triggers: [trigger], conditions, actions };
}

function ir(...automations: Automation[]): IR {
  return { automations, coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] };
}

function build(input: IR, options: Omit<SimulatorOptions, "seed" | "layout"> = {}): Simulator {
  const made = createSimulator(input, { seed: SEED, layout, ...options });
  expect(made.ok ? "ok" : made.error.code, simSeedMessage(SEED)).toBe("ok");
  if (!made.ok) throw new Error("unreachable: asserted above");
  return made.sim;
}

function applyAll(sim: Simulator, commands: readonly EnvCommand[]): void {
  for (const cmd of commands) {
    const res = sim.apply(cmd);
    expect(res.ok ? res.outcome.kind : res.error.code, simSeedMessage(SEED, JSON.stringify(cmd))).toBe("quiescent");
  }
}

/** `[time, runOutcome]` for every automation step. */
function fires(sim: Simulator): Array<[number, string | undefined]> {
  return sim.trace.filter((s) => s.channel === "automation").map((s) => [s.time, s.cause?.runOutcome]);
}

function waits(sim: Simulator): Array<{ at: number; owner: string }> {
  return sim
    .snapshot()
    .pendingTimers.filter((t) => t.kind === "wait")
    .map((t) => ({ at: t.at, owner: t.owner }));
}

/** A simulator whose sensor follows `reports` through the stub port. */
function withReports(input: IR, initial: string, reports: readonly Omit<ScriptedReport, "entityId">[]): Simulator {
  const stub = createStubPort({ layout, reports: reports.map((r) => ({ ...r, entityId: SENSOR })) });
  const sim = build(input, { initialStates: { [SENSOR]: initial }, environment: stub.port });
  applyAll(sim, [{ kind: "Presence", person: "alice", home: true }]);
  return sim;
}

function sensorStates(trace: readonly TraceStep[]): Array<[number, string]> {
  return trace.filter((s) => s.channel === "state" && s.effect?.entityId === SENSOR).map((s) => [s.time, s.effect!.new]);
}

describe("R-34: state + for with only from set, end to end through the stub port", () => {
  const fromOnly = (from: string[]): IR =>
    ir(automation("from_only", { kind: "state", entityIds: [SENSOR], from, for: 5_000 }));

  it("R-34: from-only wait survives on → off → unavailable and fires at start + for", () => {
    // on → off at t1 starts the wait (holds while not "on"); off → unavailable at t3
    // does not match `from` and does not cancel it.
    const sim = withReports(fromOnly([ON]), ON, [
      { at: 1_000, value: Number(OFF) },
      { at: 3_000, value: Number(UNAVAILABLE) },
    ]);
    applyAll(sim, [{ kind: "Advance", deltaMs: 3_500 }]);
    expect(sensorStates(sim.trace)).toEqual([
      [1_000, OFF],
      [3_000, UNAVAILABLE],
    ]);
    expect(waits(sim)).toEqual([{ at: 6_000, owner: "from_only" }]);

    applyAll(sim, [{ kind: "Advance", deltaMs: 10_000 }]);
    expect(fires(sim), simSeedMessage(SEED)).toEqual([[6_000, "started"]]);
    expect(waits(sim)).toEqual([]);
  });

  it("R-34: from-only wait is cancelled when the entity returns to the state it left", () => {
    // on → off at t1 starts W1 (due t6); off → on at t3 cancels it. on → off at t5
    // starts a fresh W2 of the full duration (due t10), which fires.
    const sim = withReports(fromOnly([ON]), ON, [
      { at: 1_000, value: Number(OFF) },
      { at: 3_000, value: Number(ON) },
      { at: 5_000, value: Number(OFF) },
    ]);
    applyAll(sim, [{ kind: "Advance", deltaMs: 4_000 }]);
    expect(waits(sim)).toEqual([]);

    applyAll(sim, [{ kind: "Advance", deltaMs: 20_000 }]);
    expect(fires(sim), simSeedMessage(SEED)).toEqual([[10_000, "started"]]);
    expect(sim.trace.some((s) => s.time === 6_000)).toBe(false);
  });

  it("R-34: overlapping waits for from [on, dim] both fire", () => {
    // on → off at t0 starts W1 (holds while not "on", due t5); off → dim at t1 keeps
    // W1 and does not match; dim → off at t2 starts W2 (holds while not "dim", due t7)
    // and W1 still holds.
    const sim = withReports(fromOnly([ON, DIM]), ON, [
      { at: 0, value: Number(OFF) },
      { at: 1_000, value: Number(DIM) },
      { at: 2_000, value: Number(OFF) },
    ]);
    applyAll(sim, [{ kind: "Advance", deltaMs: 2_500 }]);
    expect(waits(sim)).toEqual([
      { at: 5_000, owner: "from_only" },
      { at: 7_000, owner: "from_only" },
    ]);

    applyAll(sim, [{ kind: "Advance", deltaMs: 10_000 }]);
    expect(fires(sim), simSeedMessage(SEED)).toEqual([
      [5_000, "started"],
      [7_000, "started"],
    ]);
  });
});

describe("waits with to set, multiple entities, step order and conditions", () => {
  const doorFor = (entityIds: string[], conditions: Condition[] = []): IR =>
    ir(automation("door_held", { kind: "state", entityIds, to: ["on"], for: 5_000 }, conditions));

  it("R-05: leaving and returning restarts the for timer", () => {
    const sim = build(doorFor([DOOR]));
    applyAll(sim, [
      { kind: "Door", entityId: DOOR, open: true },
      { kind: "Advance", deltaMs: 3_000 },
    ]);
    expect(waits(sim)).toEqual([{ at: 5_000, owner: "door_held" }]);

    applyAll(sim, [
      { kind: "Door", entityId: DOOR, open: false },
      { kind: "Advance", deltaMs: 1_000 },
    ]);
    expect(waits(sim)).toEqual([]);

    applyAll(sim, [{ kind: "Door", entityId: DOOR, open: true }]);
    expect(waits(sim)).toEqual([{ at: 9_000, owner: "door_held" }]);

    applyAll(sim, [{ kind: "Advance", deltaMs: 10_000 }]);
    expect(fires(sim), simSeedMessage(SEED)).toEqual([[9_000, "started"]]);
  });

  it("R-07: a change of one entity leaves waits on another entity alone", () => {
    const sim = build(doorFor([DOOR, BACK_DOOR]));
    applyAll(sim, [
      { kind: "Door", entityId: DOOR, open: true },
      { kind: "Advance", deltaMs: 2_000 },
      { kind: "Door", entityId: BACK_DOOR, open: true },
    ]);
    expect(waits(sim)).toEqual([
      { at: 5_000, owner: "door_held" },
      { at: 7_000, owner: "door_held" },
    ]);

    // Closing the back door cancels only the back door's wait.
    applyAll(sim, [
      { kind: "Advance", deltaMs: 1_000 },
      { kind: "Door", entityId: BACK_DOOR, open: false },
    ]);
    expect(waits(sim)).toEqual([{ at: 5_000, owner: "door_held" }]);

    applyAll(sim, [{ kind: "Advance", deltaMs: 10_000 }]);
    expect(fires(sim), simSeedMessage(SEED)).toEqual([[5_000, "started"]]);
  });

  it("R-36: a new wait is not checked against the event that started it", () => {
    // R-04 restart case: `to: [on, dim]` without `from`. on at t0 starts W1 (holds
    // while "on"). on → dim at t2: step (2) cancels W1, whose hold fails; step (3)
    // starts W2 (holds while "dim"), and W2 is not cancelled by the same event.
    const sim = withReports(ir(automation("to_two", { kind: "state", entityIds: [SENSOR], to: [ON, DIM], for: 5_000 })), OFF, [
      { at: 0, value: Number(ON) },
      { at: 2_000, value: Number(DIM) },
    ]);
    expect(waits(sim)).toEqual([{ at: 5_000, owner: "to_two" }]);

    applyAll(sim, [{ kind: "Advance", deltaMs: 2_500 }]);
    expect(waits(sim)).toEqual([{ at: 7_000, owner: "to_two" }]);

    applyAll(sim, [{ kind: "Advance", deltaMs: 10_000 }]);
    expect(fires(sim), simSeedMessage(SEED)).toEqual([[7_000, "started"]]);
  });

  it("R-37: a for expiry and a cancelling change at the same instant: the trigger fires", () => {
    // The t5 report is scheduled at t0, before the wait starts, so it is dequeued first
    // at t5 and commits "off". The StateChanged for that write is queued after the wait
    // timer (A-ORD (b)), so the timer fires before the change could cancel the wait.
    const sim = withReports(ir(automation("held_on", { kind: "state", entityIds: [SENSOR], to: [ON], for: 5_000 })), OFF, [
      { at: 0, value: Number(ON) },
      { at: 5_000, value: Number(OFF) },
    ]);
    applyAll(sim, [{ kind: "Advance", deltaMs: 10_000 }]);

    const atExpiry = sim.trace
      .filter((s) => s.time === 5_000)
      .map((s) => (s.channel === "state" ? `state ${s.effect!.entityId}=${s.effect!.new}` : s.channel));
    expect(atExpiry, simSeedMessage(SEED)).toEqual(["sensor", `state ${SENSOR}=${OFF}`, "timer", "automation", `state ${LIGHT}=on`]);
    expect(fires(sim)).toEqual([[5_000, "started"]]);
    expect(waits(sim)).toEqual([]);
  });

  it("R-13: conditions of a for trigger are evaluated at expiry", () => {
    const motionOn: Condition[] = [{ kind: "state", entityId: MOTION, state: ["on"] }];

    // Motion is off when the wait starts at t0 and on at expiry (t5): the run starts.
    const onAtExpiry = build(doorFor([DOOR], motionOn));
    applyAll(onAtExpiry, [
      { kind: "Door", entityId: DOOR, open: true },
      { kind: "Advance", deltaMs: 2_000 },
      { kind: "Motion", area: "hall", on: true },
      { kind: "Advance", deltaMs: 10_000 },
    ]);
    const started = onAtExpiry.trace.filter((s) => s.channel === "automation");
    expect(started.map((s) => [s.time, s.cause?.runOutcome]), simSeedMessage(SEED)).toEqual([[5_000, "started"]]);
    expect(started[0]!.cause!.conditions.map((c) => c.passed)).toEqual([true]);
    expect(onAtExpiry.getState(LIGHT)).toBe("on");

    // Motion is on when the wait starts at t0 and off at expiry (t5): conditions fail.
    const offAtExpiry = build(doorFor([DOOR], motionOn), { initialStates: { [MOTION]: "on" } });
    applyAll(offAtExpiry, [
      { kind: "Door", entityId: DOOR, open: true },
      { kind: "Advance", deltaMs: 2_000 },
      { kind: "Motion", area: "hall", on: false },
      { kind: "Advance", deltaMs: 10_000 },
    ]);
    const skipped = offAtExpiry.trace.filter((s) => s.channel === "automation");
    expect(skipped.map((s) => [s.time, s.cause?.runOutcome]), simSeedMessage(SEED)).toEqual([
      [5_000, "skipped_conditions_failed"],
    ]);
    expect(skipped[0]!.cause!.conditions.map((c) => c.passed)).toEqual([false]);
    expect(offAtExpiry.getState(LIGHT)).toBe("off");
  });
});

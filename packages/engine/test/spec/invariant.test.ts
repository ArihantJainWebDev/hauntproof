import { describe, expect, it } from "vitest";
import { createInvariantEvaluator, type InvariantMonitor } from "../../src/spec/monitors/invariant";
import type { Evaluator } from "../../src/spec/monitors/evaluator";
import { applyEffect } from "../../src/spec/timeline";
import type { CausalLink, TraceStep } from "../../src/types";

const MOTION = "binary_sensor.hall_motion";
const LIGHT = "light.hall";

const cause: CausalLink = {
  automationId: "auto_hall",
  triggerIndex: 0,
  triggerDescription: "state of binary_sensor.hall_motion to on",
  conditions: [],
  runOutcome: "started",
};

/** WHILE motion IS on THE HOUSE SHALL NOT light IS off FOR LONGER THAN `toleranceMs`. */
function monitor(toleranceMs: number): InvariantMonitor {
  return {
    kind: "Invariant",
    guard: [{ kind: "is", entityId: MOTION, state: "on", negated: false }],
    forbidden: { entityId: LIGHT, state: "off" },
    toleranceMs,
    sentence: `WHILE ${MOTION} IS on THE HOUSE SHALL NOT ${LIGHT} IS off FOR LONGER THAN ${toleranceMs / 1000} s`,
  };
}

/** A step that sets `entityId` to `next`; light steps come from the automation (with `cause`), motion from the sensor. */
function set(index: number, time: number, entityId: string, old: string | null, next: string): TraceStep {
  const step: TraceStep = {
    index,
    time,
    channel: entityId === LIGHT ? "state" : "sensor",
    event: { kind: "StateChanged", entityId, old, new: next },
    effect: { entityId, old, new: next },
  };
  if (entityId === LIGHT) step.cause = cause;
  return step;
}

/** A `ManualToggle` of the light: a write with no `cause`. */
function manual(index: number, time: number, old: string | null, next: string): TraceStep {
  return {
    index,
    time,
    channel: "env",
    event: { kind: "EnvCommand", command: { kind: "ManualToggle", light: LIGHT } },
    effect: { entityId: LIGHT, old, new: next },
  };
}

/** A step with no effect (a timer firing that changes nothing). */
function tick(index: number, time: number): TraceStep {
  return { index, time, channel: "timer", event: { kind: "TimerFired", id: "t" } };
}

/**
 * Feeds steps in order with post-effect states, observing each step's time,
 * and returns the final state record so later calls can continue from it.
 */
function drive(
  ev: Evaluator,
  initial: Record<string, string>,
  steps: TraceStep[],
): Record<string, string> {
  let states = initial;
  for (const step of steps) {
    states = applyEffect(states, step);
    ev.onStep(step, states);
    ev.onObservation(step.time);
  }
  return states;
}

const BAD = { [MOTION]: "on", [LIGHT]: "off" };
const GOOD = { [MOTION]: "on", [LIGHT]: "on" };
const IDLE = { [MOTION]: "off", [LIGHT]: "off" };
const LIT = { [MOTION]: "off", [LIGHT]: "on" };

describe("createInvariantEvaluator (Req 14)", () => {
  it("is bad only when the guard holds and the forbidden state is present (Req 14.1)", () => {
    for (const initial of [GOOD, IDLE, LIT]) {
      const ev = createInvariantEvaluator(monitor(5000), initial);
      ev.onObservation(1_000_000);
      expect(ev.violation()).toBeUndefined();
    }
  });

  it("never counts a bad interval from the Initial_States, however late the Observation_Time (Req 14.2, 14.10)", () => {
    const ev = createInvariantEvaluator(monitor(5000), BAD);
    ev.onObservation(5001);
    expect(ev.violation()).toBeUndefined();
    ev.onObservation(1_000_000);
    expect(ev.violation()).toBeUndefined();
  });

  it("never counts the Initial_States interval when the first step lies after its old Deadline (Req 14.2, 14.10)", () => {
    // Under the earlier rule this reported stepIndex −1. A counted interval needs an
    // Entry_Step at or before its start, so stepIndex −1 cannot occur for an Invariant.
    const ev = createInvariantEvaluator(monitor(5000), BAD);
    drive(ev, BAD, [tick(0, 6000)]);
    ev.onObservation(1_000_000);
    expect(ev.violation()).toBeUndefined();
  });

  it("gives the Entry_Step's index when the next step lies after the Deadline (Req 14.4)", () => {
    const m = monitor(5000);
    const ev = createInvariantEvaluator(m, GOOD);
    drive(ev, GOOD, [set(0, 0, LIGHT, "on", "off"), tick(1, 6000)]);
    expect(ev.violation()).toEqual({ sentence: m.sentence, monitor: m, stepIndex: 0, time: 5000 });
  });

  it("reports nothing when the interval closes exactly at the Deadline (Req 14.5)", () => {
    const ev = createInvariantEvaluator(monitor(5000), GOOD);
    drive(ev, GOOD, [set(0, 1000, LIGHT, "on", "off"), set(1, 6000, LIGHT, "off", "on")]);
    ev.onObservation(1_000_000);
    expect(ev.violation()).toBeUndefined();
  });

  it("reports nothing while the Observation_Time is at or before the Deadline (Req 14.6)", () => {
    const ev = createInvariantEvaluator(monitor(5000), GOOD);
    drive(ev, GOOD, [set(0, 1000, LIGHT, "on", "off")]);
    ev.onObservation(6000);
    expect(ev.violation()).toBeUndefined();
  });

  it("reports at s + toleranceMs once the Observation_Time passes it with no new step (Req 14.3, 14.7)", () => {
    const m = monitor(5000);
    const ev = createInvariantEvaluator(m, GOOD);
    drive(ev, GOOD, [set(0, 1000, LIGHT, "on", "off")]);
    ev.onObservation(6001);
    expect(ev.violation()).toEqual({ sentence: m.sentence, monitor: m, stepIndex: 0, time: 6000 });
  });

  it("reports when a later step past the Deadline closes the interval (Req 14.4)", () => {
    const m = monitor(5000);
    const ev = createInvariantEvaluator(m, GOOD);
    drive(ev, GOOD, [
      set(0, 1000, LIGHT, "on", "off"),
      tick(1, 6000),
      set(2, 7000, LIGHT, "off", "on"),
    ]);
    // Last step at or before the Deadline 6000 is index 1.
    expect(ev.violation()).toEqual({ sentence: m.sentence, monitor: m, stepIndex: 1, time: 6000 });
  });

  it("ends the bad interval when the guard becomes false (Req 14.3)", () => {
    const ev = createInvariantEvaluator(monitor(5000), GOOD);
    drive(ev, GOOD, [set(0, 0, LIGHT, "on", "off"), set(1, 3000, MOTION, "on", "off")]);
    ev.onObservation(1_000_000);
    expect(ev.violation()).toBeUndefined();
  });

  describe("same-instant intermediate states (Req 12.3)", () => {
    it("opens an interval at an intermediate bad state's time", () => {
      const m = monitor(5000);
      const ev = createInvariantEvaluator(m, GOOD);
      drive(ev, GOOD, [set(0, 1000, LIGHT, "on", "off"), tick(1, 1000)]);
      ev.onObservation(6001);
      // Last step at or before 6000 is index 1 (both steps share t=1000).
      expect(ev.violation()).toEqual({ sentence: m.sentence, monitor: m, stepIndex: 1, time: 6000 });
    });

    it("an intermediate bad state closed at the same instant is no violation", () => {
      const ev = createInvariantEvaluator(monitor(0), GOOD);
      drive(ev, GOOD, [set(0, 1000, LIGHT, "on", "off"), set(1, 1000, LIGHT, "off", "on")]);
      ev.onObservation(1_000_000);
      expect(ev.violation()).toBeUndefined();
    });

    it("an intermediate good state closes the interval and the next one restarts the clock", () => {
      const m = monitor(5000);
      const ev = createInvariantEvaluator(m, GOOD);
      drive(ev, GOOD, [
        set(0, 0, LIGHT, "on", "off"),
        set(1, 2000, LIGHT, "off", "on"),
        set(2, 2000, LIGHT, "on", "off"),
      ]);
      // Without the intermediate good state the Deadline would be 5000.
      ev.onObservation(7000);
      expect(ev.violation()).toBeUndefined();
      ev.onObservation(7001);
      expect(ev.violation()).toEqual({ sentence: m.sentence, monitor: m, stepIndex: 2, time: 7000 });
    });
  });

  it("keeps only the Violation with the earliest Deadline (Req 14.8)", () => {
    const m = monitor(5000);
    const ev = createInvariantEvaluator(m, GOOD);
    const states = drive(ev, GOOD, [
      set(0, 1000, LIGHT, "on", "off"),
      set(1, 7000, LIGHT, "off", "on"),
      set(2, 8000, LIGHT, "on", "off"),
    ]);
    const first = { sentence: m.sentence, monitor: m, stepIndex: 0, time: 6000 };
    expect(ev.violation()).toEqual(first);
    drive(ev, states, [tick(3, 20_000)]);
    ev.onObservation(1_000_000);
    expect(ev.violation()).toEqual(first);
  });

  it("finds the motion-light phantom: light off at t10 while motion stays on (S2 single)", () => {
    const m = monitor(5000);
    const ev = createInvariantEvaluator(m, IDLE);
    drive(ev, IDLE, [
      set(0, 0, MOTION, "off", "on"),
      set(1, 0, LIGHT, "off", "on"),
      set(2, 10_000, LIGHT, "on", "off"),
    ]);
    ev.onObservation(15_000);
    expect(ev.violation()).toBeUndefined();
    ev.onObservation(15_001);
    expect(ev.violation()).toEqual({ sentence: m.sentence, monitor: m, stepIndex: 2, time: 15_000 });
  });

  describe("Counted_Bad_Interval: only automation-entered forbidden states count (Req 14.9–14.12)", () => {
    it("a ManualToggle (no cause) turning the light off while motion is on gives no violation (Req 14.10, 14.12)", () => {
      const ev = createInvariantEvaluator(monitor(5000), LIT);
      drive(ev, LIT, [set(0, 0, MOTION, "off", "on"), manual(1, 10_000, "on", "off")]);
      ev.onObservation(60_000);
      expect(ev.violation()).toBeUndefined();
      ev.onObservation(1_000_000);
      expect(ev.violation()).toBeUndefined();
    });

    it("an automation's delayed turn_off (with cause) gives a violation at s + toleranceMs (Req 14.9)", () => {
      const m = monitor(5000);
      const ev = createInvariantEvaluator(m, LIT);
      drive(ev, LIT, [set(0, 0, MOTION, "off", "on"), set(1, 10_000, LIGHT, "on", "off")]);
      ev.onObservation(60_000);
      expect(ev.violation()).toEqual({ sentence: m.sentence, monitor: m, stepIndex: 1, time: 15_000 });
    });

    it("Initial_States with the forbidden state plus a guard that becomes true give no violation (Req 14.2, 14.10)", () => {
      const ev = createInvariantEvaluator(monitor(5000), IDLE);
      drive(ev, IDLE, [set(0, 1000, MOTION, "off", "on")]);
      ev.onObservation(1_000_000);
      expect(ev.violation()).toBeUndefined();
    });

    it("the guard becoming true after an automation set the forbidden state gives a violation at the guard step's time plus toleranceMs (Req 14.11)", () => {
      const m = monitor(5000);
      const ev = createInvariantEvaluator(m, LIT);
      drive(ev, LIT, [set(0, 1000, LIGHT, "on", "off"), set(1, 3000, MOTION, "off", "on")]);
      ev.onObservation(8000);
      expect(ev.violation()).toBeUndefined();
      ev.onObservation(8001);
      expect(ev.violation()).toEqual({ sentence: m.sentence, monitor: m, stepIndex: 1, time: 8000 });
    });

    it("an automation re-writing off after a manual off gives no violation: a re-write is not an entry (Req 14.10)", () => {
      const ev = createInvariantEvaluator(monitor(5000), GOOD);
      drive(ev, GOOD, [manual(0, 1000, "on", "off"), set(1, 2000, LIGHT, "off", "off")]);
      ev.onObservation(1_000_000);
      expect(ev.violation()).toBeUndefined();
    });
  });
});

import { describe, expect, it } from "vitest";
import { createResponseEvaluator, type ResponseMonitor } from "../../src/spec/monitors/response";
import type { Evaluator } from "../../src/spec/monitors/evaluator";
import { applyEffect } from "../../src/spec/timeline";
import type { TraceStep } from "../../src/types";

const DOOR = "binary_sensor.front_door";
const PORCH = "light.porch";
const WITHIN = 5000;

const m: ResponseMonitor = {
  kind: "Response",
  trigger: [{ kind: "is", entityId: DOOR, state: "on", negated: false }],
  required: { entityId: PORCH, state: "on" },
  withinMs: WITHIN,
  sentence: `WHEN ${DOOR} IS on THE HOUSE SHALL turn ${PORCH} on WITHIN 5s`,
};

/** A step that changes `entityId` from `old` to `next` at `time`. */
function change(index: number, time: number, entityId: string, old: string, next: string): TraceStep {
  return {
    index,
    time,
    channel: entityId === DOOR ? "sensor" : "state",
    event: { kind: "StateChanged", entityId, old, new: next },
    effect: { entityId, old, new: next },
  };
}

/**
 * Feeds steps in order with post-effect states (via applyEffect) and an
 * Observation_Time equal to each step's time. Returns the final states.
 */
function drive(
  ev: Evaluator,
  initial: Record<string, string>,
  steps: TraceStep[],
): Record<string, string> {
  let states: Record<string, string> = { ...initial };
  for (const step of steps) {
    states = applyEffect(states, step);
    ev.onStep(step, states);
    ev.onObservation(step.time);
  }
  return states;
}

const OFF = { [DOOR]: "off", [PORCH]: "off" };

describe("createResponseEvaluator (Req 15)", () => {
  it("opens no window for an initially true trigger (Req 15.2)", () => {
    const initial = { [DOOR]: "on", [PORCH]: "off" };
    const ev = createResponseEvaluator(m, initial);
    // An unrelated step keeps the trigger true; no false→true change ever happens.
    drive(ev, initial, [change(0, 1000, "sensor.other", "1", "2")]);
    ev.onObservation(1_000_000);
    expect(ev.violation()).toBeUndefined();
  });

  it("opens a window on a false→true change and reports at the Deadline (Req 15.1, 15.5)", () => {
    const ev = createResponseEvaluator(m, OFF);
    drive(ev, OFF, [change(0, 1000, DOOR, "off", "on")]);
    expect(ev.violation()).toBeUndefined();
    ev.onObservation(1000 + WITHIN + 1);
    expect(ev.violation()).toEqual({ sentence: m.sentence, monitor: m, stepIndex: 0, time: 1000 + WITHIN });
  });

  it("is satisfied when `required` already holds at the opening step (Req 15.3)", () => {
    const initial = { [DOOR]: "off", [PORCH]: "on" };
    const ev = createResponseEvaluator(m, initial);
    drive(ev, initial, [change(0, 0, DOOR, "off", "on")]);
    ev.onObservation(1_000_000);
    expect(ev.violation()).toBeUndefined();
  });

  it("is satisfied when `required` holds after the same step that opens the window (Req 15.3)", () => {
    const ev = createResponseEvaluator(m, OFF);
    // Both changes at the same time; the second step is still at t <= Deadline.
    drive(ev, OFF, [change(0, 0, DOOR, "off", "on"), change(1, 0, PORCH, "off", "on")]);
    ev.onObservation(1_000_000);
    expect(ev.violation()).toBeUndefined();
  });

  it("counts satisfaction exactly at the Deadline (Req 15.3)", () => {
    const ev = createResponseEvaluator(m, OFF);
    drive(ev, OFF, [change(0, 0, DOOR, "off", "on"), change(1, WITHIN, PORCH, "off", "on")]);
    ev.onObservation(1_000_000);
    expect(ev.violation()).toBeUndefined();
  });

  it("reports when `required` first holds one millisecond after the Deadline (Req 15.5)", () => {
    const ev = createResponseEvaluator(m, OFF);
    drive(ev, OFF, [
      change(0, 0, DOOR, "off", "on"),
      change(1, 2000, "sensor.other", "1", "2"),
      change(2, WITHIN + 1, PORCH, "off", "on"),
    ]);
    // stepIndex is the last step at or before the Deadline, not the late step.
    expect(ev.violation()).toEqual({ sentence: m.sentence, monitor: m, stepIndex: 1, time: WITHIN });
  });

  it("keeps the window open when the trigger turns false again (Req 15.4)", () => {
    const ev = createResponseEvaluator(m, OFF);
    drive(ev, OFF, [change(0, 0, DOOR, "off", "on"), change(1, 1000, DOOR, "on", "off")]);
    ev.onObservation(WITHIN + 1);
    expect(ev.violation()).toEqual({ sentence: m.sentence, monitor: m, stepIndex: 1, time: WITHIN });

    // Satisfaction after the trigger went false still closes the window.
    const ev2 = createResponseEvaluator(m, OFF);
    drive(ev2, OFF, [
      change(0, 0, DOOR, "off", "on"),
      change(1, 1000, DOOR, "on", "off"),
      change(2, 3000, PORCH, "off", "on"),
    ]);
    ev2.onObservation(1_000_000);
    expect(ev2.violation()).toBeUndefined();
  });

  it("reports from an Observation_Time past the Deadline alone, with no new step (Req 15.5)", () => {
    const ev = createResponseEvaluator(m, OFF);
    drive(ev, OFF, [change(0, 100, DOOR, "off", "on"), change(1, 200, "sensor.other", "1", "2")]);
    ev.onObservation(100 + WITHIN + 1);
    expect(ev.violation()).toEqual({ sentence: m.sentence, monitor: m, stepIndex: 1, time: 100 + WITHIN });
  });

  it("reports nothing when the Deadline equals the Observation_Time (Req 15.6)", () => {
    const ev = createResponseEvaluator(m, OFF);
    drive(ev, OFF, [change(0, 100, DOOR, "off", "on")]);
    ev.onObservation(100 + WITHIN);
    expect(ev.violation()).toBeUndefined();
  });

  it("keeps only the earliest-Deadline violation for overlapping windows (Req 15.7)", () => {
    const ev = createResponseEvaluator(m, OFF);
    // Two false→true changes before any satisfaction: Deadlines 5000 and 7000.
    drive(ev, OFF, [
      change(0, 0, DOOR, "off", "on"),
      change(1, 1000, DOOR, "on", "off"),
      change(2, 2000, DOOR, "off", "on"),
    ]);
    ev.onObservation(WITHIN + 1);
    const first = { sentence: m.sentence, monitor: m, stepIndex: 2, time: WITHIN };
    expect(ev.violation()).toEqual(first);

    // Later expiries and steps never replace it.
    drive(ev, {}, [change(3, 8000, "sensor.other", "1", "2")]);
    ev.onObservation(1_000_000);
    expect(ev.violation()).toEqual(first);
  });

  it("reports the earlier window even when satisfaction arrives in time for the later one (Req 15.5, 15.7)", () => {
    const ev = createResponseEvaluator(m, OFF);
    drive(ev, OFF, [
      change(0, 0, DOOR, "off", "on"),
      change(1, 1000, DOOR, "on", "off"),
      change(2, 2000, DOOR, "off", "on"),
      change(3, 6000, PORCH, "off", "on"), // within the second window (7000), past the first (5000)
    ]);
    expect(ev.violation()).toEqual({ sentence: m.sentence, monitor: m, stepIndex: 2, time: WITHIN });
  });

  it("closes both overlapping windows with one satisfying step (Req 15.3)", () => {
    const ev = createResponseEvaluator(m, OFF);
    drive(ev, OFF, [
      change(0, 0, DOOR, "off", "on"),
      change(1, 1000, DOOR, "on", "off"),
      change(2, 2000, DOOR, "off", "on"),
      change(3, 4000, PORCH, "off", "on"),
    ]);
    ev.onObservation(1_000_000);
    expect(ev.violation()).toBeUndefined();
  });
});

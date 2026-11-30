import { describe, expect, it } from "vitest";
import { createStabilityEvaluator, type StabilityMonitor } from "../../src/spec/monitors/stability";
import type { Evaluator } from "../../src/spec/monitors/evaluator";
import type { CausalLink, TraceStep } from "../../src/types";

const ENTITY = "light.hall";

const cause: CausalLink = {
  automationId: "auto_hall",
  triggerIndex: 0,
  triggerDescription: "state of binary_sensor.hall_motion to on",
  conditions: [],
  runOutcome: "started",
};

function monitor(maxFlips: number, windowMs: number): StabilityMonitor {
  return {
    kind: "Stability",
    entityId: ENTITY,
    maxFlips,
    windowMs,
    sentence: `${ENTITY} SHALL NOT flip more than ${maxFlips} times within ${windowMs}ms`,
  };
}

type Origin = "automation" | "manual" | "env";

/** A step that flips `entityId` from `old` to `next`; only automation steps carry a `cause`. */
function flip(
  index: number,
  time: number,
  old: string,
  next: string,
  origin: Origin = "automation",
  entityId: string = ENTITY,
): TraceStep {
  const step: TraceStep = {
    index,
    time,
    // Environment flips arrive as sensor steps (Req 13.4); manual and automation flips as state steps.
    channel: origin === "env" ? "sensor" : "state",
    event: { kind: "StateChanged", entityId, old, new: next },
    effect: { entityId, old, new: next },
  };
  if (origin === "automation") step.cause = cause;
  return step;
}

/** Feeds steps in order, keeping a State_Timeline so `onStep` sees the post-step states. */
function drive(ev: Evaluator, steps: TraceStep[]): void {
  const states: Record<string, string> = {};
  for (const step of steps) {
    if (step.effect !== undefined) states[step.effect.entityId] = step.effect.new;
    ev.onStep(step, { ...states });
    ev.onObservation(step.time);
  }
}

/** `n` alternating automation flips of ENTITY at the given times, indices 0..n-1. */
function automationFlips(times: number[]): TraceStep[] {
  return times.map((t, i) => flip(i, t, i % 2 === 0 ? "off" : "on", i % 2 === 0 ? "on" : "off"));
}

describe("createStabilityEvaluator (Req 13)", () => {
  it("fires at the step where the in-window count first exceeds maxFlips (Req 13.2)", () => {
    const m = monitor(2, 10_000);
    const ev = createStabilityEvaluator(m);
    const steps = automationFlips([0, 1000, 2000]);

    drive(ev, steps.slice(0, 2));
    expect(ev.violation()).toBeUndefined();

    drive(ev, steps.slice(2));
    expect(ev.violation()).toEqual({ sentence: m.sentence, monitor: m, stepIndex: 2, time: 2000 });
  });

  it("treats a flip exactly windowMs after the first as outside the window (Req 13.2)", () => {
    const m = monitor(2, 10_000);
    const ev = createStabilityEvaluator(m);
    // At t=10000 the window is (0, 10000], so the flip at t=0 is excluded: count 2.
    drive(ev, automationFlips([0, 5000, 10_000]));
    expect(ev.violation()).toBeUndefined();

    // One millisecond earlier the first flip is still inside: count 3.
    const ev2 = createStabilityEvaluator(m);
    drive(ev2, automationFlips([0, 5000, 9999]));
    expect(ev2.violation()).toMatchObject({ stepIndex: 2, time: 9999 });
  });

  it("ignores manual and environment flips of the entity (Req 13.1, 13.4)", () => {
    const m = monitor(1, 60_000);
    const ev = createStabilityEvaluator(m);
    drive(ev, [
      flip(0, 0, "off", "on", "manual"),
      flip(1, 100, "on", "off", "env"),
      flip(2, 200, "off", "on", "manual"),
      flip(3, 300, "on", "off", "env"),
      flip(4, 400, "off", "on", "manual"),
    ]);
    expect(ev.violation()).toBeUndefined();
  });

  it("does not count non-automation flips toward the automation total (Req 13.1)", () => {
    const m = monitor(1, 60_000);
    const ev = createStabilityEvaluator(m);
    drive(ev, [
      flip(0, 0, "off", "on", "automation"),
      flip(1, 100, "on", "off", "manual"),
      flip(2, 200, "off", "on", "env"),
    ]);
    expect(ev.violation()).toBeUndefined();

    drive(ev, [flip(3, 300, "on", "off", "automation")]);
    expect(ev.violation()).toMatchObject({ stepIndex: 3, time: 300 });
  });

  it("ignores automation flips of other entities", () => {
    const ev = createStabilityEvaluator(monitor(0, 60_000));
    drive(ev, [flip(0, 0, "off", "on", "automation", "light.kitchen")]);
    expect(ev.violation()).toBeUndefined();
  });

  it("keeps only the first violation (Req 13.3)", () => {
    const m = monitor(1, 10_000);
    const ev = createStabilityEvaluator(m);
    drive(ev, automationFlips([0, 1000, 2000, 3000, 4000]));
    expect(ev.violation()).toEqual({ sentence: m.sentence, monitor: m, stepIndex: 1, time: 1000 });
  });

  it("fires on the first Automation_Flip when maxFlips is 0 (Req 13.2)", () => {
    const m = monitor(0, 10_000);
    const ev = createStabilityEvaluator(m);
    drive(ev, [
      flip(0, 0, "off", "on", "manual"),
      flip(1, 500, "on", "off", "automation"),
    ]);
    expect(ev.violation()).toEqual({ sentence: m.sentence, monitor: m, stepIndex: 1, time: 500 });
  });

  it("never fires from time passing alone", () => {
    const ev = createStabilityEvaluator(monitor(1, 10_000));
    drive(ev, automationFlips([0]));
    ev.onObservation(1_000_000);
    expect(ev.violation()).toBeUndefined();
  });
});

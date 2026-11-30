import { describe, expect, it } from "vitest";
import {
  createOscillationEvaluator,
  OSCILLATION_MAX_FLIPS,
  OSCILLATION_WINDOW_MS,
  type OscillationEvaluator,
} from "../../src/spec/monitors/oscillation";
import type { CausalLink, EnvCommand, TraceStep } from "../../src/types";

const ENTITY = "light.living";
const OTHER = "light.hall";

const cause: CausalLink = {
  automationId: "auto_living",
  triggerIndex: 0,
  triggerDescription: "state of binary_sensor.living_motion to on",
  conditions: [],
  runOutcome: "started",
};

/** An Automation_Flip of `entityId` (a `state` step with a `cause`). */
function autoFlip(index: number, time: number, entityId: string = ENTITY): TraceStep {
  const old = index % 2 === 0 ? "off" : "on";
  const next = old === "off" ? "on" : "off";
  return {
    index,
    time,
    channel: "state",
    event: { kind: "StateChanged", entityId, old, new: next },
    effect: { entityId, old, new: next },
    cause,
  };
}

/** An `env` step carrying `command`. */
function envStep(index: number, time: number, command: EnvCommand): TraceStep {
  return { index, time, channel: "env", event: { kind: "EnvCommand", command } };
}

/** A Stimulus_Step (env command other than Advance). */
function stimulus(index: number, time: number): TraceStep {
  return envStep(index, time, { kind: "Motion", area: "living", on: true });
}

/** Builds Automation_Flips of `entityId` at `times`, indices starting at `from`. */
function flips(times: number[], from = 0, entityId: string = ENTITY): TraceStep[] {
  return times.map((t, i) => autoFlip(from + i, t, entityId));
}

/** Feeds steps in order; the evaluator ignores the state record. */
function drive(ev: OscillationEvaluator, steps: TraceStep[]): void {
  for (const step of steps) {
    ev.onStep(step, {});
    ev.onObservation(step.time);
  }
}

describe("Oscillation_Constants (Req 16.3)", () => {
  it("exports a flip limit of 4 and a window of 60,000 ms", () => {
    expect(OSCILLATION_MAX_FLIPS).toBe(4);
    expect(OSCILLATION_WINDOW_MS).toBe(60_000);
  });
});

describe("createOscillationEvaluator (Req 16)", () => {
  it("fires at the fifth Automation_Flip within 60 s (Req 16.2, 16.5)", () => {
    const ev = createOscillationEvaluator(new Set());
    const steps = flips([0, 10_000, 20_000, 30_000, 40_000]);

    drive(ev, steps.slice(0, 4));
    expect(ev.violation()).toBeUndefined();

    drive(ev, steps.slice(4));
    const v = ev.violation();
    expect(v).toBeDefined();
    expect(v?.monitor).toBe("oscillation");
    expect(v?.stepIndex).toBe(4);
    expect(v?.time).toBe(40_000);
    expect(ev.violations()).toEqual([v]);
  });

  it("does not fire for exactly 4 Automation_Flips (Req 16.2)", () => {
    const ev = createOscillationEvaluator(new Set());
    drive(ev, flips([0, 1000, 2000, 3000]));
    expect(ev.violation()).toBeUndefined();
    expect(ev.violations()).toEqual([]);
  });

  it("does not fire when the fifth flip is exactly 60,000 ms after the first (half-open window, Req 16.2)", () => {
    const ev = createOscillationEvaluator(new Set());
    // At t = 60000 the window is (0, 60000], so the flip at t = 0 is excluded: 4 flips.
    drive(ev, flips([0, 15_000, 30_000, 45_000, 60_000]));
    expect(ev.violation()).toBeUndefined();
  });

  it("does not fire when a Stimulus_Step lies between the first and last flip (Req 16.2)", () => {
    const ev = createOscillationEvaluator(new Set());
    drive(ev, [
      ...flips([0, 1000, 2000], 0),
      stimulus(3, 2500),
      ...flips([3000, 4000], 4),
    ]);
    expect(ev.violation()).toBeUndefined();
  });

  it("does not treat an env Advance step as a Stimulus_Step", () => {
    const ev = createOscillationEvaluator(new Set());
    drive(ev, [
      ...flips([0, 1000, 2000], 0),
      envStep(3, 2500, { kind: "Advance", deltaMs: 500 }),
      ...flips([3000, 4000], 4),
    ]);
    expect(ev.violation()?.stepIndex).toBe(5);
  });

  it("resets the run at a Stimulus_Step, so more than 4 flips after it within 60 s still fire", () => {
    const ev = createOscillationEvaluator(new Set());
    const steps = [
      ...flips([0, 1000, 2000], 0),
      stimulus(3, 2500),
      ...flips([3000, 4000, 5000, 6000, 7000], 4),
    ];
    drive(ev, steps);
    const v = ev.violation();
    // The fifth flip after the stimulus is step index 8 at t = 7000.
    expect(v?.stepIndex).toBe(8);
    expect(v?.time).toBe(7000);
  });

  it("states the entity ID and both constants in the sentence (Req 16.5)", () => {
    const ev = createOscillationEvaluator(new Set());
    drive(ev, flips([0, 1, 2, 3, 4]));
    const sentence = ev.violation()?.sentence ?? "";
    expect(sentence).toContain(ENTITY);
    expect(sentence).toMatch(/\b4\b/);
    expect(sentence).toMatch(/\b60\b/);
    expect(sentence).toBe(
      "Built-in oscillation monitor: light.living flipped more than 4 times in 60 seconds with no outside event",
    );
  });

  it("never reports an entity in `skip` (Req 16.7)", () => {
    const ev = createOscillationEvaluator(new Set([ENTITY]));
    drive(ev, flips([0, 1000, 2000, 3000, 4000, 5000, 6000, 7000]));
    expect(ev.violation()).toBeUndefined();
    expect(ev.violations()).toEqual([]);
  });

  it("still reports entities not in `skip` (Req 16.7)", () => {
    const ev = createOscillationEvaluator(new Set([ENTITY]));
    const steps: TraceStep[] = [];
    for (let i = 0; i < 5; i++) {
      steps.push(autoFlip(2 * i, i * 1000, ENTITY));
      steps.push(autoFlip(2 * i + 1, i * 1000 + 500, OTHER));
    }
    drive(ev, steps);
    expect(ev.violations().map((v) => v.sentence)).toEqual([
      expect.stringContaining(OTHER),
    ]);
    expect(ev.violation()?.stepIndex).toBe(9);
  });

  it("reports at most one Violation per entity, at the smallest step index (Req 16.6)", () => {
    const ev = createOscillationEvaluator(new Set());
    drive(ev, flips([0, 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000]));
    const all = ev.violations();
    expect(all).toHaveLength(1);
    expect(all[0].stepIndex).toBe(4);
    expect(all[0].time).toBe(4000);
  });

  it("reports one Violation per entity, sorted by entity ID, with violation() the earliest (Req 16.6)", () => {
    const ev = createOscillationEvaluator(new Set());
    // light.living reaches its fifth flip first (index 8), light.hall second (index 9).
    const steps: TraceStep[] = [];
    for (let i = 0; i < 5; i++) {
      steps.push(autoFlip(2 * i, i * 1000, ENTITY));
      steps.push(autoFlip(2 * i + 1, i * 1000 + 500, OTHER));
    }
    drive(ev, steps);
    const all = ev.violations();
    expect(all.map((v) => v.stepIndex)).toEqual([9, 8]);
    expect(all[0].sentence).toContain(OTHER);
    expect(all[1].sentence).toContain(ENTITY);
    expect(ev.violation()?.stepIndex).toBe(8);
  });
});

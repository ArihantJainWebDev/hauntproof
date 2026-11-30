import { describe, expect, it } from "vitest";
import type { CausalLink, Monitor, TraceStep } from "../../src/types";
import { referenceMonitors } from "./helpers/reference";

/** Handmade smoke cases for the Reference_Monitor (Req 19.1). */

const cause: CausalLink = {
  automationId: "auto_flap",
  triggerIndex: 0,
  triggerDescription: "state of binary_sensor.motion to on",
  conditions: [],
  runOutcome: "started",
};

function flip(index: number, time: number, entityId: string, old: string, next: string): TraceStep {
  return {
    index,
    time,
    channel: "state",
    event: { kind: "StateChanged", entityId, old, new: next },
    effect: { entityId, old, new: next },
    cause,
  };
}

describe("referenceMonitors smoke", () => {
  it("reports one oscillation violation at the 5th automation flip within 40 s", () => {
    const trace: TraceStep[] = [];
    for (let i = 0; i < 6; i++) {
      trace.push(flip(i, i * 10_000, "light.living", i % 2 === 0 ? "off" : "on", i % 2 === 0 ? "on" : "off"));
    }
    const result = referenceMonitors([], trace, { "light.living": "off" });
    expect(result.violations).toHaveLength(1);
    expect(result.first).toMatchObject({ monitor: "oscillation", stepIndex: 4, time: 40_000 });
    expect(result.first?.sentence).toBe(
      "Built-in oscillation monitor: light.living flipped more than 4 times in 60 seconds with no outside event",
    );
    // Disabled oscillation and a Stability monitor on the entity both suppress it.
    expect(referenceMonitors([], trace, {}, { oscillation: false }).violations).toEqual([]);
    const stability: Monitor = {
      kind: "Stability",
      entityId: "light.living",
      maxFlips: 10,
      windowMs: 60_000,
      sentence: "s",
    };
    expect(referenceMonitors([stability], trace, {}).violations).toEqual([]);
  });

  const inv: Monitor = {
    kind: "Invariant",
    guard: [],
    forbidden: { entityId: "lock.front", state: "unlocked" },
    toleranceMs: 5000,
    sentence: "inv",
  };

  it("reports no Invariant violation when the Initial_States are already bad (Req 14.2)", () => {
    const initial = { "lock.front": "unlocked" };
    expect(referenceMonitors([inv], [], initial, {}, 5001).violations).toEqual([]);
    expect(referenceMonitors([inv], [], initial, {}, 86_400_000).violations).toEqual([]);
    // An automation re-writing the forbidden state does not make it counted (Req 14.10).
    const rewrite = flip(0, 1000, "lock.front", "unlocked", "unlocked");
    expect(referenceMonitors([inv], [rewrite], initial, {}, 60_000).violations).toEqual([]);
  });

  it("reports an Invariant entered by an automation write at s + toleranceMs (Req 14.9)", () => {
    const initial = { "lock.front": "locked" };
    const entry = flip(0, 1000, "lock.front", "locked", "unlocked");
    expect(referenceMonitors([inv], [entry], initial, {}, 6000).violations).toEqual([]);
    expect(referenceMonitors([inv], [entry], initial, {}, 6001).violations).toEqual([
      { sentence: "inv", monitor: inv, stepIndex: 0, time: 6000 },
    ]);
    // The same write without `cause` (manual or environment) never counts (Req 14.10).
    const manual: TraceStep = { index: 0, time: 1000, channel: "env", event: entry.event, effect: entry.effect };
    expect(referenceMonitors([inv], [manual], initial, {}, 60_000).violations).toEqual([]);
  });

  it("reports an unmet Response at its Deadline once Observation_Time passes it", () => {
    const resp: Monitor = {
      kind: "Response",
      trigger: [{ kind: "is", entityId: "binary_sensor.motion", state: "on", negated: false }],
      required: { entityId: "light.hall", state: "on" },
      withinMs: 1000,
      sentence: "resp",
    };
    const step: TraceStep = {
      index: 0,
      time: 200,
      channel: "sensor",
      event: { kind: "StateChanged", entityId: "binary_sensor.motion", old: "off", new: "on" },
      effect: { entityId: "binary_sensor.motion", old: "off", new: "on" },
    };
    const initial = { "binary_sensor.motion": "off", "light.hall": "off" };
    expect(referenceMonitors([resp], [step], initial, {}, 1200).violations).toEqual([]);
    expect(referenceMonitors([resp], [step], initial, {}, 1201).first).toEqual({
      sentence: "resp",
      monitor: resp,
      stepIndex: 0,
      time: 1200,
    });
  });
});

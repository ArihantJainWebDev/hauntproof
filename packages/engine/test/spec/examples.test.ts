import { describe, expect, it } from "vitest";
import * as engine from "../../src/index";
import { ghostClassOf, parseHouseSpec, runMonitors } from "../../src/spec/index";
import type { KnownEntities } from "../../src/spec/index";
import type { CausalLink, Monitor, TraceStep } from "../../src/types";

/**
 * The 02 §6 examples and the demo loop on handmade Traces
 * (Req 16.7, 18.1, 18.2, 20.1–20.4). Every Sentence goes through
 * `parseHouseSpec`; every TraceStep is built by hand.
 */

const STABILITY = "THE HOUSE SHALL NOT light.living FLIP MORE THAN 3 TIMES IN 10 minutes";
const INVARIANT =
  "WHILE binary_sensor.hall_motion IS on THE HOUSE SHALL NOT light.hall IS off FOR LONGER THAN 5 seconds";
const RESPONSE = "WHEN group.family IS not_home THE HOUSE SHALL lock.front_door IS locked WITHIN 2 minutes";

const KNOWN: KnownEntities = {
  ids: ["binary_sensor.hall_motion", "group.family", "light.hall", "light.living", "lock.front_door"],
};

const cause: CausalLink = {
  automationId: "auto",
  triggerIndex: 0,
  triggerDescription: "handmade",
  conditions: [],
  runOutcome: "started",
};

/** A `state` step from `old` to `next`; with `withCause` it is written by an automation. */
function stateStep(
  index: number,
  time: number,
  entityId: string,
  old: string | null,
  next: string,
  withCause: boolean,
): TraceStep {
  const step: TraceStep = {
    index,
    time,
    channel: "state",
    event: { kind: "StateChanged", entityId, old, new: next },
    effect: { entityId, old, new: next },
  };
  if (withCause) step.cause = cause;
  return step;
}

/** A sensor step setting the hall motion sensor (no `cause`, not a Stimulus_Step). */
function motion(index: number, time: number, old: string, next: string): TraceStep {
  const entityId = "binary_sensor.hall_motion";
  return {
    index,
    time,
    channel: "sensor",
    event: { kind: "StateChanged", entityId, old, new: next },
    effect: { entityId, old, new: next },
  };
}

/** Automation_Flips of `light.living` at the given times, alternating off→on→off… */
function livingFlips(times: number[]): TraceStep[] {
  return times.map((t, i) => {
    const old = i % 2 === 0 ? "off" : "on";
    return stateStep(i, t, "light.living", old, old === "off" ? "on" : "off", true);
  });
}

/** Parse one Sentence and expect exactly one Monitor with no Diagnostics. */
function parseOne(sentence: string): Monitor {
  const spec = parseHouseSpec(sentence, KNOWN);
  expect(spec.diagnostics).toEqual([]);
  expect(spec.monitors).toHaveLength(1);
  return spec.monitors[0];
}

const MIN = 60_000;

describe("Stability example (Req 20.1)", () => {
  it("reports at the fourth Automation_Flip within 10 minutes", () => {
    const monitors = parseHouseSpec(STABILITY, KNOWN).monitors;
    const trace = livingFlips([0, 3 * MIN, 6 * MIN, 10 * MIN - 1]);
    const res = runMonitors(monitors, trace, { "light.living": "off" });
    expect(res.violations).toHaveLength(1);
    expect(res.first?.monitor).toEqual(monitors[0]);
    expect(res.first?.sentence).toBe(STABILITY);
    expect(res.first?.stepIndex).toBe(3);
    expect(res.first?.time).toBe(10 * MIN - 1);
  });

  it("reports none for 3 Automation_Flips", () => {
    const monitors = parseHouseSpec(STABILITY, KNOWN).monitors;
    const trace = livingFlips([0, 3 * MIN, 6 * MIN]);
    expect(runMonitors(monitors, trace, { "light.living": "off" }).violations).toEqual([]);
  });
});

describe("Invariant example on the S2 single timeline (Req 20.2)", () => {
  const initial = { "binary_sensor.hall_motion": "off", "light.hall": "off" };
  // Motion on 0 s (light on by automation), off 3 s, on 7 s, light off 10 s by automation.
  const trace: TraceStep[] = [
    motion(0, 0, "off", "on"),
    stateStep(1, 0, "light.hall", "off", "on", true),
    motion(2, 3000, "on", "off"),
    motion(3, 7000, "off", "on"),
    stateStep(4, 10_000, "light.hall", "on", "off", true),
  ];

  it("reports time 15,000 at Observation_Time 16 s", () => {
    const monitors = [parseOne(INVARIANT)];
    const res = runMonitors(monitors, trace, initial, undefined, 16_000);
    expect(res.violations).toHaveLength(1);
    expect(res.first?.monitor).toEqual(monitors[0]);
    expect(res.first?.sentence).toBe(INVARIANT);
    expect(res.first?.time).toBe(15_000);
    expect(res.first?.stepIndex).toBe(4);
  });

  it("reports none at Observation_Time 15 s", () => {
    const monitors = [parseOne(INVARIANT)];
    expect(runMonitors(monitors, trace, initial, undefined, 15_000).violations).toEqual([]);
  });
});

describe("Invariant example: manual off versus automation off (Req 20.4)", () => {
  const initial = { "binary_sensor.hall_motion": "off", "light.hall": "on" };

  /** A `ManualToggle` of `light.hall` from on to off: no `cause`. */
  const manualOff: TraceStep = {
    index: 1,
    time: 10_000,
    channel: "env",
    event: { kind: "EnvCommand", command: { kind: "ManualToggle", light: "light.hall" } },
    effect: { entityId: "light.hall", old: "on", new: "off" },
  };

  it("reports none at Observation_Time 60 s when TraceStep 1 has no cause (ManualToggle)", () => {
    const monitors = [parseOne(INVARIANT)];
    const trace = [motion(0, 0, "off", "on"), manualOff];
    expect(runMonitors(monitors, trace, initial, undefined, 60_000).violations).toEqual([]);
  });

  it("reports one Violation at 15,000 with stepIndex 1 when TraceStep 1 has a cause", () => {
    const monitors = [parseOne(INVARIANT)];
    const trace = [motion(0, 0, "off", "on"), stateStep(1, 10_000, "light.hall", "on", "off", true)];
    const res = runMonitors(monitors, trace, initial, undefined, 60_000);
    expect(res.violations).toHaveLength(1);
    expect(res.first?.monitor).toEqual(monitors[0]);
    expect(res.first?.sentence).toBe(INVARIANT);
    expect(res.first?.time).toBe(15_000);
    expect(res.first?.stepIndex).toBe(1);
  });
});

describe("Response example (Req 20.3)", () => {
  const initial = { "group.family": "home", "lock.front_door": "unlocked" };
  const leave = stateStep(0, 0, "group.family", "home", "not_home", false);

  it("reports none when the lock is locked at 2 minutes", () => {
    const monitors = [parseOne(RESPONSE)];
    const trace = [leave, stateStep(1, 2 * MIN, "lock.front_door", "unlocked", "locked", true)];
    expect(runMonitors(monitors, trace, initial, undefined, 3 * MIN).violations).toEqual([]);
  });

  it("reports one Violation at 120,000 when the lock stays unlocked past 2 minutes", () => {
    const monitors = [parseOne(RESPONSE)];
    const res = runMonitors(monitors, [leave], initial, undefined, 120_001);
    expect(res.violations).toHaveLength(1);
    expect(res.first?.monitor).toEqual(monitors[0]);
    expect(res.first?.sentence).toBe(RESPONSE);
    expect(res.first?.time).toBe(120_000);
    expect(res.first?.stepIndex).toBe(0);
  });
});

describe("Demo loop: light.living flapping by automation (Req 16.7, 18.1, 18.2)", () => {
  // 5 Automation_Flips in 60 s, no Stimulus_Step.
  const trace = livingFlips([0, 10_000, 20_000, 30_000, 40_000]);
  const initial = { "light.living": "off" };

  it("gives exactly one oscillation Violation with an empty spec", () => {
    const spec = parseHouseSpec("", KNOWN);
    expect(spec).toEqual({ monitors: [], diagnostics: [] });
    const res = runMonitors(spec.monitors, trace, initial);
    expect(res.violations).toHaveLength(1);
    expect(res.first?.monitor).toBe("oscillation");
    expect(res.first?.stepIndex).toBe(4);
    expect(res.first?.sentence).toContain("light.living");
  });

  it("gives exactly one Stability Violation and no oscillation one with the Stability Sentence", () => {
    const monitors = [parseOne(STABILITY)];
    const res = runMonitors(monitors, trace, initial);
    expect(res.violations).toHaveLength(1);
    expect(res.first?.monitor).toEqual(monitors[0]);
    expect(res.first?.sentence).toBe(STABILITY);
    expect(res.violations.some((v) => v.monitor === "oscillation")).toBe(false);
  });

  it("a Stability Monitor that never fires still suppresses the oscillation Violation", () => {
    const monitors = [parseOne("THE HOUSE SHALL NOT light.living FLIP MORE THAN 100 TIMES IN 10 minutes")];
    expect(runMonitors(monitors, trace, initial).violations).toEqual([]);
  });

  it("ghostClassOf gives poltergeist, phantom and unmet_response", () => {
    const osc = runMonitors([], trace, initial).first;
    const stab = runMonitors([parseOne(STABILITY)], trace, initial).first;
    // The light is turned off by an automation (with `cause`) while motion is on.
    const inv = runMonitors(
      [parseOne(INVARIANT)],
      [motion(0, 0, "off", "on"), stateStep(1, 0, "light.hall", "on", "off", true)],
      { "binary_sensor.hall_motion": "off", "light.hall": "on" },
      undefined,
      5001,
    ).first;
    const resp = runMonitors(
      [parseOne(RESPONSE)],
      [stateStep(0, 0, "group.family", "home", "not_home", false)],
      { "group.family": "home", "lock.front_door": "unlocked" },
      undefined,
      120_001,
    ).first;
    expect(osc && ghostClassOf(osc)).toBe("poltergeist");
    expect(stab && ghostClassOf(stab)).toBe("poltergeist");
    expect(inv && ghostClassOf(inv)).toBe("phantom");
    expect(resp && ghostClassOf(resp)).toBe("unmet_response");
  });
});

describe("package entry exports the spec API", () => {
  it("parseHouseSpec, runMonitors and ghostClassOf from src/index.ts run the demo loop", () => {
    expect(typeof engine.parseHouseSpec).toBe("function");
    expect(typeof engine.runMonitors).toBe("function");
    expect(typeof engine.createMonitorRunner).toBe("function");
    expect(typeof engine.ghostClassOf).toBe("function");
    expect(typeof engine.collectKnownEntities).toBe("function");
    const spec = engine.parseHouseSpec(STABILITY, KNOWN);
    expect(spec.diagnostics).toEqual([]);
    const res = engine.runMonitors(spec.monitors, livingFlips([0, 1000, 2000, 3000, 4000]), {
      "light.living": "off",
    });
    expect(res.violations).toHaveLength(1);
    expect(res.first && engine.ghostClassOf(res.first)).toBe("poltergeist");
  });
});

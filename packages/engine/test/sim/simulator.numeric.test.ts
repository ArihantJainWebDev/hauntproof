import { describe, expect, it } from "vitest";
import {
  createSimulator,
  type Action,
  type ApplyResult,
  type Automation,
  type IR,
  type Layout,
  type QuiescentOutcome,
  type Simulator,
  type Trigger,
} from "@hauntproof/engine";
import { createStubPort, type ScriptedReport } from "./helpers/stubPort";

// Task 12.3: numeric_state triggers end to end through createSimulator and apply
// (Requirements 1.8, 6.1 to 6.6).
// - R-08, R-09, R-11 are read from HA source (numeric_state.py, conditions.py at commit
//   e8ded26). No real-HA scenario (S4, S6c, S6d) has been run, so these tests check the
//   simulator against the design register, not against Home Assistant.
// - R-40 (NaN parsing) is an assumption about Python float(); R-10 makes NaN a match.
// - Initial values come from `initialStates` (this is the only way to start from "abc").
//   Later values come from the stub port's scripted sensor reports, which write
//   String(number), so mid-run "abc", "unknown" and "unavailable" cannot arise here.
//   Those cases are covered at the pure layer in numericTrigger.test.ts (task 4.5).
// - The stub schedules its script on its first hook call, so each test applies one
//   Motion command at t = 0 before advancing. No automation reacts to motion.

const SEED = 42;
const LUX = "sensor.living_lux";
const LIGHT = "light.living";
const FOR_MS = 5_000;

const layout: Layout = {
  areas: [
    {
      id: "living",
      name: "Living room",
      lights: [{ entityId: LIGHT, contributionLux: 350 }],
      luxSensors: [LUX],
      motionSensors: ["binary_sensor.living_motion"],
      doors: [],
    },
  ],
};

function ir(...automations: Automation[]): IR {
  return { automations, coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] };
}

const turnOn: Action = { kind: "service", service: "light.turn_on", entityIds: [LIGHT] };

/** A `numeric_state` trigger on LUX; `above: 300` unless thresholds are given. */
function numericAutomation(
  thresholds: { above?: number; below?: number } = { above: 300 },
  forMs?: number,
): IR {
  const trigger: Trigger = {
    kind: "numeric_state",
    entityIds: [LUX],
    ...thresholds,
    ...(forMs !== undefined ? { for: forMs } : {}),
  };
  return ir({ id: "lux_rule", mode: "single", triggers: [trigger], conditions: [], actions: [turnOn] });
}

function quiescent(result: ApplyResult): QuiescentOutcome {
  if (!result.ok || result.outcome.kind !== "quiescent") {
    throw new Error(`expected a quiescent outcome, got ${JSON.stringify(result)}`);
  }
  return result.outcome;
}

/** Builds the simulator with the scripted reports and applies the Motion command at t = 0. */
function start(input: IR, initial: string, reports: ScriptedReport[]): Simulator {
  const stub = createStubPort({ layout, reports });
  const created = createSimulator(input, { seed: SEED, layout, initialStates: { [LUX]: initial }, environment: stub.port });
  if (!created.ok) throw new Error(`createSimulator failed: ${JSON.stringify(created.error)}`);
  const sim = created.sim;
  quiescent(sim.apply({ kind: "Motion", area: "living", on: true }));
  return sim;
}

const at = (time: number, value: number): ScriptedReport => ({ at: time, entityId: LUX, value });

/** [time, automationId, runOutcome] for every automation step. */
const fires = (sim: Simulator) =>
  sim.trace.filter((s) => s.channel === "automation").map((s) => [s.time, s.cause?.automationId, s.cause?.runOutcome]);

/** Advances to an absolute virtual time. */
function advanceTo(sim: Simulator, time: number): void {
  quiescent(sim.apply({ kind: "Advance", deltaMs: time - sim.now }));
  expect(sim.now).toBe(time);
}

const waits = (sim: Simulator) => sim.snapshot().pendingTimers.filter((t) => t.kind === "wait");

describe("numeric_state without for: (Requirements 6.1 to 6.4; R-08, R-09)", () => {
  it("R-08: fires on the first crossing only, and again only after an out-of-range value re-arms it", () => {
    // The S4 sequence of the design register, from an unknown start: 400 350 320 280 330.
    const sim = start(numericAutomation(), "unknown", [
      at(1_000, 400),
      at(2_000, 350),
      at(3_000, 320),
      at(4_000, 280),
      at(5_000, 330),
    ]);
    advanceTo(sim, 4_500);
    expect(fires(sim)).toEqual([[1_000, "lux_rule", "started"]]);
    advanceTo(sim, 10_000);
    expect(sim.getState(LUX)).toBe("330");
    expect(fires(sim)).toEqual([
      [1_000, "lux_rule", "started"],
      [5_000, "lux_rule", "started"],
    ]);
  });

  it("R-09: an abc initial value is not armed; an out-of-range value arms it, so the next in-range value fires", () => {
    const sim = start(numericAutomation(), "abc", [at(1_000, 600), at(2_000, 700), at(3_000, 280), at(4_000, 330)]);
    advanceTo(sim, 2_500);
    expect(sim.getState(LUX)).toBe("700");
    expect(fires(sim)).toEqual([]);
    advanceTo(sim, 10_000);
    expect(fires(sim)).toEqual([[4_000, "lux_rule", "started"]]);
  });

  it("R-09: an initial \"NaN\" classifies as match (R-40, R-10), so it is not armed and the first in-range value does not fire", () => {
    const sim = start(numericAutomation(), "NaN", [at(1_000, 600), at(2_000, 280), at(3_000, 330)]);
    advanceTo(sim, 1_500);
    expect(fires(sim)).toEqual([]);
    advanceTo(sim, 10_000);
    expect(fires(sim)).toEqual([[3_000, "lux_rule", "started"]]);
  });

  it.each<[string, { above?: number; below?: number }]>([
    ["above: 300", { above: 300 }],
    ["below: 10", { below: 10 }],
    ["above: 10, below: 20", { above: 10, below: 20 }],
  ])("R-40: a NaN report writes \"NaN\" and fires on an armed entity (%s)", (_label, thresholds) => {
    expect(String(NaN)).toBe("NaN");
    // Initial "unknown" arms under every threshold (R-09).
    const sim = start(numericAutomation(thresholds), "unknown", [at(1_000, NaN)]);
    advanceTo(sim, 5_000);
    expect(sim.trace.find((s) => s.channel === "state" && s.effect?.entityId === LUX)?.effect).toEqual({
      entityId: LUX,
      old: "unknown",
      new: "NaN",
    });
    expect(fires(sim)).toEqual([[1_000, "lux_rule", "started"]]);
    expect(sim.getState(LIGHT)).toBe("on");
  });
});

describe("numeric_state with for: (Requirements 6.5, 6.6; R-11)", () => {
  it("R-11: an in-range value on an armed entity starts a wait instead of firing; in-range changes during the wait do not restart it", () => {
    const sim = start(numericAutomation({ above: 300 }, FOR_MS), "100", [
      at(1_000, 400),
      at(3_000, 350),
      at(5_000, 500),
    ]);
    advanceTo(sim, 1_500);
    expect(fires(sim)).toEqual([]);
    const pending = waits(sim);
    expect(pending).toEqual([{ id: expect.any(String), at: 6_000, kind: "wait", owner: "lux_rule" }]);

    advanceTo(sim, 5_500);
    expect(sim.getState(LUX)).toBe("500");
    expect(waits(sim)).toEqual(pending);
    expect(fires(sim)).toEqual([]);

    advanceTo(sim, 20_000);
    expect(fires(sim)).toEqual([[6_000, "lux_rule", "started"]]);
    expect(waits(sim)).toEqual([]);
    expect(sim.getState(LIGHT)).toBe("on");
  });

  it("R-11: an out-of-range report cancels the wait and re-arms, so the next in-range value starts a new wait", () => {
    const sim = start(numericAutomation({ above: 300 }, FOR_MS), "100", [
      at(1_000, 400),
      at(3_000, 200),
      at(4_000, 400),
    ]);
    advanceTo(sim, 3_500);
    expect(waits(sim)).toEqual([]);
    advanceTo(sim, 4_500);
    expect(waits(sim)).toEqual([{ id: expect.any(String), at: 9_000, kind: "wait", owner: "lux_rule" }]);
    advanceTo(sim, 20_000);
    expect(fires(sim)).toEqual([[9_000, "lux_rule", "started"]]);
  });

  it("R-11: a value equal to the threshold leaves the range (R-10) and cancels the wait", () => {
    const sim = start(numericAutomation({ above: 300 }, FOR_MS), "100", [at(1_000, 400), at(2_000, 300)]);
    advanceTo(sim, 20_000);
    expect(waits(sim)).toEqual([]);
    expect(fires(sim)).toEqual([]);
  });

  it("R-11: a NaN report during the wait classifies as match (R-40), so the wait holds and fires on time", () => {
    const sim = start(numericAutomation({ above: 300 }, FOR_MS), "100", [at(1_000, 400), at(3_000, NaN)]);
    advanceTo(sim, 3_500);
    expect(sim.getState(LUX)).toBe("NaN");
    expect(waits(sim)).toHaveLength(1);
    advanceTo(sim, 20_000);
    expect(fires(sim)).toEqual([[6_000, "lux_rule", "started"]]);
  });

  it("R-09, R-11: an abc initial value is not armed, so the first in-range value starts no wait until an out-of-range value re-arms", () => {
    const sim = start(numericAutomation({ above: 300 }, FOR_MS), "abc", [at(1_000, 400), at(3_000, 200), at(4_000, 400)]);
    advanceTo(sim, 2_000);
    expect(waits(sim)).toEqual([]);
    advanceTo(sim, 20_000);
    expect(fires(sim)).toEqual([[9_000, "lux_rule", "started"]]);
  });

  it("R-09, R-11: an in-range initial value is not armed, so in-range reports start no wait", () => {
    const sim = start(numericAutomation({ above: 300 }, FOR_MS), "400", [at(1_000, 450), at(2_000, 500)]);
    advanceTo(sim, 20_000);
    expect(waits(sim)).toEqual([]);
    expect(fires(sim)).toEqual([]);
  });
});

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createSimulator } from "../../src/sim/simulator";
import type { Simulator } from "../../src/sim/types";
import type { EnvCommand, IR, Layout } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { simSeedArb, simSeedMessage } from "./helpers/seed";
import { createStubPort, type ScriptedReport } from "./helpers/stubPort";

// Property 20: from-only `for:` wait (design.md, register rows R-34 and R-04).
// Validates Requirements 5.4 and 5.8.
//
// A `state` trigger with only `from` and `for:` starts a wait on every change whose
// old state is in `from`. The wait holds while the entity has not returned to the state
// it left (R-34). Starting a wait never cancels another (R-04), so waits of one
// (trigger, entity) can overlap. R-36 (a new wait is not checked against the event that
// started it) and R-37 (an expiry and a cancelling change at the same instant: the
// trigger fires) are Hauntproof assumptions, not Home Assistant facts.
//
// The timeline is driven through the stub port's scripted sensor reports. The port
// writes String(value), so states are numeric strings: "1" stands for on, "2" for off,
// "3" for unavailable or dim, "4" for any other state.

const PROBE = "sensor.probe";
const DOOR = "binary_sensor.front_door";
const MARKER = "input_boolean.marker";
const AUTOMATION_ID = "from_only_wait";

const layout: Layout = {
  areas: [{ id: "hall", name: "Hall", lights: [], luxSensors: [], motionSensors: [], doors: [DOOR] }],
};

function fromOnlyIr(from: readonly string[], forMs: number): IR {
  return {
    automations: [
      {
        id: AUTOMATION_ID,
        mode: "single",
        triggers: [{ kind: "state", entityIds: [PROBE], from: [...from], for: forMs }],
        conditions: [],
        // No delay: the run ends inline (A-ORD-2), so every expiry records `started`.
        actions: [{ kind: "service", service: "input_boolean.toggle", entityIds: [MARKER] }],
      },
    ],
    coverage: { supported: 2, total: 2, unsupported: [] },
    diagnostics: [],
  };
}

interface Scenario {
  initial: string;
  from: string[];
  forMs: number;
  reports: ScriptedReport[];
}

/** Fire times of the automation in the simulator: one `automation` step per expiry, any runOutcome. */
function simulateFireTimes(s: Scenario, seed: number): { fireTimes: number[]; sim: Simulator } {
  const stub = createStubPort({ reports: s.reports });
  const made = createSimulator(fromOnlyIr(s.from, s.forMs), {
    seed,
    layout,
    initialStates: { [PROBE]: s.initial },
    environment: stub.port,
  });
  expect(made.ok, simSeedMessage(seed, `createSimulator failed: ${made.ok ? "" : JSON.stringify(made.error)}`)).toBe(
    true,
  );
  if (!made.ok) throw new Error("unreachable: asserted above");
  const sim = made.sim;

  const lastAt = s.reports.reduce((m, r) => Math.max(m, r.at), 0);
  const commands: EnvCommand[] = [
    // The first hook call schedules every scripted report at its absolute time.
    { kind: "Door", entityId: DOOR, open: true },
    { kind: "Advance", deltaMs: lastAt + s.forMs + 1_000 },
  ];
  for (const cmd of commands) {
    const res = sim.apply(cmd);
    expect(res.ok && res.outcome.kind, simSeedMessage(seed, `${JSON.stringify(cmd)} gave ${JSON.stringify(res)}`)).toBe(
      "quiescent",
    );
  }
  const fireTimes = sim.trace
    .filter((st) => st.channel === "automation" && st.cause?.automationId === AUTOMATION_ID)
    .map((st) => st.time);
  return { fireTimes, sim };
}

/**
 * Brute-force reference, written from the register rows and not from the simulator code.
 *
 * 1. The changes of the probe: reports in time order (list order at one time, as the stub
 *    schedules them), skipping a report that writes the current value (R-03).
 * 2. Each change whose old state is in `from` starts a wait at its time (R-34, R-33 cannot
 *    arise: the initial state is set). No other change affects whether it starts (R-04).
 * 3. The wait fires at start + for unless a LATER change (R-36: not the starting change
 *    itself) at a time strictly before start + for returns the entity to the old state.
 *    A change at exactly start + for does not cancel it (R-37).
 */
function referenceFireTimes(s: Scenario): number[] {
  const ordered = s.reports.map((r, i) => ({ ...r, i })).sort((a, b) => a.at - b.at || a.i - b.i);
  const changes: Array<{ at: number; old: string; new: string }> = [];
  let current = s.initial;
  for (const r of ordered) {
    const value = String(r.value);
    if (value === current) continue;
    changes.push({ at: r.at, old: current, new: value });
    current = value;
  }

  const fires: number[] = [];
  changes.forEach((c, i) => {
    if (!s.from.includes(c.old)) return;
    const end = c.at + s.forMs;
    const returned = changes.slice(i + 1).some((later) => later.at < end && later.new === c.old);
    if (!returned) fires.push(end);
  });
  return fires.sort((a, b) => a - b);
}

function compare(s: Scenario, seed: number): number[] {
  const { fireTimes, sim } = simulateFireTimes(s, seed);
  const expected = referenceFireTimes(s);
  expect(
    fireTimes,
    simSeedMessage(
      seed,
      `scenario ${JSON.stringify(s)}; simulator fire times ${JSON.stringify(fireTimes)}; reference fire times ${JSON.stringify(
        expected,
      )}; probe changes ${JSON.stringify(
        sim.trace.filter((st) => st.channel === "state" && st.effect?.entityId === PROBE).map((st) => [st.time, st.effect]),
      )}`,
    ),
  ).toEqual(expected);
  return fireTimes;
}

// ---------------------------------------------------------------------------
// Generator
// ---------------------------------------------------------------------------

const STATES = ["1", "2", "3", "4"] as const;
const FROM_POOL = ["1", "2", "3"] as const;

/** Times on a 500 ms grid up to 15 s, so same-instant reports and exact expiries are common. */
const reportArb: fc.Arbitrary<ScriptedReport> = fc.record({
  at: fc.integer({ min: 0, max: 30 }).map((k) => k * 500),
  entityId: fc.constant(PROBE),
  value: fc.integer({ min: 1, max: 4 }),
});

const scenarioArb: fc.Arbitrary<Scenario> = fc.record({
  initial: fc.constantFrom(...STATES),
  from: fc.subarray([...FROM_POOL], { minLength: 1 }),
  // for: 0 is included: it behaves as no for: (R-42), so the trigger fires on the change itself.
  // The reference covers it: end = change time, and no later change is strictly earlier.
  forMs: fc.constantFrom(0, 500, 1_000, 2_000, 3_000, 5_000),
  reports: fc.array(reportArb, { minLength: 0, maxLength: 12 }),
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("Property 20: from-only for: wait (R-34, R-04)", () => {
  it("R-34: from on, for 5 s: on -> off at t0, off -> unavailable at t2; the wait survives and fires at t5", () => {
    const seed = 42;
    const s: Scenario = {
      initial: "1",
      from: ["1"],
      forMs: 5_000,
      reports: [
        { at: 0, entityId: PROBE, value: 2 },
        { at: 2_000, entityId: PROBE, value: 3 },
      ],
    };
    expect(referenceFireTimes(s)).toEqual([5_000]);
    expect(compare(s, seed), simSeedMessage(seed)).toEqual([5_000]);
  });

  it("R-34: from on, for 5 s: on -> off at t0, off -> on at t2; the return cancels the wait and nothing fires", () => {
    const seed = 42;
    const s: Scenario = {
      initial: "1",
      from: ["1"],
      forMs: 5_000,
      reports: [
        { at: 0, entityId: PROBE, value: 2 },
        { at: 2_000, entityId: PROBE, value: 1 },
      ],
    };
    expect(referenceFireTimes(s)).toEqual([]);
    expect(compare(s, seed), simSeedMessage(seed)).toEqual([]);
  });

  it("R-34, R-04: from [on, dim], for 5 s: on -> off t0, off -> dim t1, dim -> off t2; two started steps at t5 and t7", () => {
    const seed = 42;
    const s: Scenario = {
      initial: "1",
      from: ["1", "3"],
      forMs: 5_000,
      reports: [
        { at: 0, entityId: PROBE, value: 2 },
        { at: 1_000, entityId: PROBE, value: 3 },
        { at: 2_000, entityId: PROBE, value: 2 },
      ],
    };
    expect(referenceFireTimes(s)).toEqual([5_000, 7_000]);
    compare(s, seed);
    const { sim } = simulateFireTimes(s, seed);
    const started = sim.trace
      .filter((st) => st.channel === "automation" && st.cause?.runOutcome === "started")
      .map((st) => st.time);
    expect(started, simSeedMessage(seed, JSON.stringify(sim.trace))).toEqual([5_000, 7_000]);
  });

  it("R-42: from on, for 0: on -> off and off -> on at one instant; exactly one firing, on on -> off", () => {
    const seed = 42;
    const s: Scenario = {
      initial: "1",
      from: ["1"],
      forMs: 0,
      reports: [
        { at: 1_000, entityId: PROBE, value: 2 },
        { at: 1_000, entityId: PROBE, value: 1 },
      ],
    };
    expect(referenceFireTimes(s)).toEqual([1_000]);
    const { fireTimes, sim } = simulateFireTimes(s, seed);
    const msg = simSeedMessage(seed, JSON.stringify(sim.trace));
    expect(fireTimes, msg).toEqual([1_000]);
    const fire = sim.trace.find((st) => st.channel === "automation" && st.cause?.automationId === AUTOMATION_ID);
    const write2 = sim.trace.find(
      (st) => st.channel === "state" && st.effect?.entityId === PROBE && st.effect.old === "1" && st.effect.new === "2",
    );
    expect(write2, msg).toBeDefined();
    expect(fire?.cause?.causedByStep, msg).toBe(write2?.index);
    expect(sim.trace.some((st) => st.channel === "timer"), msg).toBe(false);
  });

  it("fire times over random from-only timelines equal a brute-force check of each wait's window", () => {
    fc.assert(
      fc.property(scenarioArb, simSeedArb, (s, seed) => {
        compare(s, seed);
      }),
      fcConfig,
    );
  });
});

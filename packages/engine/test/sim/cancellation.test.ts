import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createSimulator } from "../../src/sim/simulator";
import type { ApplyResult, EnvironmentPort, QuiescentOutcome, Simulator } from "../../src/sim/types";
import type { Automation, EnvCommand, IR, Layout } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { simSeedArb, simSeedMessage } from "./helpers/seed";
import { createStubPort } from "./helpers/stubPort";

// Property 11: cancellation never advances the clock.
// Source: .kiro/specs/temporal-simulator/design.md, "Property 11" and register rows
// R-16 and R-41; requirements.md 2.5, 2.6, 2.7; tasks.md, task 10.6.
//
// R-41 is a Hauntproof modelling assumption, not an HA fact: HA has no
// `to_next_timer` command. In the simulator, `Advance("to_next_timer")` moves the
// clock to the next live queue entry of any kind (a `for:` wait timer, a `delay`
// timer, or a sensor report scheduled through the EnvironmentPort). With no live
// entry the clock stays where it is.
//
// The IRs are built by hand. The restart automation has the S2 shape: motion `to: on`
// turns the light on, waits D, then turns it off, in `mode: restart`.

const MOTION = "binary_sensor.hall_motion";
const LIGHT = "light.hall";
const LUX = "sensor.hall_lux";
const DOOR = "binary_sensor.front_door";
const ALARM = "input_boolean.door_alarm";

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

function ir(...automations: Automation[]): IR {
  return { automations, coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] };
}

/** S2-shaped motion light in `restart` mode with a delay of `delayMs`. */
function restartMotionLight(delayMs: number): Automation {
  return {
    id: "hall_motion_light",
    mode: "restart",
    triggers: [{ kind: "state", entityIds: [MOTION], to: ["on"] }],
    conditions: [],
    actions: [
      { kind: "service", service: "light.turn_on", entityIds: [LIGHT] },
      { kind: "delay", duration: delayMs },
      { kind: "service", service: "light.turn_off", entityIds: [LIGHT] },
    ],
  };
}

/** Door `to: on` held for 5 s turns the alarm helper on (S3 shape). */
const doorAlarm: Automation = {
  id: "door_alarm",
  mode: "single",
  triggers: [{ kind: "state", entityIds: [DOOR], to: ["on"], for: 5_000 }],
  conditions: [],
  actions: [{ kind: "service", service: "input_boolean.turn_on", entityIds: [ALARM] }],
};

const TO_NEXT: EnvCommand = { kind: "Advance", deltaMs: "to_next_timer" };

function build(model: IR, seed: number, environment?: EnvironmentPort): Simulator {
  const made = createSimulator(model, { seed, layout, ...(environment !== undefined ? { environment } : {}) });
  expect(made.ok ? "ok" : JSON.stringify(made.error), simSeedMessage(seed, "createSimulator")).toBe("ok");
  if (!made.ok) throw new Error("unreachable: createSimulator failed");
  return made.sim;
}

function quiescent(res: ApplyResult, context: string): QuiescentOutcome {
  expect(res.ok && res.outcome.kind, context).toBe("quiescent");
  if (!res.ok || res.outcome.kind !== "quiescent") throw new Error(`unreachable: ${context}`);
  return res.outcome;
}

/** Applies S2's motion sequence up to the restart at `restartAt`, returning the cancelled delay timer id. */
function motionThenRestart(sim: Simulator, delayMs: number, restartAt: number, seed: number): string {
  quiescent(sim.apply({ kind: "Motion", area: "hall", on: true }), simSeedMessage(seed, "Motion on at 0"));
  const before = sim.snapshot().pendingTimers.filter((t) => t.kind === "delay");
  expect(before.map((t) => t.at), simSeedMessage(seed, "delay timer before restart")).toEqual([delayMs]);
  const cancelledId = before[0]!.id;

  quiescent(sim.apply({ kind: "Advance", deltaMs: restartAt }), simSeedMessage(seed, `Advance ${restartAt}`));
  quiescent(sim.apply({ kind: "Motion", area: "hall", on: false }), simSeedMessage(seed, "Motion off"));
  quiescent(sim.apply({ kind: "Motion", area: "hall", on: true }), simSeedMessage(seed, "Motion on (restart)"));

  const after = sim.snapshot().pendingTimers.filter((t) => t.kind === "delay");
  expect(
    after.map((t) => ({ at: t.at, sameId: t.id === cancelledId })),
    simSeedMessage(seed, "R-16: restart replaced the delay timer"),
  ).toEqual([{ at: restartAt + delayMs, sameId: false }]);
  return cancelledId;
}

function timerFiredIds(sim: Simulator): string[] {
  return sim.trace.flatMap((s) => (s.event.kind === "TimerFired" ? [s.event.id] : []));
}

/** `to_next_timer` with no live entry: only the env step is added and the clock stays put (R-41, R-30). */
function expectStaysPut(sim: Simulator, seed: number): void {
  const nowBefore = sim.now;
  const outcome = quiescent(sim.apply(TO_NEXT), simSeedMessage(seed, "final to_next_timer"));
  expect(sim.now, simSeedMessage(seed, "clock stays put with no live entry")).toBe(nowBefore);
  expect(outcome.endStep - outcome.firstStep, simSeedMessage(seed, "only the env step is added")).toBe(1);
  expect(outcome.eventsProcessed, simSeedMessage(seed, "no event processed")).toBe(0);
}

const SEED = 42;

describe("Property 11: cancellation never advances the clock", () => {
  /** **Validates: Requirements 2.6** */
  it("R-16: after a restart cancels the delay set for 10 s, to_next_timer goes to 17 s, never to 10 s", () => {
    const sim = build(ir(restartMotionLight(10_000)), SEED);
    // S2 restart: motion on t0, off t3, on t7. The t7 restart cancels the t10 delay.
    quiescent(sim.apply({ kind: "Motion", area: "hall", on: true }), "Motion on t0");
    const cancelledId = sim.snapshot().pendingTimers[0]!.id;
    quiescent(sim.apply({ kind: "Advance", deltaMs: 3_000 }), "Advance 3 s");
    quiescent(sim.apply({ kind: "Motion", area: "hall", on: false }), "Motion off t3");
    quiescent(sim.apply({ kind: "Advance", deltaMs: 4_000 }), "Advance 4 s");
    quiescent(sim.apply({ kind: "Motion", area: "hall", on: true }), "Motion on t7 (restart)");
    expect(sim.snapshot().pendingTimers.map((t) => t.at)).toEqual([17_000]);

    quiescent(sim.apply(TO_NEXT), "to_next_timer");
    expect(sim.now).toBe(17_000);
    expect(sim.getState(LIGHT)).toBe("off");
    expect(sim.trace.some((s) => s.time === 10_000)).toBe(false);
    expect(timerFiredIds(sim)).not.toContain(cancelledId);

    expectStaysPut(sim, SEED);
    expect(sim.now).toBe(17_000);
  });

  /** **Validates: Requirements 2.5, 2.6** */
  it("a cancelled for: wait leaves no live entry, so to_next_timer keeps the clock where it is", () => {
    const sim = build(ir(doorAlarm), SEED);
    quiescent(sim.apply({ kind: "Door", entityId: DOOR, open: true }), "Door open t0");
    expect(sim.snapshot().pendingTimers.map((t) => t.at)).toEqual([5_000]);
    quiescent(sim.apply({ kind: "Advance", deltaMs: 1_000 }), "Advance 1 s");
    quiescent(sim.apply({ kind: "Door", entityId: DOOR, open: false }), "Door closed t1");
    expect(sim.snapshot().pendingTimers).toEqual([]);

    expectStaysPut(sim, SEED);
    expect(sim.now).toBe(1_000);
    expect(timerFiredIds(sim)).toEqual([]);
    expect(sim.getState(ALARM)).toBe("off");
  });

  /** **Validates: Requirements 2.6, 2.7** */
  it("R-41 (Hauntproof assumption, not an HA fact): a pending sensor report is the next live entry after a restart cancels the delay", () => {
    // The stub schedules the report on its first hook call (Motion on at t0).
    const stub = createStubPort({ reports: [{ at: 12_000, entityId: LUX, value: 123 }] });
    const sim = build(ir(restartMotionLight(10_000)), SEED, stub.port);
    const cancelledId = motionThenRestart(sim, 10_000, 7_000, SEED);

    // Live entries: the report at 12 s and the new delay at 17 s. The cancelled 10 s delay is gone.
    const first = quiescent(sim.apply(TO_NEXT), "to_next_timer to the report");
    expect(sim.now).toBe(12_000);
    expect(sim.trace.slice(first.firstStep + 1, first.endStep).map((s) => s.channel)).toEqual(["sensor", "state"]);
    expect(sim.getState(LUX)).toBe("123");
    expect(sim.getState(LIGHT)).toBe("on");

    quiescent(sim.apply(TO_NEXT), "to_next_timer to the delay");
    expect(sim.now).toBe(17_000);
    expect(sim.getState(LIGHT)).toBe("off");

    expect(sim.trace.some((s) => s.time === 10_000)).toBe(false);
    expect(timerFiredIds(sim)).not.toContain(cancelledId);
    expectStaysPut(sim, SEED);
  });

  /** **Validates: Requirements 2.6** */
  it("R-41 (Hauntproof assumption, not an HA fact): over D, the restart time and an optional sensor report, to_next_timer visits exactly the live entries and never the cancelled delay", () => {
    const scenarioArb = fc
      .integer({ min: 2, max: 600_000 })
      .chain((delayMs) =>
        fc.record({
          delayMs: fc.constant(delayMs),
          restartAt: fc.integer({ min: 1, max: delayMs - 1 }),
          reportAt: fc.option(fc.integer({ min: 0, max: 2 * delayMs }), { nil: undefined }),
        }),
      );

    fc.assert(
      fc.property(scenarioArb, simSeedArb, ({ delayMs, restartAt, reportAt }, seed) => {
        const stub = createStubPort({
          reports: reportAt === undefined ? [] : [{ at: reportAt, entityId: LUX, value: 123 }],
        });
        const sim = build(ir(restartMotionLight(delayMs)), seed, stub.port);
        const cancelledId = motionThenRestart(sim, delayMs, restartAt, seed);

        // Live entries after the restart: the new delay, and the report if it is still pending.
        const live = new Set<number>([restartAt + delayMs]);
        if (reportAt !== undefined && reportAt > restartAt) live.add(reportAt);
        const expected = [...live].sort((x, y) => x - y);

        const visited: number[] = [];
        for (let i = 0; i < expected.length; i += 1) {
          quiescent(sim.apply(TO_NEXT), simSeedMessage(seed, `to_next_timer #${i}`));
          visited.push(sim.now);
          expect(
            sim.now !== delayMs || live.has(delayMs),
            simSeedMessage(seed, `clock stopped at the cancelled delay time ${delayMs} with no live entry there`),
          ).toBe(true);
        }
        expect(visited, simSeedMessage(seed, "to_next_timer visits the live entries in time order")).toEqual(expected);
        expect(timerFiredIds(sim), simSeedMessage(seed, "the cancelled delay timer never fires")).not.toContain(
          cancelledId,
        );
        expect(sim.getState(LIGHT), simSeedMessage(seed, "the new run turned the light off")).toBe("off");

        expectStaysPut(sim, seed);
      }),
      fcConfig,
    );
  });
});

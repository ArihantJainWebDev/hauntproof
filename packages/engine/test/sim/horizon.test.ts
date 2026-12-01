import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createSimulator } from "../../src/sim/simulator";
import { DEFAULT_HORIZON_MS, type ApplyResult, type QuiescentOutcome, type Simulator } from "../../src/sim/types";
import type { Automation, EnvCommand, IR, Layout, TimeMs } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { simSeedArb, simSeedMessage } from "./helpers/seed";

// Property 18: horizon (bound R-31, a Hauntproof limit with no Home Assistant counterpart).
// Source: .kiro/specs/temporal-simulator/design.md, "Property 18", "Advancing the clock
// (event-jump, horizon)" and "Scenario: horizon reached"; tasks.md, task 10.8.
//
// What the design states, and what this file checks:
// - `advanceTo(target)` uses `limit = min(target, horizonMs)` and processes every live
//   event with time at most `limit` (postcondition). The loop stops only when the next
//   event time is greater than `limit`. So an event scheduled exactly at the horizon IS
//   processed, and an event scheduled after it is not.
// - `now` ends at `limit`, so an Advance beyond the horizon leaves `now === horizonMs`.
// - `horizonReached` is `target > horizonMs`. An Advance landing exactly on the horizon
//   does not report it; `to_next_timer` reports it only when the next live entry lies
//   beyond the horizon (its target is that entry's time, R-41).
// - The outcome is `quiescent`, not a finding ("Scenario: horizon reached").
// A further Advance once `now === horizonMs` cannot move the clock: `moveClock` ignores
// any time not later than `now`, and `limit` is still `horizonMs`.

const MOTION = "binary_sensor.hall_motion";
const DOOR = "binary_sensor.front_door";
const LIGHT = "light.hall";

const layout: Layout = {
  areas: [
    {
      id: "hall",
      name: "Hall",
      lights: [{ entityId: LIGHT, contributionLux: 350 }],
      luxSensors: [],
      motionSensors: [MOTION],
      doors: [DOOR],
    },
  ],
};

function irOf(automation: Automation): IR {
  return { automations: [automation], coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] };
}

/** Motion on turns the light on, waits `delayMs`, then turns it off. The delay timer is the only timer. */
function delayHouse(delayMs: TimeMs): IR {
  return irOf({
    id: "hall_motion_light",
    mode: "single",
    triggers: [{ kind: "state", entityIds: [MOTION], to: ["on"] }],
    conditions: [],
    actions: [
      { kind: "service", service: "light.turn_on", entityIds: [LIGHT] },
      { kind: "delay", duration: delayMs },
      { kind: "service", service: "light.turn_off", entityIds: [LIGHT] },
    ],
  });
}

/** Door open for `forMs` turns the light on. The `for:` wait is the only timer. */
function forHouse(forMs: TimeMs): IR {
  return irOf({
    id: "door_held_open_light",
    mode: "single",
    triggers: [{ kind: "state", entityIds: [DOOR], to: ["on"], for: forMs }],
    conditions: [],
    actions: [{ kind: "service", service: "light.turn_on", entityIds: [LIGHT] }],
  });
}

type TimerKind = "delay" | "for";

/** The command that starts the house's only timer at the current instant. */
function startCommand(kind: TimerKind): EnvCommand {
  return kind === "delay" ? { kind: "Motion", area: "hall", on: true } : { kind: "Door", entityId: DOOR, open: true };
}

/** Light state once the timer has been processed, and while it is still pending. */
function lightAfter(kind: TimerKind, processed: boolean): string {
  if (kind === "delay") return processed ? "off" : "on";
  return processed ? "on" : "off";
}

function make(ir: IR, seed: number, horizonMs: TimeMs | undefined): Simulator {
  const made = createSimulator(ir, {
    seed,
    layout,
    ...(horizonMs !== undefined ? { bounds: { horizonMs } } : {}),
  });
  if (!made.ok) throw new Error(simSeedMessage(seed, `createSimulator failed: ${JSON.stringify(made.error)}`));
  return made.sim;
}

/** The outcome must be ok and quiescent: reaching the horizon is not a finding and not a runaway. */
function quiescent(result: ApplyResult, message: string): QuiescentOutcome {
  if (!result.ok || result.outcome.kind !== "quiescent") {
    throw new Error(`${message}: expected a quiescent outcome, got ${JSON.stringify(result)}`);
  }
  return result.outcome;
}

// ---------------------------------------------------------------------------
// Generators (local to this file)
// ---------------------------------------------------------------------------

interface HorizonCase {
  kind: TimerKind;
  /** `undefined` means the default 24 h horizon (no `bounds` option). */
  horizonOption: TimeMs | undefined;
  /** Time of the start command, strictly before the horizon. */
  startAt: TimeMs;
  /** Absolute time the timer is scheduled for: before, exactly at, or after the horizon. */
  timerAt: TimeMs;
  /** How far past the horizon the overshooting Advance targets (numeric form). */
  overshootMs: TimeMs;
  /** When the timer lies beyond the horizon, overshoot with `to_next_timer` instead. */
  overshootWithNextTimer: boolean;
  /** Advances applied once the clock sits at the horizon. */
  after: Array<TimeMs | "to_next_timer">;
}

const horizonCaseArb: fc.Arbitrary<HorizonCase> = fc
  .record({
    kind: fc.constantFrom<TimerKind>("delay", "for"),
    horizonOption: fc.oneof(fc.constant(undefined), fc.integer({ min: 1_000, max: 600_000 })),
  })
  .chain(({ kind, horizonOption }) => {
    const h = horizonOption ?? DEFAULT_HORIZON_MS;
    return fc.integer({ min: 0, max: h - 1 }).chain((startAt) =>
      fc.record({
        kind: fc.constant(kind),
        horizonOption: fc.constant(horizonOption),
        startAt: fc.constant(startAt),
        timerAt: fc.oneof(
          fc.constant(h), // exactly at the horizon
          fc.integer({ min: startAt, max: h - 1 }), // before it (a zero duration when equal to startAt)
          fc.integer({ min: h + 1, max: 3 * h }), // after it
        ),
        overshootMs: fc.oneof(fc.integer({ min: 1, max: h }), fc.constant(10 * DEFAULT_HORIZON_MS)),
        overshootWithNextTimer: fc.boolean(),
        after: fc.array(
          fc.oneof(fc.integer({ min: 1, max: 2 * h }), fc.constant<"to_next_timer">("to_next_timer")),
          { minLength: 1, maxLength: 3 },
        ),
      }),
    );
  });

// ---------------------------------------------------------------------------
// Property 18
// ---------------------------------------------------------------------------

/**
 * One run of a horizon case:
 * 1. Advance to `startAt` (before the horizon, so `horizonReached` is false).
 * 2. Apply the start command; the house schedules its only timer at `timerAt`.
 * 3. Advance beyond the horizon, by a number or (timer beyond it) by `to_next_timer`.
 * 4. Apply further Advances at the horizon.
 */
function checkHorizon(c: HorizonCase, seed: number): void {
  const h = c.horizonOption ?? DEFAULT_HORIZON_MS;
  const durationMs = c.timerAt - c.startAt;
  const ir = c.kind === "delay" ? delayHouse(durationMs) : forHouse(durationMs);
  const sim = make(ir, seed, c.horizonOption);
  const msg = (context: string): string => simSeedMessage(seed, `${context} (case ${JSON.stringify(c)})`);

  const toStart = quiescent(sim.apply({ kind: "Advance", deltaMs: c.startAt }), msg("advance to start"));
  expect(toStart.horizonReached, msg("advance to start: horizonReached")).toBe(false);
  expect(sim.now, msg("advance to start: now")).toBe(c.startAt);

  quiescent(sim.apply(startCommand(c.kind)), msg("start command"));

  const timerBeyond = c.timerAt > h;
  const overshoot: EnvCommand =
    timerBeyond && c.overshootWithNextTimer
      ? { kind: "Advance", deltaMs: "to_next_timer" }
      : { kind: "Advance", deltaMs: h - sim.now + c.overshootMs };
  const beyond = quiescent(sim.apply(overshoot), msg(`overshoot ${JSON.stringify(overshoot)}`));

  // now stops at the horizon and the horizon is reported.
  expect(sim.now, msg("overshoot: now === horizonMs")).toBe(h);
  expect(beyond.horizonReached, msg("overshoot: horizonReached")).toBe(true);

  // No step at a time after the horizon.
  for (const step of sim.trace) {
    expect(step.time <= h, msg(`trace[${step.index}].time ${step.time} > horizon ${h}`)).toBe(true);
  }

  // The timer is processed if and only if it is at or before the horizon (design: every
  // live event with time at most `limit` is processed). One timer step, at its own time,
  // unless the duration is zero: a zero `delay` or `for:` starts no timer (R-18, R-42).
  const processed = c.timerAt <= h;
  const timerSteps = sim.trace.filter((s) => s.channel === "timer");
  expect(timerSteps.map((s) => s.time), msg("timer steps")).toEqual(
    processed && c.timerAt > c.startAt ? [c.timerAt] : [],
  );
  expect(sim.getState(LIGHT), msg("light state")).toBe(lightAfter(c.kind, processed));
  const pending = sim.snapshot().pendingTimers.map((t) => t.at);
  expect(pending, msg("pending timers")).toEqual(processed ? [] : [c.timerAt]);

  // Events processed by the overshooting Advance: the timer and the one light write it
  // causes (each a queued event under assumption A-ORD (b)), unless the timer had a zero
  // duration and ran during the start command, or lies beyond the horizon.
  const expectedEvents = processed && c.timerAt > c.startAt ? 2 : 0;
  expect(beyond.eventsProcessed, msg("overshoot: eventsProcessed")).toBe(expectedEvents);

  // Further Advances at the horizon: the clock stays, only the Advance's own env step is
  // added, and nothing is processed.
  for (const delta of c.after) {
    const stepsBefore = sim.trace.length;
    const next = quiescent(sim.apply({ kind: "Advance", deltaMs: delta }), msg(`after Advance ${String(delta)}`));
    expect(sim.now, msg(`after Advance ${String(delta)}: now`)).toBe(h);
    expect(next.eventsProcessed, msg(`after Advance ${String(delta)}: eventsProcessed`)).toBe(0);
    expect(sim.trace.length - stepsBefore, msg(`after Advance ${String(delta)}: steps added`)).toBe(1);
    const added = sim.trace[stepsBefore]!;
    expect([added.channel, added.time], msg(`after Advance ${String(delta)}: env step`)).toEqual(["env", h]);
    // horizonReached is `target > horizonMs`. A numeric delta > 0 always targets beyond.
    // to_next_timer targets the next live entry, which exists only when the timer lies
    // beyond the horizon; with no live entry the target is `now` (R-41).
    const expectedReached = delta === "to_next_timer" ? !processed : true;
    expect(next.horizonReached, msg(`after Advance ${String(delta)}: horizonReached`)).toBe(expectedReached);
  }
  expect(sim.snapshot().pendingTimers.map((t) => t.at), msg("pending timers after")).toEqual(pending);
}

describe("Property 18: horizon (R-31, a Hauntproof bound)", () => {
  /** **Validates: Requirements 2.4** */
  it("an Advance beyond the horizon stops at horizonMs, reports horizonReached, is quiescent, processes events at the horizon and none after it", () => {
    fc.assert(
      fc.property(horizonCaseArb, simSeedArb, (c, seed) => {
        checkHorizon(c, seed);
      }),
      fcConfig,
    );
  });
});

// ---------------------------------------------------------------------------
// Examples at the boundary
// ---------------------------------------------------------------------------

describe("horizon examples (R-31)", () => {
  const SEED = 42;

  it("R-31: a delay timer exactly at the default 24 h horizon is processed", () => {
    const sim = make(delayHouse(DEFAULT_HORIZON_MS), SEED, undefined);
    quiescent(sim.apply(startCommand("delay")), "motion on");
    const outcome = quiescent(sim.apply({ kind: "Advance", deltaMs: DEFAULT_HORIZON_MS + 1 }), "advance");
    expect(outcome.horizonReached).toBe(true);
    expect(sim.now).toBe(DEFAULT_HORIZON_MS);
    expect(sim.trace.filter((s) => s.channel === "timer").map((s) => s.time)).toEqual([DEFAULT_HORIZON_MS]);
    expect(sim.getState(LIGHT)).toBe("off");
  });

  it("R-31: a for: wait 1 ms after a small horizon is not processed, and to_next_timer stays at the horizon", () => {
    const sim = make(forHouse(5_001), SEED, 5_000);
    quiescent(sim.apply(startCommand("for")), "door open");
    const first = quiescent(sim.apply({ kind: "Advance", deltaMs: "to_next_timer" }), "to_next_timer");
    expect(first).toMatchObject({ horizonReached: true, eventsProcessed: 0 });
    expect(sim.now).toBe(5_000);
    const second = quiescent(sim.apply({ kind: "Advance", deltaMs: "to_next_timer" }), "to_next_timer again");
    expect(second).toMatchObject({ horizonReached: true, eventsProcessed: 0 });
    expect(sim.now).toBe(5_000);
    expect(sim.trace.some((s) => s.channel === "timer" || s.time > 5_000)).toBe(false);
    expect(sim.getState(LIGHT)).toBe("off");
    expect(sim.snapshot().pendingTimers.map((t) => t.at)).toEqual([5_001]);
  });

  // Property 18's generator reaches a zero duration only when `timerAt` happens to equal
  // `startAt`, so these fixed examples carry that case (R-18, R-42).
  it("R-18: a zero delay schedules no timer", () => {
    const sim = make(delayHouse(0), SEED, undefined);
    quiescent(sim.apply(startCommand("delay")), simSeedMessage(SEED, "motion on"));
    expect(sim.trace.some((s) => s.channel === "timer"), simSeedMessage(SEED, "timer steps")).toBe(false);
    expect(sim.getState(LIGHT), simSeedMessage(SEED, "light state")).toBe(lightAfter("delay", true));
    expect(sim.snapshot().pendingTimers, simSeedMessage(SEED, "pending timers")).toEqual([]);
  });

  it("R-42: for: 0 fires on the matching change", () => {
    const sim = make(forHouse(0), SEED, undefined);
    quiescent(sim.apply(startCommand("for")), simSeedMessage(SEED, "door open"));
    expect(sim.trace.some((s) => s.channel === "timer"), simSeedMessage(SEED, "timer steps")).toBe(false);
    expect(sim.getState(LIGHT), simSeedMessage(SEED, "light state")).toBe(lightAfter("for", true));
    expect(sim.snapshot().pendingTimers, simSeedMessage(SEED, "pending timers")).toEqual([]);
  });
});

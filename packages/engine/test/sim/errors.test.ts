import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createEventQueue } from "../../src/sim/queue";
import { AOrdFifo } from "../../src/sim/ordering";
import { createSimulator } from "../../src/sim/simulator";
import { createTimerRegistry } from "../../src/sim/timers";
import type { ApplyResult, SimError, Simulator, SimulatorOptions } from "../../src/sim/types";
import type { Action, Automation, EnvCommand, IR, Layout, Trigger } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { houseWithCommandsArb } from "./helpers/commands";
import { AREA_IDS, type GeneratedHouse } from "./helpers/houseGen";
import { simSeedArb, simSeedMessage } from "./helpers/seed";

// Property 17: error as value. Requirements 13.2, 13.3, 13.4 and 13.5.
// Source: .kiro/specs/temporal-simulator/design.md, "Property 17" and "apply", and
// tasks.md, task 10.7.
//
// An invalid command (unknown area for `Motion` or `SetAmbient`, `FireOpaque` on a
// missing automation or on a trigger that is not opaque, `Advance` with a negative or
// NaN delta) returns `ok: false` with the matching SimError. `apply` validates before
// emitting anything, so the trace length, the warnings length and the snapshot
// (`JSON.stringify(sim.snapshot())`) are the same before and after, and the simulator
// accepts a valid command afterwards.
//
// Requirement 13.6 is intentionally untested end to end. Its three `internal_invariant`
// paths live only inside the `createSimulator` closure and are unreachable from the
// public API:
//   1. `onTimerFired` when `timers.take(id)` finds no timer for the id (unknown timer id);
//   2. `onTimerFired` when a delay timer fires and its run is not live, is not `waiting`,
//      or is waiting on a different `delayTimerId` (orphaned delay timer, task 7.9);
//   3. `handleFire` when `runs.start(...)` returns `undefined` because the automation
//      still has a live run.
// No test-only hook or extra export is added to production code to reach them. Only the
// designed `take` export of sim/timers.ts is tested directly below ("R-13.6: …").

const SEED = 7;
const MOTION = "binary_sensor.hall_motion";
const LIGHT = "light.hall";

const layout: Layout = {
  areas: [
    {
      id: "hall",
      name: "Hall",
      lights: [{ entityId: LIGHT, contributionLux: 350 }],
      luxSensors: [],
      motionSensors: [MOTION],
      doors: [],
    },
  ],
};

function ir(...automations: Automation[]): IR {
  return { automations, coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] };
}

function service(name: string, entityId: string): Action {
  return { kind: "service", service: name, entityIds: [entityId] };
}

const motionTrigger: Trigger = { kind: "state", entityIds: [MOTION], to: ["on"] };

/** Motion on turns the hall light on, waits 10 s, then turns it off (S2 shape). */
const motionLight: Automation = {
  id: "hall_motion_light",
  mode: "single",
  triggers: [motionTrigger],
  conditions: [],
  actions: [service("light.turn_on", LIGHT), { kind: "delay", duration: 10_000 }, service("light.turn_off", LIGHT)],
};

/** One state trigger at index 0, one opaque trigger at index 1. */
const mixed: Automation = {
  id: "mixed_triggers",
  mode: "single",
  triggers: [motionTrigger, { kind: "opaque", reason: "template trigger" }],
  conditions: [],
  actions: [{ kind: "opaque", reason: "unsupported action: choose" }],
};

const house = ir(motionLight, mixed);

function make(options: SimulatorOptions = { seed: SEED, layout }): Simulator {
  const created = createSimulator(house, options);
  if (!created.ok) throw new Error(`createSimulator failed: ${JSON.stringify(created.error)}`);
  return created.sim;
}

/** Everything a rejected command must leave unchanged. */
function observe(sim: Simulator): { snapshot: string; traceLength: number; warningsLength: number } {
  return { snapshot: JSON.stringify(sim.snapshot()), traceLength: sim.trace.length, warningsLength: sim.warnings.length };
}

/**
 * Brings the simulator into a non-trivial state: a live run waiting on its delay timer,
 * a pending timer, a warning from the opaque action, and a clock past zero.
 */
function warmUp(sim: Simulator): void {
  const results: ApplyResult[] = [
    sim.apply({ kind: "Advance", deltaMs: 1_000 }),
    sim.apply({ kind: "Motion", area: "hall", on: true }),
  ];
  for (const r of results) expect(r.ok).toBe(true);
  const snap = sim.snapshot();
  expect(snap.activeRuns).toHaveLength(1);
  expect(snap.pendingTimers).toHaveLength(1);
  expect(sim.warnings.length).toBeGreaterThan(0);
}

const followUp: EnvCommand[] = [
  { kind: "Advance", deltaMs: "to_next_timer" },
  { kind: "Motion", area: "hall", on: false },
  { kind: "FireOpaque", automationId: "mixed_triggers", triggerIndex: 1 },
];

const cases: Array<{ name: string; command: EnvCommand; error: SimError }> = [
  {
    name: "Motion with an area missing from the layout gives unknown_area",
    command: { kind: "Motion", area: "attic", on: true },
    error: { code: "unknown_area", area: "attic" },
  },
  {
    name: "SetAmbient with an area missing from the layout gives unknown_area",
    command: { kind: "SetAmbient", area: "attic", level: "dark" },
    error: { code: "unknown_area", area: "attic" },
  },
  {
    name: "SetAmbient with an area name instead of its id gives unknown_area",
    command: { kind: "SetAmbient", area: "Hall", level: "day" },
    error: { code: "unknown_area", area: "Hall" },
  },
  {
    name: "FireOpaque on a missing automation gives unknown_automation",
    command: { kind: "FireOpaque", automationId: "no_such_automation", triggerIndex: 0 },
    error: { code: "unknown_automation", automationId: "no_such_automation" },
  },
  {
    name: "FireOpaque on a state trigger gives not_an_opaque_trigger",
    command: { kind: "FireOpaque", automationId: "mixed_triggers", triggerIndex: 0 },
    error: { code: "not_an_opaque_trigger", automationId: "mixed_triggers", triggerIndex: 0 },
  },
  {
    name: "FireOpaque on a trigger index with no trigger gives not_an_opaque_trigger",
    command: { kind: "FireOpaque", automationId: "mixed_triggers", triggerIndex: 2 },
    error: { code: "not_an_opaque_trigger", automationId: "mixed_triggers", triggerIndex: 2 },
  },
  {
    name: "Advance with a negative delta gives negative_advance",
    command: { kind: "Advance", deltaMs: -1 },
    error: { code: "negative_advance", deltaMs: -1 },
  },
  {
    name: "Advance(NaN) gives negative_advance",
    command: { kind: "Advance", deltaMs: Number.NaN },
    error: { code: "negative_advance", deltaMs: Number.NaN },
  },
];

describe("Property 17: error as value (unit cases)", () => {
  for (const c of cases) {
    it(`${c.name}, leaves trace, warnings and snapshot unchanged, and accepts a valid command afterwards`, () => {
      const sim = make();
      warmUp(sim);
      const before = observe(sim);

      const res = sim.apply(c.command);
      // toEqual treats NaN as equal to NaN, so the Advance(NaN) case checks deltaMs too.
      expect(res).toEqual({ ok: false, error: c.error });
      expect(observe(sim)).toEqual(before);

      // The rejected command left nothing behind: the same follow-up commands give the
      // same trace as on a simulator that never saw it.
      const reference = make();
      warmUp(reference);
      for (const cmd of followUp) {
        const a = sim.apply(cmd);
        const b = reference.apply(cmd);
        expect(a.ok).toBe(true);
        expect(a).toEqual(b);
      }
      expect(JSON.stringify(sim.trace)).toBe(JSON.stringify(reference.trace));
      expect(JSON.stringify(sim.warnings)).toBe(JSON.stringify(reference.warnings));
      expect(JSON.stringify(sim.snapshot())).toBe(JSON.stringify(reference.snapshot()));
    });
  }

  it("Motion and SetAmbient with no layout give unknown_area and leave the empty trace empty", () => {
    const sim = make({ seed: SEED });
    const before = observe(sim);
    expect(sim.apply({ kind: "Motion", area: "hall", on: true })).toEqual({
      ok: false,
      error: { code: "unknown_area", area: "hall" },
    });
    expect(sim.apply({ kind: "SetAmbient", area: "hall", level: "dusk" })).toEqual({
      ok: false,
      error: { code: "unknown_area", area: "hall" },
    });
    expect(observe(sim)).toEqual(before);
    expect(sim.trace).toHaveLength(0);

    const ok = sim.apply({ kind: "ManualToggle", light: LIGHT });
    expect(ok.ok).toBe(true);
    expect(sim.getState(LIGHT)).toBe("on");
  });

  it("Advance(-Infinity) gives negative_advance and does not move the clock", () => {
    const sim = make();
    warmUp(sim);
    const before = observe(sim);
    expect(sim.apply({ kind: "Advance", deltaMs: Number.NEGATIVE_INFINITY })).toEqual({
      ok: false,
      error: { code: "negative_advance", deltaMs: Number.NEGATIVE_INFINITY },
    });
    expect(observe(sim)).toEqual(before);
    expect(sim.now).toBe(1_000);
  });
});

describe("Requirement 13.6: timer registry take", () => {
  it("R-13.6: take returns undefined for an unregistered timer id", () => {
    const queue = createEventQueue();
    let seq = 0;
    const timers = createTimerRegistry({ queue, ordering: AOrdFifo, nextSeq: () => seq++ });

    // Empty registry.
    expect(timers.take("t1")).toBeUndefined();

    // A registry with pending timers: an id it never issued is still unknown, and the
    // pending timers and their queue entries are untouched.
    timers.startDelay(1, 5_000);
    timers.startWait(
      {
        automationIndex: 0,
        triggerIndex: 0,
        entityId: MOTION,
        startedAt: 0,
        originStep: 0,
        hold: { holdKind: "stays", heldValue: "on" },
      },
      3_000,
    );
    const listed = JSON.stringify(timers.list());
    expect(timers.take("t99")).toBeUndefined();
    expect(timers.take("")).toBeUndefined();
    expect(JSON.stringify(timers.list())).toBe(listed);
    expect(queue.peekTime()).toBe(3_000);

    // A consumed id is no longer registered.
    expect(timers.take("t1")?.kind).toBe("delay");
    expect(timers.take("t1")).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Property 17 over generated houses
// ---------------------------------------------------------------------------

/** One command that the simulator must reject for `house`, with the exact SimError. */
function invalidCommandArb(house: GeneratedHouse): fc.Arbitrary<{ command: EnvCommand; error: SimError }> {
  const known = new Set(house.pools.areaIds);
  const unknownAreas = ["attic", "garage", ...AREA_IDS.filter((a) => !known.has(a))];
  const automationIds = new Set(house.ir.automations.map((a) => a.id));
  const missingIds = ["no_such_automation", "ghost", "a99"].filter((id) => !automationIds.has(id));

  // Every (automation, trigger index) that is not an opaque trigger, including the
  // index one past the last trigger.
  const notOpaque: Array<{ automationId: string; triggerIndex: number }> = [];
  for (const a of house.ir.automations) {
    a.triggers.forEach((t, i) => {
      if (t.kind !== "opaque") notOpaque.push({ automationId: a.id, triggerIndex: i });
    });
    notOpaque.push({ automationId: a.id, triggerIndex: a.triggers.length });
  }

  const options: Array<fc.Arbitrary<{ command: EnvCommand; error: SimError }>> = [
    fc.record({ area: fc.constantFrom(...unknownAreas), on: fc.boolean() }).map(({ area, on }) => ({
      command: { kind: "Motion", area, on } as EnvCommand,
      error: { code: "unknown_area", area } as SimError,
    })),
    fc
      .record({ area: fc.constantFrom(...unknownAreas), level: fc.constantFrom("dark" as const, "dusk" as const, "day" as const) })
      .map(({ area, level }) => ({
        command: { kind: "SetAmbient", area, level } as EnvCommand,
        error: { code: "unknown_area", area } as SimError,
      })),
    fc
      .oneof(
        fc.integer({ min: -600_000, max: -1 }),
        fc.constantFrom(Number.NaN, Number.NEGATIVE_INFINITY, -0.5),
      )
      .map((deltaMs) => ({
        command: { kind: "Advance", deltaMs } as EnvCommand,
        error: { code: "negative_advance", deltaMs } as SimError,
      })),
  ];
  if (missingIds.length > 0) {
    options.push(
      fc.record({ automationId: fc.constantFrom(...missingIds), triggerIndex: fc.nat({ max: 3 }) }).map(
        ({ automationId, triggerIndex }) => ({
          command: { kind: "FireOpaque", automationId, triggerIndex } as EnvCommand,
          error: { code: "unknown_automation", automationId } as SimError,
        }),
      ),
    );
  }
  if (notOpaque.length > 0) {
    options.push(
      fc.constantFrom(...notOpaque).map(({ automationId, triggerIndex }) => ({
        command: { kind: "FireOpaque", automationId, triggerIndex } as EnvCommand,
        error: { code: "not_an_opaque_trigger", automationId, triggerIndex } as SimError,
      })),
    );
  }
  return fc.oneof(...options);
}

const scenarioArb = houseWithCommandsArb().chain(({ house, commands }) =>
  fc.record({
    house: fc.constant(house),
    commands: fc.constant(commands),
    invalid: invalidCommandArb(house),
    position: fc.integer({ min: 0, max: commands.length }),
  }),
);

function makeFor(house: GeneratedHouse, seed: number): Simulator | undefined {
  const made = createSimulator(house.ir, { seed, layout: house.layout, initialStates: house.initialStates });
  expect(made.ok ? "ok" : JSON.stringify(made.error), simSeedMessage(seed, "createSimulator")).toBe("ok");
  return made.ok ? made.sim : undefined;
}

/** Applies commands in order, stopping after the first error or runaway, as `simulate` does. */
function applyAll(sim: Simulator, commands: readonly EnvCommand[]): boolean {
  for (const cmd of commands) {
    const res = sim.apply(cmd);
    if (!res.ok || res.outcome.kind === "runaway") return false;
  }
  return true;
}

describe("Property 17: error as value", () => {
  /** **Validates: Requirements 13.2, 13.3, 13.4, 13.5** */
  it("an invalid command at a random position returns its SimError, changes nothing, and the run continues as without it", () => {
    fc.assert(
      fc.property(scenarioArb, simSeedArb, ({ house, commands, invalid, position }, seed) => {
        const sim = makeFor(house, seed);
        const reference = makeFor(house, seed);
        if (sim === undefined || reference === undefined) return;

        const prefix = commands.slice(0, position);
        const rest = commands.slice(position);
        const prefixCompleted = applyAll(sim, prefix);
        const before = observe(sim);

        const res = sim.apply(invalid.command);
        const ctx = `invalid ${JSON.stringify(invalid.command)} at position ${position}`;
        if (sim.snapshot().halted) {
          // A runaway in the prefix halts the simulator; `halted` is checked before validation.
          expect(res, simSeedMessage(seed, ctx)).toEqual({ ok: false, error: { code: "halted", reason: "runaway" } });
        } else {
          expect(res, simSeedMessage(seed, ctx)).toEqual({ ok: false, error: invalid.error });
        }
        expect(observe(sim), simSeedMessage(seed, `${ctx}: trace, warnings or snapshot changed`)).toEqual(before);

        // The simulator accepts the remaining valid commands, and the result is the same
        // as on a simulator that never received the invalid command.
        if (prefixCompleted) applyAll(sim, rest);
        applyAll(reference, commands);
        expect(JSON.stringify(sim.trace), simSeedMessage(seed, `${ctx}: trace differs from the reference`)).toBe(
          JSON.stringify(reference.trace),
        );
        expect(JSON.stringify(sim.warnings), simSeedMessage(seed, `${ctx}: warnings differ`)).toBe(
          JSON.stringify(reference.warnings),
        );
        expect(JSON.stringify(sim.snapshot()), simSeedMessage(seed, `${ctx}: snapshot differs`)).toBe(
          JSON.stringify(reference.snapshot()),
        );
      }),
      fcConfig,
    );
  });
});

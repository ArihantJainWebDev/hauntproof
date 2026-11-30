import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { OPAQUE_CONDITION_DESCRIPTION, opaqueConditionKey } from "../../src/sim/conditions";
import { seededChoice } from "../../src/sim/seededChoice";
import { createSimulator } from "../../src/sim/simulator";
import type { Simulator } from "../../src/sim/types";
import type {
  Action,
  Automation,
  AutomationMode,
  CausalLink,
  Condition,
  EnvCommand,
  IR,
  Layout,
  TraceStep,
  Trigger,
} from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { commandsArb } from "./helpers/commands";
import { DELAY_MS, FOR_MS, houseArb } from "./helpers/houseGen";
import { simSeedArb, simSeedMessage } from "./helpers/seed";

// Property 15: opaque determinism (design.md, R-24). Validates Requirement 12.5.
//
// The trace records an opaque condition only as `{description, passed}` in the
// `conditions[]` of an automation step. The key "<automationId>#<conditionPath>" is
// reconstructed by walking the automation's condition tree with the same left-to-right,
// short-circuit order as sim/conditions.ts (R-38), consuming one recorded result per
// evaluated leaf. Occurrence numbers are then counted per key in trace order: every
// evaluation happens inside `handleFire`, which emits its automation step before the
// next evaluation, so trace order is evaluation order.

interface Draw {
  key: string;
  occurrence: number;
  passed: boolean;
  stepIndex: number;
  time: number;
}

/** Walks one condition, consuming recorded leaf results; pushes opaque keys with their result. */
function walk(
  c: Condition,
  path: string,
  automationId: string,
  results: CausalLink["conditions"],
  pos: { i: number },
  out: Array<{ key: string; passed: boolean }>,
): boolean {
  switch (c.kind) {
    case "state":
    case "numeric_state":
    case "opaque": {
      const r = results[pos.i];
      if (r === undefined) throw new Error(`conditions[] ran out at leaf ${automationId}#${path}`);
      pos.i += 1;
      const isOpaque = r.description === OPAQUE_CONDITION_DESCRIPTION;
      if (isOpaque !== (c.kind === "opaque")) {
        throw new Error(`conditions[] entry "${r.description}" does not match ${c.kind} leaf ${automationId}#${path}`);
      }
      if (c.kind === "opaque") out.push({ key: opaqueConditionKey(automationId, path), passed: r.passed });
      return r.passed;
    }
    case "and":
      for (let i = 0; i < c.conditions.length; i += 1) {
        if (!walk(c.conditions[i]!, `${path}.${i}`, automationId, results, pos, out)) return false;
      }
      return true;
    case "or":
      for (let i = 0; i < c.conditions.length; i += 1) {
        if (walk(c.conditions[i]!, `${path}.${i}`, automationId, results, pos, out)) return true;
      }
      return false;
    case "not":
      for (let i = 0; i < c.conditions.length; i += 1) {
        if (walk(c.conditions[i]!, `${path}.${i}`, automationId, results, pos, out)) return false;
      }
      return true;
  }
}

/** Every opaque draw in the trace as (key, occurrence, result), in evaluation order. */
function drawsOf(ir: IR, trace: readonly TraceStep[]): Draw[] {
  const byId = new Map<string, Automation>(ir.automations.map((a) => [a.id, a]));
  const counts = new Map<string, number>();
  const draws: Draw[] = [];
  for (const step of trace) {
    if (step.channel !== "automation" || step.cause === undefined) continue;
    const automation = byId.get(step.cause.automationId);
    if (automation === undefined) throw new Error(`unknown automation ${step.cause.automationId} at step ${step.index}`);
    const results = step.cause.conditions;
    const pos = { i: 0 };
    const out: Array<{ key: string; passed: boolean }> = [];
    for (let i = 0; i < automation.conditions.length; i += 1) {
      if (!walk(automation.conditions[i]!, String(i), automation.id, results, pos, out)) break;
    }
    if (pos.i !== results.length) {
      throw new Error(`step ${step.index}: ${results.length - pos.i} conditions[] entries left after the walk`);
    }
    for (const o of out) {
      const occurrence = counts.get(o.key) ?? 0;
      counts.set(o.key, occurrence + 1);
      draws.push({ key: o.key, occurrence, passed: o.passed, stepIndex: step.index, time: step.time });
    }
  }
  return draws;
}

function build(ir: IR, seed: number, layout: Layout, initialStates?: Record<string, string>): Simulator {
  const made = createSimulator(ir, { seed, layout, ...(initialStates !== undefined ? { initialStates } : {}) });
  expect(made.ok, simSeedMessage(seed, `createSimulator failed: ${made.ok ? "" : JSON.stringify(made.error)}`)).toBe(
    true,
  );
  if (!made.ok) throw new Error("unreachable: asserted above");
  return made.sim;
}

/** Step range [firstStep, endStep) of each applied command; stops after an error or runaway. */
function applyAll(sim: Simulator, commands: readonly EnvCommand[]): Array<{ firstStep: number; endStep: number }> {
  const ranges: Array<{ firstStep: number; endStep: number }> = [];
  for (const cmd of commands) {
    const res = sim.apply(cmd);
    if (!res.ok || res.outcome.kind === "runaway") break;
    ranges.push({ firstStep: res.outcome.firstStep, endStep: res.outcome.endStep });
  }
  return ranges;
}

// ---------------------------------------------------------------------------
// Part 1: the same seed gives the same choice at the same key and occurrence
// ---------------------------------------------------------------------------

describe("Property 15: opaque determinism", () => {
  it("R-24: under one seed, every (key, occurrence) draws seededChoice(seed, key, occurrence), in any run and command list", () => {
    const arb = houseArb().chain((house) =>
      fc.tuple(fc.constant(house), commandsArb(house), commandsArb(house)),
    );
    fc.assert(
      fc.property(arb, simSeedArb, ([house, list1, list2], seed) => {
        const runs = [list1, list1, list2].map((cmds) => {
          const sim = build(house.ir, seed, house.layout, house.initialStates);
          applyAll(sim, cmds);
          return drawsOf(house.ir, sim.trace);
        });
        const [first, again, other] = runs as [Draw[], Draw[], Draw[]];

        // The same inputs give the same draws.
        expect(again, simSeedMessage(seed, "same commands, same seed")).toEqual(first);

        // Each draw is the keyed choice, so it depends only on (seed, key, occurrence).
        for (const d of [...first, ...other]) {
          expect(d.passed, simSeedMessage(seed, `draw ${JSON.stringify(d)}`)).toBe(
            seededChoice(seed, d.key, d.occurrence),
          );
        }

        // A (key, occurrence) drawn under two different command lists gives the same result.
        const firstByKey = new Map(first.map((d) => [`${d.key}@${d.occurrence}`, d.passed]));
        for (const d of other) {
          const prior = firstByKey.get(`${d.key}@${d.occurrence}`);
          if (prior === undefined) continue;
          expect(d.passed, simSeedMessage(seed, `${d.key} occurrence ${d.occurrence} across command lists`)).toBe(prior);
        }
      }),
      fcConfig,
    );
  });
});

// ---------------------------------------------------------------------------
// Part 2: removing a command that does not reach a key leaves that key's choices alone
// ---------------------------------------------------------------------------
//
// "Does not reach", defined precisely for this generator. The house has two areas,
// hall and living. Every automation belongs to one area X and
// - is triggered only by `binary_sensor.X_motion` (state trigger) or by `FireOpaque`
//   on its own opaque trigger,
// - has conditions only on `binary_sensor.X_motion`, `light.X` and opaque nodes,
// - writes only `light.X` (and `delay`s).
// Commands are `Motion` per area, `FireOpaque`, and `Advance` with a fixed delta
// (never "to_next_timer", whose delta depends on every pending timer). An area-X
// command (Motion X, or FireOpaque of an area-X automation) therefore does not reach
// any opaque key of an area-Y automation, Y != X: it writes no entity a Y automation
// reads, and it does not move the clock. Under this definition the whole sequence of
// (key, occurrence, result, time) for an unreached key must be identical before and
// after removal. As a check on the definition, the removed command's step range in
// the original run must contain no draw of an unreached key.
//
// The removed command does draw for its own area's keys in many runs. A design with
// one shared random stream would then shift the other area's later choices.

const AREAS = ["hall", "living"] as const;
type AreaId = (typeof AREAS)[number];

const isolatedLayout: Layout = {
  areas: AREAS.map((id) => ({
    id,
    name: id,
    lights: [{ entityId: `light.${id}`, contributionLux: 350 }],
    luxSensors: [],
    motionSensors: [`binary_sensor.${id}_motion`],
    doors: [],
  })),
};

const ON_OFF = ["on", "off"];

function isolatedLeafArb(area: AreaId): fc.Arbitrary<Condition> {
  return fc.oneof(
    { arbitrary: fc.constant<Condition>({ kind: "opaque", reason: "unsupported condition: template" }), weight: 3 },
    {
      arbitrary: fc
        .tuple(fc.constantFrom(`binary_sensor.${area}_motion`, `light.${area}`), fc.subarray(ON_OFF, { minLength: 1 }))
        .map(([entityId, state]): Condition => ({ kind: "state", entityId, state })),
      weight: 2,
    },
  );
}

function isolatedConditionArb(area: AreaId): fc.Arbitrary<Condition> {
  const leaf = isolatedLeafArb(area);
  const compound = fc
    .record({
      kind: fc.constantFrom("and" as const, "or" as const, "not" as const),
      conditions: fc.array(leaf, { minLength: 1, maxLength: 2 }),
    })
    .map(({ kind, conditions }): Condition => ({ kind, conditions }));
  return fc.oneof({ arbitrary: leaf, weight: 2 }, { arbitrary: compound, weight: 1 });
}

function isolatedTriggerArb(area: AreaId): fc.Arbitrary<Trigger> {
  return fc
    .record({
      to: fc.option(fc.subarray(ON_OFF, { minLength: 1 }), { nil: undefined }),
      forMs: fc.option(fc.constantFrom(...FOR_MS), { nil: undefined }),
    })
    .map(({ to, forMs }): Trigger => ({
      kind: "state",
      entityIds: [`binary_sensor.${area}_motion`],
      ...(to !== undefined ? { to } : {}),
      ...(forMs !== undefined ? { for: forMs } : {}),
    }));
}

function isolatedActionArb(area: AreaId): fc.Arbitrary<Action> {
  return fc.oneof(
    {
      arbitrary: fc
        .constantFrom("light.turn_on", "light.turn_off", "light.toggle")
        .map((service): Action => ({ kind: "service", service, entityIds: [`light.${area}`] })),
      weight: 2,
    },
    { arbitrary: fc.constantFrom(...DELAY_MS).map((duration): Action => ({ kind: "delay", duration })), weight: 1 },
  );
}

interface IsolatedHouse {
  ir: IR;
  /** Area of each automation, by IR index. */
  areaOf: AreaId[];
  opaqueTriggers: Array<{ automationId: string; triggerIndex: number; area: AreaId }>;
}

const isolatedHouseArb: fc.Arbitrary<IsolatedHouse> = fc
  .array(fc.constantFrom<AreaId>(...AREAS), { minLength: 2, maxLength: 4 })
  .chain((areas) =>
    fc.tuple(
      ...areas.map((area) =>
        fc.record({
          area: fc.constant(area),
          mode: fc.constantFrom<AutomationMode>("single", "restart"),
          trigger: isolatedTriggerArb(area),
          opaqueTrigger: fc.boolean(),
          conditions: fc.array(isolatedConditionArb(area), { minLength: 1, maxLength: 3 }),
          actions: fc.array(isolatedActionArb(area), { minLength: 1, maxLength: 3 }),
        }),
      ),
    ),
  )
  .map((bodies) => {
    const opaqueTriggers: IsolatedHouse["opaqueTriggers"] = [];
    const automations: Automation[] = bodies.map((b, i) => {
      const triggers: Trigger[] = [b.trigger];
      if (b.opaqueTrigger) {
        triggers.push({ kind: "opaque", reason: "unsupported trigger: template" });
        opaqueTriggers.push({ automationId: `a${i}`, triggerIndex: 1, area: b.area });
      }
      return {
        id: `a${i}`,
        alias: `Isolated ${b.area} ${i}`,
        mode: b.mode,
        triggers,
        conditions: b.conditions,
        actions: b.actions,
      };
    });
    const total = automations.reduce((n, a) => n + a.triggers.length + a.conditions.length + a.actions.length, 0);
    return {
      ir: { automations, coverage: { supported: total, total, unsupported: [] }, diagnostics: [] },
      areaOf: bodies.map((b) => b.area),
      opaqueTriggers,
    };
  });

/** Area a command belongs to, or undefined for `Advance` (shared clock). */
function areaOfCommand(house: IsolatedHouse, cmd: EnvCommand): AreaId | undefined {
  if (cmd.kind === "Motion") return cmd.area as AreaId;
  if (cmd.kind === "FireOpaque") return house.opaqueTriggers.find((t) => t.automationId === cmd.automationId)?.area;
  return undefined;
}

function areaCommandArb(house: IsolatedHouse): fc.Arbitrary<EnvCommand> {
  const options: Array<fc.WeightedArbitrary<EnvCommand>> = [
    {
      arbitrary: fc
        .record({ area: fc.constantFrom<AreaId>(...AREAS), on: fc.boolean() })
        .map(({ area, on }): EnvCommand => ({ kind: "Motion", area, on })),
      weight: 3,
    },
  ];
  if (house.opaqueTriggers.length > 0) {
    options.push({
      arbitrary: fc
        .constantFrom(...house.opaqueTriggers)
        .map(({ automationId, triggerIndex }): EnvCommand => ({ kind: "FireOpaque", automationId, triggerIndex })),
      weight: 1,
    });
  }
  return fc.oneof(...options);
}

function isolatedCommandArb(house: IsolatedHouse): fc.Arbitrary<EnvCommand> {
  return fc.oneof(
    { arbitrary: areaCommandArb(house), weight: 3 },
    {
      arbitrary: fc
        .constantFrom(1_000, 5_000, 30_000, 120_000)
        .map((deltaMs): EnvCommand => ({ kind: "Advance", deltaMs })),
      weight: 2,
    },
  );
}

const removalCaseArb = isolatedHouseArb.chain((house) =>
  fc.record({
    house: fc.constant(house),
    before: fc.array(isolatedCommandArb(house), { maxLength: 8 }),
    removed: areaCommandArb(house),
    after: fc.array(isolatedCommandArb(house), { maxLength: 8 }),
  }),
);

interface RemovalCase {
  house: IsolatedHouse;
  before: EnvCommand[];
  removed: EnvCommand;
  after: EnvCommand[];
}

/** What one removal check saw, for the fixed example and the logged counts. */
interface RemovalCheck {
  /** The removed command drew opaque choices itself (for its own area's keys). */
  discriminating: boolean;
  /** Draws of unreached keys compared between the two runs. */
  unreachedDraws: number;
}

/** Checks Property 15 part 2 for one case. */
function checkRemoval({ house, before, removed, after }: RemovalCase, seed: number): RemovalCheck {
  const removedArea = areaOfCommand(house, removed)!;
  const full = [...before, removed, ...after];
  const reduced = [...before, ...after];

  const simA = build(house.ir, seed, isolatedLayout);
  const rangesA = applyAll(simA, full);
  const simB = build(house.ir, seed, isolatedLayout);
  const rangesB = applyAll(simB, reduced);
  // The generator has no feedback loop, so every command applies.
  expect(rangesA.length, simSeedMessage(seed, "original run stopped early")).toBe(full.length);
  expect(rangesB.length, simSeedMessage(seed, "reduced run stopped early")).toBe(reduced.length);

  const unreachedIds = new Set(house.ir.automations.filter((_, i) => house.areaOf[i] !== removedArea).map((a) => a.id));
  const isUnreached = (key: string): boolean => unreachedIds.has(key.slice(0, key.indexOf("#")));

  const drawsA = drawsOf(house.ir, simA.trace);
  const drawsB = drawsOf(house.ir, simB.trace);

  // Check on the definition: the removed command's own steps draw no unreached key.
  const range = rangesA[before.length]!;
  const inRange = drawsA.filter((d) => d.stepIndex >= range.firstStep && d.stepIndex < range.endStep);
  expect(
    inRange.filter((d) => isUnreached(d.key)),
    simSeedMessage(seed, `removed ${JSON.stringify(removed)} drew an unreached key`),
  ).toEqual([]);

  const project = (ds: Draw[]) =>
    ds.filter((d) => isUnreached(d.key)).map(({ key, occurrence, passed, time }) => ({ key, occurrence, passed, time }));
  const projectedA = project(drawsA);
  expect(project(drawsB), simSeedMessage(seed, `after removing ${JSON.stringify(removed)} at index ${before.length}`)).toEqual(
    projectedA,
  );
  return { discriminating: inRange.length > 0, unreachedDraws: projectedA.length };
}

describe("Property 15: opaque determinism, removing a command", () => {
  it("R-24: removing an area-X command leaves every (key, occurrence, result, time) of area-Y opaque keys unchanged", () => {
    let runs = 0;
    let discriminating = 0;
    fc.assert(
      fc.property(removalCaseArb, simSeedArb, (c, seed) => {
        runs += 1;
        if (checkRemoval(c, seed).discriminating) discriminating += 1;
      }),
      fcConfig,
    );
    // Logged only: the count depends on fast-check's seed. A removed command that draws
    // opaque choices itself is covered deterministically by the fixed example below.
    console.info(`Property 15 (removal): ${discriminating} of ${runs} runs removed a command that drew opaque choices`);
  });

  it("R-24 non-vacuity (fixed example): removing Motion hall on, which draws hall's opaque key, leaves living's draws unchanged", () => {
    const seed = 7;
    const motionLight = (area: AreaId, i: number): Automation => ({
      id: `a${i}`,
      alias: `Isolated ${area} ${i}`,
      mode: "single",
      triggers: [{ kind: "state", entityIds: [`binary_sensor.${area}_motion`], to: ["on"] }],
      conditions: [{ kind: "opaque", reason: "unsupported condition: template" }],
      actions: [{ kind: "service", service: "light.turn_on", entityIds: [`light.${area}`] }],
    });
    const house: IsolatedHouse = {
      ir: { automations: [motionLight("hall", 0), motionLight("living", 1)], coverage: { supported: 6, total: 6, unsupported: [] }, diagnostics: [] },
      areaOf: ["hall", "living"],
      opaqueTriggers: [],
    };
    const result = checkRemoval(
      {
        house,
        before: [],
        removed: { kind: "Motion", area: "hall", on: true },
        after: [
          { kind: "Advance", deltaMs: 1_000 },
          { kind: "Motion", area: "living", on: true },
        ],
      },
      seed,
    );
    expect(result, simSeedMessage(seed, "removal check")).toEqual({ discriminating: true, unreachedDraws: 1 });
  });
});

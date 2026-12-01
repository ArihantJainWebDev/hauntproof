/**
 * fast-check arbitraries for small generated houses, for simulator property tests.
 * Source: .kiro/specs/temporal-simulator/tasks.md, task 8.1.
 *
 * IRs are built directly (not via YAML) together with a matching `Layout`. A house has
 * one or two areas, a few extra entities and one to three automations, so properties
 * run fast. Generated `for:` and `delay` durations come from fixed lists of finite,
 * non-negative values (zero included: no wait, R-18 and R-42), so a generated IR never makes
 * `createSimulator` return `invalid_duration`. Automation ids are `a0`, `a1`, ... by
 * position, so it never returns `duplicate_automation_id` either.
 */

import fc from "fast-check";
import type {
  Action,
  Area,
  Automation,
  AutomationMode,
  Condition,
  CoverageItem,
  IR,
  Layout,
  Trigger,
} from "../../../src/types";

export const AREA_IDS = ["hall", "living", "kitchen"] as const;
export const EXTRA_ENTITIES = ["switch.fan", "input_boolean.guest", "lock.front"] as const;
export const PERSONS = ["alice", "bob"] as const;

/** Trigger `for:` values in ms. Finite and non-negative; zero included: no wait, R-18 and R-42. */
export const FOR_MS = [0, 1_000, 2_000, 5_000, 10_000, 60_000] as const;
/** `delay` values in ms. Finite and non-negative; zero included: no wait, R-18 and R-42. */
export const DELAY_MS = [0, 1_000, 2_000, 5_000, 10_000, 30_000] as const;
/** numeric_state thresholds, chosen around the stub port's ambient levels (5, 80, 600). */
export const THRESHOLDS: ReadonlyArray<{ above?: number; below?: number }> = [
  { above: 300 },
  { below: 50 },
  { above: 50, below: 300 },
];
/** Default light contribution (03 §3.3). Unused by M2, carried for M3 layouts. */
export const LIGHT_CONTRIBUTION_LUX = 350;

/** Entity ids of one generated house, grouped by role. */
export interface EntityPools {
  areaIds: string[];
  lights: string[];
  luxSensors: string[];
  motionSensors: string[];
  doors: string[];
  /** Entities with on/off services: lights, `switch.*`, `input_boolean.*`. */
  switchable: string[];
  locks: string[];
  /** Person names (entity `person.<name>`). */
  persons: string[];
  /** Every entity a `state` trigger or condition may name (all but lux sensors). */
  stateEntities: string[];
}

export interface GeneratedHouse {
  ir: IR;
  layout: Layout;
  /**
   * Registers the person entities in the state store at their R-26 default
   * (`not_home`), because persons are not in the layout. Pass it to `createSimulator`.
   */
  initialStates: Record<string, string>;
  pools: EntityPools;
  /** Every opaque trigger in the IR, in IR order. `FireOpaque` may only name these. */
  opaqueTriggers: Array<{ automationId: string; triggerIndex: number }>;
}

export interface HouseGenOptions {
  /** Upper bound on automations. Default 3. */
  maxAutomations?: number;
  /** Include opaque triggers, conditions and actions. Default true. */
  allowOpaque?: boolean;
}

/** States the simulator can produce for an entity of this domain (R-26, R-27, R-28). */
export function statesFor(entityId: string): string[] {
  const domain = entityId.slice(0, entityId.indexOf("."));
  switch (domain) {
    case "lock":
      return ["locked", "unlocked"];
    case "person":
      return ["home", "not_home"];
    default:
      return ["on", "off"];
  }
}

function unionStates(entityIds: readonly string[]): string[] {
  const out: string[] = [];
  for (const id of entityIds) {
    for (const s of statesFor(id)) if (!out.includes(s)) out.push(s);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

function makeArea(id: string, hasLux: boolean, hasDoor: boolean): Area {
  return {
    id,
    name: id,
    lights: [{ entityId: `light.${id}`, contributionLux: LIGHT_CONTRIBUTION_LUX }],
    luxSensors: hasLux ? [`sensor.${id}_lux`] : [],
    motionSensors: [`binary_sensor.${id}_motion`],
    doors: hasDoor ? [`binary_sensor.${id}_door`] : [],
  };
}

/** One or two areas, each with a light and a motion sensor, and optionally a lux sensor and a door. */
export const layoutArb: fc.Arbitrary<Layout> = fc
  .subarray([...AREA_IDS], { minLength: 1, maxLength: 2 })
  .chain((ids) =>
    fc
      .array(fc.tuple(fc.boolean(), fc.boolean()), { minLength: ids.length, maxLength: ids.length })
      .map((flags) => ({ areas: ids.map((id, i) => makeArea(id, flags[i]![0], flags[i]![1])) })),
  );

export function poolsOf(layout: Layout, extras: readonly string[], persons: readonly string[]): EntityPools {
  const lights = layout.areas.flatMap((a) => a.lights.map((l) => l.entityId));
  const luxSensors = layout.areas.flatMap((a) => a.luxSensors);
  const motionSensors = layout.areas.flatMap((a) => a.motionSensors);
  const doors = layout.areas.flatMap((a) => a.doors);
  const switchable = [...lights, ...extras.filter((e) => !e.startsWith("lock."))];
  const locks = extras.filter((e) => e.startsWith("lock."));
  const personIds = persons.map((p) => `person.${p}`);
  return {
    areaIds: layout.areas.map((a) => a.id),
    lights,
    luxSensors,
    motionSensors,
    doors,
    switchable,
    locks,
    persons: [...persons],
    stateEntities: [...motionSensors, ...doors, ...switchable, ...locks, ...personIds],
  };
}

// ---------------------------------------------------------------------------
// Triggers, conditions, actions
// ---------------------------------------------------------------------------

const opaqueReason = fc.constantFrom("unsupported trigger: template", "unsupported trigger: time", "unsupported: sun");

function stateTriggerArb(pools: EntityPools): fc.Arbitrary<Trigger> {
  return fc.subarray(pools.stateEntities, { minLength: 1, maxLength: 2 }).chain((entityIds) => {
    const states = unionStates(entityIds);
    return fc
      .record({
        from: fc.option(fc.subarray(states, { minLength: 1 }), { nil: undefined }),
        to: fc.option(fc.subarray(states, { minLength: 1 }), { nil: undefined }),
        forMs: fc.option(fc.constantFrom(...FOR_MS), { nil: undefined }),
      })
      .map(({ from, to, forMs }): Trigger => ({
        kind: "state",
        entityIds,
        ...(from !== undefined ? { from } : {}),
        ...(to !== undefined ? { to } : {}),
        ...(forMs !== undefined ? { for: forMs } : {}),
      }));
  });
}

function numericTriggerArb(pools: EntityPools): fc.Arbitrary<Trigger> {
  return fc
    .record({
      entityIds: fc.subarray(pools.luxSensors, { minLength: 1 }),
      threshold: fc.constantFrom(...THRESHOLDS),
      forMs: fc.option(fc.constantFrom(...FOR_MS), { nil: undefined }),
    })
    .map(({ entityIds, threshold, forMs }): Trigger => ({
      kind: "numeric_state",
      entityIds,
      ...threshold,
      ...(forMs !== undefined ? { for: forMs } : {}),
    }));
}

function triggerArb(pools: EntityPools, allowOpaque: boolean): fc.Arbitrary<Trigger> {
  const options: Array<fc.WeightedArbitrary<Trigger>> = [{ arbitrary: stateTriggerArb(pools), weight: 4 }];
  if (pools.luxSensors.length > 0) options.push({ arbitrary: numericTriggerArb(pools), weight: 3 });
  if (allowOpaque) {
    options.push({ arbitrary: opaqueReason.map((reason): Trigger => ({ kind: "opaque", reason })), weight: 1 });
  }
  return fc.oneof(...options);
}

function leafConditionArb(pools: EntityPools, allowOpaque: boolean): fc.Arbitrary<Condition> {
  const stateCond = fc
    .constantFrom(...pools.stateEntities)
    .chain((entityId) =>
      fc
        .subarray(statesFor(entityId), { minLength: 1 })
        .map((state): Condition => ({ kind: "state", entityId, state })),
    );
  const options: Array<fc.WeightedArbitrary<Condition>> = [{ arbitrary: stateCond, weight: 3 }];
  if (pools.luxSensors.length > 0) {
    const numericCond = fc
      .record({ entityId: fc.constantFrom(...pools.luxSensors), threshold: fc.constantFrom(...THRESHOLDS) })
      .map(({ entityId, threshold }): Condition => ({ kind: "numeric_state", entityId, ...threshold }));
    options.push({ arbitrary: numericCond, weight: 2 });
  }
  if (allowOpaque) {
    options.push({
      arbitrary: fc.constantFrom("unsupported condition: time", "unsupported condition: template").map(
        (reason): Condition => ({ kind: "opaque", reason }),
      ),
      weight: 1,
    });
  }
  return fc.oneof(...options);
}

/** A leaf, or one `and`/`or`/`not` over one or two leaves (depth at most 2). */
function conditionArb(pools: EntityPools, allowOpaque: boolean): fc.Arbitrary<Condition> {
  const leaf = leafConditionArb(pools, allowOpaque);
  const compound = fc
    .record({
      kind: fc.constantFrom("and" as const, "or" as const, "not" as const),
      conditions: fc.array(leaf, { minLength: 1, maxLength: 2 }),
    })
    .map(({ kind, conditions }): Condition => ({ kind, conditions }));
  return fc.oneof({ arbitrary: leaf, weight: 3 }, { arbitrary: compound, weight: 1 });
}

function servicesFor(entityId: string): string[] {
  const domain = entityId.slice(0, entityId.indexOf("."));
  if (domain === "lock") return ["lock.lock", "lock.unlock"];
  return [`${domain}.turn_on`, `${domain}.turn_off`, `${domain}.toggle`];
}

function actionArb(pools: EntityPools, allowOpaque: boolean): fc.Arbitrary<Action> {
  const targets = [...pools.switchable, ...pools.locks];
  const service = fc
    .constantFrom(...targets)
    .chain((entityId) =>
      fc.constantFrom(...servicesFor(entityId)).map((s): Action => ({ kind: "service", service: s, entityIds: [entityId] })),
    );
  // An unsupported service: a warning and no write (Requirement 8.6).
  const unsupported = fc
    .constantFrom(...pools.lights)
    .map((entityId): Action => ({ kind: "service", service: "light.blink", entityIds: [entityId] }));
  const delay = fc.constantFrom(...DELAY_MS).map((duration): Action => ({ kind: "delay", duration }));
  const options: Array<fc.WeightedArbitrary<Action>> = [
    { arbitrary: service, weight: 6 },
    { arbitrary: delay, weight: 3 },
    { arbitrary: unsupported, weight: 1 },
  ];
  if (allowOpaque) {
    options.push({
      arbitrary: fc.constant<Action>({ kind: "opaque", reason: "unsupported action: choose" }),
      weight: 1,
    });
  }
  return fc.oneof(...options);
}

interface AutomationBody {
  mode: AutomationMode;
  triggers: Trigger[];
  conditions: Condition[];
  actions: Action[];
}

function automationBodyArb(pools: EntityPools, allowOpaque: boolean): fc.Arbitrary<AutomationBody> {
  return fc.record({
    mode: fc.constantFrom<AutomationMode>("single", "restart", "queued", "parallel"),
    triggers: fc.array(triggerArb(pools, allowOpaque), { minLength: 1, maxLength: 2 }),
    conditions: fc.array(conditionArb(pools, allowOpaque), { maxLength: 2 }),
    actions: fc.array(actionArb(pools, allowOpaque), { minLength: 1, maxLength: 4 }),
  });
}

// ---------------------------------------------------------------------------
// House
// ---------------------------------------------------------------------------

function opaqueConditions(conditions: readonly Condition[]): number {
  let n = 0;
  for (const c of conditions) {
    if (c.kind === "opaque") n += 1;
    else if (c.kind === "and" || c.kind === "or" || c.kind === "not") n += opaqueConditions(c.conditions);
  }
  return n;
}

function buildHouse(layout: Layout, pools: EntityPools, bodies: readonly AutomationBody[]): GeneratedHouse {
  const automations: Automation[] = bodies.map((b, i) => ({
    id: `a${i}`,
    alias: `Generated automation ${i}`,
    mode: b.mode,
    ...(b.mode === "queued" || b.mode === "parallel" ? { modeApproximated: true } : {}),
    triggers: b.triggers,
    conditions: b.conditions,
    actions: b.actions,
  }));

  const unsupported: CoverageItem[] = [];
  let total = 0;
  const opaqueTriggers: GeneratedHouse["opaqueTriggers"] = [];
  for (const a of automations) {
    total += a.triggers.length + a.conditions.length + a.actions.length;
    a.triggers.forEach((t, ti) => {
      if (t.kind !== "opaque") return;
      opaqueTriggers.push({ automationId: a.id, triggerIndex: ti });
      unsupported.push({ automationId: a.id, reason: t.reason });
    });
    for (let k = 0; k < opaqueConditions(a.conditions); k += 1) {
      unsupported.push({ automationId: a.id, reason: "opaque condition" });
    }
    for (const act of a.actions) {
      if (act.kind === "opaque") unsupported.push({ automationId: a.id, reason: act.reason });
    }
  }

  const initialStates: Record<string, string> = {};
  for (const p of pools.persons) initialStates[`person.${p}`] = "not_home";

  return {
    ir: {
      automations,
      coverage: { supported: Math.max(0, total - unsupported.length), total, unsupported },
      diagnostics: [],
    },
    layout,
    initialStates,
    pools,
    opaqueTriggers,
  };
}

/** A small generated house: IR, matching layout, initial states and entity pools. */
export function houseArb(options: HouseGenOptions = {}): fc.Arbitrary<GeneratedHouse> {
  const maxAutomations = options.maxAutomations ?? 3;
  const allowOpaque = options.allowOpaque ?? true;
  return fc
    .record({
      layout: layoutArb,
      extras: fc.subarray([...EXTRA_ENTITIES]),
      persons: fc.subarray([...PERSONS], { maxLength: 1 }),
    })
    .chain(({ layout, extras, persons }) => {
      const pools = poolsOf(layout, extras, persons);
      return fc
        .array(automationBodyArb(pools, allowOpaque), { minLength: 1, maxLength: maxAutomations })
        .map((bodies) => buildHouse(layout, pools, bodies));
    });
}

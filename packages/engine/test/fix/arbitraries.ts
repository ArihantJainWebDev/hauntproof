/**
 * Shared fast-check generators for the fix-and-reverify tests (task 1.2).
 *
 * What is generated:
 * - Layouts with areas, lux sensors, motion sensors, doors and lights. Some lights have
 *   no `contributionLux` (Requirement 4.3).
 * - Assumptions with varied `ambientLux` and `defaultLightContributionLux`.
 * - The hysteresis value of an area (Highest_Ambient_Lux + Area_Light_Sum +
 *   HYSTERESIS_MARGIN_LUX) and `numeric_state` lux thresholds placed on both sides of it.
 * - Automation YAML documents in legacy (`trigger`/`platform`/`service`) and modern
 *   (`triggers`/`trigger`/`action`) syntax, chosen per automation, with and without
 *   comments, in all three input shapes (top-level list, single mapping, `automation:` key
 *   with a list). Each automation is kept as a syntax-neutral `GenAutomation`, so a test can
 *   re-render it or compute the IR it should parse to (`expectedAutomation`).
 * - Counterexample traces in which flips of one entity are caused by different triggers,
 *   with noise steps that are not Automation_Flips (manual toggles, same-state writes,
 *   first writes, ignored runs, flips of another entity).
 * - A synthetic `Finding` built on such a trace, and a full fix scenario that combines a
 *   house, its YAML and a finding.
 *
 * Generators never guarantee that a given case occurs. `logCounts` prints case counts for
 * information only and never asserts on them (Requirement 16.7).
 */

import fc from "fast-check";
import { DEFAULT_ASSUMPTIONS, effectiveContribution } from "../../src/env";
import { GHOST_LABEL } from "../../src/explore/findings";
import { HYSTERESIS_MARGIN_LUX } from "../../src/fix/constants";
import type {
  Action,
  AmbientLevel,
  Assumptions,
  Automation,
  AutomationMode,
  CausalLink,
  Condition,
  Counterexample,
  EnvCommand,
  Finding,
  Layout,
  Monitor,
  NumericStateCondition,
  NumericStateTrigger,
  StateTrigger,
  TraceStep,
  Trigger,
} from "../../src/types";
import { envStep, sensorStep, stateStep } from "../explore/helpers/steps";

// ---------------------------------------------------------------------------
// Generator counts (information only)
// ---------------------------------------------------------------------------

/** Adds one to `counts[key]`. */
export function tally(counts: Record<string, number>, key: string): void {
  counts[key] = (counts[key] ?? 0) + 1;
}

/**
 * Prints generator case counts for information only (Requirement 16.7). It never asserts:
 * a property must not depend on a random generator producing a particular case.
 */
export function logCounts(label: string, counts: Readonly<Record<string, number>>): void {
  const body = Object.keys(counts)
    .sort()
    .map((k) => `${k}=${counts[k]}`)
    .join(", ");
  console.info(`[generator counts, information only] ${label}: ${body === "" ? "(none)" : body}`);
}

// ---------------------------------------------------------------------------
// Layouts
// ---------------------------------------------------------------------------

/** A layout light. `contributionLux` may be absent, as in an unvalidated `layout.json`. */
export interface GenLight {
  entityId: string;
  contributionLux?: number;
}

export interface GenArea {
  id: string;
  name: string;
  lights: GenLight[];
  luxSensors: string[];
  motionSensors: string[];
  doors: string[];
}

export interface GenLayout {
  areas: GenArea[];
  /** The same areas as a frozen `Layout` (see `toLayout`). */
  layout: Layout;
}

/**
 * The frozen `Area` type makes `contributionLux` required because the layout loader fills
 * it in. Requirement 4.3 covers a light without one, and `effectiveContribution` accepts
 * that shape, so generated lights may omit it and the value is cast here.
 */
export function toLayout(areas: readonly GenArea[]): Layout {
  return {
    areas: areas.map((a) => ({
      id: a.id,
      name: a.name,
      lights: a.lights.map((l) => ({ ...l })),
      luxSensors: [...a.luxSensors],
      motionSensors: [...a.motionSensors],
      doors: [...a.doors],
    })),
  } as Layout;
}

function areaArb(i: number): fc.Arbitrary<GenArea> {
  return fc
    .record({
      lightCount: fc.integer({ min: 1, max: 3 }),
      contributions: fc.array(fc.option(fc.integer({ min: 0, max: 800 }), { nil: undefined }), {
        minLength: 3,
        maxLength: 3,
      }),
      hasLux: fc.constantFrom(true, true, false),
      hasMotion: fc.constantFrom(true, true, false),
      hasDoor: fc.boolean(),
    })
    .map(({ lightCount, contributions, hasLux, hasMotion, hasDoor }) => ({
      id: `area_${i}`,
      name: `Area ${i}`,
      lights: Array.from({ length: lightCount }, (_, j) => {
        const light: GenLight = { entityId: `light.area_${i}_${j}` };
        const c = contributions[j];
        if (c !== undefined) light.contributionLux = c;
        return light;
      }),
      luxSensors: hasLux ? [`sensor.area_${i}_lux`] : [],
      motionSensors: hasMotion ? [`binary_sensor.area_${i}_motion`] : [],
      doors: hasDoor ? [`binary_sensor.area_${i}_door`] : [],
    }));
}

/** 1 to 3 areas. Every lux sensor belongs to exactly one area. */
export function layoutArb(): fc.Arbitrary<GenLayout> {
  return fc
    .integer({ min: 1, max: 3 })
    .chain((n) => fc.tuple(...Array.from({ length: n }, (_, i) => areaArb(i))))
    .map((areas) => ({ areas, layout: toLayout(areas) }));
}

// ---------------------------------------------------------------------------
// Assumptions and the hysteresis value
// ---------------------------------------------------------------------------

export const AMBIENT_LEVELS: readonly AmbientLevel[] = ["dark", "dusk", "day"];

/** A fresh, mutable copy of DEFAULT_ASSUMPTIONS. */
export function defaultAssumptions(): Assumptions {
  return { ...DEFAULT_ASSUMPTIONS, ambientLux: { ...DEFAULT_ASSUMPTIONS.ambientLux } };
}

/**
 * The defaults, or varied `ambientLux` levels (in any order, so the highest level is not
 * always `day`) and a varied `defaultLightContributionLux`.
 */
export function assumptionsArb(): fc.Arbitrary<Assumptions> {
  const level = fc.integer({ min: 0, max: 1500 });
  const varied = fc
    .record({ dark: level, dusk: level, day: level, contribution: fc.integer({ min: 0, max: 800 }) })
    .map(({ dark, dusk, day, contribution }) => ({
      ...defaultAssumptions(),
      ambientLux: { dark, dusk, day },
      defaultLightContributionLux: contribution,
    }));
  return fc.oneof(
    fc.constant(null).map(() => defaultAssumptions()),
    varied,
  );
}

export interface HysteresisValue {
  /** Highest_Ambient_Lux + Area_Light_Sum + HYSTERESIS_MARGIN_LUX. */
  value: number;
  highestAmbientLux: number;
  /** Every level whose ambient lux equals the highest, in dark, dusk, day order. */
  highestLevels: AmbientLevel[];
  areaLightSum: number;
  /** Each light's effective contribution, in area order. */
  contributions: Array<{ entityId: string; lux: number }>;
}

/** Computed with the environment model's own `effectiveContribution` (Requirement 4.3). */
export function hysteresisValueOf(
  area: { lights: ReadonlyArray<{ entityId: string; contributionLux?: number }> },
  assumptions: Pick<Assumptions, "ambientLux" | "defaultLightContributionLux">,
): HysteresisValue {
  const highestAmbientLux = Math.max(...AMBIENT_LEVELS.map((l) => assumptions.ambientLux[l]));
  const highestLevels = AMBIENT_LEVELS.filter((l) => assumptions.ambientLux[l] === highestAmbientLux);
  const contributions = area.lights.map((l) => ({ entityId: l.entityId, lux: effectiveContribution(l, assumptions) }));
  const areaLightSum = contributions.reduce((sum, c) => sum + c.lux, 0);
  return {
    value: highestAmbientLux + areaLightSum + HYSTERESIS_MARGIN_LUX,
    highestAmbientLux,
    highestLevels,
    areaLightSum,
    contributions,
  };
}

/** Where a threshold sits relative to the hysteresis value. */
export type Side = "below" | "equal" | "above";

export interface LuxThresholds {
  above: number;
  aboveSide: Side;
  below?: number;
  belowSide?: Side;
}

/** An integer strictly below, equal to, or strictly above `value` (value >= 1). */
function sideArb(value: number): fc.Arbitrary<{ n: number; side: Side }> {
  const options: Array<fc.Arbitrary<{ n: number; side: Side }>> = [
    fc.constant({ n: value, side: "equal" as const }),
    fc.integer({ min: value + 1, max: value + 1000 }).map((n) => ({ n, side: "above" as const })),
  ];
  if (value >= 1) {
    options.push(fc.integer({ min: Math.max(0, value - 1000), max: value - 1 }).map((n) => ({ n, side: "below" as const })));
  }
  return fc.oneof(...options);
}

/**
 * `above` (and optionally `below`) placed below, at or above the hysteresis value, so
 * both the applicable and the Not_Applicable cases of Requirement 4.5 and 4.6 occur.
 */
export function luxThresholdArb(value: number): fc.Arbitrary<LuxThresholds> {
  return fc.tuple(sideArb(value), fc.option(sideArb(value), { nil: undefined })).map(([a, b]) => {
    const t: LuxThresholds = { above: a.n, aboveSide: a.side };
    if (b !== undefined) {
      t.below = b.n;
      t.belowSide = b.side;
    }
    return t;
  });
}

// ---------------------------------------------------------------------------
// Syntax-neutral automations
// ---------------------------------------------------------------------------

export type Syntax = "legacy" | "modern";
export type DocShape = "list" | "single-mapping" | "automation-key";

/** A duration as written in YAML, and the milliseconds the parser reads from it. */
export interface GenDuration {
  yaml: string;
  ms: number;
}

export type GenTrigger =
  | { kind: "state"; entityId: string; from?: string; to?: string; for?: GenDuration }
  | { kind: "numeric_state"; entityId: string; above?: number; below?: number; for?: GenDuration };

export type GenCondition =
  | { kind: "state"; entityId: string; state: string }
  | { kind: "numeric_state"; entityId: string; above?: number; below?: number };

/**
 * One action. `comment` is an own-line comment rendered just before the action item. In a
 * `GenBody` (before `houseArb` numbers the comments) it holds only the comment word; in a
 * `GenAutomation` it is the full comment text starting with "#".
 */
export type GenAction =
  | {
      kind: "service";
      service: string;
      entityId: string;
      /** `target: entity_id:` vs bare `entity_id:`. */
      target: boolean;
      comment?: string;
    }
  | { kind: "delay"; duration: GenDuration; comment?: string };

/** How the automation was generated. Information only: tests decide applicability themselves. */
export type GenRole = "motion_light" | "motion_clear" | "lux_off" | "lux_on" | "vacant_off" | "distractor";

/** Full comment texts, each starting with "#". */
export interface GenComments {
  /** Own line before the automation. */
  before?: string;
  /** Own line before the triggers key. */
  beforeTriggers?: string;
  /** Trailing comment on the alias line. */
  alias?: string;
}

/** Recorded for a `lux_off` automation: the numeric trigger whose `above` was placed. */
export interface GenHysteresisMeta {
  triggerIndex: number;
  sensor: string;
  areaId: string;
  hysteresis: HysteresisValue;
  thresholds: LuxThresholds;
  /** True when the turn_off targets a light in the same area. */
  offLightInArea: boolean;
}

export interface GenBody {
  role: GenRole;
  areaId?: string;
  mode?: AutomationMode;
  triggers: GenTrigger[];
  conditions: GenCondition[];
  actions: GenAction[];
  hysteresis?: GenHysteresisMeta;
}

export interface GenAutomation extends GenBody {
  id: string;
  alias?: string;
  syntax: Syntax;
  comments: GenComments;
}

export interface GenDocument {
  shape: DocShape;
  /** Own-line comment at the top of the file. */
  header?: string;
  automations: GenAutomation[];
  text: string;
  /** Every comment text in `text`, in order. */
  comments: string[];
}

const durationArb: fc.Arbitrary<GenDuration> = fc.oneof(
  fc.integer({ min: 1, max: 600 }).map((s) => ({ yaml: String(s), ms: s * 1000 })),
  fc
    .tuple(fc.integer({ min: 0, max: 2 }), fc.integer({ min: 0, max: 59 }), fc.integer({ min: 0, max: 59 }))
    .filter(([h, m, s]) => h + m + s > 0)
    .map(([h, m, s]) => ({
      yaml: JSON.stringify([h, m, s].map((x) => String(x).padStart(2, "0")).join(":")),
      ms: ((h * 60 + m) * 60 + s) * 1000,
    })),
);

const modeArb: fc.Arbitrary<AutomationMode | undefined> = fc.constantFrom<AutomationMode | undefined>(
  "single",
  "single",
  "restart",
  "queued",
  "parallel",
  undefined,
);

const ALIAS_WORDS = ["Hall", "Living", "lamp", "motion", "night", "porch", "dim", "evening", "light", "room"];
const aliasArb: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(...ALIAS_WORDS), { minLength: 1, maxLength: 3 })
  .map((w) => w.join(" "))
  .map((s) => s.charAt(0).toUpperCase() + s.slice(1));

const COMMENT_WORDS = ["note", "keep", "kitchen", "todo", "check", "old", "evening"];

/** Entities the distractor automations may use, collected from the layout. */
interface Pools {
  lights: string[];
  binarySensors: string[];
  luxSensors: string[];
}

function poolsOf(areas: readonly GenArea[]): Pools {
  return {
    lights: areas.flatMap((a) => a.lights.map((l) => l.entityId)),
    binarySensors: areas.flatMap((a) => [...a.motionSensors, ...a.doors]),
    luxSensors: areas.flatMap((a) => a.luxSensors),
  };
}

function service(serviceName: string, entityId: string, target: boolean): GenAction {
  return { kind: "service", service: serviceName, entityId, target };
}

/**
 * A motion light: state trigger `to: "on"` on the area's motion sensor, turn_on, usually a
 * fixed delay, then turn_off. Variants break the restart_mode or motion-clear rules:
 * no delay, a turn_off on a light that was not turned on, or a trailing action.
 */
function motionLightArb(area: GenArea): fc.Arbitrary<GenBody> {
  const motion = area.motionSensors[0]!;
  return fc
    .record({
      mode: modeArb,
      withFrom: fc.boolean(),
      hasDelay: fc.constantFrom(true, true, true, false),
      delay: durationArb,
      offOther: fc.constantFrom(false, false, true),
      trailing: fc.constantFrom(false, false, false, true),
      target: fc.boolean(),
    })
    .map(({ mode, withFrom, hasDelay, delay, offOther, trailing, target }) => {
      const on = area.lights[0]!.entityId;
      const off = offOther && area.lights.length > 1 ? area.lights[1]!.entityId : on;
      const trigger: GenTrigger = { kind: "state", entityId: motion, to: "on" };
      if (withFrom) trigger.from = "off";
      const actions: GenAction[] = [service("light.turn_on", on, target)];
      if (hasDelay) actions.push({ kind: "delay", duration: delay });
      actions.push(service("light.turn_off", off, target));
      if (trailing) actions.push(service("input_boolean.turn_off", `input_boolean.${area.id}_busy`, target));
      const body: GenBody = { role: "motion_light", areaId: area.id, triggers: [trigger], conditions: [], actions };
      if (mode !== undefined) body.mode = mode;
      return body;
    });
}

/**
 * Delay forms a motion-clear automation may use, with the milliseconds the parser reads:
 * seconds as a number (whole or fractional), `"HH:MM:SS"`, a flow mapping of minutes and
 * seconds, and (rarely) a mapping whose milliseconds are not whole, which the template
 * cannot write as `"HH:MM:SS[.mmm]"` and so moves the delay value node to `for:`.
 * The ms are computed the way `convertDuration` computes them.
 */
const motionClearDelayArb: fc.Arbitrary<GenDuration> = fc.oneof(
  { weight: 3, arbitrary: fc.integer({ min: 1, max: 900 }).map((s) => ({ yaml: String(s), ms: s * 1000 })) },
  {
    weight: 1,
    arbitrary: fc
      .tuple(fc.integer({ min: 0, max: 120 }), fc.constantFrom(1, 2, 5))
      .map(([whole, tenth]) => {
        const yaml = `${whole}.${tenth}`;
        // The same double the YAML parser reads for the plain float.
        return { yaml, ms: Number(yaml) * 1000 };
      }),
  },
  {
    weight: 3,
    arbitrary: fc
      .tuple(fc.integer({ min: 0, max: 1 }), fc.integer({ min: 0, max: 59 }), fc.integer({ min: 0, max: 59 }))
      .filter(([h, m, s]) => h + m + s > 0)
      .map(([h, m, s]) => ({
        yaml: JSON.stringify([h, m, s].map((x) => String(x).padStart(2, "0")).join(":")),
        ms: ((h * 60 + m) * 60 + s) * 1000,
      })),
  },
  {
    weight: 2,
    arbitrary: fc
      .tuple(fc.integer({ min: 0, max: 30 }), fc.integer({ min: 0, max: 59 }))
      .filter(([m, s]) => m + s > 0)
      .map(([m, s]) => ({ yaml: `{ minutes: ${m}, seconds: ${s} }`, ms: 0 + m * 60_000 + s * 1000 })),
  },
  {
    weight: 1,
    arbitrary: fc.integer({ min: 1, max: 30 }).map((s) => ({
      yaml: `{ seconds: ${s}, milliseconds: 0.5 }`,
      ms: 0 + s * 1000 + 0.5 * 1,
    })),
  },
);

/** How a motion-clear automation is built; every variant except `match` breaks Requirement 17.1. */
type MotionClearVariant = "match" | "extra_delay" | "trailing" | "off_not_on" | "no_delay" | "off_before_delay";

/**
 * A motion light shaped for the `motion_clear_off` template (Requirement 17.1): a `state`
 * trigger `to: "on"` on the area's motion sensor, `turn_on` of one or two lights or
 * switches, optionally a helper action, the automation's only fixed `delay` (in several
 * forms), then a `turn_off` of an entity turned on earlier. Own-line comments may sit before
 * the delay and the turn_off (their words; `houseArb` numbers them). Near-miss variants
 * add a second delay, a trailing action, a turn_off of an entity that was not turned on,
 * no delay, or the turn_off before the delay. The variant is information only.
 */
function motionClearArb(area: GenArea): fc.Arbitrary<GenBody> {
  const motion = area.motionSensors[0]!;
  return fc
    .record({
      variant: fc.oneof(
        { weight: 6, arbitrary: fc.constant<MotionClearVariant>("match") },
        {
          weight: 3,
          arbitrary: fc.constantFrom<MotionClearVariant>("extra_delay", "trailing", "off_not_on", "no_delay", "off_before_delay"),
        },
      ),
      mode: modeArb,
      withFrom: fc.boolean(),
      extraTriggerFirst: fc.constantFrom(false, false, true),
      domain: fc.constantFrom("light", "light", "switch"),
      onCount: fc.integer({ min: 1, max: 2 }),
      offPick: fc.nat({ max: 1 }),
      helper: fc.constantFrom(false, false, true),
      delay: motionClearDelayArb,
      extraDelay: durationArb,
      commentDelay: fc.constantFrom<string | undefined>(undefined, "hold", "wait"),
      commentOff: fc.constantFrom<string | undefined>(undefined, "lights out", "off again"),
      target: fc.boolean(),
    })
    .map((p) => {
      const pool =
        p.domain === "light"
          ? area.lights.map((l) => l.entityId)
          : [`switch.${area.id}_plug_0`, `switch.${area.id}_plug_1`];
      const onEntities = [...new Set(Array.from({ length: p.onCount }, (_, k) => pool[k % pool.length]!))];
      const offEntity =
        p.variant === "off_not_on"
          ? `${p.domain}.${area.id}_never_on`
          : onEntities[Math.min(p.offPick, onEntities.length - 1)]!;

      const triggers: GenTrigger[] = [];
      if (p.extraTriggerFirst) triggers.push({ kind: "state", entityId: `input_boolean.${area.id}_guest`, to: "on" });
      const trigger: GenTrigger = { kind: "state", entityId: motion, to: "on" };
      if (p.withFrom) trigger.from = "off";
      triggers.push(trigger);

      const actions: GenAction[] = onEntities.map((e) => service(`${p.domain}.turn_on`, e, p.target));
      if (p.variant === "extra_delay") actions.push({ kind: "delay", duration: p.extraDelay });
      if (p.helper) actions.push(service("input_boolean.turn_on", `input_boolean.${area.id}_busy`, p.target));
      const delay: GenAction = { kind: "delay", duration: p.delay };
      if (p.commentDelay !== undefined) delay.comment = p.commentDelay;
      const off = service(`${p.domain}.turn_off`, offEntity, p.target);
      if (p.commentOff !== undefined) off.comment = p.commentOff;
      if (p.variant === "no_delay") actions.push(off);
      else if (p.variant === "off_before_delay") actions.push(off, delay);
      else actions.push(delay, off);
      if (p.variant === "trailing") actions.push(service("input_boolean.turn_off", `input_boolean.${area.id}_busy`, p.target));

      const body: GenBody = { role: "motion_clear", areaId: area.id, triggers, conditions: [], actions };
      if (p.mode !== undefined) body.mode = p.mode;
      return body;
    });
}

/**
 * The "too bright, light off" automation: a numeric_state trigger with `above` placed
 * relative to the area's hysteresis value, then light.turn_off. Variants put a state
 * trigger first (so the lux trigger index is not 0), add a `for:`, or turn off a light
 * from another area.
 */
function luxOffArb(area: GenArea, assumptions: Assumptions, pools: Pools): fc.Arbitrary<GenBody> {
  const sensor = area.luxSensors[0]!;
  const hysteresis = hysteresisValueOf(area, assumptions);
  const foreign = pools.lights.filter((l) => !area.lights.some((a) => a.entityId === l));
  return fc
    .record({
      thresholds: luxThresholdArb(hysteresis.value),
      forDur: fc.option(durationArb, { nil: undefined }),
      extraTriggerFirst: fc.constantFrom(false, false, true),
      lightIndex: fc.nat({ max: area.lights.length - 1 }),
      foreignOff: foreign.length > 0 ? fc.constantFrom(false, false, false, true) : fc.constant(false),
      foreignIndex: fc.nat({ max: Math.max(0, foreign.length - 1) }),
      mode: modeArb,
      target: fc.boolean(),
    })
    .map(({ thresholds, forDur, extraTriggerFirst, lightIndex, foreignOff, foreignIndex, mode, target }) => {
      const luxTrigger: GenTrigger = { kind: "numeric_state", entityId: sensor, above: thresholds.above };
      if (thresholds.below !== undefined) luxTrigger.below = thresholds.below;
      if (forDur !== undefined) luxTrigger.for = forDur;
      const triggers: GenTrigger[] = [];
      if (extraTriggerFirst && area.motionSensors.length > 0) {
        triggers.push({ kind: "state", entityId: area.motionSensors[0]!, to: "off" });
      }
      const triggerIndex = triggers.length;
      triggers.push(luxTrigger);
      const off = foreignOff ? foreign[foreignIndex]! : area.lights[lightIndex]!.entityId;
      const body: GenBody = {
        role: "lux_off",
        areaId: area.id,
        triggers,
        conditions: [],
        actions: [service("light.turn_off", off, target)],
        hysteresis: { triggerIndex, sensor, areaId: area.id, hysteresis, thresholds, offLightInArea: !foreignOff },
      };
      if (mode !== undefined) body.mode = mode;
      return body;
    });
}

/** "Dark and motion, light on", shaped like the Hollow House `dark-motion-light`. */
function luxOnArb(area: GenArea): fc.Arbitrary<GenBody> {
  const sensor = area.luxSensors[0]!;
  const motion = area.motionSensors[0];
  return fc
    .record({
      below: fc.integer({ min: 1, max: 200 }),
      withConditions: fc.boolean(),
      motionFirst: fc.boolean(),
      mode: modeArb,
      target: fc.boolean(),
    })
    .map(({ below, withConditions, motionFirst, mode, target }) => {
      const triggers: GenTrigger[] = [];
      if (motion !== undefined && motionFirst) triggers.push({ kind: "state", entityId: motion, to: "on" });
      triggers.push({ kind: "numeric_state", entityId: sensor, below });
      if (motion !== undefined && !motionFirst) triggers.push({ kind: "state", entityId: motion, to: "on" });
      const conditions: GenCondition[] = [];
      if (withConditions) {
        if (motion !== undefined) conditions.push({ kind: "state", entityId: motion, state: "on" });
        conditions.push({ kind: "numeric_state", entityId: sensor, below });
      }
      const body: GenBody = {
        role: "lux_on",
        areaId: area.id,
        triggers,
        conditions,
        actions: [service("light.turn_on", area.lights[0]!.entityId, target)],
      };
      if (mode !== undefined) body.mode = mode;
      return body;
    });
}

/** "Vacant for D, light off": state trigger `to: "off"` with `for:`. */
function vacantOffArb(area: GenArea): fc.Arbitrary<GenBody> {
  const motion = area.motionSensors[0]!;
  return fc.record({ hold: durationArb, mode: modeArb, target: fc.boolean() }).map(({ hold, mode, target }) => {
    const body: GenBody = {
      role: "vacant_off",
      areaId: area.id,
      triggers: [{ kind: "state", entityId: motion, to: "off", for: hold }],
      conditions: [],
      actions: [service("light.turn_off", area.lights[0]!.entityId, target)],
    };
    if (mode !== undefined) body.mode = mode;
    return body;
  });
}

/** An unrelated automation on a binary sensor or lux sensor that drives a helper entity. */
function distractorArb(pools: Pools): fc.Arbitrary<GenBody> {
  const triggerOptions: Array<fc.Arbitrary<GenTrigger>> = [];
  if (pools.binarySensors.length > 0) {
    triggerOptions.push(
      fc
        .record({ entityId: fc.constantFrom(...pools.binarySensors), to: fc.constantFrom("on", "off"), forDur: fc.option(durationArb, { nil: undefined }) })
        .map(({ entityId, to, forDur }) => {
          const t: GenTrigger = { kind: "state", entityId, to };
          if (forDur !== undefined) t.for = forDur;
          return t;
        }),
    );
  }
  if (pools.luxSensors.length > 0) {
    triggerOptions.push(
      fc
        .record({ entityId: fc.constantFrom(...pools.luxSensors), above: fc.integer({ min: 0, max: 3000 }) })
        .map(({ entityId, above }): GenTrigger => ({ kind: "numeric_state", entityId, above })),
    );
  }
  // Every layout has at least one light, so a light-state trigger is always possible.
  triggerOptions.push(
    fc
      .record({ entityId: fc.constantFrom(...pools.lights), to: fc.constantFrom("on", "off") })
      .map(({ entityId, to }): GenTrigger => ({ kind: "state", entityId, to })),
  );
  const actionArb: fc.Arbitrary<GenAction> = fc.oneof(
    fc
      .record({ verb: fc.constantFrom("turn_on", "turn_off", "toggle"), k: fc.nat({ max: 2 }), target: fc.boolean() })
      .map(({ verb, k, target }) => service(`input_boolean.${verb}`, `input_boolean.flag_${k}`, target)),
    fc
      .record({ verb: fc.constantFrom("turn_on", "turn_off", "toggle"), k: fc.nat({ max: 2 }), target: fc.boolean() })
      .map(({ verb, k, target }) => service(`switch.${verb}`, `switch.plug_${k}`, target)),
    durationArb.map((duration): GenAction => ({ kind: "delay", duration })),
  );
  return fc
    .record({
      triggers: fc.array(fc.oneof(...triggerOptions), { minLength: 1, maxLength: 2 }),
      actions: fc.array(actionArb, { minLength: 1, maxLength: 3 }),
      mode: modeArb,
    })
    .map(({ triggers, actions, mode }) => {
      const body: GenBody = { role: "distractor", triggers, conditions: [], actions };
      if (mode !== undefined) body.mode = mode;
      return body;
    });
}

type AreaRole = Exclude<GenRole, "distractor">;

function rolesFor(area: GenArea): AreaRole[] {
  const roles: AreaRole[] = [];
  if (area.motionSensors.length > 0) roles.push("motion_light", "vacant_off", "motion_clear");
  if (area.luxSensors.length > 0) roles.push("lux_off", "lux_on");
  return roles;
}

function roleArb(role: AreaRole, area: GenArea, assumptions: Assumptions, pools: Pools): fc.Arbitrary<GenBody> {
  switch (role) {
    case "motion_light":
      return motionLightArb(area);
    case "motion_clear":
      return motionClearArb(area);
    case "lux_off":
      return luxOffArb(area, assumptions, pools);
    case "lux_on":
      return luxOnArb(area);
    case "vacant_off":
      return vacantOffArb(area);
  }
}

/** 0 to 3 role automations per area that supports a role. */
function areaBodiesArb(area: GenArea, assumptions: Assumptions, pools: Pools): fc.Arbitrary<GenBody[]> {
  const roles = rolesFor(area);
  if (roles.length === 0) return fc.constant([]);
  return fc
    .array(fc.constantFrom(...roles), { maxLength: 3 })
    .chain((picked) => fc.tuple(...picked.map((r) => roleArb(r, area, assumptions, pools))));
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

interface KeyStyle {
  triggers: string;
  triggerType: string;
  conditions: string;
  actions: string;
  service: string;
}

export const KEY_STYLE: Readonly<Record<Syntax, KeyStyle>> = {
  legacy: { triggers: "trigger", triggerType: "platform", conditions: "condition", actions: "action", service: "service" },
  modern: { triggers: "triggers", triggerType: "trigger", conditions: "conditions", actions: "actions", service: "action" },
};

/** States are always double-quoted, as in the sample houses (`to: "on"`). */
function quoted(s: string): string {
  return JSON.stringify(s);
}

/** Lines of one automation. `first` prefixes the `id` line; `ind` indents the other keys. */
function automationLines(a: GenAutomation, first: string, ind: string): string[] {
  const k = KEY_STYLE[a.syntax];
  const item = `${ind}  - `;
  const field = `${ind}    `;
  const lines: string[] = [`${first}id: ${a.id}`];
  if (a.alias !== undefined) lines.push(`${ind}alias: ${a.alias}${a.comments.alias !== undefined ? ` ${a.comments.alias}` : ""}`);
  if (a.mode !== undefined) lines.push(`${ind}mode: ${a.mode}`);
  if (a.comments.beforeTriggers !== undefined) lines.push(`${ind}${a.comments.beforeTriggers}`);
  lines.push(`${ind}${k.triggers}:`);
  for (const t of a.triggers) {
    lines.push(`${item}${k.triggerType}: ${t.kind}`);
    lines.push(`${field}entity_id: ${t.entityId}`);
    if (t.kind === "state") {
      if (t.from !== undefined) lines.push(`${field}from: ${quoted(t.from)}`);
      if (t.to !== undefined) lines.push(`${field}to: ${quoted(t.to)}`);
    } else {
      if (t.above !== undefined) lines.push(`${field}above: ${t.above}`);
      if (t.below !== undefined) lines.push(`${field}below: ${t.below}`);
    }
    if (t.for !== undefined) lines.push(`${field}for: ${t.for.yaml}`);
  }
  if (a.conditions.length > 0) {
    lines.push(`${ind}${k.conditions}:`);
    for (const c of a.conditions) {
      lines.push(`${item}condition: ${c.kind}`);
      lines.push(`${field}entity_id: ${c.entityId}`);
      if (c.kind === "state") {
        lines.push(`${field}state: ${quoted(c.state)}`);
      } else {
        if (c.above !== undefined) lines.push(`${field}above: ${c.above}`);
        if (c.below !== undefined) lines.push(`${field}below: ${c.below}`);
      }
    }
  }
  lines.push(`${ind}${k.actions}:`);
  for (const act of a.actions) {
    if (act.comment !== undefined) lines.push(`${ind}  ${act.comment}`);
    if (act.kind === "delay") {
      lines.push(`${item}delay: ${act.duration.yaml}`);
    } else if (act.target) {
      lines.push(`${item}${k.service}: ${act.service}`);
      lines.push(`${field}target:`);
      lines.push(`${field}  entity_id: ${act.entityId}`);
    } else {
      lines.push(`${item}${k.service}: ${act.service}`);
      lines.push(`${field}entity_id: ${act.entityId}`);
    }
  }
  return lines;
}

/**
 * Renders automations in one of the three input shapes, in the indentation style of the
 * sample houses. A `single-mapping` document renders only the first automation.
 */
export function renderDocument(shape: DocShape, automations: readonly GenAutomation[], header?: string): string {
  const lines: string[] = [];
  if (header !== undefined) lines.push(header);
  if (shape === "single-mapping") {
    const a = automations[0]!;
    if (a.comments.before !== undefined) lines.push(a.comments.before);
    lines.push(...automationLines(a, "", ""));
  } else if (shape === "list") {
    for (const a of automations) {
      if (a.comments.before !== undefined) lines.push(a.comments.before);
      lines.push(...automationLines(a, "- ", "  "));
    }
  } else {
    lines.push("automation:");
    for (const a of automations) {
      if (a.comments.before !== undefined) lines.push(`  ${a.comments.before}`);
      lines.push(...automationLines(a, "  - ", "    "));
    }
  }
  return `${lines.join("\n")}\n`;
}

function commentsOf(header: string | undefined, automations: readonly GenAutomation[]): string[] {
  const out: string[] = [];
  if (header !== undefined) out.push(header);
  for (const a of automations) {
    // Same order as they appear in the text.
    if (a.comments.before !== undefined) out.push(a.comments.before);
    if (a.comments.alias !== undefined && a.alias !== undefined) out.push(a.comments.alias);
    if (a.comments.beforeTriggers !== undefined) out.push(a.comments.beforeTriggers);
    for (const act of a.actions) if (act.comment !== undefined) out.push(act.comment);
  }
  return out;
}

/** Builds a GenDocument (text and comment list) from its parts. */
export function makeDocument(shape: DocShape, automations: readonly GenAutomation[], header?: string): GenDocument {
  const kept = shape === "single-mapping" ? automations.slice(0, 1) : [...automations];
  const doc: GenDocument = {
    shape,
    automations: kept,
    text: renderDocument(shape, kept, header),
    comments: commentsOf(header, kept),
  };
  if (header !== undefined) doc.header = header;
  return doc;
}

/** The same document with every automation rendered in `syntax`. */
export function withSyntax(doc: GenDocument, syntax: Syntax): GenDocument {
  return makeDocument(
    doc.shape,
    doc.automations.map((a) => ({ ...a, syntax })),
    doc.header,
  );
}

/** The action without its own-line comment. */
function withoutActionComment(act: GenAction): GenAction {
  const out = { ...act };
  delete out.comment;
  return out;
}

/** The same document with every comment removed. */
export function withoutComments(doc: GenDocument): GenDocument {
  return makeDocument(
    doc.shape,
    doc.automations.map((a) => ({ ...a, comments: {}, actions: a.actions.map(withoutActionComment) })),
  );
}

// ---------------------------------------------------------------------------
// The IR each generated automation should parse to (ranges omitted)
// ---------------------------------------------------------------------------

function expectedTrigger(t: GenTrigger): Trigger {
  if (t.kind === "state") {
    const out: StateTrigger = { kind: "state", entityIds: [t.entityId] };
    if (t.from !== undefined) out.from = [t.from];
    if (t.to !== undefined) out.to = [t.to];
    if (t.for !== undefined) out.for = t.for.ms;
    return out;
  }
  const out: NumericStateTrigger = { kind: "numeric_state", entityIds: [t.entityId] };
  if (t.above !== undefined) out.above = t.above;
  if (t.below !== undefined) out.below = t.below;
  if (t.for !== undefined) out.for = t.for.ms;
  return out;
}

function expectedCondition(c: GenCondition): Condition {
  if (c.kind === "state") return { kind: "state", entityId: c.entityId, state: [c.state] };
  const out: NumericStateCondition = { kind: "numeric_state", entityId: c.entityId };
  if (c.above !== undefined) out.above = c.above;
  if (c.below !== undefined) out.below = c.below;
  return out;
}

function expectedAction(a: GenAction): Action {
  if (a.kind === "delay") return { kind: "delay", duration: a.duration.ms };
  return { kind: "service", service: a.service, entityIds: [a.entityId] };
}

/** The IR automation `a` should parse to, without source ranges. */
export function expectedAutomation(a: GenAutomation): Automation {
  const out: Automation = {
    id: a.id,
    mode: a.mode ?? "single",
    triggers: a.triggers.map(expectedTrigger),
    conditions: a.conditions.map(expectedCondition),
    actions: a.actions.map(expectedAction),
  };
  if (a.alias !== undefined) out.alias = a.alias;
  if (a.mode === "queued" || a.mode === "parallel") out.modeApproximated = true;
  return out;
}

/** Removes every `range` property, recursively. */
export function stripRanges<T>(value: T): T {
  if (Array.isArray(value)) return value.map(stripRanges) as T;
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (k !== "range") out[k] = stripRanges(v);
    }
    return out as T;
  }
  return value;
}

// ---------------------------------------------------------------------------
// Houses: layout + assumptions + YAML document
// ---------------------------------------------------------------------------

export interface GenHouse {
  genLayout: GenLayout;
  layout: Layout;
  assumptions: Assumptions;
  doc: GenDocument;
  /** `doc.text`. */
  yaml: string;
  /** One entry per `lux_off` automation kept in the document, in document order. */
  hysteresisCases: Array<GenHysteresisMeta & { automationId: string }>;
}

export interface HouseArbOptions {
  /** Restrict the document shape. Default: any of the three, `list` weighted double. */
  shapes?: readonly DocShape[];
  /** Restrict the syntax. Default: chosen per automation. */
  syntaxes?: readonly Syntax[];
  /** Whether comments may be generated. Default true. */
  comments?: boolean;
}

function idFor(role: GenRole, i: number): string {
  return `${role.replace("_", "-")}-${i}`;
}

/**
 * A layout, assumptions and an automation document over the layout's entities. Every
 * area that supports a role gets 0 to 3 role automations; 0 to 2 distractors are added
 * (at least one automation overall), and the order is shuffled.
 */
export function houseArb(options: HouseArbOptions = {}): fc.Arbitrary<GenHouse> {
  // `list` is weighted double: a single mapping keeps only one automation.
  const shapes = options.shapes ?? (["list", "list", "single-mapping", "automation-key"] as const);
  const syntaxes = options.syntaxes ?? (["legacy", "modern"] as const);
  const allowComments = options.comments ?? true;
  const flag = allowComments ? fc.constantFrom(false, false, true) : fc.constant(false);

  return layoutArb().chain((genLayout) =>
    assumptionsArb().chain((assumptions) => {
      const pools = poolsOf(genLayout.areas);
      return fc
        .tuple(...genLayout.areas.map((area) => areaBodiesArb(area, assumptions, pools)))
        .map((perArea) => perArea.flat())
        .chain((roleBodies) =>
          fc
            .array(distractorArb(pools), { minLength: roleBodies.length === 0 ? 1 : 0, maxLength: 2 })
            .map((distractors) => [...roleBodies, ...distractors]),
        )
        .chain((bodies) => fc.shuffledSubarray(bodies, { minLength: bodies.length, maxLength: bodies.length }))
        .chain((bodies) =>
          fc
            .record({
              shape: fc.constantFrom(...shapes),
              header: flag,
              perAutomation: fc.array(
                fc.record({
                  syntax: fc.constantFrom(...syntaxes),
                  alias: fc.option(aliasArb, { nil: undefined }),
                  before: flag,
                  beforeTriggers: flag,
                  aliasComment: flag,
                  word: fc.constantFrom(...COMMENT_WORDS),
                  takeMotionClearId: fc.constantFrom(false, false, false, true),
                }),
                { minLength: bodies.length, maxLength: bodies.length },
              ),
            })
            .map(({ shape, header, perAutomation }) => {
              let n = 0;
              const comment = (word: string): string => `# c${n++} ${word}`;
              const headerText = header ? comment("header") : undefined;
              const automations: GenAutomation[] = bodies.map((body, i) => {
                const p = perAutomation[i]!;
                const comments: GenComments = {};
                if (p.before) comments.before = comment(p.word);
                if (p.alias !== undefined && p.aliasComment) comments.alias = comment(p.word);
                if (p.beforeTriggers) comments.beforeTriggers = comment(p.word);
                // Action comments hold their word in the body; number them here like the others.
                const actions = body.actions.map((act) =>
                  act.comment === undefined
                    ? act
                    : allowComments
                      ? { ...act, comment: comment(act.comment) }
                      : withoutActionComment(act),
                );
                const a: GenAutomation = { ...body, actions, id: idFor(body.role, i), syntax: p.syntax, comments };
                if (p.alias !== undefined) a.alias = p.alias;
                return a;
              });
              // Rarely, a distractor takes the id the motion_clear_off template would give
              // the first motion_clear automation, so the `-2`, `-3` suffix rule
              // (Requirement 17.3) is exercised. Ids stay unique.
              const firstMotionClear = automations.find((a) => a.role === "motion_clear");
              if (firstMotionClear !== undefined) {
                const base = `${firstMotionClear.id}-motion-clear-off`;
                let taken = 0;
                automations.forEach((a, i) => {
                  if (a.role !== "distractor" || !perAutomation[i]!.takeMotionClearId) return;
                  a.id = taken === 0 ? base : `${base}-${String(taken + 1)}`;
                  taken += 1;
                });
              }
              const doc = makeDocument(shape, automations, headerText);
              return {
                genLayout,
                layout: genLayout.layout,
                assumptions,
                doc,
                yaml: doc.text,
                hysteresisCases: doc.automations.flatMap((a) =>
                  a.hysteresis !== undefined ? [{ ...a.hysteresis, automationId: a.id }] : [],
                ),
              };
            }),
        );
    }),
  );
}

// ---------------------------------------------------------------------------
// Counterexample traces with flips caused by different triggers
// ---------------------------------------------------------------------------

/** One trigger that can appear as a CausalLink in a trace. */
export interface TraceCause {
  automationId: string;
  triggerIndex: number;
  triggerDescription: string;
}

export function causeKey(automationId: string, triggerIndex: number): string {
  return `${automationId}#${triggerIndex}`;
}

function describeTrigger(t: GenTrigger): string {
  if (t.kind === "state") return `state ${t.entityId} ${t.from ?? "*"} -> ${t.to ?? "*"}`;
  const parts: string[] = [];
  if (t.above !== undefined) parts.push(`above ${t.above}`);
  if (t.below !== undefined) parts.push(`below ${t.below}`);
  return `numeric_state ${t.entityId} ${parts.join(" and ")}`;
}

/** Every trigger of the given automations, in document then trigger order. */
export function causesOf(automations: readonly GenAutomation[]): TraceCause[] {
  return automations.flatMap((a) =>
    a.triggers.map((t, triggerIndex) => ({ automationId: a.id, triggerIndex, triggerDescription: describeTrigger(t) })),
  );
}

export interface FlipTraceOptions {
  /** The entity whose flips the trace is about (the Oscillating_Entity). */
  entityId: string;
  causes: readonly TraceCause[];
  /** A second entity that also flips, so flips of other entities are present. */
  otherEntityId?: string;
  /** A lux sensor for SensorReport noise steps. */
  luxSensor?: string;
  /** An area for Motion commands. */
  area?: string;
  maxEvents?: number;
}

export interface GenTrace {
  trace: TraceStep[];
  /** The EnvCommand of every env step, in order. */
  commands: EnvCommand[];
  /**
   * By construction: the number of Automation_Flips of `entityId` per cause key
   * (`causeKey`). Keys with zero flips are absent.
   */
  flipCounts: Record<string, number>;
  /** Indexes of the Automation_Flips of `entityId`. */
  flipIndexes: number[];
}

type Token =
  | { t: "flip"; cause: number; outcome: "started" | "restarted" }
  | { t: "manual" }
  | { t: "noop"; cause: number }
  | { t: "other"; cause: number }
  | { t: "ignored"; cause: number }
  | { t: "advance"; ms: number }
  | { t: "sensor"; value: number }
  | { t: "motion"; on: boolean };

function link(cause: TraceCause, runOutcome: CausalLink["runOutcome"], causedByStep?: number): CausalLink {
  const l: CausalLink = {
    automationId: cause.automationId,
    triggerIndex: cause.triggerIndex,
    triggerDescription: cause.triggerDescription,
    conditions: [],
    runOutcome,
  };
  if (causedByStep !== undefined) l.causedByStep = causedByStep;
  return l;
}

/**
 * A trace in which `entityId` is flipped by several causes, some once and some many
 * times, mixed with steps that are not Automation_Flips of `entityId`: manual toggles
 * (no cause), same-state writes and a first write with `old: null` (no flip), flips of
 * `otherEntityId`, ignored runs (`ignored_already_running`, no effect), Advance commands,
 * sensor reports and Motion commands. Times are non-decreasing; indexes are 0..n-1.
 */
export function flipTraceArb(options: FlipTraceOptions): fc.Arbitrary<GenTrace> {
  const n = options.causes.length;
  const tokenOptions: Array<fc.WeightedArbitrary<Token>> = [
    { weight: 2, arbitrary: fc.record({ t: fc.constant("manual" as const) }) },
    {
      weight: 2,
      arbitrary: fc
        .constantFrom(1000, 2000, 5000, 30_000, 120_000)
        .map((ms): Token => ({ t: "advance", ms })),
    },
  ];
  if (options.luxSensor !== undefined) {
    tokenOptions.push({ weight: 1, arbitrary: fc.integer({ min: 0, max: 2000 }).map((value): Token => ({ t: "sensor", value })) });
  }
  if (options.area !== undefined) {
    tokenOptions.push({ weight: 1, arbitrary: fc.boolean().map((on): Token => ({ t: "motion", on })) });
  }
  if (n > 0) {
    const cause = fc.nat({ max: n - 1 });
    tokenOptions.push(
      {
        weight: 6,
        arbitrary: fc
          .record({ cause, outcome: fc.constantFrom("started" as const, "restarted" as const) })
          .map(({ cause: c, outcome }): Token => ({ t: "flip", cause: c, outcome })),
      },
      { weight: 1, arbitrary: cause.map((c): Token => ({ t: "noop", cause: c })) },
      { weight: 1, arbitrary: cause.map((c): Token => ({ t: "ignored", cause: c })) },
    );
    if (options.otherEntityId !== undefined) {
      tokenOptions.push({ weight: 1, arbitrary: cause.map((c): Token => ({ t: "other", cause: c })) });
    }
  }
  return fc
    .record({
      firstWrite: n > 0 ? fc.option(fc.nat({ max: n - 1 }), { nil: undefined }) : fc.constant(undefined),
      tokens: fc.array(fc.oneof(...tokenOptions), { minLength: 1, maxLength: options.maxEvents ?? 30 }),
    })
    .map(({ firstWrite, tokens }) => buildTrace(options, firstWrite, tokens));
}

function buildTrace(options: FlipTraceOptions, firstWrite: number | undefined, tokens: readonly Token[]): GenTrace {
  const { entityId, causes } = options;
  const other = options.otherEntityId;
  const trace: TraceStep[] = [];
  const commands: EnvCommand[] = [];
  const flipCounts: Record<string, number> = {};
  const flipIndexes: number[] = [];
  let time = 0;
  let state = "off";
  let otherState = "off";
  let lastEnv: number | undefined;

  const push = (make: (index: number) => TraceStep): number => {
    const step = make(trace.length);
    trace.push(step);
    return step.index;
  };
  const env = (command: EnvCommand): number => {
    commands.push(command);
    lastEnv = push((i) => envStep(i, time, command));
    return lastEnv;
  };
  const automation = (l: CausalLink): number =>
    push((i) => ({ index: i, time, channel: "automation", event: { kind: "TimerFired", id: `run-${i}` }, cause: l }));
  const toggle = (s: string): string => (s === "on" ? "off" : "on");

  if (firstWrite !== undefined) {
    const c = causes[firstWrite]!;
    const run = automation(link(c, "started", lastEnv));
    push((i) => stateStep(i, time, entityId, null, state, link(c, "started", run)));
  }

  for (const tok of tokens) {
    switch (tok.t) {
      case "flip": {
        const c = causes[tok.cause]!;
        const run = automation(link(c, tok.outcome, lastEnv));
        const next = toggle(state);
        const idx = push((i) => stateStep(i, time, entityId, state, next, link(c, tok.outcome, run)));
        state = next;
        flipIndexes.push(idx);
        tally(flipCounts, causeKey(c.automationId, c.triggerIndex));
        break;
      }
      case "manual": {
        env({ kind: "ManualToggle", light: entityId });
        const next = toggle(state);
        push((i) => stateStep(i, time, entityId, state, next));
        state = next;
        break;
      }
      case "noop": {
        const c = causes[tok.cause]!;
        const run = automation(link(c, "started", lastEnv));
        push((i) => stateStep(i, time, entityId, state, state, link(c, "started", run)));
        break;
      }
      case "other": {
        const c = causes[tok.cause]!;
        const run = automation(link(c, "started", lastEnv));
        const next = toggle(otherState);
        push((i) => stateStep(i, time, other!, otherState, next, link(c, "started", run)));
        otherState = next;
        break;
      }
      case "ignored": {
        automation(link(causes[tok.cause]!, "ignored_already_running", lastEnv));
        break;
      }
      case "advance": {
        env({ kind: "Advance", deltaMs: tok.ms });
        time += tok.ms;
        break;
      }
      case "sensor": {
        push((i) => sensorStep(i, time, options.luxSensor!, tok.value));
        break;
      }
      case "motion": {
        env({ kind: "Motion", area: options.area!, on: tok.on });
        break;
      }
    }
  }
  return { trace, commands, flipCounts, flipIndexes };
}

// ---------------------------------------------------------------------------
// Synthetic findings and fix scenarios
// ---------------------------------------------------------------------------

export function stabilityMonitor(entityId: string): Monitor {
  return {
    kind: "Stability",
    entityId,
    maxFlips: 3,
    windowMs: 60_000,
    sentence: `THE HOUSE SHALL NOT ${entityId} FLIP MORE THAN 3 TIMES IN 1 minute`,
  };
}

export function invariantMonitor(guardEntityId: string, entityId: string): Monitor {
  return {
    kind: "Invariant",
    guard: [{ kind: "is", entityId: guardEntityId, state: "on", negated: false }],
    forbidden: { entityId, state: "off" },
    toleranceMs: 5000,
    sentence: `WHILE ${guardEntityId} IS on THE HOUSE SHALL NOT ${entityId} IS off FOR LONGER THAN 5 seconds`,
  };
}

export interface SyntheticFindingOptions {
  ghostClass: "poltergeist" | "phantom";
  entityId: string;
  /** Guard entity of the Invariant monitor for a phantom. */
  guardEntityId?: string;
  involvedAutomationIds: string[];
  genTrace: GenTrace;
  assumptions: Assumptions;
  seed?: number;
}

/**
 * A Finding shaped like the explorer's (`<class>:spec:0@<entity>` id, `<Label> on
 * <entity>` title) whose counterexample is the generated trace. It is synthetic: the
 * trace is not produced by the simulator, so use it only for logic that reads the
 * finding (target selection, oscillating triggers, identity, verdict text).
 */
export function syntheticFinding(options: SyntheticFindingOptions): { finding: Finding; monitor: Monitor } {
  const { ghostClass, entityId, genTrace } = options;
  const monitor =
    ghostClass === "poltergeist"
      ? stabilityMonitor(entityId)
      : invariantMonitor(options.guardEntityId ?? "binary_sensor.guard", entityId);
  const stepIndex = genTrace.flipIndexes.at(-1) ?? genTrace.trace.length - 1;
  const step = genTrace.trace[stepIndex];
  const counterexample: Counterexample = {
    seed: options.seed ?? 42,
    path: "0:0",
    commands: genTrace.commands,
    trace: genTrace.trace,
    violation: { sentence: monitor.sentence, monitor, stepIndex, time: step?.time ?? 0 },
    assumptions: options.assumptions,
  };
  const finding: Finding = {
    id: `${ghostClass}:spec:0@${entityId}`,
    ghostClass,
    title: `${GHOST_LABEL[ghostClass]} on ${entityId}`,
    violation: counterexample.violation,
    involvedAutomationIds: [...options.involvedAutomationIds],
    counterexample,
  };
  return { finding, monitor };
}

export interface FixScenario extends GenHouse {
  finding: Finding;
  /** Original_Findings: contains `finding`. */
  findings: Finding[];
  monitors: Monitor[];
  /** The entity the finding is about (the Oscillating_Entity for a poltergeist). */
  entityId: string;
  genTrace: GenTrace;
}

/**
 * A generated house plus a synthetic finding on one of its lights. The involved
 * automations are a non-empty shuffled subset of the document's automations (order
 * matters for target selection, F-10). The trace's causes are the triggers of every
 * automation in the document, so non-involved automations can also cause flips.
 */
export function fixScenarioArb(options: HouseArbOptions = {}): fc.Arbitrary<FixScenario> {
  return houseArb(options).chain((house) => {
    const lights = house.genLayout.areas.flatMap((a) => a.lights.map((l) => l.entityId));
    const ids = house.doc.automations.map((a) => a.id);
    return fc
      .record({
        entityId: fc.constantFrom(...lights),
        involved: fc.shuffledSubarray(ids, { minLength: 1 }),
        ghostClass: fc.constantFrom("poltergeist" as const, "poltergeist" as const, "phantom" as const),
      })
      .chain(({ entityId, involved, ghostClass }) => {
        const area = house.genLayout.areas.find((a) => a.lights.some((l) => l.entityId === entityId))!;
        const otherEntityId = lights.find((l) => l !== entityId);
        const traceOptions: FlipTraceOptions = { entityId, causes: causesOf(house.doc.automations), area: area.id };
        if (otherEntityId !== undefined) traceOptions.otherEntityId = otherEntityId;
        if (area.luxSensors[0] !== undefined) traceOptions.luxSensor = area.luxSensors[0];
        return flipTraceArb(traceOptions).map((genTrace) => {
          const findingOptions: SyntheticFindingOptions = {
            ghostClass,
            entityId,
            involvedAutomationIds: involved,
            genTrace,
            assumptions: house.assumptions,
          };
          if (area.motionSensors[0] !== undefined) findingOptions.guardEntityId = area.motionSensors[0];
          const { finding, monitor } = syntheticFinding(findingOptions);
          return { ...house, finding, findings: [finding], monitors: [monitor], entityId, genTrace };
        });
      });
  });
}

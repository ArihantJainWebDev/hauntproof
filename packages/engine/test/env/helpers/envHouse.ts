/**
 * fast-check arbitraries for environment-model property tests (task 4.4).
 *
 * `envHouseArb` builds on `houseArb` from the simulator's test helpers, whose
 * automations already include numeric_state lux triggers and conditions, and varies the
 * layout so the model's cases are reached:
 * - each light's contribution from {0, 3, 5, 120, 350, 351.5}, or omitted (E-08);
 * - an optional second light per Area;
 * - an optional light shared by the first two Areas, with a contribution per Area;
 * - an optional second lux sensor per Area.
 * Pools are recomputed with `poolsOf`, so `commandsArb` can toggle the added lights.
 */
import fc from "fast-check";
import type { Area, Assumptions, EnvCommand, Layout } from "../../../src/types";
import { DEFAULT_ASSUMPTIONS } from "../../../src/env/assumptions";
import { commandsArb } from "../../sim/helpers/commands";
import { houseArb, poolsOf, type GeneratedHouse } from "../../sim/helpers/houseGen";
import { simSeedArb } from "../../sim/helpers/seed";

export const CONTRIBUTIONS = [0, 3, 5, 120, 350, 351.5] as const;
export const REPORT_INTERVALS = [0, 1, 500, 2_000, 5_000] as const;
export const DEADBANDS = [0, 5, 50] as const;
export const SHARED_LIGHT = "light.shared";

type LightEntry = Area["lights"][number];

/** undefined means "omit contributionLux" (an unvalidated layout.json entry). */
const contributionArb = fc.option(fc.constantFrom(...CONTRIBUTIONS), { nil: undefined, freq: 4 });

function lightEntry(entityId: string, contributionLux: number | undefined): LightEntry {
  return (contributionLux === undefined ? { entityId } : { entityId, contributionLux }) as LightEntry;
}

export interface AreaVariation {
  contribution: number | undefined;
  second: { contribution: number | undefined } | undefined;
  /** Adds `sensor.<id>_lux` to an Area that has none (3 in 4), so most Areas report. */
  addSensor: boolean;
  secondSensor: boolean;
}

const areaVariationArb: fc.Arbitrary<AreaVariation> = fc.record({
  contribution: contributionArb,
  second: fc.option(fc.record({ contribution: contributionArb }), { nil: undefined }),
  addSensor: fc.integer({ min: 0, max: 3 }).map((n) => n > 0),
  secondSensor: fc.boolean(),
});

/** Applies one variation per Area; exported so fixed examples build the same cases. */
export function varyLayout(
  layout: Layout,
  variations: readonly AreaVariation[],
  shared: readonly [number | undefined, number | undefined] | undefined,
): Layout {
  return {
    areas: layout.areas.map((area, i) => {
      const v = variations[i]!;
      const lights: LightEntry[] = area.lights.map((l) => lightEntry(l.entityId, v.contribution));
      if (v.second !== undefined) lights.push(lightEntry(`light.${area.id}_lamp`, v.second.contribution));
      if (shared !== undefined && i < 2) lights.push(lightEntry(SHARED_LIGHT, shared[i]));
      const luxSensors = [...area.luxSensors];
      if (luxSensors.length === 0 && v.addSensor) luxSensors.push(`sensor.${area.id}_lux`);
      if (v.secondSensor) luxSensors.push(`sensor.${area.id}_lux2`);
      return { ...area, lights, luxSensors };
    }),
  };
}

function withLayout(house: GeneratedHouse, layout: Layout): GeneratedHouse {
  const extras = [
    ...house.pools.switchable.filter((e) => !e.startsWith("light.")),
    ...house.pools.locks,
  ];
  return { ...house, layout, pools: poolsOf(layout, extras, house.pools.persons) };
}

export interface EnvHouseOptions {
  /** Require two or more Areas and no shared light (Property 8). */
  isolatedAreas?: boolean;
}

export function envHouseArb(options: EnvHouseOptions = {}): fc.Arbitrary<GeneratedHouse> {
  const base = options.isolatedAreas ? houseArb().filter((h) => h.layout.areas.length >= 2) : houseArb();
  return base.chain((house) => {
    const n = house.layout.areas.length;
    const sharedArb =
      n >= 2 && !options.isolatedAreas
        ? fc.option(fc.tuple(contributionArb, contributionArb), { nil: undefined })
        : fc.constant(undefined);
    return fc
      .record({
        variations: fc.array(areaVariationArb, { minLength: n, maxLength: n }),
        shared: sharedArb,
      })
      .map(({ variations, shared }) => withLayout(house, varyLayout(house.layout, variations, shared)));
  });
}

export interface AssumptionsOptions {
  enabled?: boolean;
  /** Smallest report interval to generate (Property 10 uses 1). */
  minIntervalMs?: number;
}

export function assumptionsArb(options: AssumptionsOptions = {}): fc.Arbitrary<Assumptions> {
  const intervals = REPORT_INTERVALS.filter((v) => v >= (options.minIntervalMs ?? 0));
  return fc
    .record({
      reportIntervalMs: fc.constantFrom(...intervals),
      deadbandLux: fc.constantFrom(...DEADBANDS),
      defaultLightContributionLux: fc.constantFrom(120, 350),
      dark: fc.constantFrom(0, 5, 10),
      dusk: fc.constantFrom(50, 80, 100),
      day: fc.constantFrom(300, 600),
    })
    .map(({ reportIntervalMs, deadbandLux, defaultLightContributionLux, dark, dusk, day }) => ({
      ...DEFAULT_ASSUMPTIONS,
      reportIntervalMs,
      deadbandLux,
      defaultLightContributionLux,
      ambientLux: { dark, dusk, day },
      environmentEnabled: options.enabled ?? true,
    }));
}

export interface EnvRun {
  house: GeneratedHouse;
  assumptions: Assumptions;
  seed: number;
  commands: EnvCommand[];
}

export interface EnvRunOptions extends EnvHouseOptions, AssumptionsOptions {
  maxCommands?: number;
}

const LEVELS = ["dark", "dusk", "day"] as const;

/**
 * A one-Area house whose automation turns the light on, waits `delay` equal to the
 * report interval, then turns it off. The delay timer is queued before the report the
 * light change schedules, so at the due instant the light-off state step lands in the
 * trace before the SensorReport step (design, "Same-instant behaviour and the trace").
 * Shared by `delayEqualsIntervalRunArb` and the fixed examples.
 */
export function delayEqualsIntervalHouse(
  intervalMs: number,
  mode: "single" | "restart",
  contribution: number,
): GeneratedHouse {
  const layout: Layout = {
    areas: [
      {
        id: "living",
        name: "living",
        lights: [{ entityId: "light.living", contributionLux: contribution }],
        luxSensors: ["sensor.living_lux"],
        motionSensors: ["binary_sensor.living_motion"],
        doors: [],
      },
    ],
  };
  return {
    ir: {
      automations: [
        {
          id: "a0",
          mode,
          triggers: [{ kind: "state", entityIds: ["binary_sensor.living_motion"], to: ["on"] }],
          conditions: [],
          actions: [
            { kind: "service", service: "light.turn_on", entityIds: ["light.living"] },
            { kind: "delay", duration: intervalMs },
            { kind: "service", service: "light.turn_off", entityIds: ["light.living"] },
          ],
        },
      ],
      coverage: { supported: 4, total: 4, unsupported: [] },
      diagnostics: [],
    },
    layout,
    initialStates: {},
    pools: poolsOf(layout, [], []),
    opaqueTriggers: [],
  };
}

/**
 * Random runs on `delayEqualsIntervalHouse`, used to make Properties 7 and 10 reach the
 * same-instant ordering often.
 */
export function delayEqualsIntervalRunArb(): fc.Arbitrary<EnvRun> {
  return fc
    .record({
      intervalMs: fc.constantFrom(500, 2_000, 5_000),
      deadbandLux: fc.constantFrom(...DEADBANDS),
      mode: fc.constantFrom("single" as const, "restart" as const),
      contribution: fc.constantFrom(120, 350, 351.5),
      seed: simSeedArb,
    })
    .chain(({ intervalMs, deadbandLux, mode, contribution, seed }) => {
      const house = delayEqualsIntervalHouse(intervalMs, mode, contribution);
      const command: fc.Arbitrary<EnvCommand> = fc.oneof(
        { arbitrary: fc.boolean().map((on): EnvCommand => ({ kind: "Motion", area: "living", on })), weight: 3 },
        {
          arbitrary: fc.constantFrom(...LEVELS).map((level): EnvCommand => ({ kind: "SetAmbient", area: "living", level })),
          weight: 1,
        },
        { arbitrary: fc.constant<EnvCommand>({ kind: "ManualToggle", light: "light.living" }), weight: 1 },
        {
          arbitrary: fc
            .constantFrom<number | "to_next_timer">(intervalMs, intervalMs / 2, 1_000, "to_next_timer")
            .map((deltaMs): EnvCommand => ({ kind: "Advance", deltaMs })),
          weight: 4,
        },
      );
      return fc.record({
        house: fc.constant(house),
        assumptions: fc.constant<Assumptions>({ ...DEFAULT_ASSUMPTIONS, reportIntervalMs: intervalMs, deadbandLux }),
        seed: fc.constant(seed),
        commands: fc
          .tuple(fc.constantFrom(...LEVELS), fc.array(command, { maxLength: 16 }))
          .map(([level, tail]): EnvCommand[] => [{ kind: "SetAmbient", area: "living", level }, ...tail]),
      });
    });
}

/**
 * A varied house, assumptions, a simulator seed and a valid command list. The list
 * starts with a SetAmbient for a random subset of the Areas (possibly none), so most
 * runs exercise the model while some Areas keep no ambient level (Property 9).
 */
export function envRunArb(options: EnvRunOptions = {}): fc.Arbitrary<EnvRun> {
  return envHouseArb(options).chain((house) => {
    const prefix = fc
      .subarray(house.pools.areaIds)
      .chain((areas) => fc.tuple(...areas.map((area) => fc.constantFrom(...LEVELS).map((level) => ({ area, level })))))
      .map((pairs): EnvCommand[] => pairs.map(({ area, level }) => ({ kind: "SetAmbient", area, level })));
    return fc.record({
      house: fc.constant(house),
      assumptions: assumptionsArb(options),
      seed: simSeedArb,
      commands: fc
        .tuple(prefix, commandsArb(house, { maxLength: options.maxCommands ?? 12 }))
        .map(([head, tail]) => [...head, ...tail]),
    });
  });
}

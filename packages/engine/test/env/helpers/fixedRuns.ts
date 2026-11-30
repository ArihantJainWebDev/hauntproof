/**
 * Fixed EnvRuns for the example tests that sit next to the environment properties.
 *
 * testing-and-security steering: a property test must not assert that its random
 * generator produced at least one case of something. Each case a property relies on is
 * covered by one of these fixed runs instead, and the property only logs its counts.
 */
import { DEFAULT_ASSUMPTIONS } from "../../../src/env/assumptions";
import type { Assumptions, EnvCommand, IR, Layout } from "../../../src/types";
import { poolsOf, type GeneratedHouse } from "../../sim/helpers/houseGen";
import { delayEqualsIntervalHouse, SHARED_LIGHT, varyLayout, type EnvRun } from "./envHouse";
import {
  AREA,
  COUNTERFACTUAL_COMMANDS,
  COUNTERFACTUAL_INITIAL_STATES,
  luxLoopIr,
  luxLoopLayout,
} from "./luxLoopHouse";

export const FIXED_SEED = 42;

function house(ir: IR, layout: Layout, initialStates: Record<string, string>): GeneratedHouse {
  return { ir, layout, initialStates, pools: poolsOf(layout, [], []), opaqueTriggers: [] };
}

/**
 * The Lux_Loop_House with SetAmbient(dark), Motion(on), Advance(60 s) and the default
 * assumptions (interval 2 s, deadband 5 lx). The light oscillates, so the run has many
 * schedule calls, cancels and sensor reports.
 */
export function luxLoopRun(): EnvRun {
  return {
    house: house(luxLoopIr(), luxLoopLayout(), { ...COUNTERFACTUAL_INITIAL_STATES }),
    assumptions: { ...DEFAULT_ASSUMPTIONS, environmentEnabled: true },
    seed: FIXED_SEED,
    commands: [...COUNTERFACTUAL_COMMANDS],
  };
}

/**
 * `delayEqualsIntervalHouse` (interval 2 s, `single`, 350 lx): SetAmbient(dark),
 * Motion(on) at t0, then Advance one interval. At t = 2 s the delay ends and the
 * light-off state step lands in the trace before the SensorReport scheduled at t0.
 */
export function delayEqualsIntervalRun(): EnvRun {
  const intervalMs = 2_000;
  return {
    house: delayEqualsIntervalHouse(intervalMs, "single", 350),
    assumptions: { ...DEFAULT_ASSUMPTIONS, reportIntervalMs: intervalMs, deadbandLux: 5 },
    seed: FIXED_SEED,
    commands: [
      { kind: "SetAmbient", area: "living", level: "dark" },
      { kind: "Motion", area: "living", on: true },
      { kind: "Advance", deltaMs: intervalMs },
      { kind: "Advance", deltaMs: intervalMs },
    ],
  };
}

export const KITCHEN = "kitchen";
export const KITCHEN_LIGHT = "light.kitchen";
export const KITCHEN_LUX = "sensor.kitchen_lux";

/** The Lux_Loop_House layout plus a kitchen Area with its own light and lux sensor. */
export function twoAreaLayout(): Layout {
  return {
    areas: [
      ...luxLoopLayout().areas,
      {
        id: KITCHEN,
        name: "Kitchen",
        lights: [{ entityId: KITCHEN_LIGHT, contributionLux: 300 }],
        luxSensors: [KITCHEN_LUX],
        motionSensors: [],
        doors: [],
      },
    ],
  };
}

/**
 * Two isolated Areas (no shared light). Hooks fire for both: SetAmbient on each Area
 * listed in `ambientAreas`, the lux loop in the living room, and a manual toggle of the
 * kitchen light.
 */
export function twoAreaRun(ambientAreas: readonly string[]): EnvRun {
  const ambient: EnvCommand[] = ambientAreas.map((area) => ({ kind: "SetAmbient", area, level: "dark" }));
  return {
    house: house(luxLoopIr(), twoAreaLayout(), { ...COUNTERFACTUAL_INITIAL_STATES }),
    assumptions: { ...DEFAULT_ASSUMPTIONS, environmentEnabled: true },
    seed: FIXED_SEED,
    commands: [
      ...ambient,
      { kind: "ManualToggle", light: KITCHEN_LIGHT },
      { kind: "Motion", area: AREA, on: true },
      { kind: "Advance", deltaMs: 10_000 },
    ],
  };
}

/**
 * `twoAreaLayout` passed through `varyLayout` with the cases `envRunArb` is meant to
 * reach: an omitted contribution (living-room light), a shared light across both Areas,
 * and a second lux sensor in the kitchen.
 */
export function variedLayoutRun(): EnvRun {
  const layout = varyLayout(
    twoAreaLayout(),
    [
      { contribution: undefined, second: undefined, addSensor: false, secondSensor: false },
      { contribution: 300, second: { contribution: 120 }, addSensor: false, secondSensor: true },
    ],
    [350, undefined],
  );
  const assumptions: Assumptions = { ...DEFAULT_ASSUMPTIONS, environmentEnabled: true };
  return {
    house: house(luxLoopIr(), layout, { ...COUNTERFACTUAL_INITIAL_STATES }),
    assumptions,
    seed: FIXED_SEED,
    commands: [
      { kind: "SetAmbient", area: AREA, level: "dark" },
      { kind: "SetAmbient", area: KITCHEN, level: "dusk" },
      { kind: "ManualToggle", light: SHARED_LIGHT },
      { kind: "Motion", area: AREA, on: true },
      { kind: "Advance", deltaMs: 10_000 },
    ],
  };
}

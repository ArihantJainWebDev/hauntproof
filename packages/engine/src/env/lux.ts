/**
 * The lux formula (03 §3.3). This file is the only implementation of it (E-07, Req 2.9):
 * the environment model calls `areaLux`, and M6 calls it to derive a room's lux from a
 * trace. Pure: reads nothing but its arguments.
 *
 * A modelled assumption, not a measurement of real light: every light that is on counts
 * at its full contribution (brightnessFraction = 1, limitations.md).
 */

import type { AmbientLevel, Area, Assumptions } from "../types";

/** The Assumptions fields the formula reads. */
export type LuxAssumptions = Pick<Assumptions, "ambientLux" | "defaultLightContributionLux">;

/**
 * Effective_Contribution of one light entry (E-08): its `contributionLux`, or
 * `defaultLightContributionLux` when the layout omitted it. The parameter type makes
 * `contributionLux` optional so an unvalidated `layout.json` entry is handled; a frozen
 * `Area` light entry is assignable to it.
 */
export function effectiveContribution(
  light: { entityId: string; contributionLux?: number },
  assumptions: Pick<Assumptions, "defaultLightContributionLux">,
): number {
  return light.contributionLux ?? assumptions.defaultLightContributionLux;
}

/**
 * Area_Lux (Req 2.2 to 2.5, 2.8).
 * - Undefined when `level` is undefined: an Area has no lux before its first SetAmbient (E-03).
 * - Otherwise `ambientLux[level]`, then, in `area.lights` order, plus the effective
 *   contribution of each light whose state is exactly "on" (D-6: fixed summation order).
 *   Any other state, including an absent entity, adds 0 (Req 2.3).
 * Does not read or write TraceStep.lux (Req 2.10).
 */
export function areaLux(
  area: Pick<Area, "lights">,
  level: AmbientLevel | undefined,
  stateOf: (entityId: string) => string | undefined,
  assumptions: LuxAssumptions,
): number | undefined {
  if (level === undefined) return undefined;
  let lux = assumptions.ambientLux[level];
  for (const light of area.lights) {
    if (stateOf(light.entityId) === "on") lux += effectiveContribution(light, assumptions);
  }
  return lux;
}

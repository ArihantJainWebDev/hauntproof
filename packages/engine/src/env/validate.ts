/**
 * Input validation for the environment model (E-04, E-09; Req 1.3, 1.4, 3.7).
 *
 * Runs once, in the factory, so the hooks need no failure path (D-8). Checks run in a
 * fixed order and the first failure is returned, so the error for a given input is
 * deterministic:
 * 1. reportIntervalMs, deadbandLux, defaultLightContributionLux;
 * 2. ambientLux.dark, .dusk, .day;
 * 3. each defined contributionLux, areas then lights in Layout order;
 * 4. lux sensors listed in more than one Area, in Layout order.
 * Every number must be finite and >= 0. Zero is accepted (a 0 ms report interval
 * means the report is delivered at the same virtual instant). A sensor repeated
 * inside one Area is not an error; the model reports to it once.
 */

import type { Assumptions, Layout } from "../types";
import type { EnvError } from "./types";

function isValidParameter(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

export function validateEnvironmentInputs(layout: Layout, assumptions: Assumptions): EnvError | undefined {
  // Ambient levels are read by name, not indexed by level: only lux.ts indexes
  // ambientLux by a level (Req 2.9, checked by test/env/purity.test.ts).
  const scalars: Array<[string, number]> = [
    ["assumptions.reportIntervalMs", assumptions.reportIntervalMs],
    ["assumptions.deadbandLux", assumptions.deadbandLux],
    ["assumptions.defaultLightContributionLux", assumptions.defaultLightContributionLux],
    ["assumptions.ambientLux.dark", assumptions.ambientLux.dark],
    ["assumptions.ambientLux.dusk", assumptions.ambientLux.dusk],
    ["assumptions.ambientLux.day", assumptions.ambientLux.day],
  ];
  for (const [path, value] of scalars) {
    if (!isValidParameter(value)) return { code: "invalid_parameter", path, value };
  }

  for (let i = 0; i < layout.areas.length; i += 1) {
    const lights: ReadonlyArray<{ contributionLux?: number }> = layout.areas[i]!.lights;
    for (let j = 0; j < lights.length; j += 1) {
      const value = lights[j]!.contributionLux;
      if (value !== undefined && !isValidParameter(value)) {
        return { code: "invalid_parameter", path: `layout.areas.${i}.lights.${j}.contributionLux`, value };
      }
    }
  }

  /** Sensor id to the Areas that list it, in Layout order, each Area (by index) once. */
  const owners = new Map<string, { lastIndex: number; areaIds: string[] }>();
  for (let i = 0; i < layout.areas.length; i += 1) {
    const area = layout.areas[i]!;
    for (const sensor of area.luxSensors) {
      const owner = owners.get(sensor);
      if (owner === undefined) {
        owners.set(sensor, { lastIndex: i, areaIds: [area.id] });
      } else if (owner.lastIndex !== i) {
        owner.lastIndex = i;
        owner.areaIds.push(area.id);
      }
    }
  }
  for (const [entityId, owner] of owners) {
    if (owner.areaIds.length > 1) return { code: "lux_sensor_in_several_areas", entityId, areaIds: owner.areaIds };
  }
  return undefined;
}

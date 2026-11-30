/**
 * The environment model (M3, Frankenstein part ③).
 * Source: .kiro/specs/environment-model/design.md, "Algorithms".
 *
 * An EnvironmentPort for lux. It watches SetAmbient commands and light state changes,
 * computes each Area's lux with `areaLux` (the only implementation of the formula,
 * E-07), and schedules sensor reports through EnvContext. It never writes state: the
 * simulator turns a delivered report into a SensorReport step and a sensor write.
 *
 * Every behaviour here is a Hauntproof modelling assumption, not a Home Assistant fact:
 * - E-01 restart reporter: at most one pending report per sensor; each Lux_Change
 *   cancels it and schedules the latest value at now + reportIntervalMs.
 * - E-02 deadband against the sensor's current state (the last reported value).
 * - E-03 no lux before the first SetAmbient for an Area.
 * - E-04 no cross-area effects.
 * - E-06 only a change of the computed lux cancels or schedules anything.
 *
 * Pure: no clock, no randomness, no DOM, no network, no exception handling.
 */

import type { EnvContext, ReportHandle } from "../sim";
import type { AmbientLevel, Area, Assumptions, EnvCommand, Layout } from "../types";
import { areaLux, effectiveContribution, type LuxAssumptions } from "./lux";
import { reportedValue } from "./reported";
import type { CreateEnvironmentResult, LightContribution } from "./types";
import { validateEnvironmentInputs } from "./validate";

/** Per-run state of one Area. */
interface AreaRuntime {
  readonly area: Area;
  /** Lux sensors in `luxSensors` order, each once. */
  readonly sensors: readonly string[];
  /** Unset until the first SetAmbient for this Area (E-03). */
  level: AmbientLevel | undefined;
  /** Last areaLux result for this Area; undefined before the first one (D-2). */
  lastLux: number | undefined;
  /**
   * At most one handle per sensor (E-01). A delivered report's handle stays here until
   * it is replaced; cancelling a delivered handle is a no-op in EnvContext.
   */
  readonly pending: Map<string, ReportHandle>;
}

/**
 * Builds an environment model for one simulator run. Never throws (Req 1.1).
 *
 * - Reads only ambientLux, defaultLightContributionLux, reportIntervalMs, deadbandLux
 *   and environmentEnabled (Req 1.2). environmentEnabled is read here, once (Req 6.3).
 * - Validates the inputs also when disabled, so both arms of the counterfactual fail
 *   the same way on a bad layout.
 * - Pass `model` as SimulatorOptions.environment, with the same Layout as
 *   SimulatorOptions.layout. Create a fresh model for every simulator: the model keeps
 *   per-run state (Req 1.8).
 */
export function createEnvironmentModel(layout: Layout, assumptions: Assumptions): CreateEnvironmentResult {
  const error = validateEnvironmentInputs(layout, assumptions);
  if (error !== undefined) return { ok: false, error };

  const contributions: LightContribution[] = [];
  for (const area of layout.areas) {
    for (const light of area.lights as ReadonlyArray<{ entityId: string; contributionLux?: number }>) {
      contributions.push({
        areaId: area.id,
        entityId: light.entityId,
        contributionLux: effectiveContribution(light, assumptions),
        defaulted: light.contributionLux === undefined,
      });
    }
  }
  Object.freeze(contributions);

  // D-4: a disabled model has no hooks, so it is indistinguishable from no port (Req 6.1, 6.2).
  if (!assumptions.environmentEnabled) {
    return { ok: true, model: { enabled: false, contributions } };
  }

  const reportIntervalMs = assumptions.reportIntervalMs;
  const deadbandLux = assumptions.deadbandLux;
  const luxAssumptions: LuxAssumptions = {
    ambientLux: { ...assumptions.ambientLux },
    defaultLightContributionLux: assumptions.defaultLightContributionLux,
  };

  const areas: AreaRuntime[] = layout.areas.map((area) => ({
    area,
    sensors: [...new Set(area.luxSensors)],
    level: undefined,
    lastLux: undefined,
    pending: new Map(),
  }));

  /** D-1: first occurrence of each Area id, the same rule as the simulator's resolver. */
  const areaIndexById = new Map<string, number>();
  /** D-7: light entity id to the indexes of the Areas that list it, ascending. */
  const lightAreas = new Map<string, number[]>();
  for (let ai = 0; ai < layout.areas.length; ai += 1) {
    const area = layout.areas[ai]!;
    if (!areaIndexById.has(area.id)) areaIndexById.set(area.id, ai);
    for (const light of area.lights) {
      const indexes = lightAreas.get(light.entityId);
      if (indexes === undefined) lightAreas.set(light.entityId, [ai]);
      else if (indexes[indexes.length - 1] !== ai) indexes.push(ai);
    }
  }

  /**
   * Recomputes one Area's lux and, on a Lux_Change, restarts its sensors' reports.
   * Light states are read from the store through ctx (D-3), so the last call at an
   * instant sees the final state of that instant.
   */
  function recompute(ai: number, ctx: EnvContext): void {
    const rt = areas[ai]!;
    const next = areaLux(rt.area, rt.level, (id) => ctx.getState(id), luxAssumptions);
    if (next === undefined) return; // E-03, Req 2.5
    if (next === rt.lastLux) return; // E-06, Req 3.4
    rt.lastLux = next;
    for (const sensor of rt.sensors) {
      const old = rt.pending.get(sensor);
      if (old !== undefined) {
        ctx.cancelSensorReport(old); // E-01
        rt.pending.delete(sensor);
      }
      const baseline = reportedValue(ctx.getState(sensor)); // E-02
      if (baseline !== undefined && Math.abs(next - baseline) < deadbandLux) continue; // Req 4.1
      rt.pending.set(sensor, ctx.scheduleSensorReport(ctx.now + reportIntervalMs, sensor, next));
    }
  }

  return {
    ok: true,
    model: {
      enabled: true,
      contributions,
      onEnvCommand(command: EnvCommand, ctx: EnvContext): void {
        if (command.kind !== "SetAmbient") return;
        const ai = areaIndexById.get(command.area);
        if (ai === undefined) return; // Req 8.3
        areas[ai]!.level = command.level;
        recompute(ai, ctx);
      },
      onStateChanged(change, ctx: EnvContext): void {
        const indexes = lightAreas.get(change.entityId);
        if (indexes === undefined) return;
        for (const ai of indexes) recompute(ai, ctx);
      },
    },
  };
}

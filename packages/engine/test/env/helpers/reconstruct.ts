/**
 * Lux reconstruction from a trace (task 4.3, design "Same-instant behaviour and the trace").
 *
 * For reportIntervalMs > 0, the value of a SensorReport step at time T equals areaLux
 * of its Area computed from the trace steps with time strictly before T:
 * - the level of the last SetAmbient env step for the Area, and
 * - for each light, the `effect.new` of its last state step, or its initial state
 *   (read from the simulator before the first command) when it has none.
 *
 * This lives in the test helpers. M6 can move it into src/env/ when it needs it.
 */
import { areaLux, type LuxAssumptions } from "../../../src/env/lux";
import type { AmbientLevel, Area, TraceStep } from "../../../src/types";

export function reconstructLux(
  trace: readonly TraceStep[],
  initialStates: Readonly<Record<string, string>>,
  area: Area,
  T: number,
  assumptions: LuxAssumptions,
): number | undefined {
  let level: AmbientLevel | undefined;
  const lights = new Set(area.lights.map((l) => l.entityId));
  const states = new Map<string, string>();
  for (const step of trace) {
    if (step.time >= T) break; // trace times are non-decreasing (PB-4)
    if (
      step.channel === "env" &&
      step.event.kind === "EnvCommand" &&
      step.event.command.kind === "SetAmbient" &&
      step.event.command.area === area.id
    ) {
      level = step.event.command.level;
    }
    if (step.effect !== undefined && lights.has(step.effect.entityId)) {
      states.set(step.effect.entityId, step.effect.new);
    }
  }
  return areaLux(area, level, (id) => states.get(id) ?? initialStates[id], assumptions);
}

/**
 * Pre-pass indexes (design D-2, D-6). Built once per annotation, read by the forward
 * pass. Internal maps only; nothing here reaches the output.
 */

import type { IR, Layout, TraceStep } from "../types";

export interface Indexes {
  /** Run_Writes (state steps with a cause) per automation step index, in trace order. */
  readonly writesOf: ReadonlyMap<number, number[]>;
  /** Automation_Steps per causedByStep, in trace order. */
  readonly automationStepsCausedBy: ReadonlyMap<number, number[]>;
  /** First IR index of each automation id. */
  readonly automationById: ReadonlyMap<string, number>;
  /** Ascending layout area indexes that list each light. */
  readonly areasOfLight: ReadonlyMap<string, readonly number[]>;
  /** First layout area index that lists each lux sensor. */
  readonly areaOfSensor: ReadonlyMap<string, number>;
  /** First layout area index of each area id. */
  readonly areaIndexById: ReadonlyMap<string, number>;
  /** Layout area indexes that are the first occurrence of their id, in layout order. */
  readonly uniqueAreas: readonly number[];
}

function push<K>(map: Map<K, number[]>, key: K, value: number): void {
  const list = map.get(key);
  if (list === undefined) map.set(key, [value]);
  else list.push(value);
}

export function buildIndexes(trace: readonly TraceStep[], ir: IR, layout: Layout): Indexes {
  const writesOf = new Map<number, number[]>();
  const automationStepsCausedBy = new Map<number, number[]>();
  for (const step of trace) {
    const by = step.cause?.causedByStep;
    if (by === undefined) continue;
    if (step.channel === "state") push(writesOf, by, step.index);
    else if (step.channel === "automation") push(automationStepsCausedBy, by, step.index);
  }
  const automationById = new Map<string, number>();
  ir.automations.forEach((a, i) => {
    if (!automationById.has(a.id)) automationById.set(a.id, i);
  });
  const areasOfLight = new Map<string, number[]>();
  const areaOfSensor = new Map<string, number>();
  const areaIndexById = new Map<string, number>();
  const uniqueAreas: number[] = [];
  layout.areas.forEach((area, ai) => {
    if (!areaIndexById.has(area.id)) {
      areaIndexById.set(area.id, ai);
      uniqueAreas.push(ai);
    }
    for (const light of area.lights) {
      const list = areasOfLight.get(light.entityId);
      if (list === undefined) areasOfLight.set(light.entityId, [ai]);
      else if (list[list.length - 1] !== ai) list.push(ai);
    }
    for (const sensor of area.luxSensors) {
      if (!areaOfSensor.has(sensor)) areaOfSensor.set(sensor, ai);
    }
  });
  return { writesOf, automationStepsCausedBy, automationById, areasOfLight, areaOfSensor, areaIndexById, uniqueAreas };
}

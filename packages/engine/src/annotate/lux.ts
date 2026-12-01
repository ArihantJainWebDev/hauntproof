/**
 * Modelled room lux and sensor reports (Requirements 6, 7; design "Lux and reports").
 *
 * `modelled` is the only caller of `areaLux` (Requirement 6.1). Lux is null when the
 * environment model is disabled or an area has no ambient level yet (E-03).
 *
 * A report at time T with report interval I >= 1 reflects the area's state strictly
 * before T (environment-model design, "Same-instant behaviour and the trace"): its
 * modelled value comes from the fold copied when the clock reached T, and the change it
 * reflects is the set of lux-changing steps of the area at T - I, which is when the
 * model scheduled it.
 */

import { areaLux } from "../env";
import type { Assumptions, Layout, TraceStep } from "../types";
import type { StateFold } from "./fold";
import type { Indexes } from "./indexes";
import type { ReportAnnotation } from "./types";

export interface LuxContext {
  readonly layout: Layout;
  readonly assumptions: Assumptions;
  readonly idx: Indexes;
}

/** A lux-changing step: the area whose modelled lux it changed. */
export interface LuxChange {
  step: number;
  areaIndex: number;
}

export function modelled(ctx: LuxContext, areaIndex: number, fold: StateFold): number | null {
  if (!ctx.assumptions.environmentEnabled) return null;
  const area = ctx.layout.areas[areaIndex];
  if (area === undefined) return null;
  const v = areaLux(area, fold.level(areaIndex), (id) => fold.get(id), ctx.assumptions);
  return v === undefined ? null : v;
}

/** Modelled lux of every area (first occurrence of each id), keyed by area id. */
export function roomLuxOf(ctx: LuxContext, fold: StateFold): Record<string, number | null> {
  return Object.fromEntries(ctx.idx.uniqueAreas.map((ai) => [ctx.layout.areas[ai]!.id, modelled(ctx, ai, fold)]));
}

export interface ReportResult {
  report: ReportAnnotation;
  /** True for a zero report interval (one note per trace). */
  approximate: boolean;
}

export function reportFor(
  ctx: LuxContext,
  step: TraceStep & { event: { kind: "SensorReport"; entityId: string; value: number } },
  beforeInstant: StateFold,
  current: StateFold,
  luxChangesAt: ReadonlyMap<number, readonly LuxChange[]>,
): ReportResult {
  const { entityId: sensorId, value } = step.event;
  const interval = ctx.assumptions.reportIntervalMs;
  const ai = ctx.idx.areaOfSensor.get(sensorId);
  if (ai === undefined) {
    return {
      report: { sensorId, areaId: null, value, modelledLux: null, matches: false, exact: interval > 0, reflectsSteps: [], delayMs: null },
      approximate: false,
    };
  }
  const areaId = ctx.layout.areas[ai]!.id;
  if (interval > 0) {
    const m = modelled(ctx, ai, beforeInstant);
    const reflectsSteps = (luxChangesAt.get(step.time - interval) ?? []).filter((c) => c.areaIndex === ai).map((c) => c.step);
    return {
      report: { sensorId, areaId, value, modelledLux: m, matches: m === value && reflectsSteps.length > 0, exact: true, reflectsSteps, delayMs: interval },
      approximate: false,
    };
  }
  const m = modelled(ctx, ai, current);
  const reflectsSteps = (luxChangesAt.get(step.time) ?? []).filter((c) => c.areaIndex === ai && c.step < step.index).map((c) => c.step);
  return {
    report: { sensorId, areaId, value, modelledLux: m, matches: m === value && reflectsSteps.length > 0, exact: false, reflectsSteps, delayMs: 0 },
    approximate: true,
  };
}

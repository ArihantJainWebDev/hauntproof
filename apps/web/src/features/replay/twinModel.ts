import type { Area, Assumptions, Finding, Layout, TraceStep } from "@hauntproof/engine";

/**
 * Pure facts the twin draws for the selected step. Each one comes from the
 * recorded trace; nothing here simulates.
 */
export interface ActiveEdge {
  automationId: string;
  /** Entity whose change or report caused the run, when the trace records it. */
  fromEntityId: string | null;
  /** Entity the run changed. */
  toEntityId: string;
}

export interface CycleEvidence {
  entityId: string;
  flips: number;
  /** Present for a Stability rule: the allowed flips and window. */
  limit: { maxFlips: number; windowMs: number } | null;
}

/** Entity a step is about: its effect, or the sensor that reported. */
export function stepEntity(step: TraceStep | undefined): string | null {
  if (!step) return null;
  if (step.effect) return step.effect.entityId;
  if (step.event.kind === "SensorReport" || step.event.kind === "StateChanged") return step.event.entityId;
  return null;
}

export function activeEdge(trace: readonly TraceStep[], index: number): ActiveEdge | null {
  const step = trace[index];
  if (!step?.cause || !step.effect) return null;
  const causedBy = step.cause.causedByStep;
  const from = causedBy !== undefined && causedBy >= 0 && causedBy < index ? stepEntity(trace[causedBy]) : null;
  return { automationId: step.cause.automationId, fromEntityId: from, toEntityId: step.effect.entityId };
}

/**
 * A flip of `entityId` made by an automation: the step changed it and carries a
 * cause. The Stability and oscillation monitors count only these (engine
 * `isAutomationFlip`), so a manual toggle or a starting state never counts.
 */
export function isAutomationFlipOf(step: TraceStep, entityId: string): boolean {
  const effect = step.effect;
  return step.cause !== undefined && effect !== undefined && effect.entityId === entityId && effect.old !== null && effect.old !== effect.new;
}

/**
 * Flip count shown on the twin. Only for a Stability rule or the built-in
 * oscillation monitor, which are the monitors that count flips.
 */
export function cycleEvidence(finding: Finding | null, trace: readonly TraceStep[], index: number): CycleEvidence | null {
  if (!finding) return null;
  const monitor = finding.violation.monitor;
  let entityId: string | null = null;
  let limit: CycleEvidence["limit"] = null;
  if (monitor === "oscillation") entityId = trace[finding.violation.stepIndex]?.effect?.entityId ?? null;
  else if (monitor !== "runaway_loop" && monitor.kind === "Stability") {
    entityId = monitor.entityId;
    limit = { maxFlips: monitor.maxFlips, windowMs: monitor.windowMs };
  }
  if (!entityId) return null;
  let flips = 0;
  for (const step of trace.slice(0, index + 1)) if (isAutomationFlipOf(step, entityId)) flips += 1;
  return { entityId, flips, limit };
}

/** Bounded aura opacity from modelled lux relative to daylight ambient. Null when lux is not reported. */
export function auraOpacity(lux: number | null, assumptions: Assumptions | null): number | null {
  if (lux === null || !Number.isFinite(lux)) return null;
  const daylight = assumptions?.ambientLux.day ?? 600;
  const ratio = daylight > 0 ? Math.max(0, lux) / daylight : 0;
  return Math.round(Math.min(0.4, 0.04 + ratio * 0.36) * 1000) / 1000;
}

/** Lux meter fill from 0 to 1, against the daylight ambient level. Null when lux is not reported. */
export function luxMeter(lux: number | null, assumptions: Assumptions | null): number | null {
  if (lux === null || !Number.isFinite(lux)) return null;
  const daylight = assumptions?.ambientLux.day ?? 600;
  if (daylight <= 0) return lux > 0 ? 1 : 0;
  return Math.round(Math.min(1, Math.max(0, lux) / daylight) * 1000) / 1000;
}

export const formatSeconds = (ms: number) => `${(ms / 1000).toFixed(3)} s`;

/** Entity the violated rule is about: the counted, forbidden or required entity, else the violating step's. */
export function violatedEntity(finding: Finding): string | null {
  const monitor = finding.violation.monitor;
  if (monitor !== "oscillation" && monitor !== "runaway_loop") {
    if (monitor.kind === "Stability") return monitor.entityId;
    if (monitor.kind === "Invariant") return monitor.forbidden.entityId;
    return monitor.required.entityId;
  }
  return stepEntity(finding.counterexample.trace[finding.violation.stepIndex]);
}

const areaHolds = (area: Area, entityId: string) =>
  area.lights.some((light) => light.entityId === entityId)
  || area.luxSensors.includes(entityId)
  || area.motionSensors.includes(entityId)
  || area.doors.includes(entityId);

/**
 * Room the ghost lives in: the layout area holding the violated entity, else the
 * first room whose modelled lux the trace records. Null when neither is known.
 */
export function hauntedAreaOf(finding: Finding | null, layout: Layout | null): string | null {
  if (!finding) return null;
  const entity = violatedEntity(finding);
  const area = entity && layout ? layout.areas.find((candidate) => areaHolds(candidate, entity)) : undefined;
  return area?.id ?? finding.counterexample.trace.find((step) => step.lux)?.lux?.area ?? null;
}

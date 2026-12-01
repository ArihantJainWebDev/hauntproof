/**
 * Trigger text (Requirement 4.2 to 4.5, 4.10; design "Trigger text", D-5).
 *
 * Built from the IR trigger at `cause.triggerIndex` and the automation step's event.
 * The one exception to "never parse triggerDescription" is a `for:` wait expiry: the
 * trace has no other record of which entity a wait watched, so the entity is read from
 * the simulator's fixed `<kind> <entityId> held for <n> ms (for: wait expired)` form and
 * then checked against the IR and the trace (D-5). A case the IR does not explain falls
 * back to the stored description and asks for a note.
 */

import type { Automation, CausalLink, TraceStep } from "../types";
import { numericTriggerText, numericWaitText, opaqueTriggerText, recordedTriggerText, stateTriggerText, stateWaitText } from "./text";

export interface TriggerInfo {
  kind: "state" | "numeric_state" | "opaque";
  entityId: string | null;
  text: string;
  /** True when the text is the stored description (a note is added). */
  fallback: boolean;
}

/** The simulator's `describeWaitExpiry` form (temporal-simulator design, D-5). */
const WAIT_EXPIRY = /^(state|numeric_state) (\S+) held for (\d+) ms \(for: wait expired\)$/;

function fallback(automation: Automation | undefined, cause: CausalLink, step: TraceStep, entityOverride?: string): TriggerInfo {
  const trigger = automation?.triggers[cause.triggerIndex];
  const firstEntity = trigger !== undefined && trigger.kind !== "opaque" ? trigger.entityIds[0] ?? null : null;
  const eventEntity = step.event.kind === "StateChanged" ? step.event.entityId : null;
  return {
    kind: trigger?.kind ?? "opaque",
    entityId: entityOverride ?? eventEntity ?? firstEntity,
    text: recordedTriggerText(cause.triggerDescription),
    fallback: true,
  };
}

/** True when a step before `before` at time `time` changed `entityId`. */
function changedAt(trace: readonly TraceStep[], before: number, entityId: string, time: number): boolean {
  for (let j = before - 1; j >= 0; j -= 1) {
    const s = trace[j]!;
    if (s.time < time) return false;
    if (s.time === time && s.effect !== undefined && s.effect.entityId === entityId) return true;
  }
  return false;
}

export function describeTrigger(
  automation: Automation | undefined,
  cause: CausalLink,
  step: TraceStep,
  trace: readonly TraceStep[],
  get: (entityId: string) => string | undefined,
): TriggerInfo {
  const trigger = automation?.triggers[cause.triggerIndex];
  if (trigger === undefined) return fallback(automation, cause, step);
  const event = step.event;

  if (trigger.kind === "opaque") {
    if (event.kind === "EnvCommand" && event.command.kind === "FireOpaque") {
      return { kind: "opaque", entityId: null, text: opaqueTriggerText(trigger.reason), fallback: false };
    }
    return fallback(automation, cause, step);
  }

  if (event.kind === "StateChanged" && trigger.entityIds.includes(event.entityId)) {
    if (trigger.kind === "state") {
      return {
        kind: "state",
        entityId: event.entityId,
        text: stateTriggerText(event.entityId, event.old, event.new, trigger.from, trigger.to),
        fallback: false,
      };
    }
    return {
      kind: "numeric_state",
      entityId: event.entityId,
      text: numericTriggerText(event.entityId, trigger.above, trigger.below, event.new),
      fallback: false,
    };
  }

  if (event.kind === "TimerFired" && trigger.for !== undefined) {
    const m = WAIT_EXPIRY.exec(cause.triggerDescription);
    const entityId = m?.[2];
    const known = entityId !== undefined && trigger.entityIds.includes(entityId);
    if (m !== null && known && m[1] === trigger.kind && Number(m[3]) === trigger.for && changedAt(trace, step.index, entityId!, step.time - trigger.for)) {
      const current = get(entityId!);
      const text =
        trigger.kind === "state"
          ? stateWaitText(entityId!, current, trigger.from, trigger.to, trigger.for)
          : numericWaitText(entityId!, trigger.above, trigger.below, current, trigger.for);
      return { kind: trigger.kind, entityId: entityId!, text, fallback: false };
    }
    return fallback(automation, cause, step, known ? entityId : undefined);
  }

  return fallback(automation, cause, step);
}

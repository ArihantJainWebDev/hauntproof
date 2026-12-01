/**
 * Oscillating-trigger detection for `for_stabilisation` (Requirement 5.1; F-07, F-17).
 * Source: .kiro/specs/fix-and-reverify/design.md, module table ("templates/oscillation.ts").
 *
 * Oscillating_Entity: the entity of the Original_Finding's Ghost_Identity when its ghost
 * class is `poltergeist`. The entity is read from `Finding.id`, which the explorer builds
 * as `<ghostClass>:<monitorKey>@<entity>` (`src/explore/findings.ts`, `keyString`), so it
 * is the text after the first `@`. When the id carries no entity, it falls back to the
 * explorer key table (`entityOf` in `src/explore/keys.ts`) on the finding's violation and
 * counterexample trace. That rule lives in `findingEntity` (`../identity.ts`, which owns
 * Ghost_Identity in general); this helper only adds the poltergeist check.
 *
 * Oscillating trigger (F-07): a `state` or `numeric_state` trigger of an involved
 * automation whose CausalLink (automation id + trigger index) appears on two or more
 * Automation_Flips (`isAutomationFlip`, `src/spec/timeline.ts`) of the Oscillating_Entity
 * in the counterexample trace. A trigger that caused one flip (for example the motion
 * trigger that started a lux loop) is not oscillating. Opaque triggers are never
 * oscillating triggers: they cannot take a `for:`.
 *
 * Flip counts are keyed `<automationId>#<triggerIndex>`, the same key as `causeKey` in
 * `test/fix/arbitraries.ts`, so the generator's `flipCounts` compare directly.
 *
 * Pure: no clock, no randomness, no throw, no catch.
 */

import { isAutomationFlip } from "../../spec/timeline";
import { findingEntity } from "../identity";
import type { Automation, Finding, NumericStateTrigger, StateTrigger, TraceStep, Trigger } from "../../types";

/** F-07: two or more Automation_Flips make a trigger oscillating. */
export const OSCILLATION_MIN_FLIPS = 2;

/** The flip-count key of one trigger: `<automationId>#<triggerIndex>`. */
export function oscillationCauseKey(automationId: string, triggerIndex: number): string {
  return `${automationId}#${String(triggerIndex)}`;
}

/**
 * The Oscillating_Entity of a finding, or `null` when the finding is not a poltergeist or
 * no entity can be determined.
 */
export function oscillatingEntityOf(finding: Finding): string | null {
  if (finding.ghostClass !== "poltergeist") return null;
  return findingEntity(finding);
}

/**
 * The number of Automation_Flips of `entityId` per cause key. Causes with no flip are
 * absent. Flips without a cause (manual toggles) are not Automation_Flips.
 */
export function flipCountsByCause(trace: readonly TraceStep[], entityId: string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const step of trace) {
    if (!isAutomationFlip(step) || step.effect?.entityId !== entityId || step.cause === undefined) continue;
    const key = oscillationCauseKey(step.cause.automationId, step.cause.triggerIndex);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

export type StabilisableTrigger = StateTrigger | NumericStateTrigger;

function stabilisable(trigger: Trigger): trigger is StabilisableTrigger {
  return trigger.kind === "state" || trigger.kind === "numeric_state";
}

/** One oscillating trigger, with the number of Automation_Flips it caused. */
export interface OscillatingTrigger {
  automation: Automation;
  triggerIndex: number;
  trigger: StabilisableTrigger;
  flips: number;
}

/**
 * Every oscillating trigger of the candidate automations (F-07), in candidate
 * (`involvedAutomationIds`) order, then trigger index order. Includes triggers that
 * already have a `for:`; the template decides what to patch.
 */
export function oscillatingTriggers(
  candidates: readonly Automation[],
  trace: readonly TraceStep[],
  entityId: string,
): OscillatingTrigger[] {
  const counts = flipCountsByCause(trace, entityId);
  const out: OscillatingTrigger[] = [];
  for (const automation of candidates) {
    automation.triggers.forEach((trigger, triggerIndex) => {
      if (!stabilisable(trigger)) return;
      const flips = counts[oscillationCauseKey(automation.id, triggerIndex)] ?? 0;
      if (flips >= OSCILLATION_MIN_FLIPS) out.push({ automation, triggerIndex, trigger, flips });
    });
  }
  return out;
}

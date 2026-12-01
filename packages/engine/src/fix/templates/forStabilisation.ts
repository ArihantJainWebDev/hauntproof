/**
 * `for_stabilisation` fix template (Requirements 5.1 to 5.6, 8.1 to 8.3; F-06, F-07, F-10).
 * Source: .kiro/specs/fix-and-reverify/design.md, module table ("templates/forStabilisation.ts").
 *
 * Rule (Requirement 5.1, F-07): the Original_Finding is a poltergeist, and an involved
 * automation has a `state` or `numeric_state` trigger whose CausalLink appears on two or
 * more Automation_Flips of the Oscillating_Entity in the counterexample trace
 * (`oscillation.ts`). Every such trigger without a `for:` is patched in one proposal, so
 * on the Hollow House lux loop both lux triggers are patched and the motion trigger that
 * fired once is not.
 *
 * Edits and target (F-10): one FixTarget per automation with a patched trigger, in
 * `involvedAutomationIds` order, each listing its patched trigger indexes in ascending
 * order. `target` is `edits[0]`: the first matching automation, lowest trigger index first.
 *
 * Not_Applicable reasons, checked in this order:
 * 1. the finding is not a poltergeist (Requirement 5.3);
 * 2. no oscillating trigger exists (Requirement 5.4, naming the rule as 2.2 requires);
 * 3. every oscillating trigger already has a `for:` (Requirement 5.4). This is also what
 *    makes the template idempotent (Requirement 2.5): after the patch, every oscillating
 *    trigger has `for: "00:01:00"`.
 *
 * Edit (F-06): adds `for: "00:01:00"` (FOR_STABILISATION_TEXT, double-quoted so a YAML 1.1
 * reader does not read it as a sexagesimal number) at the end of each patched trigger
 * mapping. Key style (Requirement 6.3): the trigger is located through the target's own
 * `triggers`/`trigger` key and the key written is `for`, which has the same spelling in
 * legacy and modern syntax; the trigger's `trigger`/`platform` type key is not touched.
 * The IR says the trigger has no `for:`; should the mapping still hold a `for` key the
 * parser ignored, its value is replaced and its comments are kept (`setMappingKey`).
 *
 * Pure: no clock, no randomness, no throw, no catch.
 */

import { fmtDuration } from "../../annotate/text";
import type { Automation, IR } from "../../types";
import { FOR_STABILISATION_MS, FOR_STABILISATION_TEXT } from "../constants";
import {
  automationRef,
  forStabilisationAllHaveForReason,
  forStabilisationAssumes,
  forStabilisationNoOscillatingReason,
  forStabilisationNotPoltergeistReason,
  forStabilisationRationale,
  forStabilisationTriggerText,
  haSetting,
} from "../text";
import type { ForStabilisationTriggerText, TriggerShapeText } from "../text";
import { FIX_INTERNAL_ERROR_PREFIX } from "../types";
import type { FixError, FixTarget } from "../types";
import { locateAutomation, quoted, setMappingKey, triggerNode } from "../yamlEdit";
import type { EditableYaml } from "../yamlEdit";
import { oscillatingEntityOf, oscillatingTriggers } from "./oscillation";
import type { OscillatingTrigger, StabilisableTrigger } from "./oscillation";
import { notApplicable, updateAutomation } from "./base";
import type { Template, TemplateCtx, TemplateDraft, TemplatePlan } from "./base";

/** One patched or unchanged oscillating trigger. */
export interface ForStabilisationTrigger {
  automationId: string;
  triggerIndex: number;
  /** Automation_Flips of the Oscillating_Entity this trigger caused. */
  flips: number;
}

/** Computed values the rationale, assumes and both edits use. */
export interface ForStabilisationParams {
  /** The Oscillating_Entity. */
  entityId: string;
  /** Triggers that get `for:`, in edit order. */
  patched: ForStabilisationTrigger[];
  /** Oscillating triggers that already have a `for:`, left unchanged. */
  unchanged: Array<ForStabilisationTrigger & { forMs: number }>;
  /** FOR_STABILISATION_MS. */
  forMs: number;
  /** FOR_STABILISATION_TEXT as written into the YAML. */
  forText: string;
}

/** The written setting, `for: "00:01:00"`. */
export const FOR_STABILISATION_SETTING = haSetting("for", `"${FOR_STABILISATION_TEXT}"`);

function shapeOf(trigger: StabilisableTrigger): TriggerShapeText {
  if (trigger.kind === "state") {
    const shape: TriggerShapeText = { kind: "state", entityIds: trigger.entityIds };
    if (trigger.from !== undefined) shape.from = trigger.from;
    if (trigger.to !== undefined) shape.to = trigger.to;
    return shape;
  }
  const shape: TriggerShapeText = { kind: "numeric_state", entityIds: trigger.entityIds };
  if (trigger.above !== undefined) shape.above = trigger.above;
  if (trigger.below !== undefined) shape.below = trigger.below;
  return shape;
}

function triggerText(o: OscillatingTrigger): ForStabilisationTriggerText {
  const text: ForStabilisationTriggerText = {
    automation: automationRef(o.automation),
    trigger: forStabilisationTriggerText(shapeOf(o.trigger)),
    flips: o.flips,
  };
  if (o.trigger.for !== undefined) text.existingFor = fmtDuration(o.trigger.for);
  return text;
}

/** One FixTarget per automation, in the order the triggers are listed (candidate order). */
function editsOf(patched: readonly OscillatingTrigger[]): FixTarget[] {
  const edits: FixTarget[] = [];
  for (const o of patched) {
    const last = edits[edits.length - 1];
    if (last !== undefined && last.automationId === o.automation.id) last.triggerIndexes.push(o.triggerIndex);
    else edits.push({ automationId: o.automation.id, triggerIndexes: [o.triggerIndex] });
  }
  return edits;
}

function propose(ctx: TemplateCtx): TemplatePlan<ForStabilisationParams> {
  const finding = ctx.input.finding;
  if (finding.ghostClass !== "poltergeist") {
    return notApplicable("for_stabilisation", forStabilisationNotPoltergeistReason(finding.ghostClass));
  }
  const entityId = oscillatingEntityOf(finding);
  if (entityId === null) return notApplicable("for_stabilisation", forStabilisationNoOscillatingReason(null));

  const oscillating = oscillatingTriggers(ctx.candidates, ctx.trace, entityId);
  if (oscillating.length === 0) {
    return notApplicable("for_stabilisation", forStabilisationNoOscillatingReason(entityId));
  }
  const patched = oscillating.filter((o) => o.trigger.for === undefined);
  const unchanged = oscillating.filter((o) => o.trigger.for !== undefined);
  if (patched.length === 0) {
    return notApplicable(
      "for_stabilisation",
      forStabilisationAllHaveForReason({ entity: entityId, triggers: unchanged.map(triggerText) }),
    );
  }

  const edits = editsOf(patched);
  const target = edits[0];
  if (target === undefined) {
    // Unreachable: `patched` is not empty, so `edits` has an entry.
    return notApplicable("for_stabilisation", forStabilisationNoOscillatingReason(entityId));
  }

  const forDuration = fmtDuration(FOR_STABILISATION_MS);
  const textArgs = {
    entity: entityId,
    patched: patched.map(triggerText),
    forSetting: FOR_STABILISATION_SETTING,
    forDuration,
  };
  const params: ForStabilisationParams = {
    entityId,
    patched: patched.map((o) => ({ automationId: o.automation.id, triggerIndex: o.triggerIndex, flips: o.flips })),
    unchanged: unchanged.map((o) => ({
      automationId: o.automation.id,
      triggerIndex: o.triggerIndex,
      flips: o.flips,
      forMs: o.trigger.for ?? 0,
    })),
    forMs: FOR_STABILISATION_MS,
    forText: FOR_STABILISATION_TEXT,
  };

  return {
    applicable: true,
    target,
    edits,
    params,
    rationale: forStabilisationRationale(textArgs),
    assumes: forStabilisationAssumes({ ...textArgs, unchanged: unchanged.map(triggerText) }),
  };
}

function missingNode(what: string): FixError {
  return { code: "internal", message: `${FIX_INTERNAL_ERROR_PREFIX}: ${what} was not found in the YAML document` };
}

function editYaml(doc: EditableYaml, draft: TemplateDraft<ForStabilisationParams>): FixError | null {
  for (const edit of draft.edits) {
    const node = locateAutomation(doc, edit.automationId);
    if (node === undefined) return missingNode(`automation ${edit.automationId}`);
    for (const index of edit.triggerIndexes) {
      const trigger = triggerNode(node, index);
      if (trigger === undefined) return missingNode(`trigger ${String(index)} of automation ${edit.automationId}`);
      setMappingKey(trigger, "for", quoted(draft.params.forText));
    }
  }
  return null;
}

/** Expected_Edit_IR: `for: FOR_STABILISATION_MS` on every patched trigger (F-14). */
function editIr(ir: IR, draft: TemplateDraft<ForStabilisationParams>): IR {
  let next = ir;
  for (const edit of draft.edits) {
    const indexes = new Set(edit.triggerIndexes);
    next = updateAutomation(next, edit.automationId, (automation): Automation => ({
      ...automation,
      triggers: automation.triggers.map((t, i) =>
        indexes.has(i) && (t.kind === "state" || t.kind === "numeric_state") ? { ...t, for: draft.params.forMs } : t,
      ),
    }));
  }
  return next;
}

export const forStabilisation: Template<ForStabilisationParams> = {
  name: "for_stabilisation",
  frozenId: "for_stabilisation",
  propose,
  editYaml,
  editIr,
};

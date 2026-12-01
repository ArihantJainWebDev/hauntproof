/**
 * `hysteresis` fix template (Requirements 4.1 to 4.8, 8.1 to 8.3; F-04, F-05, F-10).
 * Source: .kiro/specs/fix-and-reverify/design.md, module table ("templates/hysteresis.ts")
 * and Data Models ("Hysteresis value").
 *
 * Rule (Requirement 4.1): a `numeric_state` trigger with an `above` value, one of whose
 * entities is a lux sensor listed in an Area's `luxSensors`, in an involved automation that
 * has a top-level `light.turn_off` action on a light listed in the same Area.
 *
 * Threshold (F-04, F-05): Highest_Ambient_Lux + Area_Light_Sum + HYSTERESIS_MARGIN_LUX, where
 * Highest_Ambient_Lux is the largest `Assumptions.ambientLux` value and Area_Light_Sum sums
 * `effectiveContribution` over every light the Area lists, in Area order. Every ambient level
 * that has the highest value is named, in dark, dusk, day order (the design does not pick
 * one level for a tie, so none is hidden). When a trigger matches more than one Area (its
 * entity list holds lux sensors of several areas the automation also turns lights off in),
 * the Area with the highest threshold is used, first in layout order on a tie, so the new
 * `above` covers every matching Area.
 *
 * Edits (Requirement 4.2, F-10): every trigger of an involved automation that matches the
 * rule and whose thresholds allow the edit (`above` below its computed value, and any
 * `below` above it) is raised in one proposal, each to the threshold of its own Area. The
 * edits are listed in `involvedAutomationIds` order, then ascending trigger index, and the
 * Fix_Target is the first of them. A matching trigger whose thresholds do not allow the
 * edit is skipped and listed as unchanged in "What it assumes"; it does not block the
 * others. Raising every raisable trigger at once is what makes the template idempotent
 * (Requirement 2.5): after the patch, each raised `above` equals its computed value.
 *
 * Not_Applicable reasons, when no trigger allows the edit, from the first matching trigger
 * in the same F-10 order:
 * 1. its `above` is at or above the computed value (Requirement 4.5);
 * 2. otherwise its `below` is at or below the computed value, so the range would be empty
 *    (Requirement 4.6);
 * 3. no trigger matches the rule at all: the rule is named (Requirement 2.2).
 *
 * Edit: sets each raised trigger's `above` to its computed value. An existing number scalar
 * is changed in place, so its comments stay as written; any other value is replaced by a
 * plain number scalar that takes over its comments. `above` has no legacy spelling, so the
 * same edit applies to legacy and modern automations.
 *
 * Pure: no clock, no randomness, no throw, no catch.
 */

import { Scalar, isScalar } from "yaml";
import { effectiveContribution } from "../../env";
import type { AmbientLevel, Area, Assumptions, Automation, IR, Layout, NumericStateTrigger, Trigger } from "../../types";
import { HYSTERESIS_MARGIN_LUX } from "../constants";
import {
  automationRef,
  hysteresisAlreadyHighReason,
  hysteresisAssumes,
  hysteresisEmptyRangeReason,
  hysteresisNoMatchReason,
  hysteresisRationale,
} from "../text";
import type { HysteresisRaisedText, HysteresisTargetText, HysteresisUnchangedText, HysteresisValueText } from "../text";
import { FIX_INTERNAL_ERROR_PREFIX } from "../types";
import type { FixError } from "../types";
import { locateAutomation, setMappingKey, triggerNode } from "../yamlEdit";
import type { EditableYaml } from "../yamlEdit";
import { editsOfTriggers, notApplicable, updateAutomation } from "./base";
import type { Template, TemplateCtx, TemplateDraft, TemplatePlan } from "./base";

/** Fixed order for reading `Assumptions.ambientLux` and naming tied levels. */
export const AMBIENT_LEVEL_ORDER: readonly AmbientLevel[] = ["dark", "dusk", "day"];

/** One light's Effective_Contribution (Requirement 4.3). */
export interface HysteresisContribution {
  entityId: string;
  lux: number;
  /** True when the layout entry has no `contributionLux`. */
  fromDefault: boolean;
}

/** The computed threshold and its parts (F-04). */
export interface HysteresisValue {
  /** Highest_Ambient_Lux + Area_Light_Sum + HYSTERESIS_MARGIN_LUX. */
  value: number;
  highestAmbientLux: number;
  /** Every level whose ambient lux equals the highest, in dark, dusk, day order. */
  highestLevels: AmbientLevel[];
  areaLightSum: number;
  /** Each light of the Area, in Area order. */
  contributions: HysteresisContribution[];
}

/** Computed values the rationale, assumes and both edits use. */
export interface HysteresisParams {
  /** Every raised trigger, in edit order (F-10). */
  raised: HysteresisEdit[];
  /** Matching triggers left unchanged because their thresholds do not allow the edit, in F-10 order. */
  unchanged: HysteresisSkipped[];
}

/** A matching trigger the proposal leaves unchanged (Requirements 4.5, 4.6). */
export interface HysteresisSkipped {
  automationId: string;
  triggerIndex: number;
  sensor: string;
  oldAbove: number;
  below?: number;
  threshold: HysteresisValue;
  reason: "already_high" | "empty_range";
}

/** One raised trigger. */
export interface HysteresisEdit {
  automationId: string;
  triggerIndex: number;
  /** The trigger entity that is a lux sensor of the Area. */
  sensor: string;
  areaId: string;
  areaName: string;
  /** Lights of the Area the target turns off with `light.turn_off`, in action order. */
  offLights: string[];
  oldAbove: number;
  below?: number;
  /** The new `above`: `threshold.value`. */
  newAbove: number;
  threshold: HysteresisValue;
}

/** A light entry as `effectiveContribution` accepts it (an unvalidated layout may omit the value). */
type LayoutLight = { entityId: string; contributionLux?: number };

/**
 * F-04: Highest_Ambient_Lux + Area_Light_Sum + HYSTERESIS_MARGIN_LUX for one Area.
 * Area_Light_Sum is summed from 0 in Area order, then added to Highest_Ambient_Lux, then
 * the margin, so the floating-point result is the same however it is recomputed.
 */
export function hysteresisValue(
  area: { lights: ReadonlyArray<LayoutLight> },
  assumptions: Pick<Assumptions, "ambientLux" | "defaultLightContributionLux">,
): HysteresisValue {
  const highestAmbientLux = Math.max(...AMBIENT_LEVEL_ORDER.map((l) => assumptions.ambientLux[l]));
  const highestLevels = AMBIENT_LEVEL_ORDER.filter((l) => assumptions.ambientLux[l] === highestAmbientLux);
  const contributions = area.lights.map((l) => ({
    entityId: l.entityId,
    lux: effectiveContribution(l, assumptions),
    fromDefault: l.contributionLux === undefined,
  }));
  const areaLightSum = contributions.reduce((sum, c) => sum + c.lux, 0);
  return {
    value: highestAmbientLux + areaLightSum + HYSTERESIS_MARGIN_LUX,
    highestAmbientLux,
    highestLevels,
    areaLightSum,
    contributions,
  };
}

/** A trigger that matches the rule (Requirement 4.1), with the Area it is computed for. */
export interface HysteresisMatch {
  trigger: NumericStateTrigger & { above: number };
  area: Area;
  sensor: string;
  offLights: string[];
  threshold: HysteresisValue;
}

/** Lights of `area` the automation turns off with a top-level `light.turn_off`, in action order, each once. */
function offLightsIn(automation: Automation, area: Area): string[] {
  const inArea = new Set(area.lights.map((l) => l.entityId));
  const out: string[] = [];
  for (const action of automation.actions) {
    if (action.kind !== "service" || action.service !== "light.turn_off") continue;
    for (const id of action.entityIds) if (inArea.has(id) && !out.includes(id)) out.push(id);
  }
  return out;
}

function hasAbove(trigger: Trigger): trigger is NumericStateTrigger & { above: number } {
  return trigger.kind === "numeric_state" && trigger.above !== undefined;
}

/**
 * Requirement 4.1: the trigger matches when it is a `numeric_state` trigger with `above`, one
 * of its entities is a lux sensor of an Area, and the automation turns a light of that Area
 * off. Of several matching Areas, the one with the highest threshold (first in layout order
 * on a tie). Thresholds are not checked here.
 */
export function matchHysteresis(
  automation: Automation,
  trigger: Trigger,
  layout: Layout,
  assumptions: Pick<Assumptions, "ambientLux" | "defaultLightContributionLux">,
): HysteresisMatch | null {
  if (!hasAbove(trigger)) return null;
  let best: HysteresisMatch | null = null;
  for (const area of layout.areas) {
    const sensor = trigger.entityIds.find((id) => area.luxSensors.includes(id));
    if (sensor === undefined) continue;
    const offLights = offLightsIn(automation, area);
    if (offLights.length === 0) continue;
    const threshold = hysteresisValue(area, assumptions);
    if (best === null || threshold.value > best.threshold.value) best = { trigger, area, sensor, offLights, threshold };
  }
  return best;
}

/** Requirements 4.5 and 4.6: `above` below the computed value, and any `below` above it. */
export function hysteresisEditAllowed(match: HysteresisMatch): boolean {
  const value = match.threshold.value;
  if (match.trigger.above >= value) return false;
  return match.trigger.below === undefined || match.trigger.below > value;
}

function valueText(threshold: HysteresisValue): HysteresisValueText {
  return { ...threshold, margin: HYSTERESIS_MARGIN_LUX };
}

function targetText(automation: Automation, match: HysteresisMatch): HysteresisTargetText {
  const text: HysteresisTargetText = {
    automation: automationRef(automation),
    sensor: match.sensor,
    areaName: match.area.name,
    offLights: match.offLights,
    oldAbove: match.trigger.above,
  };
  if (match.trigger.below !== undefined) text.below = match.trigger.below;
  return text;
}

/** A matching trigger with its automation and position. */
interface LocatedMatch {
  automation: Automation;
  triggerIndex: number;
  match: HysteresisMatch;
}

/** Every matching trigger in F-10 order (candidate order, then ascending trigger index), whatever its thresholds. */
function allMatches(ctx: TemplateCtx): LocatedMatch[] {
  const { layout, assumptions } = ctx.input;
  const out: LocatedMatch[] = [];
  for (const automation of ctx.candidates) {
    automation.triggers.forEach((trigger, triggerIndex) => {
      const match = matchHysteresis(automation, trigger, layout, assumptions);
      if (match !== null) out.push({ automation, triggerIndex, match });
    });
  }
  return out;
}

/** Requirement 4.5 before 4.6: the reason a matching trigger cannot be raised. */
function skipReason(match: HysteresisMatch): "already_high" | "empty_range" {
  return match.trigger.above >= match.threshold.value || match.trigger.below === undefined ? "already_high" : "empty_range";
}

function notApplicableReason(first: LocatedMatch | undefined): string {
  if (first === undefined) return hysteresisNoMatchReason();
  const args = { target: targetText(first.automation, first.match), value: valueText(first.match.threshold) };
  const below = first.match.trigger.below;
  if (skipReason(first.match) === "already_high" || below === undefined) return hysteresisAlreadyHighReason(args);
  return hysteresisEmptyRangeReason({ target: { ...args.target, below }, value: args.value });
}

function raisedText(m: LocatedMatch): HysteresisRaisedText {
  return { target: targetText(m.automation, m.match), value: valueText(m.match.threshold), triggerIndex: m.triggerIndex };
}

function editOf(m: LocatedMatch): HysteresisEdit {
  const edit: HysteresisEdit = {
    automationId: m.automation.id,
    triggerIndex: m.triggerIndex,
    sensor: m.match.sensor,
    areaId: m.match.area.id,
    areaName: m.match.area.name,
    offLights: m.match.offLights,
    oldAbove: m.match.trigger.above,
    newAbove: m.match.threshold.value,
    threshold: m.match.threshold,
  };
  if (m.match.trigger.below !== undefined) edit.below = m.match.trigger.below;
  return edit;
}

function skippedOf(m: LocatedMatch): HysteresisSkipped {
  const skipped: HysteresisSkipped = {
    automationId: m.automation.id,
    triggerIndex: m.triggerIndex,
    sensor: m.match.sensor,
    oldAbove: m.match.trigger.above,
    threshold: m.match.threshold,
    reason: skipReason(m.match),
  };
  if (m.match.trigger.below !== undefined) skipped.below = m.match.trigger.below;
  return skipped;
}

function propose(ctx: TemplateCtx): TemplatePlan<HysteresisParams> {
  const matches = allMatches(ctx);
  const raisable = matches.filter((m) => hysteresisEditAllowed(m.match));
  const skipped = matches.filter((m) => !hysteresisEditAllowed(m.match));
  const edits = editsOfTriggers(raisable.map((m) => ({ automationId: m.automation.id, triggerIndex: m.triggerIndex })));
  const target = edits[0];
  if (target === undefined) return notApplicable("hysteresis", notApplicableReason(matches[0]));

  const unchangedText: HysteresisUnchangedText[] = skipped.map((m) => ({ ...raisedText(m), kind: skipReason(m.match) }));
  const raised = raisable.map(raisedText);
  return {
    applicable: true,
    target: { automationId: target.automationId, triggerIndexes: [...target.triggerIndexes] },
    edits,
    params: { raised: raisable.map(editOf), unchanged: skipped.map(skippedOf) },
    rationale: hysteresisRationale({ raised }),
    assumes: hysteresisAssumes({ raised, unchanged: unchangedText }),
  };
}

function missingNode(what: string): FixError {
  return { code: "internal", message: `${FIX_INTERNAL_ERROR_PREFIX}: ${what} was not found in the YAML document` };
}

function editYaml(doc: EditableYaml, draft: TemplateDraft<HysteresisParams>): FixError | null {
  for (const edit of draft.params.raised) {
    const { automationId, triggerIndex, newAbove } = edit;
    const node = locateAutomation(doc, automationId);
    if (node === undefined) return missingNode(`automation ${automationId}`);
    const trigger = triggerNode(node, triggerIndex);
    if (trigger === undefined) return missingNode(`trigger ${String(triggerIndex)} of automation ${automationId}`);
    const existing = trigger.get("above", true);
    if (isScalar(existing) && typeof existing.value === "number") existing.value = newAbove;
    else setMappingKey(trigger, "above", new Scalar(newAbove));
  }
  return null;
}

/** Expected_Edit_IR: each raised trigger's `above` set to its computed value (F-14). */
function editIr(ir: IR, draft: TemplateDraft<HysteresisParams>): IR {
  let next = ir;
  for (const edit of draft.params.raised) {
    next = updateAutomation(next, edit.automationId, (automation) => ({
      ...automation,
      triggers: automation.triggers.map((t, i) =>
        i === edit.triggerIndex && t.kind === "numeric_state" ? { ...t, above: edit.newAbove } : t,
      ),
    }));
  }
  return next;
}

export const hysteresis: Template<HysteresisParams> = {
  name: "hysteresis",
  frozenId: "hysteresis",
  propose,
  editYaml,
  editIr,
};

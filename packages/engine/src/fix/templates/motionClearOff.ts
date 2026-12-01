/**
 * `motion_clear_off` fix template, "turn off when motion clears" (Requirements 17.1 to 17.6,
 * 6.3, 8.1, 8.2; F-03, F-09, F-10). Optional, built last, droppable: nothing outside this
 * file and its `text.ts` section refers to it.
 * Source: .kiro/specs/fix-and-reverify/design.md, module table ("templates/motionClearOff.ts").
 *
 * Rule (Requirement 17.1, F-09), for an involved automation:
 * - a `state` trigger with `to: "on"` (exactly that one state) on an entity listed in an
 *   Area's `motionSensors`;
 * - its top-level action list ends with a fixed `delay` followed by `light.turn_off` or
 *   `switch.turn_off` with at least one entity;
 * - every entity of that `turn_off` is targeted by an earlier `<same domain>.turn_on` action
 *   of the same automation (before the delay);
 * - the final `delay` is the automation's only `delay` action. This narrows the wording of
 *   17.1 (user decision): with two delay/turn_off pairs, removing the final pair leaves an
 *   automation that matches again, and the template would not be idempotent
 *   (Requirement 2.5). After the patch the target has no `delay`, so it cannot match again.
 *
 * Edits and target (F-10): every matching involved automation is patched in one proposal,
 * in `involvedAutomationIds` order, the same way `restart_mode` and `hysteresis` do;
 * Fix_Target is the first. `triggerIndexes` is empty: the template edits actions and
 * appends an automation, it changes no trigger.
 *
 * Not_Applicable reasons, checked in this order:
 * 1. no involved automation matches. When one matches everything but the only-delay
 *    condition, the reason names it and its delay count; otherwise the rule is named
 *    (Requirement 2.2);
 * 2. the document is a single automation mapping (Requirement 17.4), naming the first match.
 *
 * Edit (Requirement 17.2, F-09), per patched automation:
 * - the final `turn_off` item is moved, with its comments, into the new automation, so its
 *   text, `target`/`entity_id` form and type key (`service`/`action`) are kept as written;
 * - the final `delay` item is removed; its comments move to the end of the action sequence
 *   (`removeSequenceItems`), so no comment is lost (Requirement 6.2);
 * - a new automation is appended at the end of the automation list (so position-derived
 *   ids of the others do not shift) with keys `id`, `mode: single`, the target's triggers
 *   key holding one item (`<trigger type key>: state`, `entity_id`, `to: "off"`, `for:`)
 *   and the target's actions key holding the moved `turn_off`. Key spellings come from
 *   `detectKeyStyle` on the target (Requirement 6.3): legacy `trigger:`/`platform:`/
 *   `action:`, modern `triggers:`/`trigger:`/`actions:`.
 * - `id` is `<target id>-motion-clear-off`, then `-2`, `-3` and so on while the id is used
 *   by an IR automation or by a new automation of the same proposal (Requirement 17.3).
 * - `entity_id` is the motion-sensor entities of the matching `to: "on"` triggers, in
 *   trigger order, each once: a plain scalar for one sensor, a block list for several.
 * - `for:` is the removed delay written as a double-quoted `"HH:MM:SS"` (with `.mmm` when
 *   the delay has milliseconds), the form `for_stabilisation` writes and the parser reads
 *   back to the same milliseconds. A delay that is not a whole number of milliseconds
 *   cannot be written that way; then the delay's own value node is moved to `for:`, which
 *   the parser converts with the same function, so the milliseconds still match.
 *
 * `FixResult.template` is the frozen `"for_stabilisation"` (F-03); the Template_Name is
 * `"motion_clear_off"`.
 *
 * Pure: no clock, no randomness, no throw, no catch.
 */

import { isMap } from "yaml";
import type { Node } from "yaml";
import { fmtDuration } from "../../annotate/text";
import type { Action, Automation, DelayAction, IR, Layout, ServiceAction, StateTrigger } from "../../types";
import {
  automationRef,
  haKey,
  haSetting,
  motionClearAssumes,
  motionClearMultipleDelaysReason,
  motionClearNoMatchReason,
  motionClearRationale,
  motionClearSingleMappingReason,
} from "../text";
import type { MotionClearEditText } from "../text";
import { FIX_INTERNAL_ERROR_PREFIX } from "../types";
import type { FixError, FixTarget } from "../types";
import {
  appendSequenceItem,
  automationSequence,
  listSeq,
  locateAutomation,
  mappingNode,
  quoted,
  removeSequenceItems,
  sequenceNode,
} from "../yamlEdit";
import type { EditValue, EditableYaml } from "../yamlEdit";
import { notApplicable } from "./base";
import type { Template, TemplateCtx, TemplateDraft, TemplatePlan } from "./base";

/** Suffix of the appended automation's id (F-09). */
export const MOTION_CLEAR_ID_SUFFIX = "-motion-clear-off";

/** The services whose final call the template moves. */
const TURN_OFF_SERVICES: ReadonlySet<string> = new Set(["light.turn_off", "switch.turn_off"]);

/** One patched automation. */
export interface MotionClearEdit {
  automationId: string;
  /** Id of the appended automation. */
  newAutomationId: string;
  /** Motion-sensor entities of the new trigger, in trigger order, each once. */
  sensors: string[];
  /** IR action index of the removed delay (the turn_off is the next and last action). */
  delayIndex: number;
  /** The removed delay (ms). */
  delayMs: number;
  /** `"HH:MM:SS[.mmm]"` written as `for:`, or null when the delay value node is moved instead. */
  forText: string | null;
  /** The removed `turn_off` action as the IR has it. */
  turnOff: ServiceAction;
}

/** Computed values the rationale, assumes and both edits use. */
export interface MotionClearOffParams {
  /** Every patched automation, in edit order (`involvedAutomationIds` order). */
  edits: MotionClearEdit[];
}

/** The parts of an automation the rule matched. */
export interface MotionClearMatch {
  sensors: string[];
  delayIndex: number;
  delay: DelayAction;
  turnOff: ServiceAction;
  /** Number of `delay` actions in the automation (the rule needs exactly 1). */
  delayCount: number;
}

function isOnTrigger(trigger: StateTrigger): boolean {
  return trigger.to !== undefined && trigger.to.length === 1 && trigger.to[0] === "on";
}

/** Motion-sensor entities of the automation's `to: "on"` state triggers, in trigger order, each once. */
function motionSensorsOf(automation: Automation, layout: Layout): string[] {
  const motion = new Set(layout.areas.flatMap((a) => a.motionSensors));
  const out: string[] = [];
  for (const trigger of automation.triggers) {
    if (trigger.kind !== "state" || !isOnTrigger(trigger)) continue;
    for (const id of trigger.entityIds) if (motion.has(id) && !out.includes(id)) out.push(id);
  }
  return out;
}

function domainOf(service: string): string {
  const dot = service.indexOf(".");
  return dot < 0 ? service : service.slice(0, dot);
}

/**
 * Requirement 17.1 without the only-delay condition: returns the match with its delay count,
 * or null. `motionClearApplies` adds the only-delay condition.
 */
export function matchMotionClear(automation: Automation, layout: Layout): MotionClearMatch | null {
  const sensors = motionSensorsOf(automation, layout);
  if (sensors.length === 0) return null;
  const actions = automation.actions;
  const delayIndex = actions.length - 2;
  if (delayIndex < 1) return null;
  const delay = actions[delayIndex];
  const turnOff = actions[delayIndex + 1];
  if (delay === undefined || delay.kind !== "delay") return null;
  if (turnOff === undefined || turnOff.kind !== "service" || !TURN_OFF_SERVICES.has(turnOff.service)) return null;
  if (turnOff.entityIds.length === 0) return null;
  const turnOn = `${domainOf(turnOff.service)}.turn_on`;
  const turnedOn = new Set(
    actions
      .slice(0, delayIndex)
      .flatMap((a: Action) => (a.kind === "service" && a.service === turnOn ? a.entityIds : [])),
  );
  if (!turnOff.entityIds.every((id) => turnedOn.has(id))) return null;
  const delayCount = actions.filter((a) => a.kind === "delay").length;
  return { sensors, delayIndex, delay, turnOff, delayCount };
}

/** Requirement 17.1 as built: the rule, with the final delay as the automation's only delay. */
export function motionClearApplies(automation: Automation, layout: Layout): boolean {
  const match = matchMotionClear(automation, layout);
  return match !== null && match.delayCount === 1;
}

function pad(n: number, width: number): string {
  return String(n).padStart(width, "0");
}

/**
 * `"HH:MM:SS"`, or `"HH:MM:SS.mmm"` when there are milliseconds, for a whole non-negative
 * number of milliseconds; null otherwise. The parser's `HH:MM:SS[.mmm]` form reads it back
 * to the same value.
 */
export function hmsText(ms: number): string | null {
  if (!Number.isSafeInteger(ms) || ms < 0) return null;
  const hours = Math.floor(ms / 3_600_000);
  const minutes = Math.floor((ms % 3_600_000) / 60_000);
  const seconds = Math.floor((ms % 60_000) / 1000);
  const millis = ms % 1000;
  const base = `${pad(hours, 2)}:${pad(minutes, 2)}:${pad(seconds, 2)}`;
  return millis === 0 ? base : `${base}.${pad(millis, 3)}`;
}

/** `<id>-motion-clear-off`, then `-2`, `-3`, … until unused (Requirement 17.3). Adds the result to `taken`. */
export function newAutomationId(targetId: string, taken: Set<string>): string {
  const base = `${targetId}${MOTION_CLEAR_ID_SUFFIX}`;
  let candidate = base;
  let n = 2;
  while (taken.has(candidate)) {
    candidate = `${base}-${String(n)}`;
    n += 1;
  }
  taken.add(candidate);
  return candidate;
}

/** Names of the layout areas listing any of `sensors`, in layout order. */
function areaNamesOf(layout: Layout, sensors: readonly string[]): string[] {
  return layout.areas.filter((a) => a.motionSensors.some((s) => sensors.includes(s))).map((a) => a.name);
}

/** The written `for:` for the text; for a moved delay value, the setting is described rather than quoted. */
function forSettingOf(edit: MotionClearEdit): string {
  return edit.forText !== null
    ? haSetting("for", `"${edit.forText}"`)
    : `${haKey("for")} set to the removed delay value (${fmtDuration(edit.delayMs)})`;
}

function propose(ctx: TemplateCtx): TemplatePlan<MotionClearOffParams> {
  const { layout } = ctx.input;
  const matches: Array<{ automation: Automation; match: MotionClearMatch }> = [];
  let multipleDelays: { automation: Automation; delays: number } | null = null;
  for (const automation of ctx.candidates) {
    const match = matchMotionClear(automation, layout);
    if (match === null) continue;
    if (match.delayCount === 1) matches.push({ automation, match });
    else if (multipleDelays === null) multipleDelays = { automation, delays: match.delayCount };
  }

  const first = matches[0];
  if (first === undefined) {
    if (multipleDelays !== null) {
      return notApplicable(
        "motion_clear_off",
        motionClearMultipleDelaysReason(automationRef(multipleDelays.automation), multipleDelays.delays),
      );
    }
    return notApplicable("motion_clear_off", motionClearNoMatchReason());
  }
  if (automationSequence(ctx.source) === undefined) {
    return notApplicable("motion_clear_off", motionClearSingleMappingReason(automationRef(first.automation)));
  }

  const taken = new Set(ctx.input.ir.automations.map((a) => a.id));
  const edits: MotionClearEdit[] = matches.map(({ automation, match }) => ({
    automationId: automation.id,
    newAutomationId: newAutomationId(automation.id, taken),
    sensors: match.sensors,
    delayIndex: match.delayIndex,
    delayMs: match.delay.duration,
    forText: hmsText(match.delay.duration),
    turnOff: match.turnOff,
  }));
  const texts: MotionClearEditText[] = matches.map(({ automation }, i) => {
    const edit = edits[i] as MotionClearEdit;
    return {
      automation: automationRef(automation),
      sensors: edit.sensors,
      areaNames: areaNamesOf(layout, edit.sensors),
      turnOffService: edit.turnOff.service,
      entities: edit.turnOff.entityIds,
      delayDuration: fmtDuration(edit.delayMs),
      forSetting: forSettingOf(edit),
      newAutomationId: edit.newAutomationId,
    };
  });
  const targets: FixTarget[] = edits.map((e) => ({ automationId: e.automationId, triggerIndexes: [] }));

  return {
    applicable: true,
    target: { automationId: first.automation.id, triggerIndexes: [] },
    edits: targets,
    params: { edits },
    rationale: motionClearRationale({ edits: texts }),
    assumes: motionClearAssumes({ edits: texts }),
  };
}

function missingNode(what: string): FixError {
  return { code: "internal", message: `${FIX_INTERNAL_ERROR_PREFIX}: ${what} was not found in the YAML document` };
}

function editYaml(doc: EditableYaml, draft: TemplateDraft<MotionClearOffParams>): FixError | null {
  const list = automationSequence(doc);
  if (list === undefined) return missingNode("the automation list");
  for (const edit of draft.params.edits) {
    const node = locateAutomation(doc, edit.automationId);
    if (node === undefined) return missingNode(`automation ${edit.automationId}`);
    const style = node.style;
    const actions = listSeq(node.map, style.actionsKey);
    if (actions === undefined || actions.items.length !== edit.delayIndex + 2) {
      return missingNode(`the action list of automation ${edit.automationId}`);
    }
    const delayItem = actions.items[edit.delayIndex];
    if (!isMap(delayItem)) return missingNode(`the delay action of automation ${edit.automationId}`);
    const delayValue = delayItem.get("delay", true) as Node | undefined;
    if (edit.forText === null && delayValue === undefined) {
      return missingNode(`the delay value of automation ${edit.automationId}`);
    }

    // The turn_off keeps its comments and moves; the delay's comments stay in the target.
    const [turnOffNode] = removeSequenceItems(actions, edit.delayIndex + 1, 1, { detachComments: false });
    removeSequenceItems(actions, edit.delayIndex, 1);
    if (turnOffNode === undefined) return missingNode(`the turn_off action of automation ${edit.automationId}`);

    const sensors = edit.sensors;
    const entity: EditValue = sensors.length === 1 && sensors[0] !== undefined ? sensors[0] : sequenceNode(sensors);
    const forValue: EditValue = edit.forText !== null ? quoted(edit.forText) : (delayValue as Node);
    const trigger = mappingNode([
      [style.triggerTypeKey, "state"],
      ["entity_id", entity],
      ["to", quoted("off")],
      ["for", forValue],
    ]);
    const automation = mappingNode([
      ["id", edit.newAutomationId],
      ["mode", "single"],
      [style.triggersKey, sequenceNode([trigger])],
      [style.actionsKey, sequenceNode([turnOffNode as Node])],
    ]);
    appendSequenceItem(list, automation);
  }
  return null;
}

/**
 * Expected_Edit_IR (F-14): each patched automation without its final `delay` and
 * `turn_off`, and one new automation per edit appended in edit order, as the parser reads
 * the appended YAML.
 */
function editIr(ir: IR, draft: TemplateDraft<MotionClearOffParams>): IR {
  const byId = new Map(draft.params.edits.map((e) => [e.automationId, e]));
  const automations = ir.automations.map((a): Automation => {
    const edit = byId.get(a.id);
    return edit === undefined ? a : { ...a, actions: a.actions.slice(0, edit.delayIndex) };
  });
  for (const edit of draft.params.edits) {
    const turnOff: ServiceAction = { kind: "service", service: edit.turnOff.service, entityIds: [...edit.turnOff.entityIds] };
    const trigger: StateTrigger = { kind: "state", entityIds: [...edit.sensors], to: ["off"], for: edit.delayMs };
    automations.push({ id: edit.newAutomationId, mode: "single", triggers: [trigger], conditions: [], actions: [turnOff] });
  }
  return { ...ir, automations };
}

export const motionClearOff: Template<MotionClearOffParams> = {
  name: "motion_clear_off",
  frozenId: "for_stabilisation",
  propose,
  editYaml,
  editIr,
};

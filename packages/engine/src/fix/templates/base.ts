/**
 * Fix template interface, template context and shared target selection
 * (Requirements 2.3, 2.4; F-10, F-11).
 * Source: .kiro/specs/fix-and-reverify/design.md, "Template interface" and module table.
 *
 * This module holds everything `registry.ts` exports except `TEMPLATE_ORDER`. The template
 * files import from here, not from `registry.ts`, because `registry.ts` imports the
 * templates to build `TEMPLATE_ORDER`; importing it back from a template would be an
 * import cycle, and whichever module loaded first would see the other's exports
 * uninitialised. `registry.ts` re-exports this module unchanged.
 *
 * A template is a pure planner. `propose` checks applicability against the Original_IR,
 * Layout, Assumptions and counterexample trace, picks the Fix_Target and writes the text;
 * it returns a TemplateDraft, a NotApplicable value, or `{ error }`. The proposal step
 * (`propose.ts`, task 5.1) then turns a draft into a FixProposal: it runs `editYaml`
 * inside `yamlEdit.editYaml` (the one try/catch), re-parses the Patched_YAML, compares it
 * with `editIr` through `comparePatchedIr`, and computes the diff. Keeping the YAML edit
 * and the IR edit as separate members is what lets the proposal step detect a template
 * whose two edits disagree (`patch_mismatch`, F-14).
 *
 * Pure: no clock, no randomness, no throw, no catch.
 */

import type { Automation, FixTemplateId, IR, TraceStep, Trigger } from "../../types";
import type { FixError, FixInput, FixTarget, NotApplicable, TemplateName } from "../types";
import { loadEditable } from "../yamlEdit";
import type { EditableYaml } from "../yamlEdit";

/** Everything a template reads while planning. Built once per proposal step. */
export interface TemplateCtx {
  /** The validated Fix_Input. */
  input: FixInput;
  /**
   * Fix_Target candidates (Requirement 2.4): the automations named in
   * `finding.involvedAutomationIds`, in that order, each id once. Ids absent from the IR
   * are skipped (validateInput has already rejected them with `finding_not_in_ir`).
   */
  candidates: readonly Automation[];
  /** The Original_Finding's counterexample trace. */
  trace: readonly TraceStep[];
  /**
   * Original_YAML loaded for inspection (document shape, existing nodes, key style).
   * Read only: templates must not mutate it. Edits run in `Template.editYaml` on a fresh
   * copy that `yamlEdit.editYaml` loads.
   */
  source: EditableYaml;
}

/**
 * An applicable template's plan, before the proposal step builds the FixProposal.
 * `P` holds the computed values both edits use (for example the new `above`).
 */
export interface TemplateDraft<P = unknown> {
  applicable: true;
  /** Reported as `FixProposal.target`. Always equal to `edits[0]`. */
  target: FixTarget;
  /**
   * Every automation and trigger set the edit touches, in F-10 order: automations in
   * `involvedAutomationIds` order, each listing its edited trigger indexes in ascending
   * order. `restart_mode`, `hysteresis` and `for_stabilisation` patch every matching
   * involved automation or trigger in one proposal, so this can have several entries;
   * one FixTarget cannot express that.
   */
  edits: FixTarget[];
  params: P;
  /** "Why this might work" (Requirement 8.1). */
  rationale: string;
  /** "What it assumes" (Requirements 8.2, 8.3). */
  assumes: string[];
}

/** A hard failure for one template entry (an engine defect, not "does not apply"). */
export interface TemplateFailure {
  error: FixError;
}

export type TemplatePlan<P = unknown> = TemplateDraft<P> | NotApplicable | TemplateFailure;

/**
 * One deterministic fix recipe. Members use method syntax so a `Template<P>` with a
 * specific `P` fits in `readonly Template[]`.
 */
export interface Template<P = unknown> {
  readonly name: TemplateName;
  /** Frozen id stored in `FixResult.template` (F-03: "for_stabilisation" for motion_clear_off). */
  readonly frozenId: FixTemplateId;
  /** Applicability, target selection and text. Never edits anything. */
  propose(ctx: TemplateCtx): TemplatePlan<P>;
  /**
   * Applies the draft to a fresh editable copy of Original_YAML, in the target's key
   * style. Returns `null` on success or an error value (for example when a node the
   * draft names is missing). Runs inside `yamlEdit.editYaml`, so a `yaml` library throw
   * becomes an `internal` error there.
   */
  editYaml(doc: EditableYaml, draft: TemplateDraft<P>): FixError | null;
  /** Expected_Edit_IR: Original_IR with the same edit applied directly to the IR (F-14). */
  editIr(ir: IR, draft: TemplateDraft<P>): IR;
}

/** Builds the TemplateCtx for a validated Fix_Input. */
export function createTemplateCtx(input: FixInput): TemplateCtx {
  return {
    input,
    candidates: involvedAutomations(input.ir, input.finding.involvedAutomationIds),
    trace: input.finding.counterexample.trace,
    source: loadEditable(input.yaml),
  };
}

/** The automations named in `ids`, in `ids` order, each once; unknown ids are skipped. */
export function involvedAutomations(ir: IR, ids: readonly string[]): Automation[] {
  const byId = new Map<string, Automation>();
  for (const a of ir.automations) if (!byId.has(a.id)) byId.set(a.id, a);
  const seen = new Set<string>();
  const out: Automation[] = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    const automation = byId.get(id);
    if (automation !== undefined) out.push(automation);
  }
  return out;
}

/** A selected Fix_Target with the automation it names. */
export interface Selection {
  automation: Automation;
  target: FixTarget;
}

/**
 * F-10 for templates that edit the automation itself: the first candidate, in
 * `involvedAutomationIds` order, that `match` accepts. `triggerIndexes` is empty.
 */
export function selectAutomation(
  candidates: readonly Automation[],
  match: (automation: Automation) => boolean,
): Selection | null {
  for (const automation of candidates) {
    if (match(automation)) return { automation, target: { automationId: automation.id, triggerIndexes: [] } };
  }
  return null;
}

/**
 * F-10 for templates that edit one trigger: the first candidate, in
 * `involvedAutomationIds` order, with a trigger that `match` accepts, and in it the lowest
 * matching trigger index.
 */
export function selectTrigger(
  candidates: readonly Automation[],
  match: (automation: Automation, trigger: Trigger, triggerIndex: number) => boolean,
): Selection | null {
  for (const automation of candidates) {
    const index = automation.triggers.findIndex((t, i) => match(automation, t, i));
    if (index >= 0) return { automation, target: { automationId: automation.id, triggerIndexes: [index] } };
  }
  return null;
}

/**
 * Groups edited triggers into FixTargets, one per automation, keeping the order given.
 * The caller lists the triggers in F-10 order (candidate order, then ascending trigger
 * index), so consecutive triggers of one automation form one entry.
 */
export function editsOfTriggers(triggers: ReadonlyArray<{ automationId: string; triggerIndex: number }>): FixTarget[] {
  const edits: FixTarget[] = [];
  for (const t of triggers) {
    const last = edits[edits.length - 1];
    if (last !== undefined && last.automationId === t.automationId) last.triggerIndexes.push(t.triggerIndex);
    else edits.push({ automationId: t.automationId, triggerIndexes: [t.triggerIndex] });
  }
  return edits;
}

/** F-11: the value returned for a template that does not apply. */
export function notApplicable(templateName: TemplateName, reason: string): NotApplicable {
  return { templateName, applicable: false, reason };
}

export function isNotApplicable<P>(plan: TemplatePlan<P>): plan is NotApplicable {
  return "applicable" in plan && plan.applicable === false;
}

export function isTemplateFailure<P>(plan: TemplatePlan<P>): plan is TemplateFailure {
  return "error" in plan;
}

/**
 * Returns a copy of `ir` with the automation `automationId` replaced by `update(it)`.
 * Other automations, coverage and diagnostics are shared, not copied. For `editIr`.
 */
export function updateAutomation(ir: IR, automationId: string, update: (automation: Automation) => Automation): IR {
  return { ...ir, automations: ir.automations.map((a) => (a.id === automationId ? update(a) : a)) };
}

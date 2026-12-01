/**
 * `restart_mode` fix template (Requirements 3.1 to 3.5, 8.1 to 8.3; F-08, F-10).
 * Source: .kiro/specs/fix-and-reverify/design.md, module table ("templates/restartMode.ts").
 *
 * Applicability (F-08): an involved automation whose mode is `single`, or `queued` /
 * `parallel` approximated as single, with at least one top-level `delay` action. Every
 * such automation is patched in one proposal (Requirement 3.2), so a second application
 * finds nothing left to change (Requirement 2.5). The edits are listed in
 * `involvedAutomationIds` order and the Fix_Target is the first of them (F-10). An
 * `ignored_already_running` step for a patched automation in the counterexample is cited
 * in the rationale when present, but is not required.
 *
 * Not_Applicable reasons, checked in this order when no automation matches:
 * 1. an involved automation with a `delay` already uses `mode: restart` (Requirement 3.4),
 *    naming the first such automation. This is also what makes the template idempotent
 *    (Requirement 2.5): after the patch, every patched automation is a restart automation
 *    with a delay;
 * 2. otherwise the rule itself is named (Requirement 2.2).
 * A mixture (one involved automation already restart, another still single with a delay)
 * is applicable to the single one: the rule matches it.
 *
 * Edit: sets `mode` to `restart` on each patched automation. An existing plain or quoted
 * scalar is changed in place, so its quoting and comments stay as written; any other
 * existing value (a tag such as `!secret`, a block scalar, a collection) is replaced by a
 * plain `restart` scalar that takes over its comments. A missing `mode` key is inserted
 * after the last of `id`, `alias`, `description` that is present (where the Hollow House
 * writes it), otherwise at the end of the automation mapping. The same YAML edit applies
 * to legacy and modern automations: `mode` has no legacy spelling.
 *
 * Pure: no clock, no randomness, no throw, no catch.
 */

import { Scalar, isScalar } from "yaml";
import { fmtDuration } from "../../annotate/text";
import type { Automation, AutomationMode, IR } from "../../types";
import {
  automationRef,
  restartModeAlreadyRestartReason,
  restartModeAssumes,
  restartModeNoMatchReason,
  restartModeRationale,
} from "../text";
import type { RestartAutomationText } from "../text";
import { FIX_INTERNAL_ERROR_PREFIX } from "../types";
import type { FixError, FixTarget } from "../types";
import { locateAutomation, setMappingKey } from "../yamlEdit";
import type { EditableYaml } from "../yamlEdit";
import { notApplicable, updateAutomation } from "./base";
import type { Template, TemplateCtx, TemplateDraft, TemplatePlan } from "./base";

/** Computed values for one patched automation. */
export interface RestartModeAutomation {
  automationId: string;
  /** The automation's IR mode before the edit. */
  oldMode: AutomationMode;
  /** True when Original_YAML writes a `mode` key on the automation. */
  modeKeyPresent: boolean;
  /** Durations of the automation's `delay` actions, in action order (ms). */
  delaysMs: number[];
  /** `TraceStep.index` of every counterexample step that ignored a trigger of the automation. */
  ignoredSteps: number[];
}

/** Computed values the rationale, assumes and both edits use. */
export interface RestartModeParams {
  /** Every patched automation, in edit order (`involvedAutomationIds` order). */
  automations: RestartModeAutomation[];
}

/** Keys after which a missing `mode` key is inserted (the last one present wins). */
export const MODE_INSERT_AFTER = ["id", "alias", "description"] as const;

function hasDelay(automation: Automation): boolean {
  return automation.actions.some((a) => a.kind === "delay");
}

/** F-08: `single`, or `queued`/`parallel` (approximated as single). */
function runsAsSingle(automation: Automation): boolean {
  return automation.mode === "single" || automation.mode === "queued" || automation.mode === "parallel";
}

/** Requirement 3.1 (F-08). */
export function restartModeApplies(automation: Automation): boolean {
  return runsAsSingle(automation) && hasDelay(automation);
}

function ignoredStepsFor(ctx: TemplateCtx, automationId: string): number[] {
  const out: number[] = [];
  for (const step of ctx.trace) {
    const cause = step.cause;
    if (cause !== undefined && cause.automationId === automationId && cause.runOutcome === "ignored_already_running") {
      out.push(step.index);
    }
  }
  return out;
}

function delaysText(delaysMs: readonly number[]): string {
  return delaysMs.map(fmtDuration).join(", ");
}

function planAutomation(ctx: TemplateCtx, automation: Automation): { params: RestartModeAutomation; text: RestartAutomationText } {
  const node = locateAutomation(ctx.source, automation.id);
  const modeKeyPresent = node !== undefined && node.map.has("mode");
  const delaysMs = automation.actions.flatMap((a) => (a.kind === "delay" ? [a.duration] : []));
  const ignoredSteps = ignoredStepsFor(ctx, automation.id);
  return {
    params: { automationId: automation.id, oldMode: automation.mode, modeKeyPresent, delaysMs, ignoredSteps },
    text: {
      automation: automationRef(automation),
      old: { mode: automation.mode, keyPresent: modeKeyPresent, approximated: automation.modeApproximated === true },
      delays: delaysText(delaysMs),
      ignoredSteps,
    },
  };
}

function propose(ctx: TemplateCtx): TemplatePlan<RestartModeParams> {
  const matching = ctx.candidates.filter(restartModeApplies);
  const first = matching[0];
  if (first === undefined) {
    const restarting = ctx.candidates.find((a) => a.mode === "restart" && hasDelay(a));
    if (restarting !== undefined) {
      return notApplicable("restart_mode", restartModeAlreadyRestartReason(automationRef(restarting)));
    }
    return notApplicable("restart_mode", restartModeNoMatchReason());
  }

  const planned = matching.map((a) => planAutomation(ctx, a));
  const edits: FixTarget[] = matching.map((a) => ({ automationId: a.id, triggerIndexes: [] }));
  const texts = planned.map((p) => p.text);

  return {
    applicable: true,
    target: { automationId: first.id, triggerIndexes: [] },
    edits,
    params: { automations: planned.map((p) => p.params) },
    rationale: restartModeRationale({ automations: texts }),
    assumes: restartModeAssumes({ automations: texts }),
  };
}

function missingAutomation(automationId: string): FixError {
  return {
    code: "internal",
    message: `${FIX_INTERNAL_ERROR_PREFIX}: automation ${automationId} was not found in the YAML document`,
  };
}

/** A scalar that can take the new value in place without changing how it is read. */
function editableInPlace(node: unknown): node is Scalar {
  if (!isScalar(node)) return false;
  if (node.tag !== undefined && node.tag !== null) return false;
  if (typeof node.value !== "string") return false;
  return node.type === undefined || node.type === Scalar.PLAIN || node.type === Scalar.QUOTE_DOUBLE || node.type === Scalar.QUOTE_SINGLE;
}

function editYaml(doc: EditableYaml, draft: TemplateDraft<RestartModeParams>): FixError | null {
  for (const edit of draft.edits) {
    const node = locateAutomation(doc, edit.automationId);
    if (node === undefined) return missingAutomation(edit.automationId);
    const existing = node.map.get("mode", true);
    if (editableInPlace(existing)) existing.value = "restart";
    else setMappingKey(node.map, "mode", new Scalar("restart"), { after: MODE_INSERT_AFTER });
  }
  return null;
}

/** Expected_Edit_IR: `mode: "restart"` on every patched automation, no longer approximated (F-14). */
function editIr(ir: IR, draft: TemplateDraft<RestartModeParams>): IR {
  let next = ir;
  for (const edit of draft.edits) {
    next = updateAutomation(next, edit.automationId, (automation) => {
      const patched: Automation = { ...automation, mode: "restart" };
      delete patched.modeApproximated;
      return patched;
    });
  }
  return next;
}

export const restartMode: Template<RestartModeParams> = {
  name: "restart_mode",
  frozenId: "restart_mode",
  propose,
  editYaml,
  editIr,
};

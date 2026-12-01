/**
 * Proposal step (Requirements 1.2, 2.1, 2.2, 2.4, 2.5, 6.1, 6.4, 6.5, 6.7, 7.1, 8.1, 8.2;
 * F-02, F-11, F-14).
 * Source: .kiro/specs/fix-and-reverify/design.md, "Overview" (proposal step), architecture
 * diagram and "Error Handling".
 *
 * `proposeFixes` validates the Fix_Input, then for each template in order:
 * 1. `template.propose(ctx)` decides applicability and plans the edit (no editing);
 * 2. `yamlEdit.editYaml` applies `template.editYaml` to a fresh Document of the LF-normalised
 *    Original_YAML and serialises it: Patched_YAML (6.1);
 * 3. Patched_IR = `parseAutomations(Patched_YAML)` (6.4);
 * 4. `comparePatchedIr` checks Patched_IR against `template.editIr(Original_IR)` (6.5, F-14);
 * 5. `computeDiff` from the LF-normalised Original_YAML to Patched_YAML (7.1, D-FIX-1).
 *
 * The result has exactly one entry per template, in template order (2.1, F-11): a
 * FixProposal when the template applies, else its Not_Applicable value. It is
 * `{ ok: false }` for a validation error (1.3, 1.4, 1.6), and otherwise only for an engine
 * defect: `patch_mismatch`, or `internal` from the YAML guard or a template's own edit.
 * The first such error ends the step; no partial entry list is returned.
 *
 * Pure: no clock, no randomness, no throw, no catch.
 */

import { parseAutomations } from "../parse";
import { computeDiff } from "./diff";
import { validateInput } from "./input";
import { comparePatchedIr } from "./patchedIr";
import { TEMPLATE_ORDER, createTemplateCtx, isNotApplicable, isTemplateFailure } from "./templates/registry";
import type { Template, TemplateCtx } from "./templates/registry";
import type { FixError, FixInput, ProposalEntry, ProposeResult } from "./types";
import { editYaml } from "./yamlEdit";

type EntryResult = { ok: true; entry: ProposalEntry } | { ok: false; error: FixError };

/** Runs one template on the validated context and builds its entry. */
function proposeOne(template: Template, ctx: TemplateCtx): EntryResult {
  const plan = template.propose(ctx);
  if (isTemplateFailure(plan)) return { ok: false, error: plan.error };
  if (isNotApplicable(plan)) return { ok: true, entry: plan };

  // ctx.source.text is Original_YAML with \r\n normalised to \n (D-FIX-1).
  const originalYaml = ctx.source.text;
  const edited = editYaml(originalYaml, (doc) => template.editYaml(doc, plan));
  if (!edited.ok) return { ok: false, error: edited.error };
  if (edited.value !== null) return { ok: false, error: edited.value };

  const patchedYaml = edited.text;
  const patchedIr = parseAutomations(patchedYaml);
  const originalIr = ctx.input.ir;
  const expectedEditIr = template.editIr(originalIr, plan);
  const mismatch = comparePatchedIr(originalIr, expectedEditIr, patchedIr, template.name, plan.target.automationId);
  if (mismatch !== null) return { ok: false, error: mismatch };

  return {
    ok: true,
    entry: {
      templateName: template.name,
      template: template.frozenId,
      applicable: true,
      target: { automationId: plan.target.automationId, triggerIndexes: [...plan.target.triggerIndexes] },
      patchedYaml,
      patchedIr,
      diff: computeDiff(originalYaml, patchedYaml),
      rationale: plan.rationale,
      assumes: [...plan.assumes],
    },
  };
}

/**
 * The proposal step (Requirement 1.2, F-02). `templates` defaults to TEMPLATE_ORDER; tests
 * pass their own list (for example a template whose `editIr` disagrees with its YAML edit,
 * task 5.9). Callers use `proposeFixes(input)`.
 */
export function proposeFixes(input: FixInput, templates: readonly Template[] = TEMPLATE_ORDER): ProposeResult {
  const invalid = validateInput(input);
  if (invalid !== null) return { ok: false, error: invalid };

  const ctx = createTemplateCtx(input);
  const entries: ProposalEntry[] = [];
  for (const template of templates) {
    const result = proposeOne(template, ctx);
    if (!result.ok) return { ok: false, error: result.error };
    entries.push(result.entry);
  }
  return { ok: true, entries };
}

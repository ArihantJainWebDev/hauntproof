/**
 * Property test for oscillating-trigger selection in `for_stabilisation` (task 4.8).
 *
 * Feature: fix-and-reverify, Property 8: Oscillating-trigger selection for `for_stabilisation`.
 * For any generated counterexample trace for a poltergeist on an entity, the triggers
 * `for_stabilisation` patches are exactly the `state`/`numeric_state` triggers of involved
 * automations whose CausalLink appears on two or more Automation_Flips of that entity and
 * that lack a `for:`; and the template is Not_Applicable exactly when no such trigger exists
 * or the finding is not a poltergeist.
 *
 * **Validates: Requirements 5.1, 5.2, 5.3, 5.4**
 *
 * The expected selection comes from the generator's ground truth (`GenTrace.flipCounts`,
 * counted while the trace was built, and the generated triggers' `for`), not from
 * `oscillatingTriggers`. Involved automations are taken in `involvedAutomationIds` order,
 * each once, then trigger index order. Not_Applicable reasons are checked in the template's
 * order: not a poltergeist, then no oscillating trigger, then every oscillating trigger
 * already has a `for:`.
 *
 * For applicable cases the YAML edit is applied and re-parsed: the Patched_IR equals the
 * template's Expected_Edit_IR ignoring ranges (F-14), every selected trigger has
 * `for: FOR_STABILISATION_MS`, and every other trigger is unchanged.
 *
 * Case counts are logged for information only and never asserted (Requirement 16.7).
 */
import fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { DEFAULT_BUDGET } from "../../src/explore/defaults";
import { FOR_STABILISATION_MS } from "../../src/fix/constants";
import { comparePatchedIr } from "../../src/fix/patchedIr";
import { forStabilisation } from "../../src/fix/templates/forStabilisation";
import { createTemplateCtx, isNotApplicable, isTemplateFailure } from "../../src/fix/templates/registry";
import { forStabilisationNoOscillatingReason, forStabilisationNotPoltergeistReason } from "../../src/fix/text";
import type { FixInput, FixTarget } from "../../src/fix/types";
import { editYaml } from "../../src/fix/yamlEdit";
import { parseAutomations } from "../../src/parse";
import type { IR } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { causeKey, fixScenarioArb, logCounts, stripRanges, tally } from "./arbitraries";
import type { FixScenario, GenAutomation } from "./arbitraries";

const TAG =
  "Feature: fix-and-reverify, Property 8: Oscillating-trigger selection for `for_stabilisation` " +
  "(patches exactly the state/numeric_state triggers of involved automations with two or more " +
  "Automation_Flips of the entity and no for:; Not_Applicable exactly when none exists or the " +
  "finding is not a poltergeist)";

const MIN_FLIPS = 2;

/** One oscillating trigger per the generator's ground truth. */
interface RefTrigger {
  automationId: string;
  triggerIndex: number;
  hasFor: boolean;
}

type RefOutcome =
  | { kind: "not_poltergeist" }
  | { kind: "no_oscillating" }
  | { kind: "all_have_for"; oscillating: RefTrigger[] }
  | { kind: "applicable"; oscillating: RefTrigger[]; patched: RefTrigger[] };

/** The generated automations named in `ids`, in `ids` order, each once. */
function involvedGen(s: FixScenario): GenAutomation[] {
  const out: GenAutomation[] = [];
  const seen = new Set<string>();
  for (const id of s.finding.involvedAutomationIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    const a = s.doc.automations.find((x) => x.id === id);
    if (a !== undefined) out.push(a);
  }
  return out;
}

function referenceOutcome(s: FixScenario): RefOutcome {
  if (s.finding.ghostClass !== "poltergeist") return { kind: "not_poltergeist" };
  const oscillating: RefTrigger[] = [];
  for (const a of involvedGen(s)) {
    a.triggers.forEach((t, triggerIndex) => {
      // Every generated trigger is state or numeric_state.
      const flips = s.genTrace.flipCounts[causeKey(a.id, triggerIndex)] ?? 0;
      if (flips >= MIN_FLIPS) oscillating.push({ automationId: a.id, triggerIndex, hasFor: t.for !== undefined });
    });
  }
  if (oscillating.length === 0) return { kind: "no_oscillating" };
  const patched = oscillating.filter((t) => !t.hasFor);
  if (patched.length === 0) return { kind: "all_have_for", oscillating };
  return { kind: "applicable", oscillating, patched };
}

/** One FixTarget per automation, consecutive triggers of the same automation grouped. */
function expectedEdits(patched: readonly RefTrigger[]): FixTarget[] {
  const edits: FixTarget[] = [];
  for (const t of patched) {
    const last = edits[edits.length - 1];
    if (last !== undefined && last.automationId === t.automationId) last.triggerIndexes.push(t.triggerIndex);
    else edits.push({ automationId: t.automationId, triggerIndexes: [t.triggerIndex] });
  }
  return edits;
}

function fixInputOf(s: FixScenario, ir: IR): FixInput {
  return {
    finding: s.finding,
    findings: s.findings,
    ir,
    yaml: s.yaml,
    monitors: s.monitors,
    layout: s.layout,
    budget: { ...DEFAULT_BUDGET },
    assumptions: s.assumptions,
  };
}

const counts: Record<string, number> = {};

afterAll(() => {
  logCounts("for_stabilisation Property 8 outcomes", counts);
});

describe(TAG, () => {
  it("selected triggers and Not_Applicable reasons match the generator's ground truth", () => {
    fc.assert(
      fc.property(fixScenarioArb(), (s) => {
        const ir = parseAutomations(s.yaml);
        const expected = referenceOutcome(s);
        tally(counts, expected.kind);
        if (expected.kind === "applicable") {
          tally(counts, `patched_triggers_${String(expected.patched.length)}`);
          if (expected.patched.length < expected.oscillating.length) tally(counts, "some_already_have_for");
          if (new Set(expected.patched.map((t) => t.automationId)).size > 1) tally(counts, "multi_automation");
        }

        const plan = forStabilisation.propose(createTemplateCtx(fixInputOf(s, ir)));
        expect(isTemplateFailure(plan)).toBe(false);
        if (isTemplateFailure(plan)) return;

        if (expected.kind === "not_poltergeist") {
          expect(plan).toEqual({
            templateName: "for_stabilisation",
            applicable: false,
            reason: forStabilisationNotPoltergeistReason(s.finding.ghostClass),
          });
          return;
        }
        if (expected.kind === "no_oscillating") {
          expect(plan).toEqual({
            templateName: "for_stabilisation",
            applicable: false,
            reason: forStabilisationNoOscillatingReason(s.entityId),
          });
          return;
        }
        if (expected.kind === "all_have_for") {
          if (!isNotApplicable(plan)) throw new Error(`expected Not_Applicable, got ${JSON.stringify(plan.edits)}`);
          expect(plan.templateName).toBe("for_stabilisation");
          expect(plan.reason).toContain("already has a");
          expect(plan.reason).toContain(s.entityId);
          for (const t of expected.oscillating) expect(plan.reason).toContain(t.automationId);
          return;
        }

        // Applicable (Requirements 5.1, 5.2).
        if (isNotApplicable(plan)) throw new Error(`expected a proposal, got Not_Applicable: ${plan.reason}`);
        const edits = expectedEdits(expected.patched);
        expect(plan.edits).toEqual(edits);
        expect(plan.target).toEqual(edits[0]);
        expect(plan.params.entityId).toBe(s.entityId);
        expect(plan.params.forMs).toBe(FOR_STABILISATION_MS);
        expect(plan.params.patched.map((p) => [p.automationId, p.triggerIndex])).toEqual(
          expected.patched.map((t) => [t.automationId, t.triggerIndex]),
        );
        expect(plan.params.unchanged.map((p) => [p.automationId, p.triggerIndex])).toEqual(
          expected.oscillating.filter((t) => t.hasFor).map((t) => [t.automationId, t.triggerIndex]),
        );
        for (const p of plan.params.patched) {
          expect(p.flips).toBe(s.genTrace.flipCounts[causeKey(p.automationId, p.triggerIndex)]);
        }

        // The YAML edit re-parses to the Expected_Edit_IR (F-14).
        const edited = editYaml(s.yaml, (e) => forStabilisation.editYaml(e, plan));
        if (!edited.ok) throw new Error(edited.error.message);
        expect(edited.value).toBeNull();
        const patchedIr = parseAutomations(edited.text);
        const expectedIr = forStabilisation.editIr(ir, plan);
        expect(comparePatchedIr(ir, expectedIr, patchedIr, "for_stabilisation", edits[0]!.automationId)).toBeNull();

        // Exactly the selected triggers gain `for:`; every other trigger is unchanged.
        const selected = new Set(expected.patched.map((t) => causeKey(t.automationId, t.triggerIndex)));
        for (const before of ir.automations) {
          const after = patchedIr.automations.find((a) => a.id === before.id);
          expect(after).toBeDefined();
          if (after === undefined) continue;
          expect(after.triggers.length).toBe(before.triggers.length);
          before.triggers.forEach((t, i) => {
            const u = after.triggers[i]!;
            if (selected.has(causeKey(before.id, i))) {
              expect(u.kind === "state" || u.kind === "numeric_state").toBe(true);
              if (u.kind === "state" || u.kind === "numeric_state") expect(u.for).toBe(FOR_STABILISATION_MS);
              expect(stripRanges({ ...u, for: undefined })).toEqual(stripRanges({ ...t, for: undefined }));
            } else {
              expect(stripRanges(u)).toEqual(stripRanges(t));
            }
          });
        }
      }),
      { ...fcConfig, numRuns: 200 },
    );
  });
});

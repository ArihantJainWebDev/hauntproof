/**
 * Property test for proposal entries (task 5.7).
 *
 * Feature: fix-and-reverify, Property 6: Proposal entries are complete, ordered, and scoped.
 * For any generated document and Original_Finding, the proposal returns exactly one entry
 * per built template in the order restart_mode, hysteresis, for_stabilisation,
 * motion_clear_off; every applicable entry's edited automation ids are in
 * involvedAutomationIds; the edits are listed in that order, then ascending trigger index,
 * and the target is the first edit; and every automation not edited is unchanged in
 * Patched_IR ignoring ranges.
 *
 * **Validates: Requirements 2.1, 2.3, 2.4**
 *
 * Checks, for every template in `TEMPLATE_ORDER` (iterated, so task 12.2 only has to
 * register `motion_clear_off`):
 *
 * 1. `proposeFixes` returns one entry per template, in `TEMPLATE_ORDER` order, with the
 *    template's name; an applicable entry carries the template's frozen id (2.1).
 * 2. A Not_Applicable entry has `applicable: false` and a non-empty reason (2.2, F-11).
 * 3. For an applicable entry, the draft's edits (from `template.propose`, the same plan the
 *    proposal step used) are non-empty, name each automation once, follow
 *    `involvedAutomationIds` order, list trigger indexes in strictly ascending order, and
 *    the draft's target and `FixProposal.target` both equal `edits[0]` (2.3, F-10).
 * 4. Scope, derived from the IRs without the templates' applicability rules: the automations
 *    of Original_IR that differ in Patched_IR (ignoring ranges) are exactly the edited
 *    automations, and all of them are involved (2.4). Within each edited automation, the
 *    triggers that differ are exactly the edit's trigger indexes. Every Original_IR
 *    automation keeps its position and id in Patched_IR; anything extra is appended at the
 *    end (only motion_clear_off appends, F-09).
 *
 * A fixed check runs the same assertions on every Hollow House finding (seed 42, default
 * budget, no clock); its lux-loop `for_stabilisation` patch edits triggers in two
 * automations, so the multi-edit order is covered by a fixed example, not by the generator.
 *
 * Outcome counts are logged for information only and never asserted (Requirement 16.7).
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env/assumptions";
import { DEFAULT_BUDGET, explore } from "../../src/explore";
import { proposeFixes } from "../../src/fix/propose";
import { TEMPLATE_ORDER, createTemplateCtx, isNotApplicable, isTemplateFailure } from "../../src/fix/templates/registry";
import type { Template, TemplateDraft } from "../../src/fix/templates/registry";
import type { FixInput } from "../../src/fix/types";
import { parseAutomations } from "../../src/parse";
import { collectKnownEntities, parseHouseSpec } from "../../src/spec";
import type { Automation, Layout } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { fixScenarioArb, logCounts, stripRanges, tally } from "./arbitraries";
import type { FixScenario } from "./arbitraries";

const TAG =
  "Feature: fix-and-reverify, Property 6: Proposal entries are complete, ordered, and scoped " +
  "(one entry per template in order; edits only touch involved automations, in involvedAutomationIds " +
  "then ascending trigger order, target = first edit; other automations unchanged ignoring ranges)";

function draftFor(template: Template, input: FixInput): TemplateDraft {
  const plan = template.propose(createTemplateCtx(input));
  if (isTemplateFailure(plan) || isNotApplicable(plan)) {
    throw new Error(`${template.name}: proposal entry is applicable but propose() gave ${JSON.stringify(plan)}`);
  }
  return plan;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(stripRanges(a)) === JSON.stringify(stripRanges(b));

/** Indexes of the triggers of `before` that differ in `after` (ignoring ranges). */
function changedTriggers(before: Automation, after: Automation): number[] {
  const out: number[] = [];
  const n = Math.max(before.triggers.length, after.triggers.length);
  for (let i = 0; i < n; i++) if (!same(before.triggers[i], after.triggers[i])) out.push(i);
  return out;
}

function checkEntries(input: FixInput, counts: Record<string, number>): void {
  const result = proposeFixes(input);
  expect(result.ok, `proposeFixes error: ${result.ok ? "" : JSON.stringify(result.error)}`).toBe(true);
  if (!result.ok) return;

  // 1. Complete and ordered (2.1).
  expect(result.entries.map((e) => e.templateName)).toEqual(TEMPLATE_ORDER.map((t) => t.name));

  const involved = input.finding.involvedAutomationIds;
  const original = input.ir.automations;

  TEMPLATE_ORDER.forEach((template, i) => {
    const entry = result.entries[i]!;

    // 2. Not_Applicable carries a reason (F-11).
    if (!entry.applicable) {
      tally(counts, `${template.name}: not_applicable`);
      expect(entry.applicable).toBe(false);
      expect(typeof entry.reason).toBe("string");
      expect(entry.reason.trim().length).toBeGreaterThan(0);
      return;
    }
    expect(entry.template).toBe(template.frozenId);

    // 3. Edit order and target (2.3, F-10).
    const draft = draftFor(template, input);
    const edits = draft.edits;
    tally(counts, `${template.name}: applicable, ${String(edits.length)} edited automation(s)`);
    expect(edits.length).toBeGreaterThan(0);
    expect(draft.target).toEqual(edits[0]);
    expect(entry.target).toEqual(edits[0]);

    const editIds = edits.map((e) => e.automationId);
    expect(new Set(editIds).size, "each automation edited once").toBe(editIds.length);
    const positions = editIds.map((id) => involved.indexOf(id));
    for (const p of positions) expect(p, "edited automation is involved").toBeGreaterThanOrEqual(0);
    for (let k = 1; k < positions.length; k++) {
      expect(positions[k]!, "edits follow involvedAutomationIds order").toBeGreaterThan(positions[k - 1]!);
    }
    for (const e of edits) {
      for (let k = 1; k < e.triggerIndexes.length; k++) {
        expect(e.triggerIndexes[k]!, `${e.automationId}: trigger indexes ascending`).toBeGreaterThan(
          e.triggerIndexes[k - 1]!,
        );
      }
    }

    // 4. Scope from the IRs (2.4).
    const patched = entry.patchedIr.automations;
    expect(patched.length).toBeGreaterThanOrEqual(original.length);
    const changed: string[] = [];
    original.forEach((before, index) => {
      const after = patched[index]!;
      expect(after.id, `automation ${String(index)} keeps its id`).toBe(before.id);
      if (same(before, after)) return;
      changed.push(before.id);
      expect(involved, `changed automation ${before.id} is involved`).toContain(before.id);
      const edit = edits.find((e) => e.automationId === before.id);
      expect(edit, `changed automation ${before.id} is listed in the edits`).toBeDefined();
      expect(changedTriggers(before, after), `${before.id}: changed triggers are the edit's`).toEqual(
        edit?.triggerIndexes,
      );
    });
    expect([...changed].sort(), "changed automations are exactly the edited ones").toEqual([...editIds].sort());
  });
}

function fixInputOf(s: FixScenario): FixInput {
  return {
    finding: s.finding,
    findings: s.findings,
    ir: parseAutomations(s.yaml),
    yaml: s.yaml,
    monitors: s.monitors,
    layout: s.layout,
    budget: { ...DEFAULT_BUDGET },
    assumptions: s.assumptions,
  };
}

/**
 * The same scenario with every generated `lux_off` automation moved to the front of the
 * involved list (added if absent), so hysteresis edits several automations more often.
 * This only biases the generator; nothing is asserted about how often a case occurs.
 */
function involveLuxOff(s: FixScenario): FixScenario {
  const luxOff = s.hysteresisCases.map((c) => c.automationId);
  const involved = [...luxOff, ...s.finding.involvedAutomationIds.filter((id) => !luxOff.includes(id))];
  const finding = { ...s.finding, involvedAutomationIds: involved };
  return { ...s, finding, findings: [finding] };
}

const counts: Record<string, number> = {};
const biasedCounts: Record<string, number> = {};

afterAll(() => {
  logCounts("Property 6 entry outcomes", counts);
  logCounts("Property 6 entry outcomes (lux_off involved first)", biasedCounts);
});

describe(TAG, () => {
  it("entries are one per template in order, and every applicable entry is ordered and scoped", () => {
    fc.assert(
      fc.property(fixScenarioArb(), (s) => checkEntries(fixInputOf(s), counts)),
      { ...fcConfig, numRuns: 200 },
    );
  });

  it("the same, with the generated lux_off automations involved first", () => {
    fc.assert(
      fc.property(fixScenarioArb().map(involveLuxOff), (s) => checkEntries(fixInputOf(s), biasedCounts)),
      { ...fcConfig, numRuns: 200 },
    );
  });
});

// ---------------------------------------------------------------------------
// Fixed check: every Hollow House finding (seed 42, default budget, no clock)
// ---------------------------------------------------------------------------

const sample = (name: string): string =>
  fs
    .readFileSync(fileURLToPath(new URL(`../../../../fixtures/samples/hollow-house/${name}`, import.meta.url)), "utf8")
    .replace(/\r\n/g, "\n");

describe("Property 6 fixed check: Hollow House findings (seed 42, default budget, no clock)", () => {
  it("every finding's entries are complete, ordered and scoped", () => {
    const yaml = sample("automations.yaml");
    const layout = JSON.parse(sample("layout.json")) as Layout;
    const ir = parseAutomations(yaml);
    const monitors = parseHouseSpec(sample("house.ears"), collectKnownEntities(ir, layout)).monitors;
    const budget = { ...DEFAULT_BUDGET, seed: 42 };
    const out = explore({ ir, monitors, layout, options: { budget } });
    if (!out.ok) throw new Error(`explore failed: ${JSON.stringify(out.error)}`);
    const findings = out.result.findings;
    expect(findings.length).toBeGreaterThan(0);

    const hollowCounts: Record<string, number> = {};
    for (const finding of findings) {
      console.info(
        `Property 6 Hollow House: ${finding.id} seed ${String(finding.counterexample.seed)}, path ${finding.counterexample.path}`,
      );
      checkEntries(
        {
          finding,
          findings,
          ir,
          yaml,
          monitors,
          layout,
          budget,
          assumptions: { ...DEFAULT_ASSUMPTIONS, ambientLux: { ...DEFAULT_ASSUMPTIONS.ambientLux } },
        },
        hollowCounts,
      );
    }
    logCounts("Property 6 Hollow House entry outcomes", hollowCounts);
  });
});

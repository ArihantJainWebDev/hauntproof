/**
 * Property test for template idempotence (task 5.6).
 *
 * Feature: fix-and-reverify, Property 5: Idempotence of each template.
 * For any generated document and template, if the first application is applicable,
 * applying the same template to the resulting Patched_YAML/Patched_IR with the same
 * Original_Finding returns Not_Applicable.
 *
 * **Validates: Requirements 2.5, 16.4**
 *
 * Each template in TEMPLATE_ORDER is checked on its own through the public proposal step,
 * `proposeFixes(input, [template])`, so a defect in one template does not hide the others
 * and task 12.4 extends the check to `motion_clear_off` by registering it. The second
 * application uses a new Fix_Input with `yaml` = Patched_YAML and `ir` = Patched_IR; the
 * finding, findings, monitors, layout, budget and assumptions stay the same (the design's
 * "with the same Original_Finding", so the counterexample trace is the original one).
 *
 * Applicability counts are logged for information only and never asserted (Requirement 16.7).
 */
import fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { DEFAULT_BUDGET } from "../../src/explore/defaults";
import { proposeFixes } from "../../src/fix/propose";
import { TEMPLATE_ORDER } from "../../src/fix/templates/registry";
import type { FixInput } from "../../src/fix/types";
import { parseAutomations } from "../../src/parse";
import { fcConfig } from "../helpers/fc";
import { fixScenarioArb, logCounts, tally } from "./arbitraries";
import type { FixScenario } from "./arbitraries";

const TAG =
  "Feature: fix-and-reverify, Property 5: Idempotence of each template " +
  "(applying a template again to its own Patched_YAML/Patched_IR with the same Original_Finding returns Not_Applicable)";

function firstInput(s: FixScenario): FixInput {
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

const counts: Record<string, number> = {};

afterAll(() => {
  logCounts("Property 5 first-application outcomes", counts);
});

describe(TAG, () => {
  for (const template of TEMPLATE_ORDER) {
    it(`${template.name}: a second application on the patched document is Not_Applicable`, () => {
      fc.assert(
        fc.property(fixScenarioArb(), (s) => {
          const input = firstInput(s);
          const first = proposeFixes(input, [template]);
          expect(first).toMatchObject({ ok: true });
          if (!first.ok) return;
          expect(first.entries).toHaveLength(1);
          const entry = first.entries[0]!;
          if (!entry.applicable) {
            tally(counts, `${template.name}: not_applicable`);
            return;
          }
          tally(counts, `${template.name}: applicable`);

          const again: FixInput = { ...input, yaml: entry.patchedYaml, ir: entry.patchedIr };
          const second = proposeFixes(again, [template]);
          expect(second).toMatchObject({ ok: true });
          if (!second.ok) return;
          expect(second.entries).toHaveLength(1);
          const entry2 = second.entries[0]!;
          expect(entry2.templateName).toBe(template.name);
          expect(entry2.applicable).toBe(false);
        }),
        { ...fcConfig, numRuns: 200 },
      );
    });
  }
});

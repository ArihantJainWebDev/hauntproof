/**
 * Property test for the durations fix templates write (task 4.9).
 *
 * Feature: fix-and-reverify, Property 18: Written durations round-trip through the parser.
 * For any duration a template writes (the `for:` strings), parsing the patched automation
 * yields the same milliseconds the Expected_Edit_IR used.
 *
 * **Validates: Requirements 5.2, 17.2**
 *
 * The test is a table of template cases. Each case proposes on a generated scenario, applies
 * its YAML edit, re-parses the Patched_YAML, and lists the trigger positions whose `for:` it
 * wrote. For every such position, the `for` milliseconds of the Patched_IR trigger must
 * equal the Expected_Edit_IR trigger's, and both must be the duration the template meant to
 * write. Cases: `for_stabilisation` (FOR_STABILISATION_MS on each patched trigger) and
 * `motion_clear_off` (the appended automation's `to: "off"` trigger, whose `for:` must be
 * the removed delay read from Original_IR, Requirement 17.2; task 12.4).
 *
 * Applicability counts are logged for information only and never asserted (Requirement 16.7).
 */
import fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { FOR_STABILISATION_MS } from "../../src/fix/constants";
import { forStabilisation } from "../../src/fix/templates/forStabilisation";
import { motionClearOff } from "../../src/fix/templates/motionClearOff";
import type { MotionClearOffParams } from "../../src/fix/templates/motionClearOff";
import { createTemplateCtx, isNotApplicable, isTemplateFailure } from "../../src/fix/templates/registry";
import type { Template, TemplateDraft } from "../../src/fix/templates/registry";
import type { FixInput } from "../../src/fix/types";
import { editYaml } from "../../src/fix/yamlEdit";
import { DEFAULT_BUDGET } from "../../src/explore/defaults";
import { parseAutomations } from "../../src/parse";
import type { IR, Trigger } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { fixScenarioArb, logCounts, tally } from "./arbitraries";
import type { FixScenario } from "./arbitraries";

const TAG =
  "Feature: fix-and-reverify, Property 18: Written durations round-trip through the parser " +
  "(parsing the patched automation yields the same for: milliseconds the Expected_Edit_IR used)";

/** One trigger whose `for:` a template wrote, and the milliseconds it meant to write. */
interface WrittenDuration {
  automationId: string;
  triggerIndex: number;
  ms: number;
}

/** A template under test and the positions of the durations its draft writes. */
interface DurationCase {
  name: string;
  template: Template;
  /** `ir` is Original_IR. */
  written(draft: TemplateDraft, ir: IR): WrittenDuration[];
}

/** The removed delay of `automationId` in Original_IR: its second-to-last action (Requirement 17.2). */
function finalDelayMs(ir: IR, automationId: string): number {
  const actions = ir.automations.find((a) => a.id === automationId)?.actions ?? [];
  const delay = actions[actions.length - 2];
  expect(delay?.kind, `${automationId} ends with a delay then a turn_off`).toBe("delay");
  return delay?.kind === "delay" ? delay.duration : Number.NaN;
}

const CASES: readonly DurationCase[] = [
  {
    name: "for_stabilisation",
    template: forStabilisation as Template,
    written: (draft) =>
      draft.edits.flatMap((edit) =>
        edit.triggerIndexes.map((triggerIndex) => ({
          automationId: edit.automationId,
          triggerIndex,
          ms: FOR_STABILISATION_MS,
        })),
      ),
  },
  {
    // Requirement 17.2: the appended automation's `to: "off"` trigger (its only trigger,
    // index 0) holds `for:` = the removed delay, read from Original_IR.
    name: "motion_clear_off",
    template: motionClearOff as unknown as Template,
    written: (draft, ir) =>
      (draft.params as MotionClearOffParams).edits.map((edit) => ({
        automationId: edit.newAutomationId,
        triggerIndex: 0,
        ms: finalDelayMs(ir, edit.automationId),
      })),
  },
];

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

function triggerAt(ir: IR, automationId: string, triggerIndex: number): Trigger | undefined {
  return ir.automations.find((a) => a.id === automationId)?.triggers[triggerIndex];
}

function forMsOf(trigger: Trigger | undefined): number | undefined {
  if (trigger === undefined) return undefined;
  return trigger.kind === "state" || trigger.kind === "numeric_state" ? trigger.for : undefined;
}

const counts: Record<string, number> = {};

afterAll(() => {
  logCounts("Property 18 template outcomes", counts);
});

describe(TAG, () => {
  for (const c of CASES) {
    it(`${c.name}: every written for: parses to the Expected_Edit_IR milliseconds`, () => {
      fc.assert(
        fc.property(fixScenarioArb(), (s) => {
          const ir = parseAutomations(s.yaml);
          const plan = c.template.propose(createTemplateCtx(fixInputOf(s, ir)));
          expect(isTemplateFailure(plan)).toBe(false);
          if (isTemplateFailure(plan)) return;
          if (isNotApplicable(plan)) {
            tally(counts, `${c.name}: not_applicable`);
            return;
          }
          tally(counts, `${c.name}: applicable`);

          const edited = editYaml(s.yaml, (e) => c.template.editYaml(e, plan));
          if (!edited.ok) throw new Error(edited.error.message);
          expect(edited.value).toBeNull();
          const patchedIr = parseAutomations(edited.text);
          const expectedIr = c.template.editIr(ir, plan);

          const written = c.written(plan, ir);
          expect(written.length).toBeGreaterThan(0);
          for (const w of written) {
            tally(counts, `${c.name}: ${Number.isSafeInteger(w.ms) ? "whole ms" : "fractional ms"}`);
            const patchedMs = forMsOf(triggerAt(patchedIr, w.automationId, w.triggerIndex));
            const expectedMs = forMsOf(triggerAt(expectedIr, w.automationId, w.triggerIndex));
            expect(expectedMs).toBe(w.ms);
            expect(patchedMs).toBe(expectedMs);
          }
        }),
        { ...fcConfig, numRuns: 200 },
      );
    });
  }
});

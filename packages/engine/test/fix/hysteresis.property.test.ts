/**
 * Property test for the `hysteresis` template (task 4.5).
 *
 * Feature: fix-and-reverify, Property 7: Hysteresis threshold and applicability.
 * For any generated layout, assumptions, and `numeric_state` trigger with an `above` on an
 * Area lux sensor in an involved automation that turns a light in that Area off, the
 * template is applicable exactly when the current `above` is below Highest_Ambient_Lux +
 * Area_Light_Sum + HYSTERESIS_MARGIN_LUX and any `below` exceeds that value; and when
 * applicable the new `above` equals that sum, with Area_Light_Sum computed through
 * `effectiveContribution` over every light in the Area.
 *
 * **Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.6**
 *
 * The expected outcome comes from a reference model written here over the parsed IR. Its
 * threshold is `hysteresisValueOf` from the shared arbitraries, not the template's own
 * `hysteresisValue`. The reference follows F-10: involved automations in
 * `involvedAutomationIds` order, then ascending trigger index. Every matching trigger whose
 * thresholds allow the edit is raised, in that order, and the first is the target; the
 * other matching triggers are listed as unchanged. When none allows it, the reason comes
 * from the first matching trigger (already high enough, else empty range); with no
 * matching trigger at all, the reason is the no-match rule.
 *
 * For applicable cases the YAML edit is applied and re-parsed, and the Patched_IR must
 * equal the template's Expected_Edit_IR ignoring ranges (F-14), with the new `above` on
 * every raised trigger and the old `above` on every other trigger.
 *
 * Case counts are logged for information only and never asserted (Requirement 16.7).
 */
import fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { comparePatchedIr } from "../../src/fix/patchedIr";
import { createTemplateCtx, isNotApplicable, isTemplateFailure } from "../../src/fix/templates/registry";
import { hysteresis } from "../../src/fix/templates/hysteresis";
import { hysteresisNoMatchReason } from "../../src/fix/text";
import type { FixInput } from "../../src/fix/types";
import { editYaml } from "../../src/fix/yamlEdit";
import { DEFAULT_BUDGET } from "../../src/explore/defaults";
import { parseAutomations } from "../../src/parse";
import type { Assumptions, Automation, IR, Layout } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { fixScenarioArb, hysteresisValueOf, logCounts, tally } from "./arbitraries";
import type { FixScenario, HysteresisValue } from "./arbitraries";

const TAG =
  "Feature: fix-and-reverify, Property 7: Hysteresis threshold and applicability " +
  "(applicable exactly when above < Highest_Ambient_Lux + Area_Light_Sum + HYSTERESIS_MARGIN_LUX " +
  "and any below exceeds it; the new above equals that sum)";

/** One trigger that matches the Requirement 4.1 rule, per the reference model. */
interface RefMatch {
  automationId: string;
  triggerIndex: number;
  sensor: string;
  above: number;
  below?: number;
  threshold: HysteresisValue;
  allowed: boolean;
}

type RefOutcome =
  | { kind: "applicable"; raised: RefMatch[]; unchanged: RefMatch[] }
  | { kind: "already_high"; match: RefMatch }
  | { kind: "empty_range"; match: RefMatch }
  | { kind: "no_match" };

/** The involved automations of the IR, in `ids` order, each once. */
function involvedInOrder(ir: IR, ids: readonly string[]): Automation[] {
  const out: Automation[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    const a = ir.automations.find((x) => x.id === id);
    if (a !== undefined) out.push(a);
  }
  return out;
}

/** Reference matcher for one trigger (Requirement 4.1), over every matching Area. */
function refMatch(
  automation: Automation,
  triggerIndex: number,
  layout: Layout,
  assumptions: Assumptions,
): RefMatch | null {
  const trigger = automation.triggers[triggerIndex];
  if (trigger === undefined || trigger.kind !== "numeric_state" || trigger.above === undefined) return null;
  let best: RefMatch | null = null;
  for (const area of layout.areas) {
    const sensor = trigger.entityIds.find((id) => area.luxSensors.includes(id));
    if (sensor === undefined) continue;
    const areaLights = new Set(area.lights.map((l) => l.entityId));
    const turnsOffAreaLight = automation.actions.some(
      (a) => a.kind === "service" && a.service === "light.turn_off" && a.entityIds.some((id) => areaLights.has(id)),
    );
    if (!turnsOffAreaLight) continue;
    const threshold = hysteresisValueOf(area, assumptions);
    if (best !== null && threshold.value <= best.threshold.value) continue;
    const value = threshold.value;
    const allowed = trigger.above < value && (trigger.below === undefined || trigger.below > value);
    const m: RefMatch = { automationId: automation.id, triggerIndex, sensor, above: trigger.above, threshold, allowed };
    if (trigger.below !== undefined) m.below = trigger.below;
    best = m;
  }
  return best;
}

function referenceOutcome(s: FixScenario, ir: IR): RefOutcome {
  const matches: RefMatch[] = [];
  for (const automation of involvedInOrder(ir, s.finding.involvedAutomationIds)) {
    for (let i = 0; i < automation.triggers.length; i++) {
      const m = refMatch(automation, i, s.layout, s.assumptions);
      if (m !== null) matches.push(m);
    }
  }
  const raised = matches.filter((m) => m.allowed);
  if (raised.length > 0) return { kind: "applicable", raised, unchanged: matches.filter((m) => !m.allowed) };
  const first = matches[0];
  if (first === undefined) return { kind: "no_match" };
  if (first.above >= first.threshold.value || first.below === undefined) return { kind: "already_high", match: first };
  return { kind: "empty_range", match: first };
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

/**
 * The generated scenario, or (half the time) the same scenario with every `lux_off`
 * automation added to the involved list before shuffling, so more cases reach the
 * threshold checks. The weighting changes only the distribution; nothing is asserted on it.
 */
function scenarioArb(): fc.Arbitrary<FixScenario> {
  return fc.tuple(fixScenarioArb(), fc.boolean()).chain(([s, widen]) => {
    const luxIds = s.hysteresisCases.map((c) => c.automationId);
    if (!widen || luxIds.length === 0) return fc.constant(s);
    const pool = [...new Set([...s.finding.involvedAutomationIds, ...luxIds])];
    return fc.shuffledSubarray(pool, { minLength: pool.length, maxLength: pool.length }).map((involved) => {
      const finding = { ...s.finding, involvedAutomationIds: involved };
      return { ...s, finding, findings: [finding] };
    });
  });
}

/** F-10 order grouping: one FixTarget per automation, consecutive triggers merged. */
function refEdits(raised: readonly RefMatch[]): Array<{ automationId: string; triggerIndexes: number[] }> {
  const out: Array<{ automationId: string; triggerIndexes: number[] }> = [];
  for (const m of raised) {
    const last = out[out.length - 1];
    if (last !== undefined && last.automationId === m.automationId) last.triggerIndexes.push(m.triggerIndex);
    else out.push({ automationId: m.automationId, triggerIndexes: [m.triggerIndex] });
  }
  return out;
}

/**
 * Applicable (Requirements 4.2 to 4.4): every raisable matching trigger is raised to its
 * own Area's value, in F-10 order; the others are listed as unchanged; the YAML edit
 * re-parses to the Expected_Edit_IR with the new `above` on every raised trigger and the
 * old `above` on every other trigger.
 */
function checkApplicable(
  s: FixScenario,
  ir: IR,
  raised: readonly RefMatch[],
  unchanged: readonly RefMatch[],
  plan: ReturnType<typeof hysteresis.propose>,
): void {
  if (isTemplateFailure(plan) || isNotApplicable(plan)) throw new Error(`expected a proposal, got ${JSON.stringify(plan)}`);
  const edits = refEdits(raised);
  expect(plan.edits).toEqual(edits);
  expect(plan.target).toEqual(edits[0]);
  expect(plan.params.raised).toHaveLength(raised.length);
  raised.forEach((m, i) => {
    const r = plan.params.raised[i]!;
    expect([r.automationId, r.triggerIndex]).toEqual([m.automationId, m.triggerIndex]);
    expect(r.oldAbove).toBe(m.above);
    expect(r.newAbove).toBe(m.threshold.value);
    expect(r.sensor).toBe(m.sensor);
    const t = r.threshold;
    expect(t.value).toBe(m.threshold.value);
    expect(t.highestAmbientLux).toBe(m.threshold.highestAmbientLux);
    expect(t.highestLevels).toEqual(m.threshold.highestLevels);
    expect(t.areaLightSum).toBe(m.threshold.areaLightSum);
    expect(t.contributions.map((c) => ({ entityId: c.entityId, lux: c.lux }))).toEqual(m.threshold.contributions);
  });
  expect(plan.params.unchanged.map((u) => [u.automationId, u.triggerIndex])).toEqual(
    unchanged.map((m) => [m.automationId, m.triggerIndex]),
  );

  const edited = editYaml(s.yaml, (e) => hysteresis.editYaml(e, plan));
  if (!edited.ok) throw new Error(edited.error.message);
  expect(edited.value).toBeNull();
  const patchedIr = parseAutomations(edited.text);
  const expectedIr = hysteresis.editIr(ir, plan);
  expect(comparePatchedIr(ir, expectedIr, patchedIr, "hysteresis", plan.target.automationId)).toBeNull();
  const raisedKeys = new Map(raised.map((m) => [`${m.automationId}#${String(m.triggerIndex)}`, m.threshold.value]));
  for (const original of ir.automations) {
    const patched = patchedIr.automations.find((a) => a.id === original.id);
    original.triggers.forEach((t, i) => {
      const p = patched?.triggers[i];
      if (t.kind !== "numeric_state" || p?.kind !== "numeric_state") return;
      expect(p.above).toBe(raisedKeys.get(`${original.id}#${String(i)}`) ?? t.above);
    });
  }
}

const counts: Record<string, number> = {};

afterAll(() => {
  logCounts("hysteresis Property 7 outcomes", counts);
});

describe(TAG, () => {
  it("applicability, Not_Applicable reason and new above match the reference model", () => {
    fc.assert(
      fc.property(scenarioArb(), (s) => {
        const ir = parseAutomations(s.yaml);
        const expected = referenceOutcome(s, ir);
        tally(counts, expected.kind);
        const firstMatch = expected.kind === "applicable" ? expected.raised[0] : expected.kind === "no_match" ? undefined : expected.match;
        if (firstMatch !== undefined && firstMatch.threshold.contributions.length > 0) {
          tally(counts, "matched_area_with_lights");
        }
        if (expected.kind === "applicable" && expected.raised.length > 1) tally(counts, "several_raised");
        if (expected.kind === "applicable" && expected.unchanged.length > 0) tally(counts, "raised_with_unchanged");

        const input = fixInputOf(s, ir);
        const plan = hysteresis.propose(createTemplateCtx(input));
        expect(isTemplateFailure(plan)).toBe(false);
        if (isTemplateFailure(plan)) return;

        if (expected.kind === "no_match") {
          expect(plan).toEqual({ templateName: "hysteresis", applicable: false, reason: hysteresisNoMatchReason() });
          return;
        }

        if (expected.kind === "applicable") {
          checkApplicable(s, ir, expected.raised, expected.unchanged, plan);
          return;
        }
        const value = expected.match.threshold.value;
        if (expected.kind === "already_high") {
          if (!isNotApplicable(plan)) throw new Error(`expected Not_Applicable, got ${JSON.stringify(plan.target)}`);
          expect(plan.templateName).toBe("hysteresis");
          expect(plan.reason).toContain("nothing to raise");
          expect(plan.reason).toContain(`threshold ${String(value)} `);
          expect(plan.reason).toContain(String(expected.match.above));
          expect(plan.reason).toContain(expected.match.sensor);
          return;
        }
        if (expected.kind === "empty_range") {
          if (!isNotApplicable(plan)) throw new Error(`expected Not_Applicable, got ${JSON.stringify(plan.target)}`);
          expect(plan.templateName).toBe("hysteresis");
          expect(plan.reason).toContain("would make the range empty");
          expect(plan.reason).toContain(String(value));
          expect(plan.reason).toContain(String(expected.match.below));
          expect(plan.reason).toContain(expected.match.sensor);
          return;
        }
      }),
      { ...fcConfig, numRuns: 200 },
    );
  });
});

/**
 * Property test for the patch round trip (task 5.2).
 *
 * Feature: fix-and-reverify, Property 1: Patch round trip to the intended IR.
 * For any generated automation YAML document (legacy or modern syntax, with comments) on
 * which a template applies, the Patched_IR automations equal the Expected_Edit_IR
 * automations ignoring source ranges, and Patched_IR has no error diagnostic absent from
 * Original_IR.
 *
 * **Validates: Requirements 3.2, 4.2, 5.2, 6.1, 6.4, 16.1, 17.2**
 *
 * The test runs the real proposal step (`proposeFixes`) on a generated scenario and checks
 * every applicable entry of every template in `TEMPLATE_ORDER`:
 *
 * 1. the proposal step succeeds (a generated scenario passes `validateInput`, and no template
 *    reports `patch_mismatch` or `internal`);
 * 2. `FixProposal.patchedIr` is `parseAutomations(FixProposal.patchedYaml)` (6.4);
 * 3. the Patched_IR automations equal `template.editIr(Original_IR, draft)` ignoring ranges
 *    (the Expected_Edit_IR, F-14);
 * 4. the Patched_IR automations also equal an intended IR built in this file without the
 *    template code: the generator's own model of each automation (`expectedAutomation`),
 *    with the template's documented edit applied by an oracle below (`mode: restart`;
 *    `above` = Highest_Ambient_Lux + Area_Light_Sum + HYSTERESIS_MARGIN_LUX; `for:` of
 *    FOR_STABILISATION_MS on each patched trigger; for `motion_clear_off`, the final `delay`
 *    and `turn_off` moved into an appended `to: "off"` automation with `for:` = the removed
 *    delay and the `-motion-clear-off[-n]` id rule). This catches an Expected_Edit_IR that
 *    agrees with the YAML edit but is not the intended edit;
 * 5. Patched_IR has no error diagnostic that Original_IR lacks (multiset, ignoring ranges).
 *
 * Checks 3 and 4 use the draft's target and edits (which automation and triggers); whether
 * that selection is right is Property 6 and Property 8, not this one.
 *
 * Templates are iterated from `TEMPLATE_ORDER`, and every template has an entry in
 * `ORACLES` (task 12.4 added `motion_clear_off`); a template without an oracle fails the
 * test by name.
 *
 * A fixed check runs the same assertions on every Hollow House finding (seed 42, default
 * budget, no clock), using the parsed Original_IR as the base model.
 *
 * Applicability counts are logged for information only and never asserted (Requirement 16.7).
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env/assumptions";
import { DEFAULT_BUDGET, explore } from "../../src/explore";
import { FOR_STABILISATION_MS } from "../../src/fix/constants";
import { proposeFixes } from "../../src/fix/propose";
import { TEMPLATE_ORDER, createTemplateCtx, isNotApplicable, isTemplateFailure } from "../../src/fix/templates/registry";
import type { Template, TemplateDraft } from "../../src/fix/templates/registry";
import type { FixInput, FixProposal, TemplateName } from "../../src/fix/types";
import { parseAutomations } from "../../src/parse";
import { collectKnownEntities, parseHouseSpec } from "../../src/spec";
import type { Assumptions, Automation, Diagnostic, IR, Layout } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { expectedAutomation, fixScenarioArb, hysteresisValueOf, logCounts, stripRanges, tally } from "./arbitraries";
import type { FixScenario } from "./arbitraries";

const TAG =
  "Feature: fix-and-reverify, Property 1: Patch round trip to the intended IR " +
  "(Patched_IR automations equal Expected_Edit_IR automations ignoring source ranges, " +
  "and Patched_IR has no error diagnostic absent from Original_IR)";

// ---------------------------------------------------------------------------
// Oracles: each template's documented edit, applied to a range-free base model
// ---------------------------------------------------------------------------

interface OracleCtx {
  layout: Layout;
  assumptions: Assumptions;
}

/** Applies the template's intended edit at the draft's positions. Returns new automations. */
type Oracle = (base: readonly Automation[], draft: TemplateDraft, ctx: OracleCtx) => Automation[];

function mapAutomation(base: readonly Automation[], id: string, f: (a: Automation) => Automation): Automation[] {
  expect(base.some((a) => a.id === id), `edited automation ${id} exists`).toBe(true);
  return base.map((a) => (a.id === id ? f(a) : a));
}

const ORACLES: Partial<Record<TemplateName, Oracle>> = {
  // Requirement 3.2: `mode: restart` on every edited automation; the mode is no longer
  // approximated.
  restart_mode: (base, draft) => {
    let next = [...base];
    for (const edit of draft.edits) {
      expect(edit.triggerIndexes).toEqual([]);
      next = mapAutomation(next, edit.automationId, (a) => {
        const patched: Automation = { ...a, mode: "restart" };
        delete patched.modeApproximated;
        return patched;
      });
    }
    return next;
  },

  // Requirement 4.2, F-04: on every edited trigger, `above` = Highest_Ambient_Lux +
  // Area_Light_Sum + margin, over every light of the Area that lists the trigger's lux sensor.
  hysteresis: (base, draft, ctx) => {
    let next = [...base];
    for (const edit of draft.edits) {
      expect(edit.triggerIndexes.length).toBeGreaterThan(0);
      const indexes = new Set(edit.triggerIndexes);
      next = mapAutomation(next, edit.automationId, (a) => ({
        ...a,
        triggers: a.triggers.map((trigger, index) => {
          if (!indexes.has(index)) return trigger;
          expect(trigger.kind).toBe("numeric_state");
          if (trigger.kind !== "numeric_state") return trigger;
          const area = ctx.layout.areas.find((ar) => trigger.entityIds.some((e) => ar.luxSensors.includes(e)));
          expect(area, `an Area lists a lux sensor of ${a.id}#${String(index)}`).toBeDefined();
          if (area === undefined) return trigger;
          return { ...trigger, above: hysteresisValueOf(area, ctx.assumptions).value };
        }),
      }));
    }
    return next;
  },

  // Requirement 5.2, F-06: `for:` of FOR_STABILISATION_MS on each patched trigger, which
  // had no `for:` before.
  for_stabilisation: (base, draft) => {
    let next = [...base];
    for (const edit of draft.edits) {
      const indexes = new Set(edit.triggerIndexes);
      next = mapAutomation(next, edit.automationId, (a) => ({
        ...a,
        triggers: a.triggers.map((t, i) => {
          if (!indexes.has(i)) return t;
          expect(t.kind === "state" || t.kind === "numeric_state").toBe(true);
          if (t.kind !== "state" && t.kind !== "numeric_state") return t;
          expect(t.for, `${a.id}#${String(i)} had no for:`).toBeUndefined();
          return { ...t, for: FOR_STABILISATION_MS };
        }),
      }));
    }
    return next;
  },

  // Requirement 17.2, 17.3, F-09: each edited automation loses its final `delay` and
  // `turn_off`; per edit, in edit order, a new automation is appended with id
  // `<id>-motion-clear-off` (then `-2`, `-3`, … while taken), `mode: single`, no
  // conditions, one `state` trigger on the motion sensors of the source's `to: "on"`
  // triggers (trigger order, each once) with `to: "off"` and `for:` = the removed delay,
  // and the removed `turn_off` as its only action.
  motion_clear_off: (base, draft, ctx) => {
    const motion = new Set(ctx.layout.areas.flatMap((a) => a.motionSensors));
    const taken = new Set(base.map((a) => a.id));
    let next = [...base];
    const appended: Automation[] = [];
    for (const edit of draft.edits) {
      expect(edit.triggerIndexes).toEqual([]);
      const source = base.find((a) => a.id === edit.automationId);
      expect(source, `edited automation ${edit.automationId} exists`).toBeDefined();
      if (source === undefined) continue;
      const n = source.actions.length;
      const delay = source.actions[n - 2];
      const turnOff = source.actions[n - 1];
      expect(delay?.kind, `${source.id} ends with a delay then a turn_off`).toBe("delay");
      expect(turnOff?.kind).toBe("service");
      if (delay?.kind !== "delay" || turnOff?.kind !== "service") continue;

      next = mapAutomation(next, source.id, (a) => ({ ...a, actions: a.actions.slice(0, n - 2) }));

      const sensors: string[] = [];
      for (const t of source.triggers) {
        if (t.kind !== "state" || t.to === undefined || t.to.length !== 1 || t.to[0] !== "on") continue;
        for (const e of t.entityIds) if (motion.has(e) && !sensors.includes(e)) sensors.push(e);
      }
      expect(sensors.length, `${source.id} has a to: "on" trigger on a motion sensor`).toBeGreaterThan(0);

      const baseId = `${source.id}-motion-clear-off`;
      let id = baseId;
      for (let k = 2; taken.has(id); k += 1) id = `${baseId}-${String(k)}`;
      taken.add(id);

      appended.push({
        id,
        mode: "single",
        triggers: [{ kind: "state", entityIds: sensors, to: ["off"], for: delay.duration }],
        conditions: [],
        actions: [{ kind: "service", service: turnOff.service, entityIds: [...turnOff.entityIds] }],
      });
    }
    return [...next, ...appended];
  },
};

// ---------------------------------------------------------------------------
// Shared check
// ---------------------------------------------------------------------------

/** Error diagnostics of `patched` with no counterpart in `original` (multiset, ranges ignored). */
function newErrors(original: readonly Diagnostic[], patched: readonly Diagnostic[]): Diagnostic[] {
  const pool = original.filter((d) => d.severity === "error").map((d) => JSON.stringify(stripRanges(d)));
  const fresh: Diagnostic[] = [];
  for (const d of patched) {
    if (d.severity !== "error") continue;
    const i = pool.indexOf(JSON.stringify(stripRanges(d)));
    if (i === -1) fresh.push(d);
    else pool.splice(i, 1);
  }
  return fresh;
}

function draftFor(template: Template, input: FixInput): TemplateDraft {
  const plan = template.propose(createTemplateCtx(input));
  if (isTemplateFailure(plan) || isNotApplicable(plan)) {
    throw new Error(`${template.name}: proposal entry is applicable but propose() gave ${JSON.stringify(plan)}`);
  }
  return plan;
}

/**
 * Runs `proposeFixes` and checks every applicable entry (checks 1 to 5 in the header).
 * `base` is the range-free model of Original_IR's automations the oracles edit.
 */
function checkRoundTrip(input: FixInput, base: readonly Automation[], counts: Record<string, number>): void {
  const result = proposeFixes(input);
  expect(result.ok, `proposeFixes error: ${result.ok ? "" : JSON.stringify(result.error)}`).toBe(true);
  if (!result.ok) return;
  expect(result.entries).toHaveLength(TEMPLATE_ORDER.length);

  const originalIr = input.ir;
  TEMPLATE_ORDER.forEach((template, i) => {
    const entry = result.entries[i]!;
    expect(entry.templateName).toBe(template.name);
    if (!entry.applicable) {
      tally(counts, `${template.name}: not_applicable`);
      return;
    }
    tally(counts, `${template.name}: applicable`);
    const proposal: FixProposal = entry;

    // 6.4: Patched_IR is the parser's reading of Patched_YAML.
    expect(proposal.patchedIr).toEqual(parseAutomations(proposal.patchedYaml));
    const patched = stripRanges(proposal.patchedIr.automations);

    // F-14: Patched_IR equals the Expected_Edit_IR ignoring ranges.
    const draft = draftFor(template, input);
    expect(draft.target).toEqual(proposal.target);
    expect(patched).toEqual(stripRanges(template.editIr(originalIr, draft).automations));

    // The Expected_Edit_IR is the intended edit (independent oracle).
    const oracle = ORACLES[template.name];
    expect(oracle, `no oracle for template ${template.name}; add one to ORACLES`).toBeDefined();
    if (oracle === undefined) return;
    expect(patched).toEqual(oracle(base, draft, { layout: input.layout, assumptions: input.assumptions }));

    // No error diagnostic absent from Original_IR.
    expect(newErrors(originalIr.diagnostics, proposal.patchedIr.diagnostics)).toEqual([]);
  });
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

// ---------------------------------------------------------------------------
// Property
// ---------------------------------------------------------------------------

/**
 * The same scenario with every generated `lux_off` automation moved to the front of
 * `involvedAutomationIds` (added if absent), so the hysteresis rule is reached more often.
 * The finding stays the single Original_Finding. This only biases the generator; it
 * guarantees no case, and nothing is asserted about how often a template applies.
 */
function involveLuxOff(s: FixScenario): FixScenario {
  const luxOff = s.hysteresisCases.map((c) => c.automationId);
  const involved = [...luxOff, ...s.finding.involvedAutomationIds.filter((id) => !luxOff.includes(id))];
  const finding = { ...s.finding, involvedAutomationIds: involved };
  return { ...s, finding, findings: [finding] };
}

const counts: Record<string, number> = {};
const biasedCounts: Record<string, number> = {};
const shapeCounts: Record<string, number> = {};

afterAll(() => {
  logCounts("Property 1 template outcomes", counts);
  logCounts("Property 1 template outcomes (lux_off involved first)", biasedCounts);
  logCounts("Property 1 document shapes and syntax", shapeCounts);
});

function roundTripProperty(s: FixScenario, into: Record<string, number>): void {
  tally(shapeCounts, s.doc.shape);
  for (const a of s.doc.automations) tally(shapeCounts, a.syntax);
  if (s.doc.comments.length > 0) tally(shapeCounts, "with comments");

  const ir = parseAutomations(s.yaml);
  const base = s.doc.automations.map(expectedAutomation);
  // The generator's model is the parser's reading of Original_YAML; otherwise the
  // oracle comparison would test the generator, not the templates.
  expect(stripRanges(ir.automations)).toEqual(base);
  checkRoundTrip(fixInputOf(s, ir), base, into);
}

describe(TAG, () => {
  it("every applicable template's Patched_IR equals the Expected_Edit_IR and the intended edit, with no new error diagnostic", () => {
    fc.assert(
      fc.property(fixScenarioArb(), (s) => roundTripProperty(s, counts)),
      { ...fcConfig, numRuns: 200 },
    );
  });

  it("the same, with the generated lux_off automations involved first", () => {
    fc.assert(
      fc.property(fixScenarioArb().map(involveLuxOff), (s) => roundTripProperty(s, biasedCounts)),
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

describe("Property 1 fixed check: Hollow House findings (seed 42, default budget, no clock)", () => {
  it("every applicable template on every finding round-trips to the intended IR", () => {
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
        `Property 1 Hollow House: ${finding.id} seed ${String(finding.counterexample.seed)}, path ${finding.counterexample.path}`,
      );
      const input: FixInput = {
        finding,
        findings,
        ir,
        yaml,
        monitors,
        layout,
        budget,
        assumptions: { ...DEFAULT_ASSUMPTIONS, ambientLux: { ...DEFAULT_ASSUMPTIONS.ambientLux } },
      };
      checkRoundTrip(input, stripRanges(ir.automations), hollowCounts);
    }
    logCounts("Property 1 Hollow House template outcomes", hollowCounts);
  });
});

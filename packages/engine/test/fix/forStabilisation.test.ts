/**
 * Unit tests for the `for_stabilisation` template (task 4.10). Requirements 5.3, 5.4, 5.5, 16.6.
 *
 * Fixed examples:
 * - each Not_Applicable reason, in the template's order: not a poltergeist (Req 5.3), no
 *   oscillating trigger (Req 5.4, 2.2), every oscillating trigger already has `for:` (Req 5.4);
 * - on a small hand-built lux loop, the motion trigger that fired once is not patched while
 *   both lux triggers (two or more flips each) are (F-07);
 * - the rationale says adding `for:` "often only slows a loop" and that re-verification
 *   uses the window-independent loop check (Req 5.5); "What it assumes" carries the caveat
 *   (Req 8.3); every text passes the banned-word guard (Req 13.7);
 * - Hollow House, seed 42, default budget, no clock: the lux-loop finding patches
 *   `dark-motion-light#1` and `bright-light-off#0` with `for: "00:01:00"`, leaves
 *   `dark-motion-light#0` (motion) alone, and the edited YAML re-parses to the
 *   Expected_Edit_IR (`for: 60000`).
 *
 * Hauntproof output, not an HA result.
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env/assumptions";
import { DEFAULT_BUDGET, explore } from "../../src/explore";
import { FOR_STABILISATION_MS, FOR_STABILISATION_TEXT } from "../../src/fix/constants";
import { comparePatchedIr } from "../../src/fix/patchedIr";
import { FOR_STABILISATION_SETTING, forStabilisation } from "../../src/fix/templates/forStabilisation";
import type { ForStabilisationParams } from "../../src/fix/templates/forStabilisation";
import { flipCountsByCause, oscillationCauseKey } from "../../src/fix/templates/oscillation";
import { createTemplateCtx, isNotApplicable, isTemplateFailure } from "../../src/fix/templates/registry";
import type { TemplateDraft, TemplatePlan } from "../../src/fix/templates/registry";
import {
  FOR_STABILISATION_CAVEAT,
  checkBannedWords,
  forStabilisationNoOscillatingReason,
  forStabilisationNotPoltergeistReason,
} from "../../src/fix/text";
import type { FixInput } from "../../src/fix/types";
import { editYaml } from "../../src/fix/yamlEdit";
import { parseAutomations } from "../../src/parse";
import { collectKnownEntities, parseHouseSpec } from "../../src/spec";
import type { CausalLink, Finding, GhostClass, IR, Layout, Monitor, TraceStep, Trigger } from "../../src/types";
import { envStep, sensorStep, stateStep } from "../explore/helpers/steps";

// ---------------------------------------------------------------------------
// Small hand-built lux loop in a "den"
// ---------------------------------------------------------------------------

const LIGHT = "light.den";
const MOTION = "binary_sensor.den_motion";
const LUX = "sensor.den_lux";

/** `den-on`: #0 motion to on, #1 lux below 50. `den-off`: #0 lux above 300. */
function denYaml(opts: { onLuxFor?: string; offLuxFor?: string } = {}): string {
  const lines = [
    "# Den lights",
    "- id: den-on",
    "  alias: Den dark light on",
    "  mode: single",
    "  triggers:",
    "    - trigger: state",
    `      entity_id: ${MOTION}`,
    '      to: "on"',
    "    - trigger: numeric_state # lux trigger",
    `      entity_id: ${LUX}`,
    "      below: 50",
  ];
  if (opts.onLuxFor !== undefined) lines.push(`      for: "${opts.onLuxFor}"`);
  lines.push(
    "  actions:",
    "    - action: light.turn_on",
    "      target:",
    `        entity_id: ${LIGHT}`,
    "- id: den-off",
    "  alias: Den bright light off",
    "  mode: single",
    "  triggers:",
    "    - trigger: numeric_state",
    `      entity_id: ${LUX}`,
    "      above: 300",
  );
  if (opts.offLuxFor !== undefined) lines.push(`      for: "${opts.offLuxFor}"`);
  lines.push("  actions:", "    - action: light.turn_off", "      target:", `        entity_id: ${LIGHT}`);
  return `${lines.join("\n")}\n`;
}

const DEN_VALUES = ["den-on", "Den dark light on", "den-off", "Den bright light off", LIGHT, MOTION, LUX];

function cause(automationId: string, triggerIndex: number): CausalLink {
  return { automationId, triggerIndex, triggerDescription: "test trigger", conditions: [], runOutcome: "started" };
}

/**
 * Motion starts the loop once (`den-on#0`), then the lux triggers flip the light:
 * `den-off#0` twice and `den-on#1` twice.
 */
function loopTrace(): TraceStep[] {
  const steps: Array<(i: number) => TraceStep> = [
    (i) => envStep(i, 0, { kind: "Motion", area: "den", on: true }),
    (i) => stateStep(i, 0, MOTION, "off", "on"),
    (i) => stateStep(i, 0, LIGHT, "off", "on", cause("den-on", 0)),
    (i) => sensorStep(i, 2000, LUX, 355),
    (i) => stateStep(i, 2000, LUX, "5", "355"),
    (i) => stateStep(i, 2000, LIGHT, "on", "off", cause("den-off", 0)),
    (i) => sensorStep(i, 4000, LUX, 5),
    (i) => stateStep(i, 4000, LUX, "355", "5"),
    (i) => stateStep(i, 4000, LIGHT, "off", "on", cause("den-on", 1)),
    (i) => sensorStep(i, 6000, LUX, 355),
    (i) => stateStep(i, 6000, LUX, "5", "355"),
    (i) => stateStep(i, 6000, LIGHT, "on", "off", cause("den-off", 0)),
    (i) => sensorStep(i, 8000, LUX, 5),
    (i) => stateStep(i, 8000, LUX, "355", "5"),
    (i) => stateStep(i, 8000, LIGHT, "off", "on", cause("den-on", 1)),
  ];
  return steps.map((make, i) => make(i));
}

/** Each trigger causes at most one flip of the light. */
function quietTrace(): TraceStep[] {
  const steps: Array<(i: number) => TraceStep> = [
    (i) => envStep(i, 0, { kind: "Motion", area: "den", on: true }),
    (i) => stateStep(i, 0, MOTION, "off", "on"),
    (i) => stateStep(i, 0, LIGHT, "off", "on", cause("den-on", 0)),
    (i) => sensorStep(i, 2000, LUX, 355),
    (i) => stateStep(i, 2000, LUX, "5", "355"),
    (i) => stateStep(i, 2000, LIGHT, "on", "off", cause("den-off", 0)),
    (i) => sensorStep(i, 4000, LUX, 5),
    (i) => stateStep(i, 4000, LUX, "355", "5"),
    (i) => stateStep(i, 4000, LIGHT, "off", "on", cause("den-on", 1)),
  ];
  return steps.map((make, i) => make(i));
}

function fixInput(args: {
  yaml: string;
  trace: TraceStep[];
  involved?: string[];
  ghostClass?: GhostClass;
  entity?: string;
}): FixInput {
  const ghostClass = args.ghostClass ?? "poltergeist";
  const entity = args.entity ?? LIGHT;
  const violation = { sentence: "test sentence", monitor: "oscillation" as const, stepIndex: 0, time: 0 };
  const finding: Finding = {
    id: `${ghostClass}:spec:0@${entity}`,
    ghostClass,
    title: "test finding",
    violation,
    involvedAutomationIds: args.involved ?? ["den-on", "den-off"],
    counterexample: {
      seed: 42,
      path: "0",
      commands: [],
      trace: args.trace,
      violation,
      assumptions: { ...DEFAULT_ASSUMPTIONS },
    },
  };
  return {
    finding,
    findings: [finding],
    ir: parseAutomations(args.yaml),
    yaml: args.yaml,
    monitors: [],
    layout: { areas: [] },
    budget: { ...DEFAULT_BUDGET },
    assumptions: { ...DEFAULT_ASSUMPTIONS },
  };
}

function plan(input: FixInput): TemplatePlan<ForStabilisationParams> {
  return forStabilisation.propose(createTemplateCtx(input));
}

function draftOf(p: TemplatePlan<ForStabilisationParams>): TemplateDraft<ForStabilisationParams> {
  if (isNotApplicable(p) || isTemplateFailure(p)) throw new Error(`expected a draft, got ${JSON.stringify(p)}`);
  return p;
}

function reasonOf(p: TemplatePlan<ForStabilisationParams>): string {
  if (!isNotApplicable(p)) throw new Error(`expected Not_Applicable, got ${JSON.stringify(p)}`);
  expect(p.templateName).toBe("for_stabilisation");
  return p.reason;
}

/** Applies the draft's YAML edit and checks it against the Expected_Edit_IR (F-14). */
function applyDraft(input: FixInput, draft: TemplateDraft<ForStabilisationParams>): { text: string; ir: IR } {
  const edited = editYaml(input.yaml, (e) => forStabilisation.editYaml(e, draft));
  if (!edited.ok) throw new Error(edited.error.message);
  expect(edited.value).toBeNull();
  const patchedIr = parseAutomations(edited.text);
  const expectedIr = forStabilisation.editIr(input.ir, draft);
  expect(comparePatchedIr(input.ir, expectedIr, patchedIr, "for_stabilisation", draft.target.automationId)).toBeNull();
  return { text: edited.text, ir: patchedIr };
}

function triggerOf(ir: IR, automationId: string, index: number): Trigger {
  const t = ir.automations.find((a) => a.id === automationId)?.triggers[index];
  if (t === undefined) throw new Error(`trigger ${automationId}#${String(index)} missing`);
  return t;
}

function forOf(t: Trigger): number | undefined {
  return t.kind === "state" || t.kind === "numeric_state" ? t.for : undefined;
}

function expectClean(texts: readonly string[], values: readonly string[]): void {
  for (const t of texts) expect(checkBannedWords(t, values), t).toBeNull();
}

// ---------------------------------------------------------------------------
// Not_Applicable reasons (Req 5.3, 5.4, 2.2, 16.6)
// ---------------------------------------------------------------------------

describe("for_stabilisation Not_Applicable reasons (Req 5.3, 5.4, 16.6)", () => {
  it("a non-poltergeist finding: the template targets flapping devices", () => {
    for (const ghostClass of ["phantom", "runaway", "unmet_response"] as GhostClass[]) {
      const reason = reasonOf(plan(fixInput({ yaml: denYaml(), trace: loopTrace(), ghostClass })));
      expect(reason).toBe(forStabilisationNotPoltergeistReason(ghostClass));
      expect(reason).toContain("for_stabilisation targets flapping devices");
      expect(reason).toContain(`this finding is a ${ghostClass}`);
      expectClean([reason], DEN_VALUES);
    }
  });

  it("the poltergeist check comes before the oscillating-trigger check", () => {
    // Both triggers already have for:, yet the non-poltergeist reason wins.
    const yaml = denYaml({ onLuxFor: "00:00:30", offLuxFor: "00:00:30" });
    const reason = reasonOf(plan(fixInput({ yaml, trace: loopTrace(), ghostClass: "phantom" })));
    expect(reason).toBe(forStabilisationNotPoltergeistReason("phantom"));
  });

  it("no oscillating trigger: every trigger caused fewer than two flips", () => {
    const reason = reasonOf(plan(fixInput({ yaml: denYaml(), trace: quietTrace() })));
    expect(reason).toBe(forStabilisationNoOscillatingReason(LIGHT));
    expect(reason).toContain("for_stabilisation needs an oscillating trigger");
    expect(reason).toContain(`two or more automation flips of ${LIGHT}`);
    expect(reason).toContain("no involved trigger did");
    expectClean([reason], DEN_VALUES);
  });

  it("no oscillating trigger: the flipping automations are not involved (Req 2.4)", () => {
    const yaml = `${denYaml()}- id: other\n  alias: Other\n  triggers:\n    - trigger: state\n      entity_id: ${MOTION}\n  actions:\n    - action: light.toggle\n      target:\n        entity_id: ${LIGHT}\n`;
    const reason = reasonOf(plan(fixInput({ yaml, trace: loopTrace(), involved: ["other"] })));
    expect(reason).toBe(forStabilisationNoOscillatingReason(LIGHT));
  });

  it("no oscillating trigger: flips of another entity do not count", () => {
    const reason = reasonOf(plan(fixInput({ yaml: denYaml(), trace: loopTrace(), entity: "light.attic" })));
    expect(reason).toBe(forStabilisationNoOscillatingReason("light.attic"));
  });

  it("every oscillating trigger already has for:", () => {
    const yaml = denYaml({ onLuxFor: "00:00:30", offLuxFor: "00:02:00" });
    const reason = reasonOf(plan(fixInput({ yaml, trace: loopTrace() })));
    expect(reason).toContain(`Every oscillating trigger of ${LIGHT} already has a for: key`);
    expect(reason).toContain(`numeric_state trigger on ${LUX} with below: 50 in den-on ("Den dark light on")`);
    expect(reason).toContain(`numeric_state trigger on ${LUX} with above: 300 in den-off ("Den bright light off")`);
    expect(reason).toContain("for_stabilisation has nothing to add.");
    expectClean([reason], DEN_VALUES);
  });

  // Zero-durations bugfix, design Property 4 (Requirement 3.9): a trigger with `for: 0`
  // still counts as already having a for: key, so it is not patched. This is the documented
  // limitation in limitations.md and the README.
  it('a for: "00:00:00" trigger counts as already having a for: key', () => {
    const yaml = denYaml({ onLuxFor: "00:00:00", offLuxFor: "00:00:00" });
    const input = fixInput({ yaml, trace: loopTrace() });
    expect(forOf(triggerOf(input.ir, "den-on", 1))).toBe(0);
    expect(forOf(triggerOf(input.ir, "den-off", 0))).toBe(0);
    const reason = reasonOf(plan(input));
    expect(reason).toContain(`Every oscillating trigger of ${LIGHT} already has a for: key`);
    expect(reason).toContain("for_stabilisation has nothing to add.");
  });
});

// ---------------------------------------------------------------------------
// Trigger selection, edit and text on the hand-built loop
// ---------------------------------------------------------------------------

describe("for_stabilisation on a hand-built lux loop (Req 5.1, 5.2, 5.5, F-07)", () => {
  const input = fixInput({ yaml: denYaml(), trace: loopTrace() });
  const draft = draftOf(plan(input));

  it("the motion trigger that fired once is not patched; both lux triggers are", () => {
    const counts = flipCountsByCause(input.finding.counterexample.trace, LIGHT);
    expect(counts).toEqual({
      [oscillationCauseKey("den-on", 0)]: 1,
      [oscillationCauseKey("den-off", 0)]: 2,
      [oscillationCauseKey("den-on", 1)]: 2,
    });
    expect(forStabilisation.name).toBe("for_stabilisation");
    expect(forStabilisation.frozenId).toBe("for_stabilisation");
    expect(draft.target).toEqual({ automationId: "den-on", triggerIndexes: [1] });
    expect(draft.edits).toEqual([
      { automationId: "den-on", triggerIndexes: [1] },
      { automationId: "den-off", triggerIndexes: [0] },
    ]);
    expect(draft.params).toEqual({
      entityId: LIGHT,
      patched: [
        { automationId: "den-on", triggerIndex: 1, flips: 2 },
        { automationId: "den-off", triggerIndex: 0, flips: 2 },
      ],
      unchanged: [],
      forMs: FOR_STABILISATION_MS,
      forText: FOR_STABILISATION_TEXT,
    });
  });

  it("the edit adds for: \"00:01:00\" to the lux triggers only and keeps comments", () => {
    const { text, ir } = applyDraft(input, draft);
    expect(forOf(triggerOf(ir, "den-on", 0))).toBeUndefined();
    expect(forOf(triggerOf(ir, "den-on", 1))).toBe(60_000);
    expect(forOf(triggerOf(ir, "den-off", 0))).toBe(60_000);
    expect(text).toContain("# Den lights");
    expect(text).toContain("# lux trigger");
    expect(text).toBe(denYaml({ onLuxFor: "00:01:00", offLuxFor: "00:01:00" }));
  });

  it("the rationale says for: often only slows a loop and names the loop check (Req 5.5)", () => {
    expect(draft.rationale).toContain(`Adding for: ${FOR_STABILISATION_CAVEAT}`);
    expect(FOR_STABILISATION_CAVEAT).toBe("often only slows a loop");
    expect(draft.rationale).toContain(
      "Re-verification checks the patch with the window-independent loop check, which reports a loop however slowly it runs.",
    );
    expect(draft.rationale).toContain(`Adding ${FOR_STABILISATION_SETTING}`);
    expect(FOR_STABILISATION_SETTING).toBe('for: "00:01:00"');
    expect(draft.rationale).toContain('den-on ("Den dark light on")');
    expect(draft.rationale).toContain('den-off ("Den bright light off")');
    expect(draft.rationale).toContain(LIGHT);
    expect(draft.rationale).not.toContain(MOTION);
    expectClean([draft.rationale], DEN_VALUES);
  });

  it("What it assumes carries the caveat and the chosen hold period (Req 8.2, 8.3)", () => {
    expect(draft.assumes[0]).toContain(`Adding for: ${FOR_STABILISATION_CAVEAT}`);
    const all = draft.assumes.join("\n");
    expect(all).toContain(`The hold period ${FOR_STABILISATION_SETTING}`);
    expect(all).toContain("is a chosen number, not a measurement.");
    expect(all).toContain(`two or more automation flips of ${LIGHT}`);
    expectClean(draft.assumes, DEN_VALUES);
  });

  it("an oscillating trigger that already has for: is left unchanged and listed in assumes", () => {
    const mixed = fixInput({ yaml: denYaml({ offLuxFor: "00:02:00" }), trace: loopTrace() });
    const d = draftOf(plan(mixed));
    expect(d.edits).toEqual([{ automationId: "den-on", triggerIndexes: [1] }]);
    expect(d.params.unchanged).toEqual([{ automationId: "den-off", triggerIndex: 0, flips: 2, forMs: 120_000 }]);
    expect(d.assumes.join("\n")).toContain(`in den-off ("Den bright light off") (2 flips) already has for:`);
    const { ir } = applyDraft(mixed, d);
    expect(forOf(triggerOf(ir, "den-off", 0))).toBe(120_000);
    expect(forOf(triggerOf(ir, "den-on", 1))).toBe(60_000);
  });

  it("a second application on the patched YAML returns the all-have-for reason (Req 2.5)", () => {
    const { text } = applyDraft(input, draft);
    const reason = reasonOf(plan(fixInput({ yaml: text, trace: loopTrace() })));
    expect(reason).toContain("already has a for: key");
    expect(reason).toContain("for_stabilisation has nothing to add.");
  });
});

// ---------------------------------------------------------------------------
// Hollow House lux loop (seed 42, default budget, no clock)
// ---------------------------------------------------------------------------

const sample = (name: string): string =>
  fs
    .readFileSync(fileURLToPath(new URL(`../../../../fixtures/samples/hollow-house/${name}`, import.meta.url)), "utf8")
    .replace(/\r\n/g, "\n");

describe("for_stabilisation on the Hollow House lux loop (seed 42, default budget, no clock)", () => {
  const yaml = sample("automations.yaml");
  const layout = JSON.parse(sample("layout.json")) as Layout;
  const ir = parseAutomations(yaml);
  const spec = parseHouseSpec(sample("house.ears"), collectKnownEntities(ir, layout));
  const monitors: Monitor[] = spec.monitors;
  const out = explore({ ir, monitors, layout, options: { budget: { ...DEFAULT_BUDGET, seed: 42 } } });
  if (!out.ok) throw new Error(`explore failed: ${JSON.stringify(out.error)}`);
  const findings = out.result.findings;
  const luxLoop = findings.find((f) => f.ghostClass === "poltergeist" && f.id.endsWith("@light.living_room"));
  if (luxLoop === undefined) throw new Error("no poltergeist on light.living_room (seed 42)");
  console.info(
    `for_stabilisation Hollow House: seed ${String(luxLoop.counterexample.seed)}, path ${luxLoop.counterexample.path}, ` +
      `flips by cause ${JSON.stringify(flipCountsByCause(luxLoop.counterexample.trace, "light.living_room"))}`,
  );

  const input: FixInput = {
    finding: luxLoop,
    findings,
    ir,
    yaml,
    monitors,
    layout,
    budget: { ...DEFAULT_BUDGET, seed: 42 },
    assumptions: { ...DEFAULT_ASSUMPTIONS },
  };
  const draft = draftOf(plan(input));

  it("patches dark-motion-light#1 and bright-light-off#0, not the motion trigger dark-motion-light#0", () => {
    const patchedKeys = draft.params.patched.map((p) => oscillationCauseKey(p.automationId, p.triggerIndex));
    expect(patchedKeys.slice().sort()).toEqual(["bright-light-off#0", "dark-motion-light#1"]);
    expect(patchedKeys).not.toContain("dark-motion-light#0");
    expect(draft.params.unchanged).toEqual([]);
    for (const p of draft.params.patched) expect(p.flips).toBeGreaterThanOrEqual(2);
  });

  it("the edited YAML adds for: \"00:01:00\" to the two lux triggers and re-parses to editIr (for: 60000)", () => {
    const { text, ir: patchedIr } = applyDraft(input, draft);
    expect(text).toBe(
      yaml
        .replace("      below: 50\n  conditions:", '      below: 50\n      for: "00:01:00"\n  conditions:')
        .replace("      above: 300\n  actions:", '      above: 300\n      for: "00:01:00"\n  actions:'),
    );
    expect(forOf(triggerOf(patchedIr, "dark-motion-light", 0))).toBeUndefined();
    expect(forOf(triggerOf(patchedIr, "dark-motion-light", 1))).toBe(60_000);
    expect(forOf(triggerOf(patchedIr, "bright-light-off", 0))).toBe(60_000);
  });

  it("the rationale and assumes pass the banned-word guard", () => {
    const values = [
      "dark-motion-light",
      "Living room dark and motion light on",
      "bright-light-off",
      "Living room too bright light off",
      "light.living_room",
      "sensor.living_room_lux",
    ];
    expect(draft.rationale).toContain(FOR_STABILISATION_CAVEAT);
    expect(draft.rationale).toContain("window-independent loop check");
    expectClean([draft.rationale, ...draft.assumes], values);
  });
});

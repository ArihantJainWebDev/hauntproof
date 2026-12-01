/**
 * Unit tests for the `hysteresis` template (task 4.6). Requirements 4.3, 4.5, 4.6, 4.7, 15.7, 16.6.
 *
 * Fixed examples:
 * - the Hollow House living room computes 600 + 350 + 50 = 1000 for `bright-light-off`
 *   (Req 15.7); the YAML patch is the single `above` line, re-parses to the Expected_Edit_IR,
 *   and a second application returns Not_Applicable (Req 2.5);
 * - each Not_Applicable reason: threshold already high enough (Req 4.5), empty range
 *   (Req 4.6), no matching trigger (Req 2.2);
 * - a layout light without `contributionLux` uses `Assumptions.defaultLightContributionLux`
 *   (Req 4.3);
 * - "What it assumes" lists the margin, the highest ambient level and its name (every tied
 *   level), each light's contribution and the exact caveat (Req 4.7, 8.3);
 * - every rendered text passes the banned-word guard (Req 13.7);
 * - two raisable lux-off triggers are both raised and a second application is Not_Applicable;
 *   an already-high trigger is left unchanged while a raisable one is raised (Req 4.2, 4.5, 2.5).
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env/assumptions";
import { DEFAULT_BUDGET } from "../../src/explore/defaults";
import { HYSTERESIS_MARGIN_LUX } from "../../src/fix/constants";
import { computeDiff } from "../../src/fix/diff";
import { comparePatchedIr } from "../../src/fix/patchedIr";
import { hysteresis, hysteresisValue } from "../../src/fix/templates/hysteresis";
import type { HysteresisParams } from "../../src/fix/templates/hysteresis";
import { createTemplateCtx, isNotApplicable, isTemplateFailure } from "../../src/fix/templates/registry";
import type { TemplateDraft, TemplatePlan } from "../../src/fix/templates/registry";
import {
  HYSTERESIS_CAVEAT,
  checkBannedWords,
  hysteresisAlreadyHighReason,
  hysteresisEmptyRangeReason,
  hysteresisNoMatchReason,
} from "../../src/fix/text";
import type { FixInput } from "../../src/fix/types";
import { editYaml } from "../../src/fix/yamlEdit";
import { parseAutomations } from "../../src/parse";
import type { Area, Assumptions, Finding, IR, Layout } from "../../src/types";
import { readHunks } from "./applyUnifiedDiff";

const sample = (name: string): string =>
  fs
    .readFileSync(fileURLToPath(new URL(`../../../../fixtures/samples/hollow-house/${name}`, import.meta.url)), "utf8")
    .replace(/\r\n/g, "\n");

const HOLLOW_YAML = sample("automations.yaml");
const HOLLOW_LAYOUT = JSON.parse(sample("layout.json")) as Layout;
const LUX_LOOP_INVOLVED = ["dark-motion-light", "bright-light-off"];

function fixInput(
  yaml: string,
  involved: string[],
  layout: Layout,
  assumptions: Assumptions = { ...DEFAULT_ASSUMPTIONS },
): FixInput {
  const violation = { sentence: "test sentence", monitor: "oscillation" as const, stepIndex: 0, time: 0 };
  const finding: Finding = {
    id: "poltergeist:spec:0@light.living_room",
    ghostClass: "poltergeist",
    title: "test finding",
    violation,
    involvedAutomationIds: involved,
    counterexample: { seed: 42, path: "0", commands: [], trace: [], violation, assumptions: { ...assumptions } },
  };
  return {
    finding,
    findings: [finding],
    ir: parseAutomations(yaml),
    yaml,
    monitors: [],
    layout,
    budget: { ...DEFAULT_BUDGET },
    assumptions,
  };
}

function plan(input: FixInput): TemplatePlan<HysteresisParams> {
  return hysteresis.propose(createTemplateCtx(input));
}

function draftOf(p: TemplatePlan<HysteresisParams>): TemplateDraft<HysteresisParams> {
  if (isNotApplicable(p) || isTemplateFailure(p)) throw new Error(`expected a draft, got ${JSON.stringify(p)}`);
  return p;
}

function reasonOf(p: TemplatePlan<HysteresisParams>): string {
  if (!isNotApplicable(p)) throw new Error(`expected Not_Applicable, got ${JSON.stringify(p)}`);
  expect(p.templateName).toBe("hysteresis");
  return p.reason;
}

/** Applies the draft's YAML edit and checks the result against the Expected_Edit_IR (F-14). */
function applyDraft(input: FixInput, draft: TemplateDraft<HysteresisParams>): { text: string; ir: IR } {
  const edited = editYaml(input.yaml, (e) => hysteresis.editYaml(e, draft));
  if (!edited.ok) throw new Error(edited.error.message);
  expect(edited.value).toBeNull();
  const patchedIr = parseAutomations(edited.text);
  const expectedIr = hysteresis.editIr(input.ir, draft);
  expect(comparePatchedIr(input.ir, expectedIr, patchedIr, "hysteresis", draft.target.automationId)).toBeNull();
  return { text: edited.text, ir: patchedIr };
}

function expectClean(texts: readonly string[], values: readonly string[]): void {
  for (const t of texts) expect(checkBannedWords(t, values), t).toBeNull();
}

/** One automation: numeric_state lux trigger with the given thresholds, turning `offLight` off. */
function luxAutomation(args: { id?: string; sensor?: string; above?: number; below?: number; offLight?: string }): string {
  const lines = [
    `- id: ${args.id ?? "lux-off"}`,
    "  alias: Lux off",
    "  mode: single",
    "  triggers:",
    "    - trigger: numeric_state",
    `      entity_id: ${args.sensor ?? "sensor.den_lux"}`,
  ];
  if (args.above !== undefined) lines.push(`      above: ${String(args.above)}`);
  if (args.below !== undefined) lines.push(`      below: ${String(args.below)}`);
  lines.push("  actions:", "    - action: light.turn_off", "      target:", `        entity_id: ${args.offLight ?? "light.den"}`);
  return lines.join("\n");
}

const doc = (...automations: string[]): string => `${automations.join("\n")}\n`;

function denArea(lights: Area["lights"]): Area {
  return { id: "den", name: "Den", lights, luxSensors: ["sensor.den_lux"], motionSensors: [], doors: [] };
}

const DEN_LAYOUT: Layout = { areas: [denArea([{ entityId: "light.den", contributionLux: 350 }])] };
const DEN_VALUES = ["lux-off", "Lux off", "sensor.den_lux", "light.den", "Den"];

describe("hysteresis on the Hollow House living room (Req 15.7, 4.2, 4.7)", () => {
  const input = fixInput(HOLLOW_YAML, LUX_LOOP_INVOLVED, HOLLOW_LAYOUT);
  const draft = draftOf(plan(input));
  const values = ["bright-light-off", "Living room too bright light off", "sensor.living_room_lux", "light.living_room", "Living room"];

  it("computes 600 + 350 + HYSTERESIS_MARGIN_LUX = 1000 for sensor.living_room_lux", () => {
    expect(HYSTERESIS_MARGIN_LUX).toBe(50);
    expect(hysteresis.name).toBe("hysteresis");
    expect(hysteresis.frozenId).toBe("hysteresis");
    expect(draft.target).toEqual({ automationId: "bright-light-off", triggerIndexes: [0] });
    expect(draft.edits).toEqual([draft.target]);
    expect(draft.params).toEqual({
      raised: [
        {
          automationId: "bright-light-off",
          triggerIndex: 0,
          sensor: "sensor.living_room_lux",
          areaId: "living_room",
          areaName: "Living room",
          offLights: ["light.living_room"],
          oldAbove: 300,
          newAbove: 600 + 350 + HYSTERESIS_MARGIN_LUX,
          threshold: {
            value: 1000,
            highestAmbientLux: 600,
            highestLevels: ["day"],
            areaLightSum: 350,
            contributions: [{ entityId: "light.living_room", lux: 350, fromDefault: false }],
          },
        },
      ],
      unchanged: [],
    });
  });

  it("the YAML patch is the single above line, and the diff shows only that change", () => {
    const { text, ir } = applyDraft(input, draft);
    expect(text).toBe(HOLLOW_YAML.replace("      above: 300\n", "      above: 1000\n"));
    const trigger = ir.automations.find((a) => a.id === "bright-light-off")?.triggers[0];
    expect(trigger).toMatchObject({ kind: "numeric_state", entityIds: ["sensor.living_room_lux"], above: 1000 });

    const hunks = readHunks(computeDiff(HOLLOW_YAML, text));
    expect(hunks).toHaveLength(1);
    const changed = hunks[0]?.rows.filter((r) => r.kind !== " ");
    expect(changed).toEqual([
      { kind: "-", text: "      above: 300" },
      { kind: "+", text: "      above: 1000" },
    ]);
  });

  it("rationale names the automation, alias, key and both values", () => {
    expect(draft.rationale).toContain('bright-light-off ("Living room too bright light off")');
    expect(draft.rationale).toContain("sensor.living_room_lux");
    expect(draft.rationale).toContain("Changing above from 300 to 1000");
    expectClean([draft.rationale], values);
  });

  it("assumes lists the margin, the highest ambient level and name, each contribution and the caveat", () => {
    const all = draft.assumes.join("\n");
    expect(draft.assumes[0]).toBe(
      `The new above: 1000 (600 lx ambient at day + 350 lx from the lights of Living room + 50 lx margin) ${HYSTERESIS_CAVEAT}.`,
    );
    expect(HYSTERESIS_CAVEAT).toBe("depends on the modelled contribution; real sensors and other lights may differ");
    expect(all).toContain("The margin of 50 lx is a chosen number, not a measurement.");
    expect(all).toContain("The highest ambient level is day at 600 lx");
    expect(all).toContain("light.living_room in Living room adds 350 lx (from layout.json).");
    expectClean(draft.assumes, values);
  });

  it("a second application on the patched YAML returns the already-high Not_Applicable (Req 2.5)", () => {
    const { text } = applyDraft(input, draft);
    const reason = reasonOf(plan(fixInput(text, LUX_LOOP_INVOLVED, HOLLOW_LAYOUT)));
    expect(reason).toContain("already has above: 1000 on sensor.living_room_lux");
    expect(reason).toContain("computed threshold 1000");
    expectClean([reason], values);
  });
});

describe("hysteresis Not_Applicable reasons (Req 4.5, 4.6, 2.2, 16.6)", () => {
  it("threshold already high enough: the reason states both thresholds", () => {
    const input = fixInput(doc(luxAutomation({ above: 1200 })), ["lux-off"], DEN_LAYOUT);
    const reason = reasonOf(plan(input));
    expect(reason).toContain("lux-off (\"Lux off\") already has above: 1200 on sensor.den_lux");
    expect(reason).toContain("at or above the computed threshold 1000");
    expect(reason).toContain("600 lx ambient at day + 350 lx from the lights of Den + 50 lx margin");
    expectClean([reason], DEN_VALUES);
  });

  it("an above exactly equal to the computed value is already high enough", () => {
    const reason = reasonOf(plan(fixInput(doc(luxAutomation({ above: 1000 })), ["lux-off"], DEN_LAYOUT)));
    expect(reason).toContain("already has above: 1000");
    expect(reason).toContain("computed threshold 1000");
  });

  it("empty range: a below at or under the computed value makes the range empty", () => {
    for (const below of [900, 1000]) {
      const input = fixInput(doc(luxAutomation({ above: 300, below })), ["lux-off"], DEN_LAYOUT);
      const reason = reasonOf(plan(input));
      expect(reason).toContain(`also has below: ${String(below)} on sensor.den_lux`);
      expect(reason).toContain("Raising above to 1000 would make the range empty");
      expect(reason).toContain(`above 1000 and below ${String(below)}`);
      expectClean([reason], DEN_VALUES);
    }
  });

  it("a below above the computed value leaves the template applicable", () => {
    const input = fixInput(doc(luxAutomation({ above: 300, below: 1001 })), ["lux-off"], DEN_LAYOUT);
    const draft = draftOf(plan(input));
    expect(draft.params.raised[0]?.newAbove).toBe(1000);
    expect(draft.params.raised[0]?.below).toBe(1001);
    applyDraft(input, draft);
  });

  it("no matching trigger: the reason names the rule", () => {
    const cases: Array<{ label: string; yaml: string; involved: string[] }> = [
      { label: "sensor not in any area", yaml: doc(luxAutomation({ above: 300, sensor: "sensor.attic_lux" })), involved: ["lux-off"] },
      { label: "turns off a light of another area", yaml: doc(luxAutomation({ above: 300, offLight: "light.attic" })), involved: ["lux-off"] },
      { label: "trigger has below only", yaml: doc(luxAutomation({ below: 50 })), involved: ["lux-off"] },
      { label: "matching automation is not involved", yaml: doc(luxAutomation({ above: 300 }), luxAutomation({ id: "other", below: 50 })), involved: ["other"] },
    ];
    for (const c of cases) {
      const reason = reasonOf(plan(fixInput(c.yaml, c.involved, DEN_LAYOUT)));
      expect(reason, c.label).toBe(hysteresisNoMatchReason());
    }
    const reason = hysteresisNoMatchReason();
    expect(reason).toContain("hysteresis needs an involved automation with a numeric_state trigger that has an above value");
    expect(reason).toContain("a light.turn_off action on a light in the same area");
    expect(reason).toContain("no involved automation matches");
    expectClean([reason], []);
  });

  it("the reason helpers match what the template returns", () => {
    const high = fixInput(doc(luxAutomation({ above: 1200 })), ["lux-off"], DEN_LAYOUT);
    const value = { ...hysteresisValue(DEN_LAYOUT.areas[0]!, high.assumptions), margin: HYSTERESIS_MARGIN_LUX };
    const target = { automation: 'lux-off ("Lux off")', sensor: "sensor.den_lux", areaName: "Den", offLights: ["light.den"], oldAbove: 1200 };
    expect(reasonOf(plan(high))).toBe(hysteresisAlreadyHighReason({ target, value }));

    const empty = fixInput(doc(luxAutomation({ above: 300, below: 900 })), ["lux-off"], DEN_LAYOUT);
    expect(reasonOf(plan(empty))).toBe(
      hysteresisEmptyRangeReason({ target: { ...target, oldAbove: 300, below: 900 }, value }),
    );
  });
});

describe("hysteresis light contributions (Req 4.3, 4.7)", () => {
  it("a light without contributionLux uses Assumptions.defaultLightContributionLux", () => {
    // layout.json may omit contributionLux; the frozen Area type does not allow that, so cast.
    const lights = [{ entityId: "light.den" }, { entityId: "light.den_lamp", contributionLux: 120 }] as unknown as Area["lights"];
    const layout: Layout = { areas: [denArea(lights)] };
    const assumptions: Assumptions = { ...DEFAULT_ASSUMPTIONS, defaultLightContributionLux: 200 };
    const input = fixInput(doc(luxAutomation({ above: 300 })), ["lux-off"], layout, assumptions);
    const draft = draftOf(plan(input));

    expect(draft.params.raised[0]?.threshold.contributions).toEqual([
      { entityId: "light.den", lux: 200, fromDefault: true },
      { entityId: "light.den_lamp", lux: 120, fromDefault: false },
    ]);
    expect(draft.params.raised[0]?.threshold.areaLightSum).toBe(320);
    expect(draft.params.raised[0]?.newAbove).toBe(600 + 320 + HYSTERESIS_MARGIN_LUX);

    const all = draft.assumes.join("\n");
    expect(all).toContain("light.den in Den adds 200 lx (the default contribution, because layout.json gives none).");
    expect(all).toContain("light.den_lamp in Den adds 120 lx (from layout.json).");
    expect(all).toContain(HYSTERESIS_CAVEAT);
    expectClean([draft.rationale, ...draft.assumes], [...DEN_VALUES, "light.den_lamp"]);
    applyDraft(input, draft);
  });

  it("tied highest ambient levels are all named", () => {
    const assumptions: Assumptions = { ...DEFAULT_ASSUMPTIONS, ambientLux: { dark: 5, dusk: 600, day: 600 } };
    const input = fixInput(doc(luxAutomation({ above: 300 })), ["lux-off"], DEN_LAYOUT, assumptions);
    const draft = draftOf(plan(input));
    expect(draft.params.raised[0]?.threshold.highestLevels).toEqual(["dusk", "day"]);
    expect(draft.params.raised[0]?.newAbove).toBe(1000);
    expect(draft.assumes.join("\n")).toContain("The highest ambient levels are dusk and day at 600 lx");
    expect(draft.rationale).toContain("600 lx ambient at dusk and day");
    expectClean([draft.rationale, ...draft.assumes], DEN_VALUES);
  });

  it("the highest ambient level is read from the input Assumptions (Req 4.4)", () => {
    const assumptions: Assumptions = { ...DEFAULT_ASSUMPTIONS, ambientLux: { dark: 5, dusk: 900, day: 700 } };
    const draft = draftOf(plan(fixInput(doc(luxAutomation({ above: 300 })), ["lux-off"], DEN_LAYOUT, assumptions)));
    expect(draft.params.raised[0]?.threshold.highestLevels).toEqual(["dusk"]);
    expect(draft.params.raised[0]?.newAbove).toBe(900 + 350 + HYSTERESIS_MARGIN_LUX);
    expect(draft.assumes.join("\n")).toContain("The highest ambient level is dusk at 900 lx");
  });
});

describe("hysteresis raises every raisable matching trigger in one proposal (Req 4.2, 2.3, 2.5)", () => {
  const values = [...DEN_VALUES, "lux-off-0", "lux-off-1"];

  it("two raisable lux-off triggers are both raised, in involvedAutomationIds order, and a second application is Not_Applicable", () => {
    const yaml = doc(luxAutomation({ id: "lux-off-0", above: 740 }), luxAutomation({ id: "lux-off-1", above: 300 }));
    const input = fixInput(yaml, ["lux-off-1", "lux-off-0"], DEN_LAYOUT);
    const draft = draftOf(plan(input));
    expect(draft.edits).toEqual([
      { automationId: "lux-off-1", triggerIndexes: [0] },
      { automationId: "lux-off-0", triggerIndexes: [0] },
    ]);
    expect(draft.target).toEqual(draft.edits[0]);
    expect(draft.params.raised.map((r) => [r.automationId, r.oldAbove, r.newAbove])).toEqual([
      ["lux-off-1", 300, 1000],
      ["lux-off-0", 740, 1000],
    ]);
    expect(draft.params.unchanged).toEqual([]);

    // Both changes are named; the caveat and the contribution appear.
    expect(draft.rationale).toContain('trigger 1 of lux-off-1 ("Lux off") on sensor.den_lux from 300 to 1000');
    expect(draft.rationale).toContain('trigger 1 of lux-off-0 ("Lux off") on sensor.den_lux from 740 to 1000');
    expect(draft.rationale).toContain("Changing above from 300 to 1000");
    expect(draft.rationale).toContain("Changing above from 740 to 1000");
    const all = draft.assumes.join("\n");
    expect(all).toContain(`The new above: 1000 for trigger 1 of lux-off-1 ("Lux off")`);
    expect(all).toContain(`The new above: 1000 for trigger 1 of lux-off-0 ("Lux off")`);
    expect(all).toContain(HYSTERESIS_CAVEAT);
    expect(draft.assumes.filter((s) => s.startsWith("light.den in Den adds 350 lx"))).toHaveLength(1);
    expectClean([draft.rationale, ...draft.assumes], values);

    const { text, ir } = applyDraft(input, draft);
    for (const id of ["lux-off-0", "lux-off-1"]) {
      expect(ir.automations.find((a) => a.id === id)?.triggers[0]).toMatchObject({ kind: "numeric_state", above: 1000 });
    }
    const reason = reasonOf(plan({ ...input, yaml: text, ir }));
    expect(reason).toContain('lux-off-1 ("Lux off") already has above: 1000 on sensor.den_lux');
  });

  it("one already-high and one raisable trigger: only the raisable one is patched, the other is listed as unchanged", () => {
    const yaml = doc(luxAutomation({ id: "lux-off-0", above: 1200 }), luxAutomation({ id: "lux-off-1", above: 300 }));
    const input = fixInput(yaml, ["lux-off-0", "lux-off-1"], DEN_LAYOUT);
    const draft = draftOf(plan(input));
    expect(draft.edits).toEqual([{ automationId: "lux-off-1", triggerIndexes: [0] }]);
    expect(draft.target).toEqual({ automationId: "lux-off-1", triggerIndexes: [0] });
    expect(draft.params.raised.map((r) => r.automationId)).toEqual(["lux-off-1"]);
    expect(draft.params.unchanged.map((u) => [u.automationId, u.reason])).toEqual([["lux-off-0", "already_high"]]);
    expect(draft.assumes.join("\n")).toContain(
      'trigger 1 of lux-off-0 ("Lux off") keeps above: 1200 on sensor.den_lux: it is already at or above its computed threshold 1000',
    );
    expectClean([draft.rationale, ...draft.assumes], values);

    const { text, ir } = applyDraft(input, draft);
    expect(ir.automations.find((a) => a.id === "lux-off-0")?.triggers[0]).toMatchObject({ above: 1200 });
    expect(ir.automations.find((a) => a.id === "lux-off-1")?.triggers[0]).toMatchObject({ above: 1000 });
    expect(text).toBe(yaml.replace("      above: 300\n", "      above: 1000\n"));
  });
});

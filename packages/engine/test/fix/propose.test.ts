/**
 * Unit tests for the proposal step `proposeFixes` (task 5.9).
 * Requirements 1.3, 1.4, 1.6, 2.1, 2.2, 6.5, 6.6, 16.6; F-12.
 *
 * Fixed examples:
 * - every validation error returns before any template runs (spy templates record calls);
 * - a valid input runs every template once, in list order, one entry each;
 * - `patch_mismatch` through a faulty template whose `editIr` disagrees with its YAML edit;
 * - `internal` from a template whose YAML edit throws (caught by the `yamlEdit` guard), and a
 *   template failure ending the step before later templates run;
 * - a template whose rule matches nothing returns a Not_Applicable reason naming the rule;
 * - Hollow House, seed 42, default budget, no clock: on the lux-loop and hallway-phantom
 *   findings, each applicable patch changes only the intended lines (F-12).
 *
 * Template order is kept in `CORE_ORDER` and the per-finding expectation tables below,
 * including the optional fourth entry `motion_clear_off` (task 12.2).
 *
 * Hauntproof output, not an HA result.
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { DEFAULT_ASSUMPTIONS } from "../../src/env/assumptions";
import { DEFAULT_BUDGET, explore } from "../../src/explore";
import { FOR_STABILISATION_TEXT, HYSTERESIS_MARGIN_LUX } from "../../src/fix/constants";
import { proposeFixes } from "../../src/fix/propose";
import { TEMPLATE_ORDER, notApplicable } from "../../src/fix/templates/registry";
import type { Template } from "../../src/fix/templates/registry";
import { restartMode } from "../../src/fix/templates/restartMode";
import {
  forStabilisationNotPoltergeistReason,
  hysteresisNoMatchReason,
  motionClearNoMatchReason,
  restartModeNoMatchReason,
} from "../../src/fix/text";
import { FIX_INTERNAL_ERROR_PREFIX } from "../../src/fix/types";
import type { FixInput, FixProposal, ProposalEntry, ProposeResult, TemplateName } from "../../src/fix/types";
import { parseAutomations } from "../../src/parse";
import { collectKnownEntities, parseHouseSpec } from "../../src/spec";
import type { Finding, IR, Layout, Monitor } from "../../src/types";
import { readHunks } from "./applyUnifiedDiff";

/** The real restart_mode template, widened to the list type `proposeFixes` takes. */
const restartModeTemplate = restartMode as Template;

/** Proposal order of the built templates (Requirement 2.1), including the optional motion_clear_off (task 12.2). */
const CORE_ORDER: readonly TemplateName[] = ["restart_mode", "hysteresis", "for_stabilisation", "motion_clear_off"];

const sample = (name: string): string =>
  fs
    .readFileSync(fileURLToPath(new URL(`../../../../fixtures/samples/hollow-house/${name}`, import.meta.url)), "utf8")
    .replace(/\r\n/g, "\n");

const HOLLOW_YAML = sample("automations.yaml");
const HOLLOW_LAYOUT = JSON.parse(sample("layout.json")) as Layout;
const HOLLOW_LINES = HOLLOW_YAML.split("\n");

function syntheticFinding(id: string, involvedAutomationIds: string[]): Finding {
  const ghostClass = id.slice(0, id.indexOf(":")) as Finding["ghostClass"];
  const violation = { sentence: "test sentence", monitor: "oscillation" as const, stepIndex: 0, time: 0 };
  return {
    id,
    ghostClass,
    title: `finding ${id}`,
    violation,
    involvedAutomationIds,
    counterexample: { seed: 42, path: "0", commands: [], trace: [], violation, assumptions: { ...DEFAULT_ASSUMPTIONS } },
  };
}

function syntheticInput(overrides: Partial<FixInput> = {}): FixInput {
  const f = syntheticFinding("phantom:spec:1@light.hallway", ["hallway-motion-light"]);
  return {
    finding: f,
    findings: [f],
    ir: parseAutomations(HOLLOW_YAML),
    yaml: HOLLOW_YAML,
    monitors: [],
    layout: HOLLOW_LAYOUT,
    budget: { ...DEFAULT_BUDGET },
    assumptions: { ...DEFAULT_ASSUMPTIONS },
    ...overrides,
  };
}

/** A template that records each `propose` call and never applies. */
function spyTemplate(name: TemplateName, calls: string[]): Template {
  return {
    name,
    frozenId: "restart_mode",
    propose: () => {
      calls.push(name);
      return notApplicable(name, `spy ${name}`);
    },
    editYaml: () => null,
    editIr: (ir: IR) => ir,
  };
}

function spies(calls: string[]): Template[] {
  return CORE_ORDER.map((name) => spyTemplate(name, calls));
}

function entriesOf(result: ProposeResult): ProposalEntry[] {
  if (!result.ok) throw new Error(`expected entries, got error ${JSON.stringify(result.error)}`);
  return result.entries;
}

function entryNamed(entries: readonly ProposalEntry[], name: TemplateName): ProposalEntry {
  const entry = entries.find((e) => e.templateName === name);
  if (entry === undefined) throw new Error(`no entry for ${name}`);
  return entry;
}

function proposalNamed(entries: readonly ProposalEntry[], name: TemplateName): FixProposal {
  const entry = entryNamed(entries, name);
  if (!entry.applicable) throw new Error(`${name} not applicable: ${entry.reason}`);
  return entry;
}

function reasonNamed(entries: readonly ProposalEntry[], name: TemplateName): string {
  const entry = entryNamed(entries, name);
  if (entry.applicable) throw new Error(`${name} unexpectedly applicable`);
  return entry.reason;
}

interface Row {
  line: number;
  text: string;
}

/** The removed rows (numbered on the original side) and added rows (patched side) of a diff. */
function changedRows(diff: string): { removed: Row[]; added: Row[] } {
  const removed: Row[] = [];
  const added: Row[] = [];
  for (const hunk of readHunks(diff)) {
    let oldAt = hunk.oldStart;
    let newAt = hunk.newStart;
    for (const row of hunk.rows) {
      if (row.kind === "-") removed.push({ line: oldAt++, text: row.text });
      else if (row.kind === "+") added.push({ line: newAt++, text: row.text });
      else {
        oldAt++;
        newAt++;
      }
    }
  }
  return { removed, added };
}

/** 0-based index of the first line equal to `text` at or after the line `- id: <automationId>`. */
function lineIndexIn(lines: readonly string[], automationId: string, text: string): number {
  const start = lines.indexOf(`- id: ${automationId}`);
  if (start < 0) throw new Error(`automation ${automationId} not in the YAML`);
  const index = lines.indexOf(text, start);
  if (index < 0) throw new Error(`${JSON.stringify(text)} not found after ${automationId}`);
  return index;
}

// ---------------------------------------------------------------------------
// Validation runs before any template (Req 1.3, 1.4, 1.6)
// ---------------------------------------------------------------------------

describe("proposeFixes: validation errors return before any template runs", () => {
  const other = syntheticFinding("poltergeist:spec:0@light.living_room", ["dark-motion-light"]);
  const missing = syntheticFinding("phantom:spec:1@light.hallway", ["hallway-motion-light", "no-such-automation"]);
  const cases: Array<[string, Partial<FixInput>, unknown]> = [
    ["finding_not_in_findings (1.6)", { findings: [other] }, { code: "finding_not_in_findings" }],
    [
      "finding_not_in_ir (1.4)",
      { finding: missing, findings: [missing] },
      { code: "finding_not_in_ir", automationId: "no-such-automation" },
    ],
    [
      "source_mismatch (1.3)",
      { yaml: HOLLOW_YAML.replace("above: 300", "above: 400") },
      { code: "source_mismatch", automationId: "bright-light-off" },
    ],
  ];

  for (const [label, overrides, expected] of cases) {
    it(`${label}: returns the error and calls no template`, () => {
      const calls: string[] = [];
      const result = proposeFixes(syntheticInput(overrides), spies(calls));
      expect(result).toEqual({ ok: false, error: expected });
      expect(calls).toEqual([]);
    });
  }

  it("a valid input runs every template once, in list order, with one entry each (Req 2.1)", () => {
    const calls: string[] = [];
    const entries = entriesOf(proposeFixes(syntheticInput(), spies(calls)));
    expect(calls).toEqual([...CORE_ORDER]);
    expect(entries.map((e) => e.templateName)).toEqual([...CORE_ORDER]);
  });

  it("the default template list is TEMPLATE_ORDER, in the order restart_mode, hysteresis, for_stabilisation, motion_clear_off", () => {
    expect(TEMPLATE_ORDER.map((t) => t.name)).toEqual([...CORE_ORDER]);
    const entries = entriesOf(proposeFixes(syntheticInput()));
    expect(entries.map((e) => e.templateName)).toEqual([...CORE_ORDER]);
  });
});

// ---------------------------------------------------------------------------
// Engine-defect errors: patch_mismatch and internal (Req 6.5, 6.6)
// ---------------------------------------------------------------------------

describe("proposeFixes: patch_mismatch and internal errors", () => {
  it("patch_mismatch when a template's editIr disagrees with its YAML edit (Req 6.5)", () => {
    // The real restart_mode YAML edit writes `mode: restart`, but this editIr leaves the IR
    // unchanged, so Patched_IR differs from Expected_Edit_IR on hallway-motion-light.
    const faulty: Template = { ...restartModeTemplate, editIr: (ir: IR) => ir };
    const calls: string[] = [];
    const result = proposeFixes(syntheticInput(), [faulty, spyTemplate("hysteresis", calls)]);
    expect(result).toEqual({
      ok: false,
      error: { code: "patch_mismatch", templateName: "restart_mode", automationId: "hallway-motion-light" },
    });
    expect(calls).toEqual([]);
  });

  it("the unmodified restart_mode template on the same input gives a proposal, not a mismatch", () => {
    const entries = entriesOf(proposeFixes(syntheticInput(), [restartModeTemplate]));
    expect(proposalNamed(entries, "restart_mode").target).toEqual({
      automationId: "hallway-motion-light",
      triggerIndexes: [],
    });
  });

  it("internal when a template's YAML edit throws; the yamlEdit guard reports the prefix (Req 6.6)", () => {
    const throwing: Template = {
      ...restartModeTemplate,
      editYaml: () => {
        throw new Error("simulated yaml library failure");
      },
    };
    const calls: string[] = [];
    const result = proposeFixes(syntheticInput(), [throwing, spyTemplate("hysteresis", calls)]);
    if (result.ok) throw new Error("expected an internal error");
    expect(result.error.code).toBe("internal");
    if (result.error.code !== "internal") return;
    expect(result.error.message.startsWith(FIX_INTERNAL_ERROR_PREFIX)).toBe(true);
    expect(result.error.message).toContain("simulated yaml library failure");
    expect(calls).toEqual([]);
  });

  it("an error value returned by a template's YAML edit ends the step unchanged", () => {
    const error = { code: "patch_mismatch", templateName: "restart_mode", automationId: "hallway-motion-light" } as const;
    const failing: Template = { ...restartModeTemplate, editYaml: () => error };
    const calls: string[] = [];
    const result = proposeFixes(syntheticInput(), [failing, spyTemplate("hysteresis", calls)]);
    expect(result).toEqual({ ok: false, error });
    expect(calls).toEqual([]);
  });

  it("a template failure from propose ends the step before later templates run", () => {
    const error = { code: "internal", message: `${FIX_INTERNAL_ERROR_PREFIX}: planned failure` } as const;
    const failing: Template = { ...spyTemplate("restart_mode", []), propose: () => ({ error }) };
    const calls: string[] = [];
    const result = proposeFixes(syntheticInput(), [failing, spyTemplate("hysteresis", calls)]);
    expect(result).toEqual({ ok: false, error });
    expect(calls).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Not_Applicable reasons name the rule (Req 2.2)
// ---------------------------------------------------------------------------

describe("proposeFixes: a rule that matches nothing gives a reason naming the rule (Req 2.2)", () => {
  // night-mode-sync has a template trigger and no delay, lux trigger or turn_off action.
  const f = syntheticFinding("poltergeist:spec:0@input_boolean.night_mode", ["night-mode-sync"]);
  const entries = entriesOf(proposeFixes(syntheticInput({ finding: f, findings: [f] })));

  it("one Not_Applicable entry per template, in order", () => {
    expect(entries.map((e) => e.templateName)).toEqual([...CORE_ORDER]);
    expect(entries.every((e) => !e.applicable)).toBe(true);
  });

  it("restart_mode names its rule", () => {
    const reason = reasonNamed(entries, "restart_mode");
    expect(reason).toBe(restartModeNoMatchReason());
    expect(reason.startsWith("restart_mode needs")).toBe(true);
  });

  it("hysteresis names its rule", () => {
    const reason = reasonNamed(entries, "hysteresis");
    expect(reason).toBe(hysteresisNoMatchReason());
    expect(reason.startsWith("hysteresis needs")).toBe(true);
  });

  it("for_stabilisation names its rule", () => {
    const reason = reasonNamed(entries, "for_stabilisation");
    expect(reason).toContain("for_stabilisation needs an oscillating trigger");
  });

  it("motion_clear_off names its rule", () => {
    const reason = reasonNamed(entries, "motion_clear_off");
    expect(reason).toBe(motionClearNoMatchReason());
    expect(reason.startsWith("motion_clear_off needs")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Hollow House: each applicable patch changes only the intended lines (F-12)
// ---------------------------------------------------------------------------

describe("proposeFixes on the Hollow House (seed 42, default budget, no clock)", () => {
  const ir = parseAutomations(HOLLOW_YAML);
  const spec = parseHouseSpec(sample("house.ears"), collectKnownEntities(ir, HOLLOW_LAYOUT));
  const monitors: Monitor[] = spec.monitors;
  const budget = { ...DEFAULT_BUDGET, seed: 42 };
  const out = explore({ ir, monitors, layout: HOLLOW_LAYOUT, options: { budget } });
  if (!out.ok) throw new Error(`explore failed: ${JSON.stringify(out.error)}`);
  const findings = out.result.findings;

  function select(id: string): Finding {
    const f = findings.find((x) => x.id === id);
    if (f === undefined) throw new Error(`no finding ${id} (seed 42); found ${findings.map((x) => x.id).join(", ")}`);
    console.info(`proposeFixes Hollow House ${id}: seed ${String(f.counterexample.seed)}, path ${f.counterexample.path}`);
    return f;
  }

  function inputFor(finding: Finding): FixInput {
    return {
      finding,
      findings,
      ir,
      yaml: HOLLOW_YAML,
      monitors,
      layout: HOLLOW_LAYOUT,
      budget,
      assumptions: { ...DEFAULT_ASSUMPTIONS },
    };
  }

  describe("hallway phantom (phantom:spec:1@light.hallway)", () => {
    const finding = select("phantom:spec:1@light.hallway");
    const entries = entriesOf(proposeFixes(inputFor(finding)));

    /** Applicability per template for this finding. */
    const expectedApplicable: Record<string, boolean> = {
      restart_mode: true,
      hysteresis: false,
      for_stabilisation: false,
      motion_clear_off: true,
    };

    it("returns one entry per template in order, with the expected applicability", () => {
      expect(entries.map((e) => e.templateName)).toEqual([...CORE_ORDER]);
      for (const e of entries) expect(e.applicable, e.templateName).toBe(expectedApplicable[e.templateName]);
      expect(reasonNamed(entries, "hysteresis")).toBe(hysteresisNoMatchReason());
      expect(reasonNamed(entries, "for_stabilisation")).toBe(forStabilisationNotPoltergeistReason("phantom"));
    });

    it("restart_mode changes only `mode: single` to `mode: restart` on hallway-motion-light", () => {
      const p = proposalNamed(entries, "restart_mode");
      const modeIndex = lineIndexIn(HOLLOW_LINES, "hallway-motion-light", "  mode: single");
      const expectedLines = [...HOLLOW_LINES];
      expectedLines[modeIndex] = "  mode: restart";
      expect(p.patchedYaml).toBe(expectedLines.join("\n"));
      expect(changedRows(p.diff)).toEqual({
        removed: [{ line: modeIndex + 1, text: "  mode: single" }],
        added: [{ line: modeIndex + 1, text: "  mode: restart" }],
      });
      expect(p.target).toEqual({ automationId: "hallway-motion-light", triggerIndexes: [] });
    });

    it("motion_clear_off removes only the final delay and turn_off of hallway-motion-light and appends one automation at the end", () => {
      const p = proposalNamed(entries, "motion_clear_off");
      expect(p.template).toBe("for_stabilisation");
      expect(p.target).toEqual({ automationId: "hallway-motion-light", triggerIndexes: [] });

      // Removed: the four lines of the final `delay` and `light.turn_off`, in place.
      const delayIndex = lineIndexIn(HOLLOW_LINES, "hallway-motion-light", '    - delay: "00:01:00"');
      const removedTexts = [
        '    - delay: "00:01:00"',
        "    - service: light.turn_off",
        "      target:",
        "        entity_id: light.hallway",
      ];
      expect(HOLLOW_LINES.slice(delayIndex, delayIndex + 4)).toEqual(removedTexts);
      const { removed, added } = changedRows(p.diff);
      expect(removed).toEqual(removedTexts.map((text, k) => ({ line: delayIndex + 1 + k, text })));

      // Added: one contiguous block at the end of the file; every other line is unchanged.
      const patchedLines = p.patchedYaml.split("\n");
      const keptLines = [...HOLLOW_LINES];
      keptLines.splice(delayIndex, 4);
      expect(added.length).toBeGreaterThan(0);
      const firstAdded = added[0]!.line - 1; // 0-based index in the patched text
      added.forEach((row, k) => expect(row.line - 1).toBe(firstAdded + k));
      const trailing = keptLines[keptLines.length - 1] === "" ? [""] : [];
      expect(firstAdded).toBe(keptLines.length - trailing.length);
      expect(patchedLines).toEqual([
        ...keptLines.slice(0, firstAdded),
        ...added.map((r) => r.text),
        ...trailing,
      ]);

      // The appended block is the new automation, in hallway-motion-light's legacy key style.
      expect(parseYaml(added.map((r) => r.text).join("\n"))).toEqual([
        {
          id: "hallway-motion-light-motion-clear-off",
          mode: "single",
          trigger: [{ platform: "state", entity_id: "binary_sensor.hallway_motion", to: "off", for: "00:01:00" }],
          action: [{ service: "light.turn_off", target: { entity_id: "light.hallway" } }],
        },
      ]);
    });
  });

  describe("lux loop (poltergeist:spec:0@light.living_room)", () => {
    const finding = select("poltergeist:spec:0@light.living_room");
    const entries = entriesOf(proposeFixes(inputFor(finding)));

    /**
     * Applicability per template for this finding. motion_clear_off: neither involved
     * automation (dark-motion-light, bright-light-off) ends with a delay and a turn_off.
     */
    const expectedApplicable: Record<string, boolean> = {
      restart_mode: false,
      hysteresis: true,
      for_stabilisation: true,
      motion_clear_off: false,
    };

    it("returns one entry per template in order, with the expected applicability", () => {
      expect(entries.map((e) => e.templateName)).toEqual([...CORE_ORDER]);
      for (const e of entries) expect(e.applicable, e.templateName).toBe(expectedApplicable[e.templateName]);
      expect(reasonNamed(entries, "restart_mode")).toBe(restartModeNoMatchReason());
      expect(reasonNamed(entries, "motion_clear_off")).toBe(motionClearNoMatchReason());
    });

    it("hysteresis changes only `above: 300` to `above: 1000` on bright-light-off", () => {
      const p = proposalNamed(entries, "hysteresis");
      const newAbove = 600 + 350 + HYSTERESIS_MARGIN_LUX;
      expect(newAbove).toBe(1000);
      const aboveIndex = lineIndexIn(HOLLOW_LINES, "bright-light-off", "      above: 300");
      const expectedLines = [...HOLLOW_LINES];
      expectedLines[aboveIndex] = `      above: ${String(newAbove)}`;
      expect(p.patchedYaml).toBe(expectedLines.join("\n"));
      expect(changedRows(p.diff)).toEqual({
        removed: [{ line: aboveIndex + 1, text: "      above: 300" }],
        added: [{ line: aboveIndex + 1, text: "      above: 1000" }],
      });
      expect(p.target).toEqual({ automationId: "bright-light-off", triggerIndexes: [0] });
    });

    it("for_stabilisation adds only two `for: \"00:01:00\"` lines (dark-motion-light#1, bright-light-off#0)", () => {
      const p = proposalNamed(entries, "for_stabilisation");
      const forLine = `      for: "${FOR_STABILISATION_TEXT}"`;
      const belowIndex = lineIndexIn(HOLLOW_LINES, "dark-motion-light", "      below: 50");
      const aboveIndex = lineIndexIn(HOLLOW_LINES, "bright-light-off", "      above: 300");
      expect(belowIndex).toBeLessThan(aboveIndex);
      const expectedLines = [...HOLLOW_LINES];
      // Insert the later line first so the earlier index stays valid.
      expectedLines.splice(aboveIndex + 1, 0, forLine);
      expectedLines.splice(belowIndex + 1, 0, forLine);
      expect(p.patchedYaml).toBe(expectedLines.join("\n"));
      // Original line n+1 is followed by the insert, so the inserts land at patched lines
      // belowIndex + 2 and aboveIndex + 3 (1-based, after the first insert's shift).
      expect(changedRows(p.diff)).toEqual({
        removed: [],
        added: [
          { line: belowIndex + 2, text: forLine },
          { line: aboveIndex + 3, text: forLine },
        ],
      });
      expect(p.target).toEqual({ automationId: "dark-motion-light", triggerIndexes: [1] });
    });
  });
});

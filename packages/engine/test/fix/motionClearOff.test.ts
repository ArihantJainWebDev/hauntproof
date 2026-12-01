/**
 * Unit tests for the `motion_clear_off` template (task 12.5).
 * Requirements 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 16.6; F-03, F-09.
 *
 * Fixed examples:
 * - `hmsText` formatting, and `newAutomationId` suffixes `-2` and `-3` (17.3);
 * - id collisions with Original_IR automations, through `proposeFixes` (17.3);
 * - the single-mapping (17.4), multiple-delays (17.1) and no-match Not_Applicable reasons;
 * - a modern-style example and a switch example: the appended automation uses the target's
 *   key style and moves the removed `switch.turn_off` (17.2, 6.3);
 * - the assumes text (17.6) and the banned-word guard on every text (13.7);
 * - an inline file with id-less automations: appending the new automation does not shift
 *   any position-derived `automation-<n>` id (F-09);
 * - Hollow House, seed 42, default budget, no clock: the hallway patch removes only the
 *   delay and turn_off lines and appends after the last line, every original automation
 *   keeps its id at its index, and the re-verified report carries
 *   `FixResult.template === "for_stabilisation"` with `templateName === "motion_clear_off"`
 *   (17.5, F-03). The verdict is task 12.6's acceptance test and is not asserted here.
 *
 * Hauntproof output, not an HA result.
 */
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { DEFAULT_ASSUMPTIONS } from "../../src/env/assumptions";
import { DEFAULT_BUDGET } from "../../src/explore/defaults";
import { equalIgnoringRanges } from "../../src/fix/input";
import { proposeFixes } from "../../src/fix/propose";
import {
  MOTION_CLEAR_ID_SUFFIX,
  hmsText,
  matchMotionClear,
  motionClearApplies,
  motionClearOff,
  newAutomationId,
} from "../../src/fix/templates/motionClearOff";
import {
  automationRef,
  checkBannedWords,
  motionClearMultipleDelaysReason,
  motionClearNoMatchReason,
  motionClearSingleMappingReason,
} from "../../src/fix/text";
import type { FixInput, FixProposal, ProposalEntry } from "../../src/fix/types";
import { parseAutomations } from "../../src/parse";
import type { Automation, Finding, IR, Layout } from "../../src/types";
import { readHunks } from "./applyUnifiedDiff";
import {
  HALLWAY_PHANTOM_EXPECTED_ID,
  exploreHollowHouse,
  proposalFor,
  requireFindingFor,
  reverify,
} from "./hollowHouse.helpers";

// ---------------------------------------------------------------------------
// Inline fixtures
// ---------------------------------------------------------------------------

const LAYOUT: Layout = {
  areas: [
    {
      id: "hall",
      name: "Hall",
      lights: [{ entityId: "light.hall", contributionLux: 350 }],
      luxSensors: [],
      motionSensors: ["binary_sensor.hall_motion"],
      doors: [],
    },
    {
      id: "porch",
      name: "Porch",
      lights: [{ entityId: "light.porch", contributionLux: 200 }],
      luxSensors: [],
      motionSensors: ["binary_sensor.porch_motion"],
      doors: [],
    },
  ],
};

type Style = "legacy" | "modern";

interface MotionSpec {
  id?: string;
  alias: string;
  style: Style;
  sensor: string;
  domain: "light" | "switch";
  entity: string;
  /** Delay values (YAML scalars) before the final turn_off; the last is the final delay. */
  delays: string[];
}

/** One motion automation as list-item lines (indent 0) in the given key style. */
function motionLines(a: MotionSpec): string[] {
  const legacy = a.style === "legacy";
  const [triggersKey, typeKey, actionsKey, serviceKey] = legacy
    ? ["trigger", "platform", "action", "service"]
    : ["triggers", "trigger", "actions", "action"];
  const call = (service: string): string[] => [
    `    - ${serviceKey}: ${service}`,
    "      target:",
    `        entity_id: ${a.entity}`,
  ];
  const lines: string[] = [];
  if (a.id !== undefined) lines.push(`- id: ${a.id}`, `  alias: ${a.alias}`);
  else lines.push(`- alias: ${a.alias}`);
  lines.push(
    "  mode: single",
    `  ${triggersKey}:`,
    `    - ${typeKey}: state`,
    `      entity_id: ${a.sensor}`,
    '      to: "on"',
    `  ${actionsKey}:`,
  );
  for (const d of a.delays) lines.push(...call(`${a.domain}.turn_on`), `    - delay: ${d}`);
  lines.push(...call(`${a.domain}.turn_off`));
  return lines;
}

/** A helper automation that no template rule matches. */
function helperLines(alias: string, id?: string): string[] {
  return [
    ...(id !== undefined ? [`- id: ${id}`, `  alias: ${alias}`] : [`- alias: ${alias}`]),
    "  triggers:",
    "    - trigger: state",
    "      entity_id: input_boolean.guest_mode",
    '      to: "on"',
    "  actions:",
    "    - action: input_boolean.turn_on",
    "      target:",
    "        entity_id: input_boolean.night_mode",
  ];
}

function doc(blocks: string[][]): string {
  return `${blocks.map((b) => b.join("\n")).join("\n")}\n`;
}

const HALL_LEGACY: MotionSpec = {
  id: "hall-light",
  alias: "Hall motion light",
  style: "legacy",
  sensor: "binary_sensor.hall_motion",
  domain: "light",
  entity: "light.hall",
  delays: ['"00:01:00"'],
};

function fixInput(yaml: string, involved: string[]): FixInput {
  const violation = { sentence: "test sentence", monitor: "oscillation" as const, stepIndex: 0, time: 0 };
  const finding: Finding = {
    id: "phantom:spec:0@light.hall",
    ghostClass: "phantom",
    title: "test finding",
    violation,
    involvedAutomationIds: involved,
    counterexample: { seed: 42, path: "0", commands: [], trace: [], violation, assumptions: { ...DEFAULT_ASSUMPTIONS } },
  };
  return {
    finding,
    findings: [finding],
    ir: parseAutomations(yaml),
    yaml,
    monitors: [],
    layout: LAYOUT,
    budget: { ...DEFAULT_BUDGET },
    assumptions: { ...DEFAULT_ASSUMPTIONS },
  };
}

function motionEntry(input: FixInput): ProposalEntry {
  const result = proposeFixes(input);
  if (!result.ok) throw new Error(`proposeFixes failed: ${JSON.stringify(result.error)}`);
  const entry = result.entries.find((e) => e.templateName === "motion_clear_off");
  if (entry === undefined) throw new Error("no motion_clear_off entry");
  return entry;
}

function motionProposal(input: FixInput): FixProposal {
  const entry = motionEntry(input);
  if (!entry.applicable) throw new Error(`motion_clear_off not applicable: ${entry.reason}`);
  return entry;
}

function motionReason(input: FixInput): string {
  const entry = motionEntry(input);
  if (entry.applicable) throw new Error("motion_clear_off unexpectedly applicable");
  return entry.reason;
}

function automationById(ir: IR, id: string): Automation {
  const a = ir.automations.find((x) => x.id === id);
  if (a === undefined) throw new Error(`automation ${id} missing; ids ${ir.automations.map((x) => x.id).join(", ")}`);
  return a;
}

/** The last item of the patched YAML's automation list, as plain data. */
function lastAutomation(yaml: string): unknown {
  const data = parseYaml(yaml) as unknown[];
  return data[data.length - 1];
}

/** Every text of a proposal passes the banned-word guard, with ids and entities masked. */
function expectNoBannedWords(texts: readonly string[], values: readonly string[]): void {
  for (const t of texts) expect(checkBannedWords(t, values), t).toBeNull();
}

// ---------------------------------------------------------------------------
// hmsText and newAutomationId
// ---------------------------------------------------------------------------

describe("hmsText", () => {
  const rows: Array<[number, string | null]> = [
    [0, "00:00:00"],
    [60_000, "00:01:00"],
    [1_500, "00:00:01.500"],
    [3_723_004, "01:02:03.004"],
    [90 * 3_600_000, "90:00:00"],
    [-1, null],
    [1.5, null],
    [Number.NaN, null],
  ];
  for (const [ms, text] of rows) {
    it(`${String(ms)} ms -> ${String(text)}`, () => {
      expect(hmsText(ms)).toBe(text);
    });
  }
});

describe("newAutomationId (Req 17.3)", () => {
  it("uses <id>-motion-clear-off when it is free and adds it to the taken set", () => {
    const taken = new Set(["hall-light"]);
    expect(MOTION_CLEAR_ID_SUFFIX).toBe("-motion-clear-off");
    expect(newAutomationId("hall-light", taken)).toBe("hall-light-motion-clear-off");
    expect(taken.has("hall-light-motion-clear-off")).toBe(true);
  });

  it("appends -2 and then -3 while the id is taken", () => {
    const taken = new Set(["hall-light", "hall-light-motion-clear-off"]);
    expect(newAutomationId("hall-light", taken)).toBe("hall-light-motion-clear-off-2");
    expect(newAutomationId("hall-light", taken)).toBe("hall-light-motion-clear-off-3");
  });

  it("skips a taken -2 straight to -3", () => {
    const taken = new Set(["hall-light-motion-clear-off", "hall-light-motion-clear-off-2"]);
    expect(newAutomationId("hall-light", taken)).toBe("hall-light-motion-clear-off-3");
  });
});

describe("id collisions with Original_IR automations, through proposeFixes (Req 17.3)", () => {
  it("an existing <id>-motion-clear-off gives the new automation the -2 suffix", () => {
    const yaml = doc([motionLines(HALL_LEGACY), helperLines("Taken", "hall-light-motion-clear-off")]);
    const input = fixInput(yaml, ["hall-light"]);
    const p = motionProposal(input);
    expect(automationById(p.patchedIr, "hall-light-motion-clear-off-2").mode).toBe("single");
    // The existing automation keeps its id and content.
    expect(
      equalIgnoringRanges(
        automationById(p.patchedIr, "hall-light-motion-clear-off"),
        automationById(input.ir, "hall-light-motion-clear-off"),
      ),
    ).toBe(true);
    expect(p.patchedIr.automations.map((a) => a.id)).toEqual([
      "hall-light",
      "hall-light-motion-clear-off",
      "hall-light-motion-clear-off-2",
    ]);
  });

  it("existing -motion-clear-off and -2 give the -3 suffix", () => {
    const yaml = doc([
      helperLines("Taken one", "hall-light-motion-clear-off"),
      motionLines(HALL_LEGACY),
      helperLines("Taken two", "hall-light-motion-clear-off-2"),
    ]);
    const p = motionProposal(fixInput(yaml, ["hall-light"]));
    const last = p.patchedIr.automations[p.patchedIr.automations.length - 1];
    expect(last?.id).toBe("hall-light-motion-clear-off-3");
    expect(p.rationale).toContain("id: hall-light-motion-clear-off-3");
    expect(p.diff).toContain("+- id: hall-light-motion-clear-off-3");
  });
});

// ---------------------------------------------------------------------------
// Not_Applicable reasons (Req 17.1, 17.4, 2.2)
// ---------------------------------------------------------------------------

describe("motion_clear_off Not_Applicable reasons", () => {
  it("single mapping: the reason names the matching automation (Req 17.4)", () => {
    // The list item lines dedented by two columns, which also drops the leading "- ".
    const yaml = `${motionLines(HALL_LEGACY)
      .map((l) => l.slice(2))
      .join("\n")}\n`;
    const input = fixInput(yaml, ["hall-light"]);
    const automation = automationById(input.ir, "hall-light");
    expect(motionClearApplies(automation, LAYOUT)).toBe(true);
    const reason = motionReason(input);
    expect(reason).toBe(motionClearSingleMappingReason(automationRef(automation)));
    expect(reason).toContain('hall-light ("Hall motion light")');
    expect(reason).toContain("a new automation cannot be appended to a single mapping");
    expectNoBannedWords([reason], ["hall-light", "Hall motion light"]);
  });

  it("an automation: key with a list is not a single mapping and is patched", () => {
    const item = motionLines(HALL_LEGACY).map((l) => `  ${l}`);
    const yaml = `automation:\n${item.join("\n")}\n`;
    const p = motionProposal(fixInput(yaml, ["hall-light"]));
    expect(p.patchedIr.automations.map((a) => a.id)).toEqual(["hall-light", "hall-light-motion-clear-off"]);
  });

  it("multiple delays: the reason names the automation and its delay count (Req 17.1)", () => {
    const twoDelays: MotionSpec = { ...HALL_LEGACY, delays: ['"00:00:30"', '"00:01:00"'] };
    const input = fixInput(doc([motionLines(twoDelays)]), ["hall-light"]);
    const automation = automationById(input.ir, "hall-light");
    expect(matchMotionClear(automation, LAYOUT)?.delayCount).toBe(2);
    expect(motionClearApplies(automation, LAYOUT)).toBe(false);
    const reason = motionReason(input);
    expect(reason).toBe(motionClearMultipleDelaysReason(automationRef(automation), 2));
    expect(reason).toContain("has 2 delay actions");
    expectNoBannedWords([reason], ["hall-light", "Hall motion light"]);
  });

  it("the multiple-delays reason gives way to a matching automation listed later", () => {
    const twoDelays: MotionSpec = { ...HALL_LEGACY, delays: ['"00:00:30"', '"00:01:00"'] };
    const porch: MotionSpec = {
      ...HALL_LEGACY,
      id: "porch-light",
      alias: "Porch motion light",
      sensor: "binary_sensor.porch_motion",
      entity: "light.porch",
    };
    const p = motionProposal(fixInput(doc([motionLines(twoDelays), motionLines(porch)]), ["hall-light", "porch-light"]));
    expect(p.target).toEqual({ automationId: "porch-light", triggerIndexes: [] });
  });

  it("no match: a sensor not listed in any area's motionSensors gives the rule reason", () => {
    const notMotion: MotionSpec = { ...HALL_LEGACY, sensor: "binary_sensor.hall_window" };
    const reason = motionReason(fixInput(doc([motionLines(notMotion)]), ["hall-light"]));
    expect(reason).toBe(motionClearNoMatchReason());
    expectNoBannedWords([reason], []);
  });
});

// ---------------------------------------------------------------------------
// Key style, switch domain, FixResult template, assumes text (Req 17.2, 17.5, 17.6, 6.3)
// ---------------------------------------------------------------------------

describe("motion_clear_off proposals on inline files", () => {
  it("modern style: the appended automation uses triggers/trigger/actions/action", () => {
    const modern: MotionSpec = { ...HALL_LEGACY, style: "modern", delays: ["90"] };
    const p = motionProposal(fixInput(doc([motionLines(modern)]), ["hall-light"]));
    expect(lastAutomation(p.patchedYaml)).toEqual({
      id: "hall-light-motion-clear-off",
      mode: "single",
      triggers: [{ trigger: "state", entity_id: "binary_sensor.hall_motion", to: "off", for: "00:01:30" }],
      actions: [{ action: "light.turn_off", target: { entity_id: "light.hall" } }],
    });
    const added = automationById(p.patchedIr, "hall-light-motion-clear-off");
    expect(added.triggers).toHaveLength(1);
    expect(added.triggers[0]).toMatchObject({ kind: "state", entityIds: ["binary_sensor.hall_motion"], to: ["off"], for: 90_000 });
    // The target keeps only its turn_on.
    expect(automationById(p.patchedIr, "hall-light").actions).toMatchObject([
      { kind: "service", service: "light.turn_on", entityIds: ["light.hall"] },
    ]);
  });

  it("switch: the removed switch.turn_off moves into the appended automation (legacy style)", () => {
    const fan: MotionSpec = {
      ...HALL_LEGACY,
      id: "hall-fan",
      alias: "Hall fan on motion",
      domain: "switch",
      entity: "switch.hall_fan",
    };
    const p = motionProposal(fixInput(doc([motionLines(fan)]), ["hall-fan"]));
    expect(lastAutomation(p.patchedYaml)).toEqual({
      id: "hall-fan-motion-clear-off",
      mode: "single",
      trigger: [{ platform: "state", entity_id: "binary_sensor.hall_motion", to: "off", for: "00:01:00" }],
      action: [{ service: "switch.turn_off", target: { entity_id: "switch.hall_fan" } }],
    });
    expect(automationById(p.patchedIr, "hall-fan").actions).toMatchObject([
      { kind: "service", service: "switch.turn_on", entityIds: ["switch.hall_fan"] },
    ]);
    expect(p.rationale).toContain("switch.turn_off");
    expectNoBannedWords(
      [p.rationale, ...p.assumes],
      ["hall-fan", "Hall fan on motion", "switch.hall_fan", "binary_sensor.hall_motion", "hall-fan-motion-clear-off", "Hall"],
    );
  });

  it("the proposal carries the frozen id for_stabilisation and the Template_Name motion_clear_off (Req 17.5, F-03)", () => {
    expect(motionClearOff.name).toBe("motion_clear_off");
    expect(motionClearOff.frozenId).toBe("for_stabilisation");
    const p = motionProposal(fixInput(doc([motionLines(HALL_LEGACY)]), ["hall-light"]));
    expect(p.templateName).toBe("motion_clear_off");
    expect(p.template).toBe("for_stabilisation");
    expect(p.target).toEqual({ automationId: "hall-light", triggerIndexes: [] });
  });

  it("assumes: the sensor reports off when the area is empty, and the hold equals the removed delay (Req 17.6)", () => {
    const p = motionProposal(fixInput(doc([motionLines(HALL_LEGACY)]), ["hall-light"]));
    expect(p.assumes).toContain(
      'binary_sensor.hall_motion reports "off" when Hall is empty and "on" while someone is there; ' +
        "hall-light-motion-clear-off relies on that to turn light.hall off.",
    );
    expect(p.assumes).toContain(
      'The hold duration for: "00:01:00" equals the removed delay of hall-light ("Hall motion light") (1 minute); ' +
        "it is copied, not tuned.",
    );
    expect(p.assumes[p.assumes.length - 1]).toBe(
      "The new automation is appended at the end of the automation list, so the position-derived ids of the " +
        "other automations do not change.",
    );
    expect(p.rationale).toContain('hall-light ("Hall motion light")');
    expect(p.rationale).toContain('to: "off"');
    expect(p.rationale).toContain('for: "00:01:00"');
    expectNoBannedWords(
      [p.rationale, ...p.assumes],
      ["hall-light", "Hall motion light", "light.hall", "binary_sensor.hall_motion", "hall-light-motion-clear-off", "Hall"],
    );
  });
});

// ---------------------------------------------------------------------------
// Position-derived ids do not shift (F-09)
// ---------------------------------------------------------------------------

describe("appending does not shift position-derived ids (F-09)", () => {
  it("id-less automations keep their automation-<n> ids and content", () => {
    const porch: MotionSpec = {
      ...HALL_LEGACY,
      id: undefined,
      alias: "Porch motion light",
      sensor: "binary_sensor.porch_motion",
      entity: "light.porch",
    };
    const hall: MotionSpec = { ...HALL_LEGACY, id: undefined };
    const yaml = doc([motionLines(porch), motionLines(hall), helperLines("Night helper")]);
    const input = fixInput(yaml, ["automation-2"]);
    expect(input.ir.automations.map((a) => a.id)).toEqual(["automation-1", "automation-2", "automation-3"]);

    const p = motionProposal(input);
    expect(p.patchedIr.automations.map((a) => a.id)).toEqual([
      "automation-1",
      "automation-2",
      "automation-3",
      "automation-2-motion-clear-off",
    ]);
    // Untouched automations are equal ignoring ranges, at the same index.
    for (const i of [0, 2]) {
      expect(equalIgnoringRanges(p.patchedIr.automations[i], input.ir.automations[i]), `index ${String(i)}`).toBe(true);
    }
    // The patched automation lost only its final delay and turn_off.
    expect(p.patchedIr.automations[1]?.actions).toEqual(
      expect.arrayContaining([expect.objectContaining({ service: "light.turn_on" })]),
    );
    expect(p.patchedIr.automations[1]?.actions).toHaveLength(1);
    // No new diagnostics from the parser.
    expect(p.patchedIr.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Hollow House (seed 42, default budget, no clock)
// ---------------------------------------------------------------------------

describe("motion_clear_off on the Hollow House hallway phantom", () => {
  const finding = requireFindingFor(HALLWAY_PHANTOM_EXPECTED_ID);
  console.info(
    `motionClearOff.test Hollow House ${finding.id}: seed ${String(finding.counterexample.seed)}, ` +
      `path ${finding.counterexample.path} (Hauntproof output, not an HA result)`,
  );
  const { house } = exploreHollowHouse();
  const p = proposalFor(finding, "motion_clear_off");

  it("removes only the four delay/turn_off lines and adds lines only after the last original line", () => {
    const original = house.yaml.split("\n");
    const removed: string[] = [];
    const addedAt: number[] = [];
    for (const hunk of readHunks(p.diff)) {
      let newAt = hunk.newStart;
      for (const row of hunk.rows) {
        if (row.kind === "-") removed.push(row.text);
        else if (row.kind === "+") addedAt.push(newAt++);
        else newAt++;
      }
    }
    expect(removed).toEqual([
      '    - delay: "00:01:00"',
      "    - service: light.turn_off",
      "      target:",
      "        entity_id: light.hallway",
    ]);
    // Kept original lines (without the trailing empty string) come first in the patched file.
    const keptCount = original.length - 4 - (original[original.length - 1] === "" ? 1 : 0);
    expect(addedAt.length).toBeGreaterThan(0);
    for (const line of addedAt) expect(line).toBeGreaterThan(keptCount);
  });

  it("every Original_IR automation keeps its id at its index; the new one is last", () => {
    const before = house.ir.automations.map((a) => a.id);
    const after = p.patchedIr.automations.map((a) => a.id);
    expect(after.slice(0, before.length)).toEqual(before);
    expect(after.slice(before.length)).toEqual(["hallway-motion-light-motion-clear-off"]);
    for (let i = 0; i < before.length; i++) {
      if (before[i] === "hallway-motion-light") continue;
      expect(equalIgnoringRanges(p.patchedIr.automations[i], house.ir.automations[i]), before[i]).toBe(true);
    }
  });

  it("the re-verified report has FixResult.template for_stabilisation and templateName motion_clear_off (Req 17.5, F-03)", () => {
    const report = reverify(finding, "motion_clear_off");
    expect(report.fixResult.template).toBe("for_stabilisation");
    expect(report.templateName).toBe("motion_clear_off");
    expect(report.patchedYaml).toBe(p.patchedYaml);
  }, 120_000);
});

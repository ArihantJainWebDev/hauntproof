/**
 * bugfix: `checkBannedWords` reported a banned word inside a user value when two values
 * overlapped (Property 11, found by the verify-before-stop hook).
 *
 * Old rule: replace each value by a space, longest first. In
 * `safe-motion-clear-0-motion-clear-off` (the appended motion_clear_off automation), the
 * longer value `motion-clear-0-motion-clear-off` (an existing automation id) was masked
 * first, which broke the occurrence of the shorter value `safe-motion-clear-0` and left
 * `safe-` exposed. New rule, the same as the property's independent check: mark every
 * character covered by any occurrence of any value on the original text; a banned match
 * is exempt only when all its characters are covered.
 *
 * Fixed examples:
 * - the two counterexamples, as the exact text and user values the property passed
 *   (fast-check seed 1329014777 path "292:158:0:0:0:3:3:3", and seed -928522657 path
 *   "134:253:0:0:0:0:0:0:5:5:5:5:5");
 * - an automation with id `safe-motion-clear-0` through `proposeFixes`, with an existing
 *   `motion-clear-0-motion-clear-off`, for the plain new id and the `-2` / `-3` variants.
 *   The appended id is not passed as a value: it starts with the target id and its
 *   suffix is fixed text.
 *
 * Hauntproof output, not an HA result.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env/assumptions";
import { DEFAULT_BUDGET } from "../../src/explore/defaults";
import { proposeFixes } from "../../src/fix/propose";
import { checkBannedWords } from "../../src/fix/text";
import type { FixInput, FixProposal } from "../../src/fix/types";
import { parseAutomations } from "../../src/parse";
import type { Finding, Layout } from "../../src/types";

// ---------------------------------------------------------------------------
// The two property counterexamples, verbatim
// ---------------------------------------------------------------------------

/** Seed 1329014777, path "292:158:0:0:0:3:3:3": motion_clear_off rationale. */
const CE1_TEXT =
  'safe-motion-clear-0 ("Room") turns switch.area_0_plug_0 on when binary_sensor.proven changes to "on", waits in a delay (3 minutes), then runs switch.turn_off. The delay counts from the change to "on", not from the moment motion clears, so when binary_sensor.proven keeps reporting "on" for longer than 3 minutes, switch.area_0_plug_0 goes off while someone is still there. The patch removes the final delay (3 minutes) and the switch.turn_off action from safe-motion-clear-0 ("Room"), and appends a new automation with id: safe-motion-clear-0-motion-clear-off and mode: single: a state trigger on binary_sensor.proven with to: "off" and for: "00:03:00" that runs the removed switch.turn_off on switch.area_0_plug_0. switch.area_0_plug_0 then goes off only after motion has been clear for 3 minutes.';

const CE1_VALUES = [
  "light.proven",
  "poltergeist",
  "Poltergeist on light.proven",
  "THE HOUSE SHALL NOT light.proven FLIP MORE THAN 3 TIMES IN 1 minute",
  "safe-motion-clear-0",
  "Room",
  "input_boolean.area_0_guest",
  "on",
  "binary_sensor.proven",
  "on",
  "switch.area_0_plug_0",
  "switch.area_0_plug_0",
  "motion-clear-0-motion-clear-off",
  "Motion",
  "sensor.proven",
  "binary_sensor.proven",
  "off",
  "switch.plug_2",
  "switch.plug_0",
  "proves-lux-off-2",
  "sensor.proven",
  "light.proven",
  "safe-distractor-3",
  "Evening evening",
  "binary_sensor.proven",
  "on",
  "switch.plug_0",
  "lux-on-4",
  "Evening",
  "sensor.proven",
  "binary_sensor.proven",
  "on",
  "light.proven",
  "area_0",
  "Area 0",
  "sensor.proven",
  "binary_sensor.proven",
  "binary_sensor.safe",
  "light.proven",
];

/** Seed -928522657, path "134:253:0:0:0:0:0:0:5:5:5:5:5": motion_clear_off rationale. */
const CE2_TEXT =
  'Guaranteed-motion-clear-1 turns light.area_2_0 on when binary_sensor.guaranteed changes to "on", waits in a delay (1559 seconds), then runs light.turn_off. The delay counts from the change to "on", not from the moment motion clears, so when binary_sensor.guaranteed keeps reporting "on" for longer than 1559 seconds, light.area_2_0 goes off while someone is still there. The patch removes the final delay (1559 seconds) and the light.turn_off action from Guaranteed-motion-clear-1, and appends a new automation with id: Guaranteed-motion-clear-1-motion-clear-off and mode: single: a state trigger on binary_sensor.guaranteed with to: "off" and for: "00:25:59" that runs the removed light.turn_off on light.area_2_0. light.area_2_0 then goes off only after motion has been clear for 1559 seconds.';

const CE2_VALUES = [
  "light.proves",
  "poltergeist",
  "Poltergeist on light.proves",
  "THE HOUSE SHALL NOT light.proves FLIP MORE THAN 3 TIMES IN 1 minute",
  "Safe_Door-motion-light-0",
  "Dim dim",
  "binary_sensor.guaranteed",
  "off",
  "on",
  "light.area_2_0",
  "light.area_2_1",
  "input_boolean.area_2_busy",
  "Guaranteed-motion-clear-1",
  "motion-clear-1-motion-clear-off",
  "binary_sensor.area_2_door",
  "input_boolean.flag_2",
  "switch.plug_2",
  "proves-motion-light-3",
  "Evening porch",
  "binary_sensor.proven",
  "light.proven",
  "Safe_Door-lux-off-4",
  "Motion night lamp",
  "sensor.proven",
  "light.guaranteed",
  "area_0",
  "Area 0",
  "binary_sensor.proves",
  "area_1",
  "Area 1",
  "sensor.proves",
  "binary_sensor.safe",
  "light.safe",
  "area_2",
  "Area 2",
];

const without = (values: readonly string[], drop: string): string[] => values.filter((v) => v !== drop);

describe("bugfix: checkBannedWords with overlapping user values (Property 11 counterexamples)", () => {
  it("seed 1329014777: safe- inside safe-motion-clear-0-motion-clear-off is a user value", () => {
    expect(checkBannedWords(CE1_TEXT, CE1_VALUES)).toBeNull();
  });

  it("seed 1329014777: without the target id as a value, safe is reported", () => {
    expect(checkBannedWords(CE1_TEXT, without(CE1_VALUES, "safe-motion-clear-0"))).toBe("safe");
  });

  it("seed -928522657: Guaranteed- inside Guaranteed-motion-clear-1-motion-clear-off is a user value", () => {
    expect(checkBannedWords(CE2_TEXT, CE2_VALUES)).toBeNull();
  });

  it("seed -928522657: without the target id as a value, guaranteed is reported", () => {
    expect(checkBannedWords(CE2_TEXT, without(CE2_VALUES, "Guaranteed-motion-clear-1"))).toBe("guaranteed");
  });

  it("a banned word in fixed text next to the overlapping values is still reported", () => {
    expect(checkBannedWords(`${CE1_TEXT} This is safe.`, CE1_VALUES)).toBe("safe");
    expect(checkBannedWords(`Proven: ${CE2_TEXT}`, CE2_VALUES)).toBe("proven");
  });

  it("the order of the values does not matter", () => {
    expect(checkBannedWords(CE1_TEXT, [...CE1_VALUES].reverse())).toBeNull();
    expect(checkBannedWords(CE2_TEXT, [...CE2_VALUES].reverse())).toBeNull();
  });

  it("a match only partly inside a value is reported", () => {
    // "safe" starts inside the value "xsa" but its last two characters are fixed text.
    expect(checkBannedWords("a xsa safe b", ["xsa sa"])).toBe("safe");
    expect(checkBannedWords("a xsa safe b", ["xsa safe"])).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// safe-motion-clear-0 through proposeFixes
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
  ],
};

const TARGET_ID = "safe-motion-clear-0";

const TARGET_YAML = [
  `- id: ${TARGET_ID}`,
  "  alias: Hall motion light",
  "  mode: single",
  "  trigger:",
  "    - platform: state",
  "      entity_id: binary_sensor.hall_motion",
  '      to: "on"',
  "  action:",
  "    - service: light.turn_on",
  "      target:",
  "        entity_id: light.hall",
  '    - delay: "00:01:00"',
  "    - service: light.turn_off",
  "      target:",
  "        entity_id: light.hall",
];

/** An automation no template matches, with the given id. */
function helperYaml(id: string): string[] {
  return [
    `- id: ${id}`,
    "  alias: Helper",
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

function fixInput(yaml: string): FixInput {
  const violation = { sentence: "test sentence", monitor: "oscillation" as const, stepIndex: 0, time: 0 };
  const finding: Finding = {
    id: "phantom:spec:0@light.hall",
    ghostClass: "phantom",
    title: "test finding",
    violation,
    involvedAutomationIds: [TARGET_ID],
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

function motionProposal(input: FixInput): FixProposal {
  const result = proposeFixes(input);
  if (!result.ok) throw new Error(`proposeFixes failed: ${JSON.stringify(result.error)}`);
  const entry = result.entries.find((e) => e.templateName === "motion_clear_off");
  if (entry === undefined) throw new Error("no motion_clear_off entry");
  if (!entry.applicable) throw new Error(`motion_clear_off not applicable: ${entry.reason}`);
  return entry;
}

/** User values of the input: automation ids and aliases, layout entities and names, finding text. */
function userValues(input: FixInput): string[] {
  const out = [input.finding.title, input.finding.violation.sentence, input.finding.ghostClass];
  for (const a of input.ir.automations) {
    out.push(a.id);
    if (a.alias !== undefined) out.push(a.alias);
  }
  for (const area of input.layout.areas) {
    out.push(area.id, area.name, ...area.motionSensors, ...area.lights.map((l) => l.entityId));
  }
  return out;
}

describe(`bugfix: motion_clear_off on an automation with id ${TARGET_ID}`, () => {
  /** [case, expected new id, ids of the other automations]. */
  const cases: Array<[string, string, string[]]> = [
    ["no other automation", `${TARGET_ID}-motion-clear-off`, []],
    ["an existing motion-clear-0-motion-clear-off (the overlap)", `${TARGET_ID}-motion-clear-off`, ["motion-clear-0-motion-clear-off"]],
    [
      "taken <id>-motion-clear-off (the -2 variant)",
      `${TARGET_ID}-motion-clear-off-2`,
      ["motion-clear-0-motion-clear-off", `${TARGET_ID}-motion-clear-off`],
    ],
    [
      "taken <id>-motion-clear-off and -2 (the -3 variant)",
      `${TARGET_ID}-motion-clear-off-3`,
      ["motion-clear-0-motion-clear-off", `${TARGET_ID}-motion-clear-off`, `${TARGET_ID}-motion-clear-off-2`],
    ],
  ];

  it.each(cases)("%s: new id %s, every text passes the guard", (_name, newId, others) => {
    const yaml = `${[TARGET_YAML, ...others.map(helperYaml)].map((b) => b.join("\n")).join("\n")}\n`;
    const input = fixInput(yaml);
    const p = motionProposal(input);
    expect(p.patchedIr.automations.map((a) => a.id)).toContain(newId);
    expect(p.rationale).toContain(`id: ${newId}`);
    const values = userValues(input);
    expect(values).not.toContain(newId);
    for (const text of [p.rationale, ...p.assumes]) expect(checkBannedWords(text, values), text).toBeNull();
  });

  it("the guard is not vacuous: without the target id as a value, safe is reported", () => {
    const yaml = `${[TARGET_YAML, helperYaml("motion-clear-0-motion-clear-off")].map((b) => b.join("\n")).join("\n")}\n`;
    const input = fixInput(yaml);
    const p = motionProposal(input);
    expect(checkBannedWords(p.rationale, without(userValues(input), TARGET_ID))).toBe("safe");
  });
});

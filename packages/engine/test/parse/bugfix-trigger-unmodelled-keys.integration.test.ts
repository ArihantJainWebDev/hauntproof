import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseAutomations, simulate } from "../../src/index";
import type { SimulationResult } from "../../src/index";
import type { CoverageItem, EnvCommand, Layout, TraceStep } from "../../src/types";
import { simSeedMessage } from "../sim/helpers/seed";

/**
 * Integration regression (spec trigger-unmodelled-keys, task 7.2). The Hollow House fixture
 * is read unchanged from disk; `attribute: brightness` is inserted into one `state` trigger in
 * memory only. That trigger must become one unsupported construct at its line, and every
 * other automation must parse exactly as before (ranges removed, since lines shift by one).
 */
const HOLLOW_HOUSE_YAML_PATH = fileURLToPath(
  new URL("../../../../fixtures/samples/hollow-house/automations.yaml", import.meta.url),
);
const original = readFileSync(HOLLOW_HOUSE_YAML_PATH, "utf8").replace(/\r\n/g, "\n");

const TARGET_ID = "living-room-vacant-off";
const REASON = "state trigger with attribute";

/** Insert `attribute: brightness` after the first `- trigger: state` line of TARGET_ID. */
function withAttribute(text: string): { yaml: string; triggerLine: number } {
  const lines = text.split("\n");
  const idIndex = lines.findIndex((l) => l === `- id: ${TARGET_ID}`);
  const triggerIndex = lines.findIndex((l, i) => i > idIndex && l.trim() === "- trigger: state");
  if (idIndex < 0 || triggerIndex < 0) throw new Error("fixture shape changed");
  const indent = " ".repeat(lines[triggerIndex]!.indexOf("trigger:"));
  lines.splice(triggerIndex + 1, 0, `${indent}attribute: brightness`);
  return { yaml: lines.join("\n"), triggerLine: triggerIndex + 1 };
}

/** Remove every `range` property, recursively (as in legacyModern.property.test.ts). */
function stripRanges(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripRanges);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (k !== "range") out[k] = stripRanges(v);
    }
    return out;
  }
  return value;
}

describe("Hollow House with attribute on one state trigger (in memory)", () => {
  const before = parseAutomations(original);
  const { yaml, triggerLine } = withAttribute(original);
  const after = parseAutomations(yaml);

  it("adds exactly one unsupported item at the trigger's line and drops supported by 1", () => {
    expect(after.coverage.unsupported).toHaveLength(before.coverage.unsupported.length + 1);
    const added = after.coverage.unsupported.filter((i: CoverageItem) => i.reason === REASON);
    expect(before.coverage.unsupported.filter((i: CoverageItem) => i.reason === REASON)).toEqual([]);
    expect(added).toHaveLength(1);
    expect(added[0]!.automationId).toBe(TARGET_ID);
    expect(added[0]!.range?.start.line).toBe(triggerLine);
    expect(stripRanges(after.coverage.unsupported.filter((i) => i.reason !== REASON))).toEqual(
      stripRanges(before.coverage.unsupported),
    );
    expect(after.coverage.supported).toBe(before.coverage.supported - 1);
  });

  it("leaves every other automation's IR unchanged (ranges removed)", () => {
    expect(after.automations.map((a) => a.id)).toEqual(before.automations.map((a) => a.id));
    const others = (ir: typeof before): unknown =>
      stripRanges(ir.automations.filter((a) => a.id !== TARGET_ID));
    expect(others(after)).toEqual(others(before));
  });
});

/**
 * Parse-to-simulate (task 7.3; Requirements 2.9, 2.14, 3.9, plus the 3.17 condition-step case
 * from design "Parse to simulate"). Public `parseAutomations` and `simulate`, simulator seed 42,
 * as in test/sim/integration.test.ts. Hauntproof output, not an HA result.
 */
const SEED = 42;
const MOTION = "binary_sensor.hall_motion";
const LIGHT = "light.hall";
const DOOR = "binary_sensor.door";

const HALL_LAYOUT: Layout = {
  areas: [
    {
      id: "hall",
      name: "Hall",
      lights: [{ entityId: LIGHT, contributionLux: 350 }],
      luxSensors: [],
      motionSensors: [MOTION],
      doors: [],
    },
  ],
};

const MOTION_ON: EnvCommand = { kind: "Motion", area: "hall", on: true };

function lightWrites(result: SimulationResult): Array<{ time: number; new: string }> {
  return result.trace
    .filter((s) => s.channel === "state" && s.effect?.entityId === LIGHT)
    .map((s) => ({ time: s.time, new: s.effect!.new }));
}

function automationSteps(result: SimulationResult): TraceStep[] {
  return result.trace.filter((s) => s.channel === "automation");
}

describe("parse to simulate with disabled constructs, Hauntproof output, not an HA result", () => {
  console.info(simSeedMessage(SEED, "parse-to-simulate tests"));

  it("a disabled light.turn_on is skipped: the run starts, no light.hall write, opaque_action_skipped", () => {
    const ir = parseAutomations(`- id: motion_light
  mode: single
  triggers:
    - trigger: state
      entity_id: ${MOTION}
      to: "on"
  actions:
    - action: light.turn_on
      target:
        entity_id: ${LIGHT}
      enabled: false
`);
    expect(ir.automations[0]!.actions[0]).toMatchObject({ kind: "opaque", reason: "action disabled (enabled: false)" });

    const result = simulate(ir, [MOTION_ON], { seed: SEED, layout: HALL_LAYOUT });
    expect(result.last?.ok, simSeedMessage(SEED, "last command ok")).toBe(true);
    expect(automationSteps(result).map((s) => s.cause?.runOutcome), simSeedMessage(SEED, "run outcomes")).toEqual([
      "started",
    ]);
    expect(lightWrites(result), simSeedMessage(SEED, "light.hall writes")).toEqual([]);
    expect(result.warnings, simSeedMessage(SEED, "warnings")).toContainEqual(
      expect.objectContaining({
        code: "opaque_action_skipped",
        detail: "opaque action skipped: action disabled (enabled: false)",
      }),
    );
  });

  it("a condition step with enabled: false is skipped and the run continues past it (3.17)", () => {
    const yamlFor = (enabled: string): string => `- id: motion_light
  mode: single
  triggers:
    - trigger: state
      entity_id: ${MOTION}
      to: "on"
  actions:
    - action: light.turn_on
      target:
        entity_id: ${LIGHT}
    - condition: state
      entity_id: ${DOOR}
      state: "on"
      enabled: ${enabled}
    - action: light.turn_off
      target:
        entity_id: ${LIGHT}
`;
    const options = { seed: SEED, layout: HALL_LAYOUT, initialStates: { [DOOR]: "off" } };

    const disabledIr = parseAutomations(yamlFor("false"));
    expect(disabledIr.automations[0]!.actions[1]).toMatchObject({
      kind: "opaque",
      reason: "unsupported action type: condition",
    });
    const disabled = simulate(disabledIr, [MOTION_ON], options);
    expect(disabled.last?.ok, simSeedMessage(SEED, "last command ok")).toBe(true);
    expect(automationSteps(disabled).map((s) => s.cause?.runOutcome), simSeedMessage(SEED, "run outcomes")).toEqual([
      "started",
    ]);
    expect(disabled.warnings, simSeedMessage(SEED, "warnings")).toContainEqual(
      expect.objectContaining({
        code: "opaque_action_skipped",
        detail: "opaque action skipped: unsupported action type: condition",
      }),
    );
    expect(lightWrites(disabled), simSeedMessage(SEED, "light.hall writes")).toEqual([
      { time: 0, new: "on" },
      { time: 0, new: "off" },
    ]);

    const templated = simulate(parseAutomations(yamlFor(`"{{ is_state('input_boolean.away', 'on') }}"`)), [MOTION_ON], options);
    expect(JSON.stringify(templated.trace), simSeedMessage(SEED, "templated enabled: same trace")).toBe(
      JSON.stringify(disabled.trace),
    );
  });

  it("a disabled trigger does not fire on Motion; FireOpaque starts a run with the opaque description", () => {
    const ir = parseAutomations(`- id: motion_light
  mode: single
  triggers:
    - trigger: state
      entity_id: ${MOTION}
      to: "on"
      enabled: false
  actions:
    - action: light.turn_on
      target:
        entity_id: ${LIGHT}
`);
    expect(ir.automations[0]!.triggers[0]).toMatchObject({ kind: "opaque", reason: "trigger disabled (enabled: false)" });

    const motionOnly = simulate(ir, [MOTION_ON], { seed: SEED, layout: HALL_LAYOUT });
    expect(motionOnly.last?.ok, simSeedMessage(SEED, "last command ok")).toBe(true);
    expect(automationSteps(motionOnly), simSeedMessage(SEED, "Motion starts no run")).toEqual([]);

    const fired = simulate(
      ir,
      [MOTION_ON, { kind: "FireOpaque", automationId: "motion_light", triggerIndex: 0 }],
      { seed: SEED, layout: HALL_LAYOUT },
    );
    expect(fired.last?.ok, simSeedMessage(SEED, "last command ok")).toBe(true);
    const steps = automationSteps(fired);
    expect(steps.map((s) => s.cause?.runOutcome), simSeedMessage(SEED, "FireOpaque run outcomes")).toEqual([
      "started",
    ]);
    expect(steps[0]!.event, simSeedMessage(SEED, "fired by FireOpaque")).toMatchObject({
      kind: "EnvCommand",
      command: { kind: "FireOpaque" },
    });
    expect(steps[0]!.cause?.triggerDescription, simSeedMessage(SEED, "trigger description")).toBe(
      "opaque trigger fired by FireOpaque (trigger disabled (enabled: false))",
    );
  });
});

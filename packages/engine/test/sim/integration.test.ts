/// <reference types="node" />
/**
 * Parse-to-simulate integration (task 17.1; Requirements 12.1, 15.4).
 *
 * Hauntproof output, not an HA result. Every trace below comes from the Hauntproof
 * simulator only. No real Home Assistant run is involved; the real-HA columns of
 * fixtures/semantics/README.md stay empty until M9.
 *
 * What this checks: the legacy rendering (`trigger:` / `platform:`, `action:` /
 * `service:`, singular keys) and the modern rendering (`triggers:` / `trigger:`,
 * `actions:` / `action:`) of the S2 and S3 automations, read from disk and run through
 * the public `parseAutomations` and `simulate`, give the same IR (PB-1, compared after
 * removing `range` fields, which hold source positions) and a JSON-identical trace,
 * warnings, `last` result and final state. The IR comparison comes first so a trace
 * match cannot hide an IR difference.
 *
 * It also runs the S3 legacy automation in two other accepted input shapes (a single
 * automation mapping and an `automation:` key with a list) against the modern list.
 *
 * Commands, layout and simulator seed 42 are the same as in the task 15.x fixture
 * tests (fixtures.s2.single.test.ts, fixtures.s2.restart.test.ts, fixtures.s3.test.ts).
 * The modern fixture files are read unchanged.
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseAutomations, simulate, type EnvCommand, type IR, type Layout } from "@hauntproof/engine";
import { simSeedMessage } from "./helpers/seed";

const SEED = 42;
const MOTION = "binary_sensor.hall_motion";
const LIGHT = "light.hall";
const DOOR = "binary_sensor.front_door";
const ALARM = "input_boolean.alarm";

function fixture(name: string): string {
  return fs.readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), "utf8");
}

/** Layout of the S2 fixture tests: the hall motion sensor and the hall light. */
const S2_LAYOUT: Layout = {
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

/** S2: motion on t0, off t3, on t7, then run past the 10 s delay. */
const S2_COMMANDS: readonly EnvCommand[] = [
  { kind: "Motion", area: "hall", on: true },
  { kind: "Advance", deltaMs: 3_000 },
  { kind: "Motion", area: "hall", on: false },
  { kind: "Advance", deltaMs: 4_000 },
  { kind: "Motion", area: "hall", on: true },
  { kind: "Advance", deltaMs: 20_000 },
];

/** S3: door open t0, closed t3, open t4, then run past the 5 s `for:`. No layout, as in fixtures.s3.test.ts. */
const S3_COMMANDS: readonly EnvCommand[] = [
  { kind: "Door", entityId: DOOR, open: true },
  { kind: "Advance", deltaMs: 3_000 },
  { kind: "Door", entityId: DOOR, open: false },
  { kind: "Advance", deltaMs: 1_000 },
  { kind: "Door", entityId: DOOR, open: true },
  { kind: "Advance", deltaMs: 10_000 },
];

/** Remove every `range` property, recursively (PB-1 compares IR without source positions). */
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

/** Guard against a vacuous match: the IR is one supported automation with no errors. */
function expectUsable(ir: IR, label: string): void {
  expect(ir.diagnostics.filter((d) => d.severity === "error"), `${label}: error diagnostics`).toEqual([]);
  expect(ir.automations, `${label}: automation count`).toHaveLength(1);
  expect(ir.coverage.unsupported, `${label}: unsupported constructs`).toEqual([]);
}

/** PB-1 at the IR level: automations, coverage and diagnostics equal after removing ranges. */
function expectSameIr(legacy: IR, modern: IR): void {
  expect(stripRanges(legacy.automations), "PB-1: automations").toEqual(stripRanges(modern.automations));
  expect(stripRanges(legacy.coverage), "PB-1: coverage").toEqual(stripRanges(modern.coverage));
  expect(stripRanges(legacy.diagnostics), "PB-1: diagnostics").toEqual(stripRanges(modern.diagnostics));
}

/** Runs both IRs through `simulate` and asserts JSON-identical results. Returns the modern result. */
function expectSameSimulation(
  legacy: IR,
  modern: IR,
  commands: readonly EnvCommand[],
  layout: Layout | undefined,
): ReturnType<typeof simulate> {
  const options = layout === undefined ? { seed: SEED } : { seed: SEED, layout };
  const a = simulate(legacy, commands, options);
  const b = simulate(modern, commands, options);
  expect(JSON.stringify(a.trace), simSeedMessage(SEED, "trace")).toBe(JSON.stringify(b.trace));
  expect(JSON.stringify(a.warnings), simSeedMessage(SEED, "warnings")).toBe(JSON.stringify(b.warnings));
  expect(JSON.stringify(a.last), simSeedMessage(SEED, "last")).toBe(JSON.stringify(b.last));
  expect(JSON.stringify(a.finalState), simSeedMessage(SEED, "finalState")).toBe(JSON.stringify(b.finalState));
  return b;
}

/** Times of automation steps with their run outcome, to show the shared trace is not empty. */
function automationSteps(result: ReturnType<typeof simulate>): Array<{ time: number; runOutcome?: string }> {
  return result.trace
    .filter((s) => s.channel === "automation")
    .map((s) => ({ time: s.time, runOutcome: s.cause?.runOutcome }));
}

function lightOffTimes(result: ReturnType<typeof simulate>): number[] {
  return result.trace
    .filter((s) => s.channel === "state" && s.effect?.entityId === LIGHT && s.effect.new === "off")
    .map((s) => s.time);
}

describe("parse-to-simulate integration, legacy vs modern (PB-1 at the simulator level), Hauntproof output, not an HA result", () => {
  it("S2 single: legacy and modern renderings give the same IR and an identical trace", () => {
    const legacy = parseAutomations(fixture("s2-single.legacy.yaml"));
    const modern = parseAutomations(fixture("s2-single.yaml"));
    expectUsable(legacy, "legacy");
    expectUsable(modern, "modern");
    expectSameIr(legacy, modern);

    const result = expectSameSimulation(legacy, modern, S2_COMMANDS, S2_LAYOUT);
    expect(result.last?.ok, simSeedMessage(SEED, "last command ok")).toBe(true);
    expect(automationSteps(result), simSeedMessage(SEED)).toEqual([
      { time: 0, runOutcome: "started" },
      { time: 7_000, runOutcome: "ignored_already_running" },
    ]);
    expect(lightOffTimes(result), simSeedMessage(SEED)).toEqual([10_000]);
  });

  it("S2 restart: legacy (target.entity_id) and modern renderings give the same IR and an identical trace", () => {
    const legacy = parseAutomations(fixture("s2-restart.legacy.yaml"));
    const modern = parseAutomations(fixture("s2-restart.yaml"));
    expectUsable(legacy, "legacy");
    expectUsable(modern, "modern");
    expectSameIr(legacy, modern);

    const result = expectSameSimulation(legacy, modern, S2_COMMANDS, S2_LAYOUT);
    expect(result.last?.ok, simSeedMessage(SEED, "last command ok")).toBe(true);
    expect(automationSteps(result), simSeedMessage(SEED)).toEqual([
      { time: 0, runOutcome: "started" },
      { time: 7_000, runOutcome: "restarted" },
    ]);
    expect(lightOffTimes(result), simSeedMessage(SEED)).toEqual([17_000]);
  });

  it("S3: legacy and modern renderings give the same IR and an identical trace", () => {
    const legacy = parseAutomations(fixture("s3.legacy.yaml"));
    const modern = parseAutomations(fixture("s3.yaml"));
    expectUsable(legacy, "legacy");
    expectUsable(modern, "modern");
    expectSameIr(legacy, modern);

    const result = expectSameSimulation(legacy, modern, S3_COMMANDS, undefined);
    expect(result.last?.ok, simSeedMessage(SEED, "last command ok")).toBe(true);
    expect(automationSteps(result), simSeedMessage(SEED)).toEqual([{ time: 9_000, runOutcome: "started" }]);
    expect(result.finalState[ALARM], simSeedMessage(SEED)).toBe("on");
  });
});

describe("parse-to-simulate integration, other input shapes, Hauntproof output, not an HA result", () => {
  // The S3 legacy automation from s3.legacy.yaml, as a single automation mapping.
  const S3_LEGACY_MAPPING = `id: s3_door_alarm
alias: S3 door open for 5 s turns the alarm on
mode: single
trigger:
  - platform: state
    entity_id: binary_sensor.front_door
    to: "on"
    for: "00:00:05"
action:
  - service: input_boolean.turn_on
    entity_id: input_boolean.alarm
`;

  // The same automation under an `automation:` key whose value is a list.
  const S3_LEGACY_AUTOMATION_KEY = `automation:
  - id: s3_door_alarm
    alias: S3 door open for 5 s turns the alarm on
    mode: single
    trigger:
      - platform: state
        entity_id: binary_sensor.front_door
        to: "on"
        for: "00:00:05"
    action:
      - service: input_boolean.turn_on
        entity_id: input_boolean.alarm
`;

  it.each([
    ["a single automation mapping", S3_LEGACY_MAPPING],
    ["an automation: key with a list", S3_LEGACY_AUTOMATION_KEY],
  ])("S3 legacy as %s matches the modern top-level list in IR and trace", (_shape, text) => {
    const other = parseAutomations(text);
    const modern = parseAutomations(fixture("s3.yaml"));
    expectUsable(other, "other shape");
    expectSameIr(other, modern);

    const result = expectSameSimulation(other, modern, S3_COMMANDS, undefined);
    expect(automationSteps(result), simSeedMessage(SEED)).toEqual([{ time: 9_000, runOutcome: "started" }]);
  });
});

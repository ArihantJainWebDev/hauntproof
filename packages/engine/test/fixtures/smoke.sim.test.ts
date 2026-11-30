/**
 * Scripted simulator smoke test (task 7.3). Requirements 13.9, 13.10, 15.1–15.14.
 *
 * Fixed commands, seed 42, environment model enabled. This is Hauntproof output for two
 * scripted runs per house. It is not an explorer search, it says nothing about Home
 * Assistant, and it does not read or change expected.json.
 */
import { describe, expect, it } from "vitest";
import {
  collectKnownEntities,
  createEnvironmentModel,
  DEFAULT_ASSUMPTIONS,
  parseHouseSpec,
  runMonitors,
  simulate,
} from "../../src/index";
import type {
  EnvCommand,
  Layout,
  Monitor,
  MonitorResult,
  SimulationResult,
  TraceStep,
} from "../../src/index";
import { loadHouse } from "./helpers/samples";

const SEED = 42;
const LIVING_LIGHT = "light.living_room";
const HALLWAY_LIGHT = "light.hallway";
const HALLWAY_MOTION = "binary_sensor.hallway_motion";

/** The fixtures encode no initial states (D-6); every other entity takes the simulator default. */
const SMOKE_INITIAL_STATES: Readonly<Record<string, string>> = {
  "light.living_room": "off",
  "light.hallway": "off",
  "binary_sensor.living_room_motion": "off",
  "binary_sensor.hallway_motion": "off",
  "person.alex": "home",
  "person.sam": "home",
  "lock.front_door": "unlocked",
  "sensor.living_room_lux": "5",
};

const LUX_SEQUENCE: EnvCommand[] = [
  { kind: "SetAmbient", area: "living_room", level: "dark" },
  { kind: "Motion", area: "living_room", on: true },
  { kind: "Advance", deltaMs: 60_000 },
];

const HALLWAY_SEQUENCE: EnvCommand[] = [
  { kind: "Motion", area: "hallway", on: true },
  { kind: "Advance", deltaMs: 3_000 },
  { kind: "Motion", area: "hallway", on: false },
  { kind: "Advance", deltaMs: 4_000 },
  { kind: "Motion", area: "hallway", on: true },
  { kind: "Advance", deltaMs: 120_000 },
];

interface SmokeRun {
  readonly result: SimulationResult;
  readonly monitors: MonitorResult;
  readonly finalTime: number;
}

function asLayout(value: unknown): Layout {
  if (typeof value !== "object" || value === null || !Array.isArray((value as { areas?: unknown }).areas)) {
    throw new Error("layout.json must be an object with an `areas` array");
  }
  return value as Layout;
}

/** Simulated time at the end of the commands: the run starts at 0 and only Advance moves time. */
function endOfCommands(commands: readonly EnvCommand[], trace: readonly TraceStep[]): number {
  let t = 0;
  for (const c of commands) if (c.kind === "Advance" && typeof c.deltaMs === "number") t += c.deltaMs;
  const lastStep = trace[trace.length - 1];
  return Math.max(t, lastStep?.time ?? 0);
}

/** Automation_Flip: a step with a cause and an effect on the entity whose old state differs from the new one. */
function flips(trace: readonly TraceStep[], entityId: string): TraceStep[] {
  return trace.filter(
    (s) =>
      s.cause !== undefined &&
      s.effect !== undefined &&
      s.effect.entityId === entityId &&
      s.effect.old !== null &&
      s.effect.old !== s.effect.new,
  );
}

function describeFlips(trace: readonly TraceStep[], entityId: string): string {
  const list = flips(trace, entityId).map((s) => `${s.time}:${s.effect!.new}`);
  return list.length === 0 ? "(none)" : list.join(", ");
}

function monitorLabel(m: Monitor | "oscillation" | "runaway_loop"): string {
  return typeof m === "string" ? m : m.kind;
}

function run(house: string, label: string, commands: EnvCommand[]): SmokeRun {
  const { ir, houseEars, layout: rawLayout } = loadHouse(house);
  const layout = asLayout(rawLayout);
  const spec = parseHouseSpec(houseEars, collectKnownEntities(ir, layout));
  const created = createEnvironmentModel(layout, { ...DEFAULT_ASSUMPTIONS, environmentEnabled: true });
  if (!created.ok) throw new Error(`createEnvironmentModel failed: ${JSON.stringify(created.error)}`);
  const result = simulate(ir, commands, {
    seed: SEED,
    layout,
    initialStates: { ...SMOKE_INITIAL_STATES },
    environment: created.model,
  });
  const finalTime = endOfCommands(commands, result.trace);
  const monitors = runMonitors(spec.monitors, result.trace, { ...SMOKE_INITIAL_STATES }, undefined, finalTime);

  const lines = [
    `Hauntproof output, ${house}, ${label}, seed ${SEED}, final time ${finalTime} ms, ${result.trace.length} steps`,
    `  ${LIVING_LIGHT} flips: ${describeFlips(result.trace, LIVING_LIGHT)}`,
    `  ${HALLWAY_LIGHT} flips: ${describeFlips(result.trace, HALLWAY_LIGHT)}`,
    `  violations: ${monitors.violations.length === 0 ? "(none)" : ""}`,
    ...monitors.violations.map(
      (v) => `    [${monitorLabel(v.monitor)}] step ${v.stepIndex} t=${v.time}: ${v.sentence}`,
    ),
    `  warnings: ${result.warnings.length === 0 ? "(none)" : JSON.stringify(result.warnings)}`,
    `  last ApplyResult: ${JSON.stringify(result.last)}`,
  ];
  console.log(lines.join("\n"));
  return { result, monitors, finalTime };
}

/** Automation-caused steps that set the hallway light off while hallway motion is on. */
function hallwayOffWhileMotion(trace: readonly TraceStep[]): TraceStep[] {
  const states: Record<string, string> = { ...SMOKE_INITIAL_STATES };
  const hits: TraceStep[] = [];
  for (const s of trace) {
    if (
      s.cause !== undefined &&
      s.effect?.entityId === HALLWAY_LIGHT &&
      s.effect.new === "off" &&
      states[HALLWAY_MOTION] === "on"
    ) {
      hits.push(s);
    }
    if (s.effect !== undefined) states[s.effect.entityId] = s.effect.new;
  }
  return hits;
}

describe("Hauntproof output: Hollow House scripted smoke runs (seed 42)", () => {
  it("Lux_Sequence: light.living_room flips more than 4 times and a violation names it (Req 15.5, 15.6, 15.7)", () => {
    const { result, monitors } = run("hollow-house", "Lux_Sequence", LUX_SEQUENCE);
    expect(result.last?.ok, "Hauntproof output: last command applied").toBe(true);
    expect(flips(result.trace, LIVING_LIGHT).length, "Hauntproof output: light.living_room flips").toBeGreaterThan(4);
    expect(
      monitors.violations.some((v) => v.sentence.includes(LIVING_LIGHT)),
      "Hauntproof output: a violation names light.living_room",
    ).toBe(true);
  });

  it("Hallway_Sequence: an automation turns light.hallway off while hallway motion is on, and the Invariant reports it (Req 15.8, 15.9)", () => {
    const { result, monitors } = run("hollow-house", "Hallway_Sequence", HALLWAY_SEQUENCE);
    expect(result.last?.ok, "Hauntproof output: last command applied").toBe(true);
    expect(
      hallwayOffWhileMotion(result.trace).length,
      "Hauntproof output: automation-caused light.hallway off while motion on",
    ).toBeGreaterThan(0);
    expect(
      monitors.violations.some(
        (v) => typeof v.monitor !== "string" && v.monitor.kind === "Invariant" && v.sentence.includes(HALLWAY_LIGHT),
      ),
      "Hauntproof output: the Invariant (WHILE) sentence is reported",
    ).toBe(true);
  });
});

describe("Hauntproof output: Quiet House scripted smoke runs (seed 42)", () => {
  it("Lux_Sequence: light.living_room flips at most once and no violation is reported (Req 15.10, 15.11)", () => {
    const { result, monitors } = run("quiet-house", "Lux_Sequence", LUX_SEQUENCE);
    expect(result.last?.ok, "Hauntproof output: last command applied").toBe(true);
    expect(flips(result.trace, LIVING_LIGHT).length, "Hauntproof output: light.living_room flips").toBeLessThanOrEqual(1);
    expect(monitors.violations, "Hauntproof output: violations").toEqual([]);
  });

  it("Hallway_Sequence: no violation is reported (Req 15.11)", () => {
    const { result, monitors } = run("quiet-house", "Hallway_Sequence", HALLWAY_SEQUENCE);
    expect(result.last?.ok, "Hauntproof output: last command applied").toBe(true);
    expect(monitors.violations, "Hauntproof output: violations").toEqual([]);
  });
});

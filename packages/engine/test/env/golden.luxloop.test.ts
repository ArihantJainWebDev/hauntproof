/// <reference types="node" />
/**
 * Golden trace for the Hollow House lux feedback loop, environment model enabled.
 *
 * Hauntproof output, not an HA result.
 *
 * fixtures/golden/lux-loop.trace.json is written only by this test, from real simulator
 * output, when the update flag is set:
 *
 *   UPDATE_GOLDEN=1 pnpm -F engine exec vitest --run test/env/golden.luxloop.test.ts
 *
 * Never hand-edit the file. Without the flag the test compares the current output with
 * the stored file, and a missing file fails the test instead of being written.
 *
 * Inputs: fixtures/samples/hollow-house/automations.yaml and layout.json (read from disk,
 * through `parseAutomations`, then `simulate`), default assumptions with the environment
 * model enabled, simulator seed 42. The fixtures encode no initial states (D-6), so the
 * run uses the same initial states as the scripted smoke test in
 * test/fixtures/smoke.sim.test.ts.
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  createEnvironmentModel,
  DEFAULT_ASSUMPTIONS,
  parseAutomations,
  simulate,
  type EnvCommand,
  type Layout,
  type SimulationResult,
  type TraceStep,
} from "@hauntproof/engine";
import { simSeedMessage } from "../sim/helpers/seed";

const LABEL = "Hauntproof output, not an HA result";
const UPDATE = process.env["UPDATE_GOLDEN"] === "1";
const SEED = 42;
const FIXTURE = "hollow-house";
const GOLDEN = "lux-loop.trace.json";
const LIGHT = "light.living_room";

const INITIAL_STATES: Readonly<Record<string, string>> = {
  "light.living_room": "off",
  "light.hallway": "off",
  "binary_sensor.living_room_motion": "off",
  "binary_sensor.hallway_motion": "off",
  "person.alex": "home",
  "person.sam": "home",
  "lock.front_door": "unlocked",
  "sensor.living_room_lux": "5",
};

const COMMANDS: readonly EnvCommand[] = [
  { kind: "SetAmbient", area: "living_room", level: "dark" },
  { kind: "Motion", area: "living_room", on: true },
  { kind: "Advance", deltaMs: 20_000 },
];

function samplePath(name: string): string {
  return fileURLToPath(new URL(`../../../../fixtures/samples/${FIXTURE}/${name}`, import.meta.url));
}

function goldenPath(): string {
  return fileURLToPath(new URL(`../../../../fixtures/golden/${GOLDEN}`, import.meta.url));
}

function readText(path: string): string {
  return fs.readFileSync(path, "utf8").replace(/\r\n/g, "\n");
}

function loadLayout(): Layout {
  const value = JSON.parse(readText(samplePath("layout.json"))) as unknown;
  if (typeof value !== "object" || value === null || !Array.isArray((value as { areas?: unknown }).areas)) {
    throw new Error("layout.json must be an object with an `areas` array");
  }
  return value as Layout;
}

interface Run {
  readonly layout: Layout;
  readonly result: SimulationResult;
}

function run(): Run {
  const ir = parseAutomations(readText(samplePath("automations.yaml")));
  const layout = loadLayout();
  const created = createEnvironmentModel(layout, { ...DEFAULT_ASSUMPTIONS, environmentEnabled: true });
  if (!created.ok) throw new Error(`createEnvironmentModel failed: ${JSON.stringify(created.error)}`);
  const result = simulate(ir, COMMANDS, {
    seed: SEED,
    layout,
    initialStates: { ...INITIAL_STATES },
    environment: created.model,
  });
  return { layout, result };
}

/** Renders the golden payload: 2-space indent, trailing newline. */
function render({ layout, result }: Run): string {
  const payload = {
    label: LABEL,
    fixture: FIXTURE,
    seed: SEED,
    commands: COMMANDS,
    layout,
    initialStates: INITIAL_STATES,
    trace: result.trace,
    finalState: result.finalState,
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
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

describe("Hollow House lux-loop golden trace (Hauntproof output, not an HA result)", () => {
  const current = run();

  it(`${GOLDEN} matches the current simulator output`, () => {
    const actual = render(current);
    const path = goldenPath();
    if (UPDATE) {
      fs.mkdirSync(fileURLToPath(new URL("../../../../fixtures/golden/", import.meta.url)), { recursive: true });
      fs.writeFileSync(path, actual, "utf8");
      return;
    }
    expect(fs.existsSync(path), `${path} is missing; regenerate with UPDATE_GOLDEN=1`).toBe(true);
    const stored = readText(path);
    expect(JSON.parse(stored).label).toBe(LABEL);
    expect(actual, simSeedMessage(SEED, `${GOLDEN} differs from simulator output`)).toBe(stored);
  });

  it(`${LIGHT} flips more than 4 times`, () => {
    const lightFlips = flips(current.result.trace, LIGHT);
    console.log(
      `Hauntproof output, seed ${SEED}: ${LIGHT} flips at ${lightFlips.map((s) => `${s.time}:${s.effect!.new}`).join(", ")}`,
    );
    expect(current.result.last?.ok, simSeedMessage(SEED, "last command applied")).toBe(true);
    expect(lightFlips.length, simSeedMessage(SEED, `${LIGHT} flips`)).toBeGreaterThan(4);
  });
});

/// <reference types="node" />
/**
 * Golden traces for the S2 and S3 semantics fixtures (task 17.2).
 * Requirements 12.1, 17.1, 17.2, 17.3.
 *
 * Hauntproof output, not an HA result.
 *
 * Each golden file in fixtures/semantics/ is written only by this test, from real
 * simulator output, when the update flag is set:
 *
 *   UPDATE_GOLDEN=1 pnpm -F engine exec vitest --run test/sim/golden.test.ts
 *
 * Never hand-edit the files. Without the flag the test compares the current output with
 * the stored file, and a missing file fails the test instead of being written.
 *
 * Inputs: the modern fixture YAML in test/sim/fixtures/ (read from disk, through
 * `parseAutomations`, then `simulate`), with the same commands, layout and simulator seed
 * as the fixture tests 15.1 to 15.3. No real Home Assistant result exists for these
 * scenarios; the real-HA columns of fixtures/semantics/README.md stay empty until M9.
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseAutomations, simulate, type EnvCommand, type Layout } from "@hauntproof/engine";
import { simSeedMessage } from "./helpers/seed";

const LABEL = "Hauntproof output, not an HA result";
const UPDATE = process.env["UPDATE_GOLDEN"] === "1";
const SEED = 42;

const MOTION = "binary_sensor.hall_motion";
const LIGHT = "light.hall";
const DOOR = "binary_sensor.front_door";

/** Layout used by the S2 fixture tests (15.1, 15.2). */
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

/** Motion on t0, off t3, on t7, then run past t17 (tests 15.1, 15.2). */
const S2_COMMANDS: readonly EnvCommand[] = [
  { kind: "Motion", area: "hall", on: true },
  { kind: "Advance", deltaMs: 3_000 },
  { kind: "Motion", area: "hall", on: false },
  { kind: "Advance", deltaMs: 4_000 },
  { kind: "Motion", area: "hall", on: true },
  { kind: "Advance", deltaMs: 20_000 },
];

/** Door open t0, closed t3, open t4, then run to t14 (test 15.3). */
const S3_COMMANDS: readonly EnvCommand[] = [
  { kind: "Door", entityId: DOOR, open: true },
  { kind: "Advance", deltaMs: 3_000 },
  { kind: "Door", entityId: DOOR, open: false },
  { kind: "Advance", deltaMs: 1_000 },
  { kind: "Door", entityId: DOOR, open: true },
  { kind: "Advance", deltaMs: 10_000 },
];

interface GoldenCase {
  readonly golden: string;
  readonly fixture: string;
  readonly commands: readonly EnvCommand[];
  readonly layout?: Layout;
}

const CASES: readonly GoldenCase[] = [
  { golden: "S2-single.trace.json", fixture: "s2-single.yaml", commands: S2_COMMANDS, layout: S2_LAYOUT },
  { golden: "S2-restart.trace.json", fixture: "s2-restart.yaml", commands: S2_COMMANDS, layout: S2_LAYOUT },
  // Test 15.3 runs S3 without a layout; the golden run does the same.
  { golden: "S3.trace.json", fixture: "s3.yaml", commands: S3_COMMANDS },
];

function fixturePath(name: string): string {
  return fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
}

function goldenPath(name: string): string {
  return fileURLToPath(new URL(`../../../../fixtures/semantics/${name}`, import.meta.url));
}

/** Runs the fixture and renders the golden payload: 2-space indent, trailing newline. */
function render(c: GoldenCase): string {
  const ir = parseAutomations(fs.readFileSync(fixturePath(c.fixture), "utf8"));
  const options = c.layout === undefined ? { seed: SEED } : { seed: SEED, layout: c.layout };
  const result = simulate(ir, c.commands, options);
  const payload = {
    label: LABEL,
    fixture: `packages/engine/test/sim/fixtures/${c.fixture}`,
    seed: SEED,
    layout: c.layout ?? null,
    commands: c.commands,
    trace: result.trace,
    warnings: result.warnings,
    last: result.last ?? null,
    finalState: result.finalState,
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

describe("S2 and S3 golden traces (Hauntproof output, not an HA result)", () => {
  for (const c of CASES) {
    it(`${c.golden} matches the current simulator output`, () => {
      const actual = render(c);
      const path = goldenPath(c.golden);
      if (UPDATE) {
        fs.writeFileSync(path, actual, "utf8");
        return;
      }
      expect(fs.existsSync(path), `${path} is missing; regenerate with UPDATE_GOLDEN=1`).toBe(true);
      const stored = fs.readFileSync(path, "utf8").replace(/\r\n/g, "\n");
      expect(JSON.parse(stored).label).toBe(LABEL);
      expect(actual, simSeedMessage(SEED, `${c.golden} differs from simulator output`)).toBe(stored);
    });
  }
});

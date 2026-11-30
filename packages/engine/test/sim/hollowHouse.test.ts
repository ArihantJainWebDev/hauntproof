/// <reference types="node" />
// Hollow House simulator smoke test (Requirement 15.4).
//
// Hauntproof output, not an HA result. The fixture is read from the repository-root
// `fixtures/samples/hollow-house/` and run through the public `parseAutomations`, then
// `simulate`. No environment model is attached: this checks the M2 simulator only.
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseAutomations, simulate, type EnvCommand, type Layout } from "@hauntproof/engine";
import { simSeedMessage } from "./helpers/seed";

const HOUSE_DIR = new URL("../../../../fixtures/samples/hollow-house/", import.meta.url);
const SEED = 42;

function readFixture(name: string): string {
  return fs.readFileSync(fileURLToPath(new URL(name, HOUSE_DIR)), "utf8").replace(/\r\n/g, "\n");
}

const COMMANDS: readonly EnvCommand[] = [
  { kind: "Motion", area: "hallway", on: true },
  { kind: "Advance", deltaMs: 5_000 },
  { kind: "SetAmbient", area: "living_room", level: "dark" },
  { kind: "Motion", area: "hallway", on: false },
  { kind: "Advance", deltaMs: "to_next_timer" },
];

describe("Hollow House simulator smoke test", () => {
  // Requirement 15.4: `simulate` applies the commands in order with no SimError,
  // and virtual time in the trace is non-decreasing.
  it("simulates a short command list with no SimError and a non-decreasing trace", () => {
    const ir = parseAutomations(readFixture("automations.yaml"));
    const layout = JSON.parse(readFixture("layout.json")) as Layout;
    const result = simulate(ir, COMMANDS, { seed: SEED, layout });
    const msg = simSeedMessage(SEED, `Hollow House commands ${JSON.stringify(COMMANDS)}`);

    expect(result.last, msg).toBeDefined();
    expect(result.last, msg).toMatchObject({ ok: true });
    expect(result.trace.length, msg).toBeGreaterThan(0);
    for (let i = 1; i < result.trace.length; i++) {
      expect(result.trace[i].time, `${msg} step ${i}`).toBeGreaterThanOrEqual(result.trace[i - 1].time);
    }
  });
});

import fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { createSimulator } from "../../src/sim/simulator";
import type { EnvironmentPort, SimError, Simulator } from "../../src/sim/types";
import type { EnvCommand, IR, Layout } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { ADVANCE_DELTAS, houseWithCommandsArb } from "./helpers/commands";
import { DELAY_MS, FOR_MS, houseArb, type GeneratedHouse } from "./helpers/houseGen";
import { simSeedArb, simSeedMessage } from "./helpers/seed";
import { createStubPort } from "./helpers/stubPort";

// Sanity checks for the task 8.1 helpers. They check the helpers, not simulator
// semantics: generated houses build, generated commands pass validation, and the stub
// port is deterministic.

/** Errors that mean a generated command was invalid for its house. */
const VALIDATION_CODES: ReadonlySet<SimError["code"]> = new Set([
  "unknown_area",
  "unknown_automation",
  "not_an_opaque_trigger",
  "negative_advance",
]);

/** Outcomes observed across all generated runs, reported after the suite. */
const observed = { runs: 0, commandsApplied: 0, quiescentOnly: 0, runaway: 0, internalInvariant: 0, otherError: 0 };

afterAll(() => {
  console.info(`helpers.sanity observed outcomes: ${JSON.stringify(observed)}`);
});

function build(house: GeneratedHouse, seed: number, environment?: EnvironmentPort): Simulator {
  const made = createSimulator(house.ir, {
    seed,
    layout: house.layout,
    initialStates: house.initialStates,
    ...(environment !== undefined ? { environment } : {}),
  });
  expect(made.ok, simSeedMessage(seed, `createSimulator failed: ${made.ok ? "" : JSON.stringify(made.error)}`)).toBe(
    true,
  );
  if (!made.ok) throw new Error("unreachable: asserted above");
  return made.sim;
}

/** Applies commands in order, stopping at the first error or runaway. */
function applyAll(sim: Simulator, commands: readonly EnvCommand[], seed: number): void {
  observed.runs += 1;
  for (let i = 0; i < commands.length; i += 1) {
    const cmd = commands[i]!;
    const res = sim.apply(cmd);
    observed.commandsApplied += 1;
    if (!res.ok) {
      expect(
        VALIDATION_CODES.has(res.error.code),
        simSeedMessage(seed, `command ${i} ${JSON.stringify(cmd)} failed validation: ${JSON.stringify(res.error)}`),
      ).toBe(false);
      if (res.error.code === "internal_invariant") observed.internalInvariant += 1;
      else observed.otherError += 1;
      return;
    }
    if (res.outcome.kind === "runaway") {
      observed.runaway += 1;
      return;
    }
  }
  observed.quiescentOnly += 1;
}

function durationsOf(ir: IR): number[] {
  const out: number[] = [];
  for (const a of ir.automations) {
    for (const t of a.triggers) if (t.kind !== "opaque" && t.for !== undefined) out.push(t.for);
    for (const act of a.actions) if (act.kind === "delay") out.push(act.duration);
  }
  return out;
}

describe("simulator test helpers (task 8.1)", () => {
  it("generated houses build a simulator: never invalid_duration or duplicate_automation_id", () => {
    fc.assert(
      fc.property(houseArb(), simSeedArb, (house, seed) => {
        const allowed: readonly number[] = [...FOR_MS, ...DELAY_MS];
        for (const d of durationsOf(house.ir)) {
          expect(Number.isFinite(d) && d >= 0 && allowed.includes(d), simSeedMessage(seed, `duration ${d}`)).toBe(true);
        }
        const made = createSimulator(house.ir, { seed, layout: house.layout, initialStates: house.initialStates });
        expect(made.ok ? "ok" : made.error.code, simSeedMessage(seed, "createSimulator")).toBe("ok");
      }),
      fcConfig,
    );
  });

  it("generated command lists apply without a validation error, with and without the stub port", () => {
    fc.assert(
      fc.property(houseWithCommandsArb(), simSeedArb, fc.boolean(), ({ house, commands }, seed, withPort) => {
        for (const cmd of commands) {
          if (cmd.kind === "Advance") {
            expect(ADVANCE_DELTAS.includes(cmd.deltaMs), simSeedMessage(seed, `Advance ${cmd.deltaMs}`)).toBe(true);
          }
        }
        const port = withPort ? createStubPort({ layout: house.layout }).port : undefined;
        applyAll(build(house, seed, port), commands, seed);
      }),
      fcConfig,
    );
  });

  it("the stub port is deterministic: same inputs give identical traces, warnings, states and port calls", () => {
    fc.assert(
      fc.property(houseWithCommandsArb(), simSeedArb, ({ house, commands }, seed) => {
        const runOnce = (): string => {
          const stub = createStubPort({
            layout: house.layout,
            reports: house.pools.luxSensors.map((entityId, i) => ({ at: 3_000 + i * 1_000, entityId, value: 400 })),
          });
          const sim = build(house, seed, stub.port);
          for (const cmd of commands) {
            const res = sim.apply(cmd);
            if (!res.ok || res.outcome.kind === "runaway") break;
          }
          return JSON.stringify({
            trace: sim.trace,
            warnings: sim.warnings,
            snapshot: sim.snapshot(),
            calls: stub.calls,
            scheduled: stub.scheduled,
          });
        };
        expect(runOnce(), simSeedMessage(seed, "second run differs")).toBe(runOnce());
      }),
      fcConfig,
    );
  });

  it("the stub port turns SetAmbient and scripted steps into sensor reports", () => {
    const layout: Layout = {
      areas: [
        {
          id: "living",
          name: "Living",
          lights: [{ entityId: "light.living", contributionLux: 350 }],
          luxSensors: ["sensor.living_lux"],
          motionSensors: ["binary_sensor.living_motion"],
          doors: [],
        },
      ],
    };
    const ir: IR = { automations: [], coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] };
    const seed = 7;
    const stub = createStubPort({ layout, reports: [{ at: 3_000, entityId: "sensor.living_lux", value: 42 }] });
    const made = createSimulator(ir, { seed, layout, environment: stub.port });
    expect(made.ok, simSeedMessage(seed)).toBe(true);
    if (!made.ok) return;
    const sim = made.sim;

    expect(sim.apply({ kind: "SetAmbient", area: "living", level: "dark" }).ok, simSeedMessage(seed)).toBe(true);
    expect(sim.getState("sensor.living_lux"), simSeedMessage(seed)).toBe("5");
    expect(sim.apply({ kind: "Advance", deltaMs: 5_000 }).ok, simSeedMessage(seed)).toBe(true);
    expect(sim.getState("sensor.living_lux"), simSeedMessage(seed)).toBe("42");

    const sensorSteps = sim.trace.filter((s) => s.channel === "sensor").map((s) => ({ time: s.time, event: s.event }));
    expect(sensorSteps, simSeedMessage(seed)).toEqual([
      { time: 0, event: { kind: "SensorReport", entityId: "sensor.living_lux", value: 5 } },
      { time: 3_000, event: { kind: "SensorReport", entityId: "sensor.living_lux", value: 42 } },
    ]);
    expect(stub.calls.map((c) => c.hook), simSeedMessage(seed)).toEqual([
      "onEnvCommand",
      "onStateChanged",
      "onStateChanged",
    ]);
  });
});

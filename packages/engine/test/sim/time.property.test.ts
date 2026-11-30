import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createSimulator } from "../../src/sim/simulator";
import type { EnvironmentPort } from "../../src/sim/types";
import type { EnvCommand } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { houseWithCommandsArb } from "./helpers/commands";
import type { GeneratedHouse } from "./helpers/houseGen";
import { simSeedArb, simSeedMessage } from "./helpers/seed";
import { createStubPort } from "./helpers/stubPort";

// Property 2: non-decreasing time (PB-4).
// Source: .kiro/specs/temporal-simulator/design.md, "Property 2", and tasks.md, task 10.3.

/**
 * Builds a simulator for `house`, applies `commands` in order and checks after every
 * `apply` that `sim.now` did not decrease. Stops after the first error or runaway, as
 * `simulate` does. Then checks the whole trace: `trace[i].index === i` and
 * `trace[i].time <= trace[i + 1].time`.
 */
function checkNonDecreasingTime(
  house: GeneratedHouse,
  commands: readonly EnvCommand[],
  seed: number,
  environment?: EnvironmentPort,
): void {
  const made = createSimulator(house.ir, {
    seed,
    layout: house.layout,
    initialStates: house.initialStates,
    ...(environment !== undefined ? { environment } : {}),
  });
  expect(made.ok ? "ok" : JSON.stringify(made.error), simSeedMessage(seed, "createSimulator")).toBe("ok");
  if (!made.ok) return;
  const sim = made.sim;

  let previousNow = sim.now;
  expect(previousNow, simSeedMessage(seed, "initial now")).toBe(0);
  for (let i = 0; i < commands.length; i += 1) {
    const cmd = commands[i]!;
    const res = sim.apply(cmd);
    const now = sim.now;
    expect(
      now >= previousNow,
      simSeedMessage(seed, `PB-4: sim.now decreased from ${previousNow} to ${now} on command ${i} ${JSON.stringify(cmd)}`),
    ).toBe(true);
    previousNow = now;
    if (!res.ok || res.outcome.kind === "runaway") break;
  }

  const trace = sim.trace;
  for (let i = 0; i < trace.length; i += 1) {
    const step = trace[i]!;
    expect(step.index, simSeedMessage(seed, `trace[${i}].index`)).toBe(i);
    if (i + 1 < trace.length) {
      const next = trace[i + 1]!;
      expect(
        step.time <= next.time,
        simSeedMessage(seed, `PB-4: trace[${i}].time ${step.time} > trace[${i + 1}].time ${next.time}`),
      ).toBe(true);
    }
  }
}

describe("Property 2: non-decreasing time (PB-4)", () => {
  /** **Validates: Requirements 2.2, 2.3** */
  it("trace times are non-decreasing, indexes match positions and sim.now never decreases (no environment port)", () => {
    fc.assert(
      fc.property(houseWithCommandsArb(), simSeedArb, ({ house, commands }, seed) => {
        checkNonDecreasingTime(house, commands, seed);
      }),
      fcConfig,
    );
  });

  /** **Validates: Requirements 2.2, 2.3** */
  it("trace times are non-decreasing, indexes match positions and sim.now never decreases (stub environment port)", () => {
    fc.assert(
      fc.property(houseWithCommandsArb(), simSeedArb, ({ house, commands }, seed) => {
        // A fresh stub per simulator: the stub keeps per-run state.
        const stub = createStubPort({
          layout: house.layout,
          reports: house.pools.luxSensors.map((entityId, i) => ({ at: 3_000 + i * 1_000, entityId, value: 400 })),
        });
        checkNonDecreasingTime(house, commands, seed, stub.port);
      }),
      fcConfig,
    );
  });
});

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { simulate, type OrderingPolicy, type SimulationResult } from "../../src/sim/index";
import type { EnvironmentPort } from "../../src/sim/types";
import type { EnvCommand, TimeMs } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { houseWithCommandsArb } from "./helpers/commands";
import type { GeneratedHouse } from "./helpers/houseGen";
import { simSeedArb, simSeedMessage } from "./helpers/seed";
import { createStubPort } from "./helpers/stubPort";

// Property 19: ordering-policy robustness.
// Source: .kiro/specs/temporal-simulator/design.md, "Property 19", requirements.md 3.6,
// and tasks.md, task 13.3.
//
// The default policy AOrdFifo encodes assumptions A-ORD (b) and A-ORD-3; neither is a
// Home Assistant fact. This test injects a different, test-only policy through the
// public `SimulatorOptions.ordering` option and checks only that the simulator stays
// well behaved under it. It deliberately asserts nothing about outcomes matching
// AOrdFifo: a different policy may change which runs start, are ignored or write.

/**
 * Test-only LIFO policy. Same-instant events are processed newest first, and runs
 * started by one event start in reverse IR order. The key still orders by time first,
 * so virtual time cannot go backwards.
 */
function createLifoPolicy(): OrderingPolicy {
  return {
    id: "test-LIFO",
    keyFor(now: TimeMs, seq: number): readonly [time: TimeMs, order: number] {
      return [now, -seq] as const;
    },
    orderMatches<T extends { automationIndex: number; triggerIndex: number }>(matches: readonly T[]): T[] {
      return matches.slice().reverse();
    },
  };
}

type PortFactory = (house: GeneratedHouse) => EnvironmentPort | undefined;

const noPort: PortFactory = () => undefined;

/** A fresh stub per simulator: the stub keeps per-run state. */
const stubPort: PortFactory = (house) =>
  createStubPort({
    layout: house.layout,
    reports: house.pools.luxSensors.map((entityId, i) => ({ at: 3_000 + i * 1_000, entityId, value: 400 })),
  }).port;

function runLifo(house: GeneratedHouse, commands: readonly EnvCommand[], seed: number, makePort: PortFactory): SimulationResult {
  const environment = makePort(house);
  return simulate(house.ir, commands, {
    seed,
    layout: house.layout,
    initialStates: house.initialStates,
    ordering: createLifoPolicy(),
    ...(environment !== undefined ? { environment } : {}),
  });
}

interface Tally {
  runs: number;
  runaway: number;
}

/**
 * Checks Property 19 for one input under the LIFO policy and returns whether the run
 * ended in a runaway (a finding, not an error).
 */
function checkLifo(house: GeneratedHouse, commands: readonly EnvCommand[], seed: number, makePort: PortFactory): boolean {
  const first = runLifo(house, commands, seed, makePort);

  // No SimError: `last` is never `{ ok: false }`. A runaway outcome is allowed.
  const last = first.last;
  const errorText = last !== undefined && !last.ok ? JSON.stringify(last.error) : "none";
  expect(errorText, simSeedMessage(seed, `LIFO policy: simulate returned a SimError for commands ${JSON.stringify(commands)}`)).toBe(
    "none",
  );

  // PB-4 under the LIFO policy: indexes match positions and times never decrease.
  const trace = first.trace;
  for (let i = 0; i < trace.length; i += 1) {
    const step = trace[i]!;
    expect(step.index, simSeedMessage(seed, `LIFO policy: trace[${i}].index`)).toBe(i);
    if (i + 1 < trace.length) {
      const next = trace[i + 1]!;
      expect(
        step.time <= next.time,
        simSeedMessage(seed, `LIFO policy PB-4: trace[${i}].time ${step.time} > trace[${i + 1}].time ${next.time}`),
      ).toBe(true);
    }
  }

  // Determinism: the same inputs with the same policy give an identical result.
  const second = runLifo(house, commands, seed, makePort);
  expect(second.trace, simSeedMessage(seed, "LIFO policy: trace differs between two identical runs")).toEqual(first.trace);
  expect(second.last, simSeedMessage(seed, "LIFO policy: last result differs between two identical runs")).toEqual(first.last);
  expect(second.warnings, simSeedMessage(seed, "LIFO policy: warnings differ between two identical runs")).toEqual(
    first.warnings,
  );
  expect(second.finalState, simSeedMessage(seed, "LIFO policy: final state differs between two identical runs")).toEqual(
    first.finalState,
  );

  return last !== undefined && last.ok && last.outcome.kind === "runaway";
}

function runProperty(makePort: PortFactory): Tally {
  const tally: Tally = { runs: 0, runaway: 0 };
  fc.assert(
    fc.property(houseWithCommandsArb(), simSeedArb, ({ house, commands }, seed) => {
      tally.runs += 1;
      if (checkLifo(house, commands, seed, makePort)) tally.runaway += 1;
    }),
    fcConfig,
  );
  return tally;
}

describe("Property 19: ordering-policy robustness", () => {
  /** **Validates: Requirements 3.6** */
  it("under a test-only LIFO policy: no SimError, non-decreasing time, deterministic trace (no environment port)", () => {
    const tally = runProperty(noPort);
    console.info(`Property 19 (no port): ${tally.runaway} of ${tally.runs} runs ended in a runaway outcome`);
  });

  /** **Validates: Requirements 3.6** */
  it("under a test-only LIFO policy: no SimError, non-decreasing time, deterministic trace (stub environment port)", () => {
    const tally = runProperty(stubPort);
    console.info(`Property 19 (stub port): ${tally.runaway} of ${tally.runs} runs ended in a runaway outcome`);
  });
});

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createSimulator, simulate, type SimulationResult, type SimulatorOptions } from "../../src/sim/index";
import type { ApplyResult, Simulator } from "../../src/sim/types";
import type { EnvCommand, TraceStep } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { houseWithCommandsArb } from "./helpers/commands";
import type { GeneratedHouse } from "./helpers/houseGen";
import { simSeedArb, simSeedMessage } from "./helpers/seed";
import { createStubPort, type StubPort } from "./helpers/stubPort";

// Property 1: determinism (PB-3, REQ-S1, MWP-4(b)). The M2 gate: 1,000 generated runs.
// Source: .kiro/specs/temporal-simulator/design.md, "Property 1"; requirements.md 12.1-12.4
// and 17.6; tasks.md, task 16. PB-3 is a release blocker.
//
// For generated IRs, command lists and simulator seeds, two runs with the same inputs give
// JSON.stringify-equal traces, warnings, final states and last ApplyResult. Four variants:
// - the same IR, command list and options object reused for both runs, no port;
// - a deterministic stub EnvironmentPort attached (a fresh stub per run, as it keeps state);
// - options rebuilt from the same seed: fresh options, structuredClone of the IR, layout,
//   initial states and commands, and a fresh stub port per run, so no shared mutable
//   state between the runs can hide nondeterminism;
// - two simulators created separately and driven interleaved (command i to A, then to B),
//   to catch hidden module-level state; A is then compared with a later `simulate` run.
//
// A failure is replayable from fast-check's {seed, path} plus the simulator seed; all three
// are printed together in the failure message.

/** Number of generated runs per variant. The M2 gate requires at least 1,000 (17.6). */
const NUM_RUNS = 1000;

/**
 * fast-check seed for every property in this file, drawn once per file and passed
 * explicitly to fast-check so it is logged before the run and printed on failure. Same
 * formula as fast-check's own default seed. Test code only; the engine stays free of
 * Math.random and Date.now.
 */
const FC_SEED = (Date.now() ^ (Math.random() * 0x1_0000_0000)) | 0;

type Case = { house: GeneratedHouse; commands: EnvCommand[] };

/** The stub port script used by every port variant: one scripted report per lux sensor. */
function freshStubPort(house: GeneratedHouse): StubPort {
  return createStubPort({
    layout: house.layout,
    reports: house.pools.luxSensors.map((entityId, i) => ({ at: 3_000 + i * 1_000, entityId, value: 400 })),
  });
}

/** Fresh inputs that share no object with `c`: every run gets its own copies. */
function rebuild(c: Case, seed: number): { house: GeneratedHouse; commands: EnvCommand[]; stub: StubPort; options: SimulatorOptions } {
  const house = structuredClone(c.house);
  const commands = structuredClone(c.commands);
  const stub = freshStubPort(house);
  const options: SimulatorOptions = {
    seed,
    layout: house.layout,
    initialStates: house.initialStates,
    environment: stub.port,
  };
  return { house, commands, stub, options };
}

/** First index where the two traces differ, with both steps, or undefined if equal. */
function firstTraceDifference(a: readonly TraceStep[], b: readonly TraceStep[]): string | undefined {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    const sa = JSON.stringify(a[i]);
    const sb = JSON.stringify(b[i]);
    if (sa !== sb) {
      return `first differing trace index ${i} (lengths ${a.length} and ${b.length}); run 1 step: ${sa ?? "<none>"}; run 2 step: ${sb ?? "<none>"}`;
    }
  }
  return undefined;
}

function expectSameTrace(a: readonly TraceStep[], b: readonly TraceStep[], seed: number, what: string): void {
  const diff = firstTraceDifference(a, b);
  expect(diff ?? "equal", simSeedMessage(seed, `${what}: traces differ; ${diff ?? ""}`)).toBe("equal");
}

function expectSameJson(a: unknown, b: unknown, seed: number, what: string): void {
  const ja = JSON.stringify(a);
  const jb = JSON.stringify(b);
  expect(jb, simSeedMessage(seed, `${what} differs; run 1: ${ja}; run 2: ${jb}`)).toBe(ja);
}

function expectSameResult(a: SimulationResult, b: SimulationResult, seed: number, variant: string): void {
  expectSameTrace(a.trace, b.trace, seed, variant);
  expectSameJson(a.warnings, b.warnings, seed, `${variant}: warnings`);
  expectSameJson(a.finalState, b.finalState, seed, `${variant}: finalState`);
  expectSameJson(a.last, b.last, seed, `${variant}: last ApplyResult`);
}

/**
 * Runs the property with fc.check and fails with one message holding fast-check's seed and
 * path, the simulator seed, the shrunk counterexample and the original assertion message.
 */
function assertDeterminism(variant: string, check: (c: Case, seed: number) => void): void {
  console.info(`Property 1 (${variant}): fast-check seed ${FC_SEED}, numRuns ${NUM_RUNS}`);
  const details = fc.check(
    fc.property(houseWithCommandsArb(), simSeedArb, (c, seed) => {
      check(c, seed);
    }),
    { ...fcConfig, numRuns: NUM_RUNS, seed: FC_SEED },
  );
  if (!details.failed) {
    expect(details.numRuns, `Property 1 (${variant}): runs executed; fast-check seed ${FC_SEED}`).toBe(NUM_RUNS);
    return;
  }
  // The property's arguments are [case, simulator seed]; the seed is the second element.
  const counterexample: unknown = details.counterexample;
  const simSeed = Array.isArray(counterexample) ? String(counterexample[1]) : "unknown";
  const cause = details.errorInstance instanceof Error ? details.errorInstance.message : String(details.errorInstance);
  expect.fail(
    [
      `Property 1 (${variant}) failed after ${details.numRuns} runs and ${details.numShrinks} shrinks.`,
      `Replay: fast-check seed ${details.seed}, path "${details.counterexamplePath ?? ""}", simulator seed ${simSeed}`,
      `(fc.assert(prop, { ...fcConfig, numRuns: ${NUM_RUNS}, seed: ${details.seed}, path: "${details.counterexamplePath ?? ""}" }))`,
      `Shrunk counterexample: ${Array.isArray(counterexample) ? fc.stringify(counterexample) : "<none>"}`,
      `Cause: ${cause}`,
    ].join("\n"),
  );
}

/** Applies the commands to A and B interleaved, comparing every ApplyResult and `now`. */
function runInterleaved(a: Simulator, b: Simulator, commands: readonly EnvCommand[], seed: number): ApplyResult | undefined {
  let last: ApplyResult | undefined;
  for (let i = 0; i < commands.length; i += 1) {
    const ra = a.apply(commands[i]!);
    const rb = b.apply(commands[i]!);
    const where = `interleaved: command ${i} ${JSON.stringify(commands[i])}`;
    expectSameJson(ra, rb, seed, `${where}: ApplyResult`);
    expect(b.now, simSeedMessage(seed, `${where}: now`)).toBe(a.now);
    last = ra;
    // Same stopping rule as `simulate`: the first error or runaway ends the run.
    if (!ra.ok || ra.outcome.kind === "runaway") break;
  }
  return last;
}

describe("Property 1: determinism (PB-3, REQ-S1, MWP-4(b)), 1,000 generated runs per variant", () => {
  /** **Validates: Requirements 12.1, 12.3, 12.4** */
  it("the same IR, commands and options object give JSON-equal traces, warnings, final states and last result", () => {
    assertDeterminism("same options object, no port", ({ house, commands }, seed) => {
      const options: SimulatorOptions = { seed, layout: house.layout, initialStates: house.initialStates };
      const first = simulate(house.ir, commands, options);
      const second = simulate(house.ir, commands, options);
      expectSameResult(first, second, seed, "same options object, no port");
    });
  });

  /** **Validates: Requirements 12.1, 12.2, 12.3, 12.4** */
  it("with the deterministic stub port attached, two runs give JSON-equal results and port calls", () => {
    assertDeterminism("stub port attached", ({ house, commands }, seed) => {
      const run = (): { result: SimulationResult; stub: StubPort } => {
        const stub = freshStubPort(house);
        const result = simulate(house.ir, commands, {
          seed,
          layout: house.layout,
          initialStates: house.initialStates,
          environment: stub.port,
        });
        return { result, stub };
      };
      const first = run();
      const second = run();
      expectSameResult(first.result, second.result, seed, "stub port attached");
      expectSameJson(first.stub.calls, second.stub.calls, seed, "stub port attached: port calls");
      expectSameJson(first.stub.scheduled, second.stub.scheduled, seed, "stub port attached: scheduled reports");
    });
  });

  /** **Validates: Requirements 12.1, 12.2, 12.3, 12.4** */
  it("options rebuilt from the same seed, with fresh IR, command and port copies, give JSON-equal results", () => {
    assertDeterminism("options rebuilt from the same seed", (c, seed) => {
      const r1 = rebuild(c, seed);
      const first = simulate(r1.house.ir, r1.commands, r1.options);
      const r2 = rebuild(c, seed);
      const second = simulate(r2.house.ir, r2.commands, r2.options);
      expectSameResult(first, second, seed, "options rebuilt from the same seed");
      expectSameJson(r1.stub.calls, r2.stub.calls, seed, "options rebuilt: port calls");
      // The original generated inputs are unchanged by either run.
      expectSameJson(r1.house.ir, c.house.ir, seed, "options rebuilt: IR after the run vs generated IR");
      expectSameJson(r1.commands, c.commands, seed, "options rebuilt: commands after the run vs generated commands");
    });
  });

  /** **Validates: Requirements 12.1, 12.2, 12.3, 12.4** */
  it("two separately created simulators driven interleaved stay identical and match a later simulate run", () => {
    assertDeterminism("interleaved simulators", (c, seed) => {
      const ra = rebuild(c, seed);
      const rb = rebuild(c, seed);
      const madeA = createSimulator(ra.house.ir, ra.options);
      const madeB = createSimulator(rb.house.ir, rb.options);
      expectSameJson(madeA.ok ? "ok" : madeA.error, madeB.ok ? "ok" : madeB.error, seed, "interleaved: createSimulator");
      expect(madeA.ok ? "ok" : JSON.stringify(madeA.error), simSeedMessage(seed, "interleaved: createSimulator A")).toBe("ok");
      if (!madeA.ok || !madeB.ok) return;
      const a = madeA.sim;
      const b = madeB.sim;
      const last = runInterleaved(a, b, ra.commands, seed);
      expectSameTrace(a.trace, b.trace, seed, "interleaved A vs B");
      expectSameJson(a.warnings, b.warnings, seed, "interleaved A vs B: warnings");
      expectSameJson(a.snapshot(), b.snapshot(), seed, "interleaved A vs B: snapshot");
      expectSameJson(ra.stub.calls, rb.stub.calls, seed, "interleaved A vs B: port calls");

      // A later, independent `simulate` run on fresh copies gives the same result as A.
      const rc = rebuild(c, seed);
      const later = simulate(rc.house.ir, rc.commands, rc.options);
      const fromA: SimulationResult = {
        trace: a.trace.slice(),
        warnings: a.warnings.slice(),
        last,
        finalState: a.snapshot().states,
      };
      expectSameResult(fromA, later, seed, "interleaved A vs later simulate");
    });
  });
});

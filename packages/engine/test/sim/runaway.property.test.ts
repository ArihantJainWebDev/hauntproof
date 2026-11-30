import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createSimulator } from "../../src/sim/simulator";
import type { RunawayOutcome } from "../../src/sim/types";
import type { Automation, TraceStep } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import {
  CASCADE_ENTITY_A,
  CASCADE_ENTITY_B,
  cascadePairArb,
  type CascadePairCase,
} from "./helpers/cascadeGen";
import { simSeedArb, simSeedMessage } from "./helpers/seed";

// Property 7: runaway report content (REQ-S2).
// Source: .kiro/specs/temporal-simulator/design.md, "Property 7", `RunawayOutcome` and
// "Event loop for one instant (cascade bound)"; requirements.md 10.3; tasks.md, task 13.2.
//
// Uses the task 13.1 generator. Only cases that end in a runaway are checked: the rest are
// discarded with `fc.pre`, so every counted run checks one RunawayOutcome.
//
// `involvedAutomationIds` must equal the automations with a `started` or `restarted`
// automation step at the runaway instant (since the clock last advanced, across `apply`
// calls), in first-start order, without duplicates, every id in the IR. The list is empty
// exactly when no such step exists (environment events alone reached the bound). Time is
// non-decreasing (Property 3), so the trace steps whose time equals the runaway instant are
// exactly the steps since the clock last advanced to it.

type Checked = { outcome: RunawayOutcome; trace: readonly TraceStep[] } | undefined;

/**
 * fast-check seed for the generated property in this file, drawn once per file and passed
 * explicitly to fc.assert, so the coverage check after it can print the seed it ran with.
 * Same formula as fast-check's own default seed. Test code only; the engine stays free of
 * Math.random and Date.now.
 */
const FC_SEED = (Date.now() ^ (Math.random() * 0x1_0000_0000)) | 0;

/** Applies the commands until a runaway; returns it with the trace, or undefined if none. */
function runToRunaway(c: CascadePairCase, seed: number): Checked {
  const made = createSimulator(c.ir, { seed, bounds: { cascadeBound: c.cascadeBound } });
  expect(made.ok ? "ok" : JSON.stringify(made.error), simSeedMessage(seed, "createSimulator")).toBe("ok");
  if (!made.ok) return undefined;
  const sim = made.sim;
  for (let i = 0; i < c.commands.length; i += 1) {
    const cmd = c.commands[i]!;
    const res = sim.apply(cmd);
    const where = `command ${i} ${JSON.stringify(cmd)}, cascadeBound ${c.cascadeBound}`;
    expect(res.ok ? "ok" : JSON.stringify(res.error), simSeedMessage(seed, where)).toBe("ok");
    if (!res.ok) return undefined;
    if (res.outcome.kind === "runaway") {
      expect(res.outcome.time, simSeedMessage(seed, `runaway time vs sim.now at ${where}`)).toBe(sim.now);
      return { outcome: res.outcome, trace: sim.trace };
    }
  }
  return undefined;
}

/** Ids with a `started`/`restarted` automation step at `time`, in trace order, first occurrence only. */
function startedAtInstant(trace: readonly TraceStep[], time: number): string[] {
  const ids: string[] = [];
  for (const step of trace) {
    if (step.time !== time || step.channel !== "automation" || step.cause === undefined) continue;
    const { runOutcome, automationId } = step.cause;
    if ((runOutcome === "started" || runOutcome === "restarted") && !ids.includes(automationId)) {
      ids.push(automationId);
    }
  }
  return ids;
}

function checkRunawayReport(c: CascadePairCase, seed: number, outcome: RunawayOutcome, trace: readonly TraceStep[]): void {
  const ctx = (what: string): string =>
    simSeedMessage(seed, `${what}; outcome ${JSON.stringify(outcome)}, trace length ${trace.length}`);

  // A valid index into the trace.
  expect(Number.isInteger(outcome.lastStepIndex), ctx("lastStepIndex is an integer")).toBe(true);
  expect(outcome.lastStepIndex >= 0, ctx("lastStepIndex >= 0")).toBe(true);
  expect(outcome.lastStepIndex < trace.length, ctx("lastStepIndex < trace.length")).toBe(true);

  // Every id belongs to the IR, no duplicates.
  const irIds = new Set(c.ir.automations.map((a) => a.id));
  for (const id of outcome.involvedAutomationIds) {
    expect(irIds.has(id), ctx(`involved id ${JSON.stringify(id)} belongs to the IR`)).toBe(true);
  }
  expect(new Set(outcome.involvedAutomationIds).size, ctx("involvedAutomationIds has no duplicates")).toBe(
    outcome.involvedAutomationIds.length,
  );

  // Equal to the trace-derived first-start list at the runaway instant. This also gives
  // "empty exactly when no started/restarted automation step exists at the instant".
  expect(
    outcome.involvedAutomationIds,
    ctx("involvedAutomationIds equals the started/restarted automations at the instant, in first-start order"),
  ).toEqual(startedAtInstant(trace, outcome.time));
}

/** The loop-shaped automation from the generator: state trigger, no filter, `toggle` the other entity. */
function toggleLoop(id: string, triggerEntity: string, writtenEntity: string): Automation {
  const domain = writtenEntity.slice(0, writtenEntity.indexOf("."));
  return {
    id,
    mode: "single",
    triggers: [{ kind: "state", entityIds: [triggerEntity] }],
    conditions: [],
    actions: [{ kind: "service", service: `${domain}.toggle`, entityIds: [writtenEntity] }],
  };
}

function zeroDelayLoopCase(cascadeBound: number): CascadePairCase {
  return {
    ir: {
      automations: [
        toggleLoop("cascade_a_writes_b", CASCADE_ENTITY_A, CASCADE_ENTITY_B),
        toggleLoop("cascade_b_writes_a", CASCADE_ENTITY_B, CASCADE_ENTITY_A),
      ],
      coverage: { supported: 0, total: 0, unsupported: [] },
      diagnostics: [],
    },
    cascadeBound,
    commands: [{ kind: "ManualToggle", light: CASCADE_ENTITY_A }],
    entities: [CASCADE_ENTITY_A, CASCADE_ENTITY_B],
  };
}

describe("Property 7: runaway report content (REQ-S2)", () => {
  /**
   * Regression from the earlier Property 7 counterexample (fast-check seed 664359151,
   * path "2:0:0:0:0:0:0:0:0:0:0", simulator seed 0): with cascadeBound 1 the EnvCommand
   * uses the only allowed event and the light's StateChanged is refused before any
   * automation starts, so the list is empty.
   * **Validates: Requirements 10.3**
   */
  it("regression: cascadeBound 1 and one ManualToggle gives an empty involvedAutomationIds", () => {
    const c = zeroDelayLoopCase(1);
    const r = runToRunaway(c, 0);
    expect(r, simSeedMessage(0, "expected a runaway")).toBeDefined();
    expect(r!.outcome).toEqual({
      kind: "runaway",
      time: 0,
      eventsProcessed: 1,
      lastStepIndex: 1,
      involvedAutomationIds: [],
    });
    checkRunawayReport(c, 0, r!.outcome, r!.trace);
  });

  /** **Validates: Requirements 10.3** */
  it("zero-delay loop at cascadeBound 40 names both automations in first-start order", () => {
    const c = zeroDelayLoopCase(40);
    const r = runToRunaway(c, 0);
    expect(r, simSeedMessage(0, "expected a runaway")).toBeDefined();
    expect(r!.outcome.involvedAutomationIds).toEqual(["cascade_a_writes_b", "cascade_b_writes_a"]);
    checkRunawayReport(c, 0, r!.outcome, r!.trace);
  });

  /** **Validates: Requirements 10.3** */
  it("a runaway has a valid lastStepIndex and involvedAutomationIds equal to the automations started at the instant", () => {
    let runawaysChecked = 0;
    let emptyLists = 0;
    let nonEmptyLists = 0;
    console.info(`Property 7: fast-check seed ${FC_SEED}`);
    fc.assert(
      fc.property(cascadePairArb(), simSeedArb, (c, seed) => {
        const r = runToRunaway(c, seed);
        fc.pre(r !== undefined);
        checkRunawayReport(c, seed, r!.outcome, r!.trace);
        runawaysChecked += 1;
        if (r!.outcome.involvedAutomationIds.length === 0) emptyLists += 1;
        else nonEmptyLists += 1;
      }),
      { ...fcConfig, seed: FC_SEED },
    );
    console.info(
      `Property 7: ${runawaysChecked} runaway outcomes checked (${emptyLists} empty, ${nonEmptyLists} non-empty involvedAutomationIds)`,
    );
    // Guaranteed by construction, not by chance: fc.pre discards non-runaway cases, and
    // fast-check fails the assert itself when more than numRuns * maxSkipsPerRun cases
    // are discarded. So when fc.assert passes, numRuns runs passed fc.pre and each checked
    // one runaway. A failure here means that reasoning is wrong; the seed replays it.
    expect(
      runawaysChecked,
      `runaway outcomes checked vs numRuns; replay with fast-check seed ${FC_SEED} (fc.assert(..., { ...fcConfig, seed: ${FC_SEED} }))`,
    ).toBeGreaterThanOrEqual(fcConfig.numRuns ?? 100);
  });
});

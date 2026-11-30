/**
 * Property 5: determinism with the port attached (task 6.4). Requirements 7.4, 9.5 (PB-3).
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createEnvironmentModel } from "../../src/env/model";
import { simulate } from "../../src/sim";
import type { SimulationResult } from "../../src/sim";
import { fcConfig } from "../helpers/fc";
import { envRunArb, type EnvRun } from "./helpers/envHouse";
import { luxLoopRun } from "./helpers/fixedRuns";

function runOnce(run: EnvRun): SimulationResult {
  const created = createEnvironmentModel(run.house.layout, run.assumptions);
  if (!created.ok) throw new Error(`EnvError ${JSON.stringify(created.error)}`);
  return simulate(run.house.ir, run.commands, {
    seed: run.seed,
    layout: run.house.layout,
    initialStates: run.house.initialStates,
    environment: created.model,
  });
}

/** Runs twice with fresh models, expects identical results, and returns the report count. */
function checkDeterministic(run: EnvRun): number {
  const a = runOnce(run);
  const b = runOnce(run);
  expect(b).toEqual(a);
  return a.trace.filter((s) => s.event.kind === "SensorReport").length;
}

describe("Feature: environment-model, Property 5: determinism with the port attached (Req 7.4, 9.5, PB-3)", () => {
  it("two runs with fresh models give identical traces, warnings, final states and results", () => {
    const counts = { runs: 0, withReports: 0, reports: 0 };
    fc.assert(
      fc.property(envRunArb(), (run) => {
        const reports = checkDeterministic(run);
        counts.runs += 1;
        if (reports > 0) counts.withReports += 1;
        counts.reports += reports;
      }),
      fcConfig,
    );
    console.info(`Property 5 (information only): ${JSON.stringify(counts)}`);
  });

  it("fixed example: the Lux_Loop_House run, which has sensor reports, is deterministic", () => {
    expect(checkDeterministic(luxLoopRun())).toBeGreaterThan(0);
  });
});

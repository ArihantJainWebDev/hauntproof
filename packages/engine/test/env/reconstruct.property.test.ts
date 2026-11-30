/**
 * Property 10: reconstruction from the trace (task 6.6). Requirements 2.9, 9.10 (E-07).
 *
 * M6 derives room lux from a trace with `areaLux`. This checks that, for report
 * intervals above 0, that derivation gives exactly every reported value.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createEnvironmentModel } from "../../src/env/model";
import { createSimulator } from "../../src/sim";
import { fcConfig } from "../helpers/fc";
import { delayEqualsIntervalRunArb, envRunArb, type EnvRun } from "./helpers/envHouse";
import { delayEqualsIntervalRun, luxLoopRun } from "./helpers/fixedRuns";
import { reconstructLux } from "./helpers/reconstruct";

interface Counts {
  runs: number;
  reports: number;
  sameInstantLightStepBefore: number;
}

/** Checks every report of one run against the reconstruction and updates `counts`. */
function checkRun(run: EnvRun, counts: Counts): void {
  expect(run.assumptions.reportIntervalMs).toBeGreaterThanOrEqual(1);
  const created = createEnvironmentModel(run.house.layout, run.assumptions);
  if (!created.ok) throw new Error(`EnvError ${JSON.stringify(created.error)}`);
  const sim = createSimulator(run.house.ir, {
    seed: run.seed,
    layout: run.house.layout,
    initialStates: run.house.initialStates,
    environment: created.model,
  });
  if (!sim.ok) throw new Error(`SimError ${JSON.stringify(sim.error)}`);
  const initialStates = sim.sim.snapshot().states;
  for (const command of run.commands) {
    const r = sim.sim.apply(command);
    if (!r.ok || r.outcome.kind === "runaway") break;
  }
  const trace = sim.sim.trace;
  counts.runs += 1;
  for (const step of trace) {
    if (step.event.kind !== "SensorReport") continue;
    const sensor = step.event.entityId;
    const area = run.house.layout.areas.find((a) => a.luxSensors.includes(sensor))!;
    const lights = new Set(area.lights.map((l) => l.entityId));
    expect(step.event.value).toBe(reconstructLux(trace, initialStates, area, step.time, run.assumptions));
    counts.reports += 1;
    const sameInstant = trace.some(
      (s) => s.index < step.index && s.time === step.time && s.effect !== undefined && lights.has(s.effect.entityId),
    );
    if (sameInstant) counts.sameInstantLightStepBefore += 1;
  }
}

describe("Feature: environment-model, Property 10: reconstruction from the trace (Req 2.9, 9.10)", () => {
  it("with delay equal to the report interval (same-instant light step before the report)", () => {
    const counts: Counts = { runs: 0, reports: 0, sameInstantLightStepBefore: 0 };
    fc.assert(
      fc.property(delayEqualsIntervalRunArb(), (run) => checkRun(run, counts)),
      fcConfig,
    );
    console.info(`Property 10 (delay = interval, information only): ${JSON.stringify(counts)}`);
  });

  it("fixed example: delay equal to the interval puts a same-instant light step before a report", () => {
    const counts: Counts = { runs: 0, reports: 0, sameInstantLightStepBefore: 0 };
    checkRun(delayEqualsIntervalRun(), counts);
    expect(counts.sameInstantLightStepBefore).toBeGreaterThan(0);
  });

  it("on generated houses", () => {
    const counts: Counts = { runs: 0, reports: 0, sameInstantLightStepBefore: 0 };
    fc.assert(
      fc.property(envRunArb({ minIntervalMs: 1 }), (run) => checkRun(run, counts)),
      fcConfig,
    );
    console.info(`Property 10 (generated houses, information only): ${JSON.stringify(counts)}`);
  });

  it("fixed example: every report of the Lux_Loop_House run matches the reconstruction", () => {
    const counts: Counts = { runs: 0, reports: 0, sameInstantLightStepBefore: 0 };
    checkRun(luxLoopRun(), counts);
    expect(counts.reports).toBeGreaterThan(0);
  });
});

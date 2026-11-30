/**
 * The counterfactual (task 6.1): the simulator-level part of MWP-5(b).
 * Requirements 6.1, 9.2, 9.3.
 *
 * The same Lux_Loop_House, initial states and commands are simulated twice: once with
 * the environment model enabled and once with it disabled. Hauntproof output, not a
 * Home Assistant result.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env/assumptions";
import { createEnvironmentModel } from "../../src/env/model";
import { simulate } from "../../src/sim";
import type { SimulationResult } from "../../src/sim";
import { OSCILLATION_MAX_FLIPS, OSCILLATION_WINDOW_MS, runMonitors } from "../../src/spec";
import { isAutomationFlip, isStimulusStep } from "../../src/spec/timeline";
import type { TraceStep } from "../../src/types";
import {
  COUNTERFACTUAL_COMMANDS,
  COUNTERFACTUAL_INITIAL_STATES,
  LIGHT,
  luxLoopIr,
  luxLoopLayout,
} from "./helpers/luxLoopHouse";

const SEED = 42;

function run(environmentEnabled: boolean): SimulationResult {
  const layout = luxLoopLayout();
  const created = createEnvironmentModel(layout, { ...DEFAULT_ASSUMPTIONS, environmentEnabled });
  if (!created.ok) throw new Error(`EnvError ${JSON.stringify(created.error)}`);
  return simulate(luxLoopIr(), COUNTERFACTUAL_COMMANDS, {
    seed: SEED,
    layout,
    initialStates: { ...COUNTERFACTUAL_INITIAL_STATES },
    environment: created.model,
  });
}

function lightFlips(trace: readonly TraceStep[]): TraceStep[] {
  return trace.filter((s) => isAutomationFlip(s) && s.effect!.entityId === LIGHT);
}

/**
 * True when some run of more than OSCILLATION_MAX_FLIPS flips lies within
 * OSCILLATION_WINDOW_MS with no stimulus step between its first and last flip.
 */
function oscillates(trace: readonly TraceStep[]): boolean {
  const flips = lightFlips(trace);
  const need = OSCILLATION_MAX_FLIPS + 1;
  for (let i = 0; i + need - 1 < flips.length; i += 1) {
    const first = flips[i]!;
    const last = flips[i + need - 1]!;
    if (last.time - first.time >= OSCILLATION_WINDOW_MS) continue;
    const stimulusBetween = trace.some((s) => s.index > first.index && s.index < last.index && isStimulusStep(s));
    if (!stimulusBetween) return true;
  }
  return false;
}

function oscillationReported(result: SimulationResult): boolean {
  const monitors = runMonitors([], result.trace, { ...COUNTERFACTUAL_INITIAL_STATES });
  return monitors.violations.some((v) => v.monitor === "oscillation" && v.sentence.includes(LIGHT));
}

function describeFlips(trace: readonly TraceStep[]): string {
  return lightFlips(trace)
    .map((s) => `${s.time}:${s.effect!.new}`)
    .join(", ");
}

describe("Feature: environment-model, Property 2: lux loop with the environment (Req 9.2, MWP-5b)", () => {
  it("light.living oscillates and the built-in oscillation monitor reports it", () => {
    const result = run(true);
    console.log(`Property 2 (enabled, seed ${SEED}): light.living flips at ${describeFlips(result.trace)}`);
    expect(result.last?.ok).toBe(true);
    expect(lightFlips(result.trace).length).toBeGreaterThan(OSCILLATION_MAX_FLIPS);
    expect(oscillates(result.trace)).toBe(true);
    expect(oscillationReported(result)).toBe(true);
    expect(result.trace.some((s) => s.event.kind === "SensorReport")).toBe(true);
  });
});

describe("Feature: environment-model, Property 3: lux loop without the environment (Req 6.1, 9.3, MWP-5b)", () => {
  it("light.living flips at most once, with no sensor report and no oscillation report", () => {
    const result = run(false);
    console.log(`Property 3 (disabled, seed ${SEED}): light.living flips at ${describeFlips(result.trace)}`);
    expect(result.last?.ok).toBe(true);
    expect(lightFlips(result.trace).length).toBeLessThanOrEqual(1);
    expect(result.trace.some((s) => s.event.kind === "SensorReport")).toBe(false);
    expect(oscillates(result.trace)).toBe(false);
    expect(oscillationReported(result)).toBe(false);
  });
});

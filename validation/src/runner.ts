// Hauntproof_Runner (Requirements 6.3, 6.12). Sim_Side, pure: consumes the Hauntproof_Parameters
// built by simParams.ts and calls the engine's public exports only. No I/O, no clock, no
// randomness; expected failures are returned as values and nothing here throws.

import {
  createEnvironmentModel,
  simulate,
  type ApplyResult,
  type EnvError,
  type SimWarning,
  type TraceStep,
} from "@hauntproof/engine";
import type { HauntproofParameters } from "./simParams";

/** The engine's SimulationResult fields for one Scenario (design, Hauntproof_Runner). */
export interface HauntproofTrace {
  trace: TraceStep[];
  warnings: SimWarning[];
  last: ApplyResult | undefined;
  finalState: Record<string, string>;
}

/** `createEnvironmentModel` refused the Layout or Assumptions; `path` names the bad input. */
export interface RunnerError {
  code: "env_error";
  path: string;
  envError: EnvError;
}

export type HauntproofRunResult =
  | { ok: true; run: HauntproofTrace }
  | { ok: false; error: RunnerError };

function envErrorPath(error: EnvError): string {
  switch (error.code) {
    case "invalid_parameter":
      return error.path;
    case "lux_sensor_in_several_areas":
      return `layout.areas.luxSensors.${error.entityId}`;
  }
}

/**
 * Hauntproof_Parameters → Hauntproof_Trace. The Scenario_Automations IR, Layout, initial states
 * and EnvCommand list are passed through unchanged; virtual time reaches `schedule.endMs` through
 * the Command_Mapping's tail `Advance` (Req 6.12).
 */
export function runHauntproof(hp: HauntproofParameters): HauntproofRunResult {
  const env = createEnvironmentModel(hp.layout, hp.assumptions);
  if (!env.ok) {
    return { ok: false, error: { code: "env_error", path: envErrorPath(env.error), envError: env.error } };
  }
  const result = simulate(hp.ir, hp.commands, {
    seed: hp.seed,
    layout: hp.layout,
    initialStates: hp.initialStates,
    environment: env.model,
  });
  return {
    ok: true,
    run: {
      trace: result.trace,
      warnings: result.warnings,
      last: result.last,
      finalState: result.finalState,
    },
  };
}

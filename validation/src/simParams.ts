// Hauntproof_Parameters generator (Requirements 6.1, 6.3–6.10, 6.12). Sim_Side, pure: reads only
// the loaded ScenarioDefinition; no I/O, no clock, no randomness. Entity IDs are looked up by
// Helper role and every number comes from the definition, so nothing here is typed twice.

import {
  DEFAULT_ASSUMPTIONS,
  parseAutomations,
  type Area,
  type Assumptions,
  type EnvCommand,
  type IR,
  type Layout,
} from "@hauntproof/engine";
import { toEnvCommands, type CommandMappingError } from "./commandMapping.mjs";
import type { HelperDef, Role, ScenarioDefinition } from "./scenario.mjs";

/** The single Area of every P0 Layout; matches the `area` the Command_Mapping writes. */
const AREA_ID = "living";

export interface HauntproofParameters {
  /** parseAutomations(def.automationsYaml): the Scenario_Automations bytes, unchanged (Req 6.3). */
  ir: IR;
  layout: Layout;
  /** Every Helper's `initial` (Req 6.5). */
  initialStates: Record<string, string>;
  /** Full effective Assumptions (Req 6.8). */
  assumptions: Assumptions;
  /** Derived from the one Stimulus_Schedule by the Command_Mapping (Req 6.9). */
  commands: EnvCommand[];
  seed: 42;
}

/** The Command_Mapping's expected failures, passed through unchanged (Req 6.10). */
export type SimParamsResult =
  | { ok: true; hp: HauntproofParameters }
  | { ok: false; error: CommandMappingError };

function helperByRole(helpers: readonly HelperDef[], role: Role): HelperDef | undefined {
  return helpers.find((h) => h.role === role);
}

function buildLayout(def: ScenarioDefinition): Layout {
  const { helpers, params, usesLux, usesDoor } = def.json;
  const light = helperByRole(helpers, "light");
  const motion = helperByRole(helpers, "motion");
  const lux = usesLux ? helperByRole(helpers, "lux") : undefined;
  const door = usesDoor ? helperByRole(helpers, "door") : undefined;

  const area: Area = {
    id: AREA_ID,
    name: AREA_ID,
    lights:
      light === undefined
        ? []
        : [{ entityId: light.entityId, contributionLux: params.lightContributionLux ?? 0 }],
    luxSensors: lux === undefined ? [] : [lux.entityId],
    motionSensors: motion === undefined ? [] : [motion.entityId],
    doors: door === undefined ? [] : [door.entityId],
  };
  return { areas: [area] };
}

function buildAssumptions(def: ScenarioDefinition): Assumptions {
  const { params, usesLux } = def.json;
  const ambientLux = { ...DEFAULT_ASSUMPTIONS.ambientLux };
  if (params.ambientLevel !== undefined && params.ambientLux !== undefined) {
    ambientLux[params.ambientLevel] = params.ambientLux;
  }
  return {
    ...DEFAULT_ASSUMPTIONS,
    ambientLux,
    reportIntervalMs: params.reportIntervalMs ?? DEFAULT_ASSUMPTIONS.reportIntervalMs,
    deadbandLux: params.deadbandLux ?? DEFAULT_ASSUMPTIONS.deadbandLux,
    environmentEnabled: usesLux,
  };
}

/**
 * ScenarioDefinition → Hauntproof_Parameters, or the Command_Mapping's error value
 * (`unmapped_stimulus` naming the entry, Req 6.10; `missing_ambient_level`; `unknown_ambient_level`).
 */
export function buildSimParams(def: ScenarioDefinition): SimParamsResult {
  const mapped = toEnvCommands(def);
  if (!mapped.ok) return { ok: false, error: mapped.error };
  const commands: EnvCommand[] = mapped.commands;

  const initialStates: Record<string, string> = {};
  for (const h of def.json.helpers) initialStates[h.entityId] = h.initial;

  return {
    ok: true,
    hp: {
      ir: parseAutomations(def.automationsYaml),
      layout: buildLayout(def),
      initialStates,
      assumptions: buildAssumptions(def),
      commands,
      seed: def.json.seed,
    },
  };
}

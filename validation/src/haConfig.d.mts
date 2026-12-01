// Declarations for src/haConfig.mjs (Requirement 1.15: `.ts` files import it and allowJs is off).

import type { ScenarioDefinition } from "./scenario.mjs";

export interface GeneratedHaConfig {
  configurationYaml: string;
  /** Identical to `def.automationsYaml` (Req 3.7, 6.11). */
  automationsYaml: string;
  /** Present only when the Scenario uses lux (Req 4.1, 4.4). */
  sensorReporterYaml?: string;
}

/** Expected failures of a lux Scenario's Sensor_Reporter, returned as values (never thrown). */
export type HaConfigError =
  | { code: "missing_helper"; role: "light" | "ambient" | "lux" }
  | { code: "missing_param"; param: "lightContributionLux" | "reportIntervalMs" };

export type RenderHaConfigResult = { ok: true; config: GeneratedHaConfig } | { ok: false; error: HaConfigError };

/** Returns `missing_helper` / `missing_param` when a lux Scenario lacks the light/ambient/lux Helper or a required parameter. */
export declare function renderHaConfig(def: ScenarioDefinition): RenderHaConfigResult;

/** Top-level automation item ids of `automationsYaml` and `sensorReporterYaml` (sorted, unique). */
export declare function expectedAutomationIds(config: GeneratedHaConfig): string[];

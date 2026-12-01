// Declarations for src/scenario.mjs (Requirement 1.15: `.ts` files import it and allowJs is off).

export type Role = "light" | "motion" | "ambient" | "lux" | "door" | "alarm";

export interface HelperDef {
  entityId: string;
  domain: "input_boolean" | "input_number";
  role: Role;
  initial: string;
  min?: number;
  max?: number;
  step?: number;
}

export interface PhysicalParameters {
  ambientLux?: number;
  ambientLevel?: "dark" | "dusk" | "day";
  lightContributionLux?: number;
  reportIntervalMs?: number;
  deadbandLux?: number;
}

export interface Stimulus {
  atMs: number;
  action: "input_boolean.turn_on" | "input_boolean.turn_off";
  entityId: string;
}

export interface StimulusSchedule {
  stimuli: Stimulus[];
  endMs: number;
}

export interface ScenarioJson {
  id: "s1" | "s2-single" | "s2-restart" | "s3";
  usesLux: boolean;
  usesDoor: boolean;
  helpers: HelperDef[];
  params: PhysicalParameters;
  schedule: StimulusSchedule;
  storedTracesPerAutomation: number;
  expectedFromHaDocs: string;
  seed: 42;
}

export interface ScenarioDefinition {
  json: ScenarioJson;
  automationsYaml: string;
  scenarioSha256: string;
}

export type LoadScenarioResult = { ok: true; def: ScenarioDefinition } | { ok: false; error: string };
export type ScenarioListResult = { ok: true; ids: string[] } | { ok: false; error: string };

export declare const SCENARIOS_DIR: string;
export declare const AMBIENT_LEVEL_NAMES: readonly ("dark" | "dusk" | "day")[];
export declare function validateScenarioJson(json: unknown, id: string): string | null;
export declare function loadScenario(id: string, dir?: string): LoadScenarioResult;
export declare function listP0(dir?: string): ScenarioListResult;
export declare function listLaterScope(dir?: string): ScenarioListResult;

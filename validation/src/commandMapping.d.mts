// Declarations for src/commandMapping.mjs (Requirement 1.15: `.ts` files import it and allowJs is off).
// The command shapes mirror the engine's `EnvCommand` variants; `.ts` callers type them as the
// engine's `EnvCommand[]` (src/simParams.ts). No engine import here, by design.

import type { ScenarioDefinition, Stimulus } from "./scenario.mjs";

export type EnvCommandShape =
  | { kind: "Motion"; area: string; on: boolean }
  | { kind: "Door"; entityId: string; open: boolean }
  | { kind: "SetAmbient"; area: string; level: "dark" | "dusk" | "day" }
  | { kind: "Advance"; deltaMs: number };

export interface ServiceCall {
  atMs: number;
  domain: string;
  service: string;
  path: string;
  entityId: string;
  body: { entity_id: string };
}

/** Expected mapping failures, returned as values (never thrown). */
export type CommandMappingError =
  | { code: "unmapped_stimulus"; stimulus: Stimulus }
  | { code: "missing_ambient_level" }
  | { code: "unknown_ambient_level"; level: unknown };

export type MapScheduleResult =
  | { ok: true; commands: EnvCommandShape[]; calls: ServiceCall[]; endMs: number }
  | { ok: false; error: CommandMappingError };

export type ToEnvCommandsResult =
  | { ok: true; commands: EnvCommandShape[] }
  | { ok: false; error: CommandMappingError };

export type ToServiceCallsResult =
  | { ok: true; calls: ServiceCall[]; endMs: number }
  | { ok: false; error: CommandMappingError };

export declare function mapSchedule(def: ScenarioDefinition): MapScheduleResult;
export declare function toEnvCommands(def: ScenarioDefinition): ToEnvCommandsResult;
export declare function toServiceCalls(def: ScenarioDefinition): ToServiceCallsResult;

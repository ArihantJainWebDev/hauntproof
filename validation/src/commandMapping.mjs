// Command_Mapping (Requirements 6.9, 6.10, 6.15, 18.2). Shared_Helper: imported by the HA_Side
// (scripts/run-ha.mjs refuses an unmappable Scenario before a container starts) and by the
// Sim_Side (src/simParams.ts). Pure: no engine import, no I/O, no clock, no randomness.
//
// One Stimulus_Schedule feeds both outputs. `toServiceCalls` gives the HA service calls the Driver
// issues; `toEnvCommands` gives plain objects shaped like the engine's `EnvCommand`. Both are built
// from the same pass over `schedule.stimuli`, so their times, actions and entities agree by
// construction. Times come only from `schedule.stimuli[].atMs` and `schedule.endMs`; entity IDs
// come only from the definition's Helpers (looked up by role).

import { AMBIENT_LEVEL_NAMES } from "./scenario.mjs";

/** @typedef {import("./scenario.mjs").ScenarioDefinition} ScenarioDefinition */
/** @typedef {import("./scenario.mjs").Stimulus} Stimulus */
/** @typedef {import("./scenario.mjs").HelperDef} HelperDef */

/**
 * @typedef {{ kind: "Motion", area: string, on: boolean }
 *   | { kind: "Door", entityId: string, open: boolean }
 *   | { kind: "SetAmbient", area: string, level: "dark" | "dusk" | "day" }
 *   | { kind: "Advance", deltaMs: number }} EnvCommandShape
 */

/**
 * @typedef {object} ServiceCall
 * @property {number} atMs          offset from T0, equal to the stimulus `atMs`
 * @property {string} domain        e.g. "input_boolean"
 * @property {string} service       e.g. "turn_on"
 * @property {string} path          "/api/services/<domain>/<service>"
 * @property {string} entityId
 * @property {{ entity_id: string }} body
 */

/**
 * Expected mapping failures, returned as values (never thrown):
 * - `unmapped_stimulus`: a stimulus with no mapping row (Req 6.10);
 * - `missing_ambient_level`: a lux Scenario without `params.ambientLevel`, so no SetAmbient;
 * - `unknown_ambient_level`: `params.ambientLevel` is not one of `AMBIENT_LEVEL_NAMES`.
 * @typedef {{ code: "unmapped_stimulus", stimulus: Stimulus }
 *   | { code: "missing_ambient_level" }
 *   | { code: "unknown_ambient_level", level: unknown }} CommandMappingError
 */

/** @type {ReadonlySet<unknown>} */
const KNOWN_LEVELS = new Set(AMBIENT_LEVEL_NAMES);

/** The single Area of every P0 Layout (design: Layout has one Area `living`). */
const AREA = "living";

/**
 * Mapping table: Helper role → how an `input_boolean.turn_on`/`turn_off` stimulus on that Helper
 * becomes an EnvCommand. A new P1 Helper kind extends the harness by adding a row here (Req 18.2).
 * @type {Record<string, (helper: HelperDef, on: boolean) => EnvCommandShape>}
 */
const ROLE_TO_COMMAND = {
  motion: (_helper, on) => ({ kind: "Motion", area: AREA, on }),
  door: (helper, on) => ({ kind: "Door", entityId: helper.entityId, open: on }),
};

/** Service actions the table understands, and the switch value each one sets. */
const ACTION_TO_ON = new Map([
  ["input_boolean.turn_on", true],
  ["input_boolean.turn_off", false],
]);

/**
 * One pass over the Stimulus_Schedule producing both views.
 * @param {ScenarioDefinition} def
 * @returns {{ ok: true, commands: EnvCommandShape[], calls: ServiceCall[], endMs: number }
 *   | { ok: false, error: CommandMappingError }}
 */
export function mapSchedule(def) {
  const json = def.json;
  const { stimuli, endMs } = json.schedule;
  /** @type {Map<string, HelperDef>} */
  const helpersById = new Map(json.helpers.map((h) => [h.entityId, h]));

  /** @type {EnvCommandShape[]} */
  const commands = [];
  /** @type {ServiceCall[]} */
  const calls = [];

  if (json.usesLux) {
    const level = json.params.ambientLevel;
    // loadScenario does not require ambientLevel for lux Scenarios; without a known level there is
    // no SetAmbient to synthesise. Both cases are expected failures, returned as values.
    if (level === undefined) return { ok: false, error: { code: "missing_ambient_level" } };
    if (!KNOWN_LEVELS.has(level)) return { ok: false, error: { code: "unknown_ambient_level", level } };
    commands.push({ kind: "SetAmbient", area: AREA, level });
  }

  let cursorMs = 0;
  for (const stimulus of stimuli) {
    const on = ACTION_TO_ON.get(stimulus.action);
    const helper = helpersById.get(stimulus.entityId);
    const row = helper === undefined ? undefined : ROLE_TO_COMMAND[helper.role];
    if (on === undefined || helper === undefined || row === undefined) {
      return { ok: false, error: { code: "unmapped_stimulus", stimulus: { ...stimulus } } };
    }

    const gap = stimulus.atMs - cursorMs;
    if (gap > 0) commands.push({ kind: "Advance", deltaMs: gap });
    cursorMs = stimulus.atMs;

    commands.push(row(helper, on));

    const dot = stimulus.action.indexOf(".");
    const domain = stimulus.action.slice(0, dot);
    const service = stimulus.action.slice(dot + 1);
    calls.push({
      atMs: stimulus.atMs,
      domain,
      service,
      path: `/api/services/${domain}/${service}`,
      entityId: helper.entityId,
      body: { entity_id: helper.entityId },
    });
  }

  const tail = endMs - cursorMs;
  if (tail > 0) commands.push({ kind: "Advance", deltaMs: tail });

  return { ok: true, commands, calls, endMs };
}

/**
 * Stimulus_Schedule → EnvCommand-shaped objects (Requirement 6.9). An entry with no mapping row
 * returns `unmapped_stimulus` naming the entry (Requirement 6.10); a lux Scenario with a missing
 * or unknown `ambientLevel` returns `missing_ambient_level` / `unknown_ambient_level`.
 * @param {ScenarioDefinition} def
 * @returns {{ ok: true, commands: EnvCommandShape[] } | { ok: false, error: CommandMappingError }}
 */
export function toEnvCommands(def) {
  const r = mapSchedule(def);
  return r.ok ? { ok: true, commands: r.commands } : r;
}

/**
 * Stimulus_Schedule → the HA service calls the Driver issues, with the same `atMs` and the same
 * window end as `toEnvCommands` (Requirements 6.11, 6.15). Unmapped entries fail the same way.
 * @param {ScenarioDefinition} def
 * @returns {{ ok: true, calls: ServiceCall[], endMs: number } | { ok: false, error: CommandMappingError }}
 */
export function toServiceCalls(def) {
  const r = mapSchedule(def);
  return r.ok ? { ok: true, calls: r.calls, endMs: r.endMs } : r;
}

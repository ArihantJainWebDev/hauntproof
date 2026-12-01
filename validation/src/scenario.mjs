// src/scenario.mjs
// Shared_Helper (HA_Side and Sim_Side): load and validate a Scenario_Definition,
// compute its Scenario_Hash and read the P0 / later-scope lists.
// Plain Node ESM; no engine import. Apart from file reading this module is pure:
// no network, Docker, clock or randomness. Expected failures are returned as values.

import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** @typedef {"light"|"motion"|"ambient"|"lux"|"door"|"alarm"} Role */
/**
 * @typedef {object} HelperDef
 * @property {string} entityId      e.g. "input_boolean.living_light"
 * @property {"input_boolean"|"input_number"} domain
 * @property {Role} role
 * @property {string} initial       HA `initial` AND Hauntproof initialState (same string)
 * @property {number} [min] @property {number} [max] @property {number} [step]   input_number bounds (Req 3.3)
 */
/**
 * @typedef {object} PhysicalParameters
 * @property {number} [ambientLux]  @property {"dark"|"dusk"|"day"} [ambientLevel]
 * @property {number} [lightContributionLux]  @property {number} [reportIntervalMs]  @property {number} [deadbandLux]
 */
/**
 * @typedef {object} Stimulus
 * @property {number} atMs          relative to T0
 * @property {"input_boolean.turn_on"|"input_boolean.turn_off"} action
 * @property {string} entityId      a declared Helper
 */
/**
 * @typedef {object} StimulusSchedule
 * @property {Stimulus[]} stimuli   strictly increasing atMs, first at 0
 * @property {number} endMs         Observation_Window end; ≤ 30000; ≥ last expected event + 2000
 */
/**
 * @typedef {object} ScenarioJson
 * @property {"s1"|"s2-single"|"s2-restart"|"s3"} id
 * @property {boolean} usesLux  @property {boolean} usesDoor
 * @property {HelperDef[]} helpers
 * @property {PhysicalParameters} params
 * @property {StimulusSchedule} schedule
 * @property {number} storedTracesPerAutomation   ≥ max automation runs in the window (Req 3.5)
 * @property {string} expectedFromHaDocs          quotation from 07 §3.2, labelled "expected from HA docs"
 * @property {42} seed
 */
/** @typedef {{ json: ScenarioJson, automationsYaml: string, scenarioSha256: string }} ScenarioDefinition */
/** @typedef {{ ok: true, def: ScenarioDefinition } | { ok: false, error: string }} LoadScenarioResult */
/** @typedef {{ ok: true, ids: string[] } | { ok: false, error: string }} ScenarioListResult */

/** Default directory holding `<id>.json`, `<id>.yaml` and `index.json`. */
export const SCENARIOS_DIR = fileURLToPath(new URL("../scenarios/", import.meta.url));

/** Upper bound of any Stimulus_Schedule end (Req 5.6; the 30 s Safety_Stop limit). */
// Written as a product so the S1 endMs value never appears as a literal outside its definition (Req 6.2).
const MAX_END_MS = 30 * 1000;
const REQUIRED_SEED = 42;

const ROLES = new Set(["light", "motion", "ambient", "lux", "door", "alarm"]);
const DOMAINS = new Set(["input_boolean", "input_number"]);
const ACTIONS = new Set(["input_boolean.turn_on", "input_boolean.turn_off"]);
/**
 * The Ambient_Level names a Scenario may use (the keys of the engine's `ambientLux`). Exported so
 * the Command_Mapping can check a level without importing the engine.
 * @type {readonly ("dark"|"dusk"|"day")[]}
 */
export const AMBIENT_LEVEL_NAMES = Object.freeze(/** @type {const} */ (["dark", "dusk", "day"]));
const AMBIENT_LEVELS = new Set(AMBIENT_LEVEL_NAMES);
const PARAM_NUMBERS = ["ambientLux", "lightContributionLux", "reportIntervalMs", "deadbandLux"];
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9-]*$/;

/** @param {unknown} v @returns {v is Record<string, unknown>} */
function isObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** @param {unknown} v @returns {v is number} */
function isFiniteNumber(v) {
  return typeof v === "number" && Number.isFinite(v);
}

/** @param {unknown} v @returns {v is number} */
function isNonNegInt(v) {
  return Number.isInteger(v) && /** @type {number} */ (v) >= 0;
}

/**
 * Validate the parsed `<id>.json`. Returns an error message or null.
 * @param {unknown} json
 * @param {string} id
 * @returns {string | null}
 */
export function validateScenarioJson(json, id) {
  if (!isObject(json)) return "scenario JSON must be an object";
  if (json.id !== id) return `id mismatch: file ${JSON.stringify(id)} declares ${JSON.stringify(json.id)}`;
  if (typeof json.usesLux !== "boolean") return "usesLux must be a boolean";
  if (typeof json.usesDoor !== "boolean") return "usesDoor must be a boolean";
  if (json.seed !== REQUIRED_SEED) return `seed must be ${REQUIRED_SEED}`;
  if (!Number.isInteger(json.storedTracesPerAutomation) || /** @type {number} */ (json.storedTracesPerAutomation) < 1) {
    return "storedTracesPerAutomation must be a positive integer";
  }
  if (typeof json.expectedFromHaDocs !== "string" || json.expectedFromHaDocs.length === 0) {
    return "expectedFromHaDocs must be a non-empty string";
  }

  // Helpers
  if (!Array.isArray(json.helpers) || json.helpers.length === 0) return "helpers must be a non-empty array";
  /** @type {Set<string>} */
  const helperIds = new Set();
  for (const [i, h] of json.helpers.entries()) {
    const at = `helpers[${i}]`;
    if (!isObject(h)) return `${at} must be an object`;
    if (typeof h.entityId !== "string" || h.entityId.length === 0) return `${at}.entityId must be a non-empty string`;
    if (typeof h.domain !== "string" || !DOMAINS.has(h.domain)) return `${at}.domain unknown: ${JSON.stringify(h.domain)}`;
    if (!h.entityId.startsWith(`${h.domain}.`) || h.entityId.length <= h.domain.length + 1) {
      return `${at}.entityId ${JSON.stringify(h.entityId)} does not belong to domain ${h.domain}`;
    }
    if (typeof h.role !== "string" || !ROLES.has(h.role)) return `${at}.role unknown: ${JSON.stringify(h.role)}`;
    if (typeof h.initial !== "string") return `${at}.initial must be a string`;
    if (helperIds.has(h.entityId)) return `duplicate Helper ID ${h.entityId}`;
    helperIds.add(h.entityId);
    if (h.domain === "input_boolean") {
      if (h.initial !== "on" && h.initial !== "off") return `${at}.initial must be "on" or "off"`;
    } else {
      const { min, max, step } = h;
      if (!isFiniteNumber(min) || !isFiniteNumber(max) || !isFiniteNumber(step)) {
        return `${at} input_number needs numeric min, max and step`;
      }
      if (min > max || step <= 0) return `${at} input_number bounds invalid`;
      const n = Number(h.initial);
      if (h.initial.trim() === "" || !Number.isFinite(n) || n < min || n > max) {
        return `${at}.initial must be a number within [${min}, ${max}]`;
      }
    }
  }

  // Physical parameters
  if (!isObject(json.params)) return "params must be an object";
  for (const key of PARAM_NUMBERS) {
    const v = json.params[key];
    if (v !== undefined && !(isFiniteNumber(v) && v >= 0)) return `params.${key} must be a non-negative number`;
  }
  const level = json.params.ambientLevel;
  if (level !== undefined && !(typeof level === "string" && AMBIENT_LEVELS.has(level))) {
    return `params.ambientLevel unknown: ${JSON.stringify(level)}`;
  }

  // Stimulus_Schedule
  const schedule = json.schedule;
  if (!isObject(schedule)) return "schedule must be an object";
  if (!Array.isArray(schedule.stimuli) || schedule.stimuli.length === 0) return "schedule.stimuli must be a non-empty array";
  let lastAt = -1;
  for (const [i, s] of schedule.stimuli.entries()) {
    const at = `schedule.stimuli[${i}]`;
    if (!isObject(s)) return `${at} must be an object`;
    if (!isNonNegInt(s.atMs)) return `${at}.atMs must be a non-negative integer`;
    if (i === 0 && s.atMs !== 0) return `${at}.atMs must be 0`;
    if (i > 0 && s.atMs <= lastAt) return `${at}.atMs must be greater than ${lastAt}`;
    lastAt = s.atMs;
    if (typeof s.action !== "string" || !ACTIONS.has(s.action)) return `${at}.action unknown: ${JSON.stringify(s.action)}`;
    if (typeof s.entityId !== "string" || !helperIds.has(s.entityId)) {
      return `${at}.entityId ${JSON.stringify(s.entityId)} is not a declared Helper`;
    }
    const domain = s.action.slice(0, s.action.indexOf("."));
    if (!s.entityId.startsWith(`${domain}.`)) return `${at}.action ${s.action} does not apply to ${s.entityId}`;
  }
  if (!isNonNegInt(schedule.endMs)) return "schedule.endMs must be a non-negative integer";
  if (schedule.endMs <= lastAt) return `schedule.endMs must be greater than the last atMs (${lastAt})`;
  if (schedule.endMs > MAX_END_MS) return `schedule.endMs must be at most ${MAX_END_MS}`;

  return null;
}

/**
 * Load and validate `<id>.json` and `<id>.yaml` from `dir`.
 * `scenarioSha256 = sha256(jsonBytes ‖ yamlBytes)`.
 * @param {string} id
 * @param {string} [dir]
 * @returns {LoadScenarioResult}
 */
export function loadScenario(id, dir = SCENARIOS_DIR) {
  if (typeof id !== "string" || !ID_RE.test(id)) return { ok: false, error: `invalid scenario id ${JSON.stringify(id)}` };
  /** @type {Buffer} */ let jsonBytes;
  /** @type {Buffer} */ let yamlBytes;
  try {
    jsonBytes = readFileSync(join(dir, `${id}.json`));
    yamlBytes = readFileSync(join(dir, `${id}.yaml`));
  } catch (e) {
    return { ok: false, error: `cannot read scenario ${id}: ${/** @type {Error} */ (e).message}` };
  }
  /** @type {unknown} */ let json;
  try {
    json = JSON.parse(jsonBytes.toString("utf8"));
  } catch (e) {
    return { ok: false, error: `${id}.json is not valid JSON: ${/** @type {Error} */ (e).message}` };
  }
  const problem = validateScenarioJson(json, id);
  if (problem !== null) return { ok: false, error: `${id}: ${problem}` };
  const automationsYaml = yamlBytes.toString("utf8");
  if (automationsYaml.trim().length === 0) return { ok: false, error: `${id}.yaml is empty` };
  const scenarioSha256 = createHash("sha256").update(jsonBytes).update(yamlBytes).digest("hex");
  return {
    ok: true,
    def: { json: /** @type {ScenarioJson} */ (json), automationsYaml, scenarioSha256 },
  };
}

/**
 * @param {"p0"|"laterScope"} key
 * @param {string} dir
 * @returns {ScenarioListResult}
 */
function readIndex(key, dir) {
  /** @type {unknown} */ let index;
  try {
    index = JSON.parse(readFileSync(join(dir, "index.json"), "utf8"));
  } catch (e) {
    return { ok: false, error: `cannot read scenarios/index.json: ${/** @type {Error} */ (e).message}` };
  }
  if (!isObject(index)) return { ok: false, error: "scenarios/index.json must be an object" };
  const ids = index[key];
  if (!Array.isArray(ids) || !ids.every((x) => typeof x === "string")) {
    return { ok: false, error: `scenarios/index.json ${key} must be an array of strings` };
  }
  return { ok: true, ids: [...ids] };
}

/**
 * The P0 Scenario ids, in report order, from `scenarios/index.json`.
 * @param {string} [dir]
 * @returns {ScenarioListResult}
 */
export function listP0(dir = SCENARIOS_DIR) {
  return readIndex("p0", dir);
}

/**
 * The later-scope Scenario names (listed as "not run (later scope)"), from `scenarios/index.json`.
 * @param {string} [dir]
 * @returns {ScenarioListResult}
 */
export function listLaterScope(dir = SCENARIOS_DIR) {
  return readIndex("laterScope", dir);
}

// src/haConfig.mjs
// Shared_Helper (HA_Side and tests): render the Generated_HA_Config for one
// Scenario_Definition as YAML text (no YAML package).
// Pure: reads only the definition passed in; no file system, network, Docker,
// clock or randomness. Every number and entity ID comes from the definition (Req 6.2).

/** @typedef {import("./scenario.mjs").ScenarioDefinition} ScenarioDefinition */
/** @typedef {import("./scenario.mjs").HelperDef} HelperDef */
/** @typedef {{ configurationYaml: string, automationsYaml: string, sensorReporterYaml?: string }} GeneratedHaConfig */
/**
 * Expected failures of a lux Scenario's Sensor_Reporter, returned as values.
 * @typedef {{ code: "missing_helper", role: "light"|"ambient"|"lux" }
 *   | { code: "missing_param", param: "lightContributionLux"|"reportIntervalMs" }} HaConfigError
 */

const MS_PER_SECOND = 1e3;

/** @param {string} entityId @returns {string} the object id after the domain */
function objectId(entityId) {
  return entityId.slice(entityId.indexOf(".") + 1);
}

/** YAML double-quoted scalar (JSON strings are valid YAML double-quoted scalars). @param {string} s */
function quote(s) {
  return JSON.stringify(s);
}

/** @param {HelperDef} h @returns {string[]} */
function inputBooleanLines(h) {
  const id = objectId(h.entityId);
  return [`  ${id}:`, `    name: ${quote(id)}`, `    initial: ${h.initial === "on" ? "true" : "false"}`];
}

/** @param {HelperDef} h @returns {string[]} */
function inputNumberLines(h) {
  const id = objectId(h.entityId);
  return [
    `  ${id}:`,
    `    name: ${quote(id)}`,
    `    initial: ${String(Number(h.initial))}`,
    `    min: ${String(h.min)}`,
    `    max: ${String(h.max)}`,
    `    step: ${String(h.step)}`,
  ];
}

/**
 * @param {ScenarioDefinition} def
 * @param {"light"|"ambient"|"lux"} role
 * @returns {HelperDef | undefined}
 */
function helperByRole(def, role) {
  return def.json.helpers.find((x) => x.role === role);
}

/**
 * @param {ScenarioDefinition} def
 * @param {"lightContributionLux"|"reportIntervalMs"} key
 * @returns {number | undefined}
 */
function requiredParam(def, key) {
  const v = def.json.params[key];
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

/** HA delay block for a duration in ms: whole seconds when exact, else milliseconds. @param {number} ms */
function delayLines(ms) {
  return ms % MS_PER_SECOND === 0
    ? ["    - delay:", `        seconds: ${String(ms / MS_PER_SECOND)}`]
    : ["    - delay:", `        milliseconds: ${String(ms)}`];
}

/** @param {ScenarioDefinition} def @returns {string} */
function renderConfiguration(def) {
  const lines = [
    "http:",
    "api:",
    "websocket_api:",
    "logger:",
    "  default: warning",
    "  logs:",
    "    homeassistant.setup: info",
    "    homeassistant.config: info",
    "    homeassistant.components.automation: info",
    "recorder:",
    "  commit_interval: 1",
    "automation: !include automations.yaml",
  ];
  if (def.json.usesLux) lines.push("automation sensor_reporter: !include sensor_reporter.yaml");
  const booleans = def.json.helpers.filter((h) => h.domain === "input_boolean");
  const numbers = def.json.helpers.filter((h) => h.domain === "input_number");
  if (booleans.length > 0) {
    lines.push("input_boolean:");
    for (const h of booleans) lines.push(...inputBooleanLines(h));
  }
  if (numbers.length > 0) {
    lines.push("input_number:");
    for (const h of numbers) lines.push(...inputNumberLines(h));
  }
  return `${lines.join("\n")}\n`;
}

/** @param {ScenarioDefinition} def @returns {{ ok: true, yaml: string } | { ok: false, error: HaConfigError }} */
function renderSensorReporter(def) {
  /** @type {Record<"light"|"ambient"|"lux", string>} */
  const ids = { light: "", ambient: "", lux: "" };
  for (const role of /** @type {const} */ (["light", "ambient", "lux"])) {
    const h = helperByRole(def, role);
    if (h === undefined) return { ok: false, error: { code: "missing_helper", role } };
    ids[role] = h.entityId;
  }
  const contributionLux = requiredParam(def, "lightContributionLux");
  if (contributionLux === undefined) return { ok: false, error: { code: "missing_param", param: "lightContributionLux" } };
  const intervalMs = requiredParam(def, "reportIntervalMs");
  if (intervalMs === undefined) return { ok: false, error: { code: "missing_param", param: "reportIntervalMs" } };
  const { light, ambient, lux } = ids;
  const contribution = String(contributionLux);
  const template =
    `{{ (states('${ambient}') | float) + (${contribution} if is_state('${light}', 'on') else 0) }}`;
  const lines = [
    "- id: sensor_reporter",
    `  alias: ${quote(`Sensor reporter (lux = ambient + ${contribution} if light on)`)}`,
    "  mode: restart",
    "  trace:",
    `    stored_traces: ${String(def.json.storedTracesPerAutomation)}`,
    "  triggers:",
    "    - trigger: state",
    `      entity_id: ${light}`,
    "    - trigger: state",
    `      entity_id: ${ambient}`,
    "  actions:",
    ...delayLines(intervalMs),
    "    - action: input_number.set_value",
    "      target:",
    `        entity_id: ${lux}`,
    "      data:",
    `        value: ${quote(template)}`,
  ];
  return { ok: true, yaml: `${lines.join("\n")}\n` };
}

/**
 * Render the Generated_HA_Config. `automationsYaml` is `def.automationsYaml`
 * unchanged (Req 3.7, 6.11); `sensorReporterYaml` is present only when the
 * Scenario uses lux (Req 4.1, 4.2, 4.4). A lux Scenario missing its light,
 * ambient or lux Helper, or `lightContributionLux` / `reportIntervalMs`, is an
 * expected failure returned as a value (never thrown).
 * @param {ScenarioDefinition} def
 * @returns {{ ok: true, config: GeneratedHaConfig } | { ok: false, error: HaConfigError }}
 */
export function renderHaConfig(def) {
  /** @type {GeneratedHaConfig} */
  const config = { configurationYaml: renderConfiguration(def), automationsYaml: def.automationsYaml };
  if (def.json.usesLux) {
    const reporter = renderSensorReporter(def);
    if (!reporter.ok) return reporter;
    config.sensorReporterYaml = reporter.yaml;
  }
  return { ok: true, config };
}

/** A top-level automation list item `- id: <id>` (plain, single- or double-quoted). */
const TOP_LEVEL_ID_RE = /^- id:[ \t]*(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s#"']+))[ \t]*(?:#.*)?$/gm;

/**
 * The automation item ids HA must load for this Generated_HA_Config: every top-level `id`
 * of `automationsYaml` and, for lux Scenarios, of `sensorReporterYaml`. Read from the
 * rendered text, so the readiness wait expects exactly what HA was given. Sorted, unique.
 * @param {GeneratedHaConfig} config
 * @returns {string[]}
 */
export function expectedAutomationIds(config) {
  /** @type {Set<string>} */
  const ids = new Set();
  for (const text of [config.automationsYaml, config.sensorReporterYaml ?? ""]) {
    for (const m of text.matchAll(TOP_LEVEL_ID_RE)) {
      const id = m[1] ?? m[2] ?? m[3];
      if (id !== undefined) ids.add(id);
    }
  }
  return [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

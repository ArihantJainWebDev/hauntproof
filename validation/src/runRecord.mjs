// src/runRecord.mjs
// Shared_Helper (HA_Side and Sim_Side): the single write path for Run_Record files
// (Requirement 12.1, 12.2, 12.4, 12.8, 12.10, 17.4, 17.5) and the Scenario's known
// limitations (Requirement 6.13).
// Every JSON file goes through stableStringify (sorted keys at every level, 2-space indent,
// LF line endings, final newline), so identical inputs give byte-identical files. Every
// write runs the Secret_Check first; on a match nothing is written and the reason names the
// file only, never the matched text. Content over 1 MB is stored only as `<name>.gz`.
// Plain Node ESM; no engine import.

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, normalize } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { scanText } from "./secrets.mjs";

/** Schema tag of the HA_Run_File (`ha.json`). */
export const HA_RUN_SCHEMA = "hauntproof.ha-run/1";

/** Files whose serialised size is above this many bytes are stored only as `<name>.gz` (Req 12.8). */
export const GZIP_THRESHOLD_BYTES = 1024 * 1024;

/**
 * One `state_changed` event as received over the WebSocket after `auth_ok`.
 * @typedef {{ event: unknown, haEventIso: string, localReceiptIso: string }} RawCaptureEntry
 */

/**
 * `raw-capture.json`: the Capture buffer of one Run. `t0HaIso` is the HA event time of the
 * first `state_changed` caused by the first Driver call, or null when none was seen.
 * @typedef {{ subscribedAtIso: string, t0HaIso: string | null, entries: RawCaptureEntry[] }} RawCapture
 */

/**
 * One Driver service call (Requirement 7.6).
 * @typedef {{ scheduledAtMs: number, sentAtMs: number, localSendIso: string, path: string, entityId: string, status: number, contextId?: string }} CallLogEntry
 */

/**
 * How the Observation_Window ended and which automations were turned off.
 * @typedef {{ reason: "schedule_end" | "timeout_30s" | "flips_20" | "error", offsetMs: number, automations: string[] }} SafetyStopRecord
 */

/**
 * `ha.json`, written by the HA_Side. A `failed` Run still writes this file with whatever
 * fields are known.
 * @typedef {{
 *   schema: "hauntproof.ha-run/1",
 *   scenarioId: string,
 *   run: number,
 *   scenarioSha256: string,
 *   status: "completed" | "failed",
 *   statusReason: string | null,
 *   imageDigest?: string,
 *   haVersion?: string,
 *   gitCommit?: string,
 *   nodeVersion?: string,
 *   t0HaIso?: string | null,
 *   finishedAtIso?: string,
 *   windowEndMs?: number,
 *   driverCalls?: CallLogEntry[],
 *   automationsOn?: { status: number, allOn: boolean, entities: string[] },
 *   safetyStop?: SafetyStopRecord,
 *   flipsSeen?: number,
 *   warnings?: string[],
 *   files?: { rawCapture: string, haTraces: string, generated: string, scenario: string, haCheckConfig?: string, haContainerLog?: string }
 * }} HaRunFile
 */

/**
 * @param {unknown} v
 * @returns {v is Record<string, unknown>}
 */
function isPlainObject(v) {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/** Code-unit order, independent of locale. @param {string} a @param {string} b */
const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * JSON with sorted keys at every level, 2-space indent, LF line endings and a final newline.
 * Follows JSON.stringify for everything else (toJSON, undefined members dropped, non-finite
 * numbers as null). Throws TypeError when the value has no JSON form (undefined, a function,
 * a symbol) or is circular.
 * @param {unknown} value
 * @returns {string}
 */
export function stableStringify(value) {
  const text = JSON.stringify(
    value,
    (_key, v) => {
      if (!isPlainObject(v)) return v;
      /** @type {Record<string, unknown>} */
      const sorted = {};
      for (const k of Object.keys(v).sort(byCodeUnit)) sorted[k] = v[k];
      return sorted;
    },
    2,
  );
  if (typeof text !== "string") throw new TypeError("value has no JSON representation");
  return `${text}\n`;
}

/**
 * gzip with a fixed header (mtime 0, OS byte 255 "unknown"), so the same bytes in give the
 * same bytes out on every platform.
 * @param {Buffer} bytes
 * @returns {Buffer}
 */
function stableGzip(bytes) {
  const gz = gzipSync(bytes, { level: 9 });
  gz.writeUInt32LE(0, 4);
  gz[9] = 0xff;
  return gz;
}

/**
 * A Run_Record file name relative to its run directory: non-empty, not absolute, no `..`
 * segment, not ending in `.gz` (the gzip form is chosen by size).
 * @param {unknown} name
 * @returns {name is string}
 */
function isSafeName(name) {
  if (typeof name !== "string" || name.length === 0) return false;
  if (isAbsolute(name) || /^[A-Za-z]:/.test(name)) return false;
  if (name.split(/[\\/]/).some((seg) => seg === ".." || seg === "")) return false;
  return !name.toLowerCase().endsWith(".gz");
}

/**
 * Delete both stored forms of `name`; missing files are ignored.
 * @param {string} path
 */
function removeBothForms(path) {
  rmSync(path, { force: true });
  rmSync(`${path}.gz`, { force: true });
}

/**
 * Write one file of a Run_Record.
 * Strings are written as given (for example copies of the Scenario YAML); every other value
 * goes through stableStringify. The Secret_Check (TOKEN_RE plus `opts.token` when given) runs
 * on the exact text before anything touches the disk. On a match no file is written, any
 * earlier copy of the same name is deleted (Requirement 17.5), and the reason names the file
 * only. Content over GZIP_THRESHOLD_BYTES is stored only as `<name>.gz`; the other form is
 * removed so exactly one copy exists.
 * @param {string} runDir
 * @param {string} name  relative path inside runDir, e.g. "ha.json" or "ha-traces/a/1.json"
 * @param {unknown} content
 * @param {{ token?: string }} [opts]
 * @returns {{ ok: true, path: string, gzipped: boolean } | { ok: false, reason: string }}
 */
export function writeRunFile(runDir, name, content, opts) {
  if (!isSafeName(name)) return { ok: false, reason: "bad_name" };
  /** @type {string} */
  let text;
  if (typeof content === "string") {
    text = content;
  } else {
    try {
      text = stableStringify(content);
    } catch {
      return { ok: false, reason: `serialize:${name}` };
    }
  }
  const target = join(runDir, normalize(name));
  if (scanText(text, opts?.token).match) {
    try {
      removeBothForms(target);
    } catch {
      // The reason below already marks the Run failed; a failed delete adds no token text.
    }
    return { ok: false, reason: `secret_in:${name}` };
  }
  const bytes = Buffer.from(text, "utf8");
  const gzipped = bytes.length > GZIP_THRESHOLD_BYTES;
  const path = gzipped ? `${target}.gz` : target;
  try {
    mkdirSync(dirname(target), { recursive: true });
    removeBothForms(target);
    writeFileSync(path, gzipped ? stableGzip(bytes) : bytes);
  } catch (e) {
    const code = e && typeof e === "object" && "code" in e ? String(e.code) : "unknown";
    return { ok: false, reason: `write_failed:${name}:${code}` };
  }
  return { ok: true, path, gzipped };
}

/**
 * Read one Run_Record file in either stored form (`<name>` first, then `<name>.gz`).
 * Names ending in `.json` are parsed; other files are returned as text.
 * @param {string} runDir
 * @param {string} name
 * @returns {{ ok: true, value: unknown, text: string, path: string, gzipped: boolean } | { ok: false, reason: string }}
 */
export function readRunFile(runDir, name) {
  if (!isSafeName(name)) return { ok: false, reason: "bad_name" };
  const plain = join(runDir, normalize(name));
  /** @type {string} */
  let text;
  /** @type {string} */
  let path;
  let gzipped = false;
  try {
    if (existsSync(plain)) {
      path = plain;
      text = readFileSync(plain, "utf8");
    } else if (existsSync(`${plain}.gz`)) {
      path = `${plain}.gz`;
      gzipped = true;
      text = gunzipSync(readFileSync(path)).toString("utf8");
    } else {
      return { ok: false, reason: `missing:${name}` };
    }
  } catch {
    return { ok: false, reason: `unreadable:${name}` };
  }
  if (!name.toLowerCase().endsWith(".json")) return { ok: true, value: text, text, path, gzipped };
  try {
    return { ok: true, value: JSON.parse(text), text, path, gzipped };
  } catch {
    return { ok: false, reason: `invalid_json:${name}` };
  }
}

/**
 * Reserve the next free `run-<n>` directory under `<resultsDir>/<scenarioId>/` and create it.
 * `n` is one more than the highest existing `run-<n>` entry (directory or file), so a gap left
 * by a deleted Run is never reused, and an existing directory is never overwritten.
 * @param {string} resultsDir
 * @param {string} scenarioId
 * @returns {{ ok: true, run: number, dir: string } | { ok: false, reason: string }}
 */
export function nextRunDir(resultsDir, scenarioId) {
  if (typeof scenarioId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(scenarioId)) {
    return { ok: false, reason: "bad_scenario_id" };
  }
  const scenarioDir = join(resultsDir, scenarioId);
  try {
    mkdirSync(scenarioDir, { recursive: true });
    let n = 0;
    for (const entry of readdirSync(scenarioDir)) {
      const m = /^run-(\d+)$/.exec(entry);
      if (m) n = Math.max(n, Number(m[1]));
    }
    // mkdirSync without `recursive` fails on an existing directory, so a concurrent
    // reservation of the same number moves on instead of sharing it.
    for (;;) {
      n += 1;
      const dir = join(scenarioDir, `run-${n}`);
      try {
        mkdirSync(dir);
        return { ok: true, run: n, dir };
      } catch (e) {
        if (!(e && typeof e === "object" && "code" in e && e.code === "EEXIST")) throw e;
      }
    }
  } catch (e) {
    const code = e && typeof e === "object" && "code" in e ? String(e.code) : "unknown";
    return { ok: false, reason: `mkdir_failed:${code}` };
  }
}

/** The engine's DEFAULT_ASSUMPTIONS ambient value the S1 override departs from (E-01, E-05). */
const DEFAULT_AMBIENT_LUX = 5;

/**
 * Known limitations of a Scenario (Requirement 6.13): every remaining difference between the
 * Hauntproof environment model and the HA Sensor_Reporter. Lux Scenarios carry three entries;
 * every other Scenario none. Values are read from the definition.
 * @param {{ json: { usesLux: boolean, params: { ambientLux?: number, ambientLevel?: string } } }} def
 * @returns {string[]}
 */
export function knownLimitations(def) {
  const json = def?.json;
  if (!json || json.usesLux !== true) return [];
  const level = json.params?.ambientLevel ?? "unset";
  const lux = json.params?.ambientLux;
  const luxText = typeof lux === "number" ? `${lux} lx` : "an unset value";
  return [
    "E-06: the Hauntproof environment model recomputes the lux sensor only when the computed lux " +
      "changes; the HA Sensor_Reporter re-runs on every light or ambient Helper change.",
    `Ambient is set by Ambient_Level ("${level}") on the Hauntproof side, not by a number as the ` +
      "HA ambient Helper is.",
    `E-01, E-05: the ambientLux override for "${level}" (${luxText}) differs from the engine ` +
      `default of ${DEFAULT_AMBIENT_LUX} lx.`,
  ];
}

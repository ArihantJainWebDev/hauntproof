// scripts/lib/env.mjs
// HA_Side: reads and writes `validation/.env` only (Requirements 3.8, 17.1, 17.2, 17.3).
// The HA_Token is read only from that file. No function here logs, prints or puts a
// variable value inside a message string: failures name the variable, never its value.
// `envPath` is injectable so tests use temp files and never touch the real `validation/.env`.

import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** `validation/.env`, resolved from this module's location (scripts/lib -> validation). */
export const DEFAULT_ENV_PATH = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", ".env");

/** The variables the harness reads from `validation/.env`. */
export const ENV_VARS = /** @type {const} */ (["HP_HA_TOKEN", "HP_HA_DIGEST", "HP_HA_BASE_URL"]);

/** `.env.example` placeholder values; a variable holding one counts as absent. */
const PLACEHOLDERS = {
  HP_HA_TOKEN: new Set(["paste-long-lived-token-here"]),
  HP_HA_DIGEST: new Set([`sha256:${"0".repeat(64)}`]),
  HP_HA_BASE_URL: new Set(),
};

const DIGEST_RE = /^sha256:[0-9a-f]{64}$/;
const LINE_RE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/;

/** @param {string} raw */
function unquote(raw) {
  const v = raw.trim();
  if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v[v.length - 1] === v[0]) {
    return v.slice(1, -1);
  }
  return v;
}

/**
 * Is `value` a real value for `name`? Empty strings, `.env.example` placeholders and
 * digests that are not `sha256:` plus 64 lowercase hex characters count as absent.
 * @param {string} name
 * @param {string | undefined} value
 */
function isReal(name, value) {
  if (value === undefined || value === "") return false;
  const placeholders = /** @type {Record<string, Set<string>>} */ (PLACEHOLDERS)[name];
  if (placeholders?.has(value)) return false;
  if (name === "HP_HA_DIGEST" && !DIGEST_RE.test(value)) return false;
  return true;
}

/**
 * Parse `.env` text into the known variables. Unknown names, comments and blank lines are
 * ignored; placeholder or empty values are omitted. The last assignment of a name wins.
 * @param {string} text
 * @returns {{ HP_HA_TOKEN?: string, HP_HA_DIGEST?: string, HP_HA_BASE_URL?: string }}
 */
export function parseEnv(text) {
  /** @type {Record<string, string>} */
  const seen = {};
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(#|$)/.test(line)) continue;
    const m = LINE_RE.exec(line);
    if (m === null) continue;
    const name = /** @type {string} */ (m[1]);
    if (!(/** @type {readonly string[]} */ (ENV_VARS)).includes(name)) continue;
    seen[name] = unquote(/** @type {string} */ (m[2]));
  }
  /** @type {Record<string, string>} */
  const out = {};
  for (const name of ENV_VARS) {
    if (isReal(name, seen[name])) out[name] = /** @type {string} */ (seen[name]);
  }
  return out;
}

/**
 * Read `validation/.env` (or the injected `envPath`). A missing file yields `{}`.
 * @param {{ envPath?: string }} [opts]
 */
export function readEnv(opts = {}) {
  const envPath = opts.envPath ?? DEFAULT_ENV_PATH;
  if (!existsSync(envPath)) return {};
  return parseEnv(readFileSync(envPath, "utf8"));
}

/**
 * The HA_Token, or the name of the missing variable (Requirement 17.2).
 * @param {{ envPath?: string }} [opts]
 * @returns {{ ok: true, token: string } | { ok: false, missing: "HP_HA_TOKEN" }}
 */
export function requireToken(opts = {}) {
  const token = readEnv(opts).HP_HA_TOKEN;
  return token === undefined ? { ok: false, missing: "HP_HA_TOKEN" } : { ok: true, token };
}

/**
 * Set one variable in `validation/.env`, keeping every other line as it is. Creates the
 * file when absent. The value is never printed or returned; errors name the variable only.
 * @param {string} name one of ENV_VARS
 * @param {string} value
 * @param {{ envPath?: string }} [opts]
 * @returns {{ ok: true } | { ok: false, name: string, reason: "unknown_variable" | "invalid_value" | "write_failed" }}
 */
export function writeEnvVar(name, value, opts = {}) {
  if (!(/** @type {readonly string[]} */ (ENV_VARS)).includes(name)) {
    return { ok: false, name, reason: "unknown_variable" };
  }
  if (typeof value !== "string" || value === "" || /[\r\n]/.test(value) || value !== value.trim()) {
    return { ok: false, name, reason: "invalid_value" };
  }
  const envPath = opts.envPath ?? DEFAULT_ENV_PATH;
  /** @type {string | undefined} */
  let tmp;
  try {
    const text = existsSync(envPath) ? readFileSync(envPath, "utf8") : "";
    const eol = text.includes("\r\n") ? "\r\n" : "\n";
    const lines = text === "" ? [] : text.split(/\r?\n/);
    if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
    let replaced = false;
    const next = [];
    for (const line of lines) {
      const m = LINE_RE.exec(line);
      if (m !== null && m[1] === name && !/^\s*#/.test(line)) {
        if (!replaced) next.push(`${name}=${value}`);
        replaced = true;
        continue;
      }
      next.push(line);
    }
    if (!replaced) next.push(`${name}=${value}`);
    tmp = `${envPath}.tmp-${process.pid}`;
    writeFileSync(tmp, next.join(eol) + eol, { encoding: "utf8", mode: 0o600 });
    renameSync(tmp, envPath);
    return { ok: true };
  } catch {
    // Never leave a stray copy of the file (it may hold the token) next to `.env`.
    if (tmp !== undefined) rmSync(tmp, { force: true });
    // The caught error may quote file content; drop it and name the variable only.
    return { ok: false, name, reason: "write_failed" };
  }
}

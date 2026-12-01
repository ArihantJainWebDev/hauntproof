// src/secrets.mjs
// Shared_Helper (HA_Side and Sim_Side): Token_Like_String detection, redaction and the
// Results_Scan (Requirement 17.3, 17.4, 17.6, 17.7).
// A Token_Like_String is a JWT-shaped string (three base64url segments separated by dots,
// the first starting with `ey`) or the configured HA_Token value.
// Plain Node ESM; no engine import. No function here ever returns, logs or throws with
// the matched text: snippets replace every match with [REDACTED], scans name files only.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { join } from "node:path";

/**
 * JWT-shaped string: three base64url segments separated by dots, the first starting with
 * `ey`. Base64url of any JSON-object text that opens with `{"` starts with `ey`. The third
 * character depends on the first byte of the first key (`J` for a letter, as in real HA
 * tokens; `I` for an empty key or a digit), so only `ey` is fixed.
 */
export const TOKEN_RE = /\bey[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/;

/** Replacement text for every Token_Like_String. */
export const REDACTED = "[REDACTED]";

/** Characters of context kept on each side of the first match in a snippet. */
const SNIPPET_CONTEXT = 40;

/**
 * A configured token counts only when it is a non-empty string after trimming;
 * an empty value would otherwise match everywhere.
 * @param {string | undefined | null} configuredToken
 * @returns {string | undefined}
 */
function usableToken(configuredToken) {
  if (typeof configuredToken !== "string") return undefined;
  const t = configuredToken.trim();
  return t.length > 0 ? t : undefined;
}

/**
 * Every Token_Like_String range in `text`, merged and sorted.
 * @param {string} text
 * @param {string | undefined} token  already passed through usableToken
 * @returns {Array<[number, number]>}  [start, end) pairs
 */
function matchRanges(text, token) {
  /** @type {Array<[number, number]>} */
  const ranges = [];
  const re = new RegExp(TOKEN_RE.source, "g");
  for (let m = re.exec(text); m !== null; m = re.exec(text)) {
    ranges.push([m.index, m.index + m[0].length]);
    if (m[0].length === 0) re.lastIndex++;
  }
  if (token !== undefined) {
    for (let i = text.indexOf(token); i !== -1; i = text.indexOf(token, i + 1)) {
      ranges.push([i, i + token.length]);
    }
  }
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  /** @type {Array<[number, number]>} */
  const merged = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last !== undefined && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  return merged;
}

/**
 * Copy `text[from, to)` with every range replaced by REDACTED.
 * @param {string} text @param {number} from @param {number} to
 * @param {Array<[number, number]>} ranges  merged, sorted, each fully inside or outside [from, to)
 */
function replaceRanges(text, from, to, ranges) {
  let out = "";
  let pos = from;
  for (const [s, e] of ranges) {
    if (e <= from || s >= to) continue;
    out += text.slice(pos, s) + REDACTED;
    pos = e;
  }
  return out + text.slice(pos, to);
}

/**
 * Search `text` for Token_Like_Strings.
 * `snippetRedacted` is a short context around the first match with every match in it
 * replaced by [REDACTED]; it never contains matched text.
 * @param {string} text
 * @param {string} [configuredToken]
 * @returns {{ match: boolean, snippetRedacted?: string }}
 */
export function scanText(text, configuredToken) {
  const src = typeof text === "string" ? text : String(text);
  const ranges = matchRanges(src, usableToken(configuredToken));
  const first = ranges[0];
  if (first === undefined) return { match: false };
  let from = Math.max(0, first[0] - SNIPPET_CONTEXT);
  let to = Math.min(src.length, first[1] + SNIPPET_CONTEXT);
  // Widen the window so it never cuts through a match (a half token is still a leak).
  for (const [s, e] of ranges) {
    if (s < from && e > from) from = s;
    if (s < to && e > to) to = e;
  }
  const snippetRedacted = replaceRanges(src, from, to, ranges).replace(/[\r\n]+/g, " ");
  return { match: true, snippetRedacted };
}

/**
 * Replace every Token_Like_String in `text` with [REDACTED]. Every HA_Side console line
 * goes through this function.
 * @param {string} text
 * @param {string} [configuredToken]
 * @returns {string}
 */
export function redact(text, configuredToken) {
  const src = typeof text === "string" ? text : String(text);
  const ranges = matchRanges(src, usableToken(configuredToken));
  return ranges.length === 0 ? src : replaceRanges(src, 0, src.length, ranges);
}

/**
 * File content as text; `.gz` files are decompressed. A `.gz` file that does not
 * decompress is scanned as its raw bytes so a broken archive cannot hide a token.
 * @param {string} path
 * @returns {string}
 */
function readForScan(path) {
  const bytes = readFileSync(path);
  if (path.toLowerCase().endsWith(".gz")) {
    try {
      return gunzipSync(bytes).toString("utf8");
    } catch {
      return bytes.toString("latin1");
    }
  }
  return bytes.toString("utf8");
}

/**
 * Scan the given files. Returns one entry per file holding a Token_Like_String, naming
 * the file only. Paths that do not exist or are not regular files are skipped.
 * @param {string[]} paths
 * @param {string} [configuredToken]
 * @returns {Array<{ file: string }>}
 */
export function scanFiles(paths, configuredToken) {
  /** @type {Array<{ file: string }>} */
  const found = [];
  for (const file of paths) {
    let text;
    try {
      if (!statSync(file).isFile()) continue;
      text = readForScan(file);
    } catch {
      continue;
    }
    if (scanText(text, configuredToken).match) found.push({ file });
  }
  return found;
}

/**
 * Every regular file under `dir`, sorted, recursively. Symbolic links are not followed.
 * @param {string} dir
 * @returns {string[]}
 */
function listFiles(dir) {
  /** @type {string[]} */
  const out = [];
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...listFiles(p));
    else if (e.isFile()) out.push(p);
  }
  return out;
}

/**
 * Results_Scan: every file under `root` (including `.gz`, decompressed) holding a
 * Token_Like_String. A missing root returns [].
 * @param {string} root
 * @param {string} [configuredToken]
 * @returns {Array<{ file: string }>}
 */
export function resultsScan(root, configuredToken) {
  return scanFiles(listFiles(root), configuredToken);
}

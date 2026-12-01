#!/usr/bin/env node
/**
 * PreToolUse guard for the `guard-secrets-and-kiro` Kiro hook (docs/planning/06 §4).
 *
 * Input: the hook event as JSON on stdin. Confirmed by capturing a real payload in Kiro IDE:
 *   { "hook_event_name": "PreToolUse", "cwd": "...", "session_id": "...",
 *     "tool_name": "fs_write",    "tool_input": { "path": "...", "text": "..." } }
 *   { ..., "tool_name": "str_replace", "tool_input": { "path": "...", "oldStr": "...", "newStr": "...", "replace_all": false } }
 *
 * Output: exit 0 allows the write. Exit 2 blocks it, and Kiro returns stderr to the agent
 * (kiro.dev/docs/hooks/types, Pre Tool Use: "2: Block tool execution, return STDERR to LLM").
 *
 * Blocks:
 *   1. writes to `.env` or `.env.*` anywhere in the tree, except `.env.example`;
 *   2. new content that looks like a JWT (a Home Assistant long-lived token is a JWT) or an
 *      AWS access key id;
 *   3. edits to a `.gitignore` that would make git ignore `.kiro` or anything under it.
 *
 * Input that is not a JSON object is blocked (fail closed), so a format change is noticed.
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** Exit code that makes Kiro block a PreToolUse tool call. */
export const BLOCK_EXIT_CODE = 2;

/** A JWT: base64url header and payload (both JSON, so both start with `eyJ`), then a signature. */
const JWT = /eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{16,}/;
/** An AWS access key id. */
const AWS_ACCESS_KEY_ID = /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/;

/** `tool_input` keys that hold text being replaced, not written. Not scanned for tokens. */
const REMOVED_TEXT_KEYS = new Set(["oldStr"]);

function isPathKey(key) {
  return key === "path" || /path$/i.test(key);
}

/** Every [key, string value] pair in a JSON value, depth first. */
function stringEntries(value, key = "", out = []) {
  if (typeof value === "string") out.push([key, value]);
  else if (Array.isArray(value)) for (const v of value) stringEntries(v, key, out);
  else if (value !== null && typeof value === "object") for (const [k, v] of Object.entries(value)) stringEntries(v, k, out);
  return out;
}

/** True for `.env` and `.env.*` except `.env.example` (case-insensitive, as on Windows). */
export function isEnvFile(filePath) {
  const base = path.basename(filePath.replace(/\\/g, "/")).toLowerCase();
  return (base === ".env" || base.startsWith(".env.")) && base !== ".env.example";
}

/** Names of the secret patterns found in `text`. */
export function secretPatternsIn(text) {
  const found = [];
  if (JWT.test(text)) found.push("a JWT / Home Assistant long-lived token");
  if (AWS_ACCESS_KEY_ID.test(text)) found.push("an AWS access key id");
  return found;
}

/** A gitignore glob (no slashes) as an anchored regex over one path segment. */
function segmentGlobToRegex(glob) {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "\\" && i + 1 < glob.length) re += `\\${glob[++i]}`;
    else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else if (c === "[") {
      const end = glob.indexOf("]", i + 2);
      if (end === -1) re += "\\[";
      else {
        re += `[${glob.slice(i + 1, end).replace(/^!/, "^")}]`;
        i = end;
      }
    } else re += c.replace(/[.+^${}()|\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

/**
 * Whether one root `.gitignore` pattern (already trimmed, not a comment, negation removed)
 * matches the directory `.kiro` or makes git ignore what is inside it.
 */
function patternHitsKiro(pattern) {
  let p = pattern.replace(/\/+$/, ""); // trailing slash: directories only; .kiro is a directory
  if (p.startsWith("**/")) p = p.slice(3);
  else if (p.startsWith("/")) p = p.slice(1);
  if (p === "") return false;
  if (p === "**") return true;
  // The first segment decides. `.kiro`, `.k*`, `*`, `.*` match the directory itself;
  // `.kiro/hooks/`, `.kiro/**`, `.k*/specs` select .kiro and ignore part of it.
  return segmentGlobToRegex(p.split("/")[0]).test(".kiro");
}

/** Lines of a root `.gitignore` that would make git ignore `.kiro` or part of it. */
export function rootGitignoreKiroLines(content) {
  const hits = [];
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.replace(/(?<!\\)\s+$/, "");
    if (line === "" || line.startsWith("#") || line.startsWith("!")) continue;
    const pattern = line.startsWith("\\#") || line.startsWith("\\!") ? line.slice(1) : line;
    if (patternHitsKiro(pattern) || /(^|\/)\.kiro(\/|$)/.test(pattern)) hits.push(line);
  }
  return hits;
}

/** Active (non-comment, non-negated) lines of a `.gitignore`. */
function activeLines(content) {
  return content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== "" && !l.startsWith("#") && !l.startsWith("!"));
}

/** The file content after the tool call, when it can be computed for this tool. */
function resultingContent(toolName, input, absPath, readFile) {
  if (toolName === "fs_write" && typeof input.text === "string") return input.text;
  if (toolName === "str_replace" && typeof input.oldStr === "string" && typeof input.newStr === "string") {
    const current = readFile(absPath) ?? "";
    if (input.replace_all === true) return current.split(input.oldStr).join(input.newStr);
    const at = current.indexOf(input.oldStr);
    return at === -1 ? current : current.slice(0, at) + input.newStr + current.slice(at + input.oldStr.length);
  }
  return undefined;
}

function defaultReadFile(absPath) {
  return fs.existsSync(absPath) ? fs.readFileSync(absPath, "utf8") : undefined;
}

/**
 * Decide whether a PreToolUse event may run.
 * @param {unknown} event  the parsed stdin JSON
 * @param {{ readFile?: (absPath: string) => string | undefined, cwd?: string }} [deps]
 * @returns {{ blocked: boolean, reasons: string[] }}
 */
export function checkEvent(event, deps = {}) {
  if (event === null || typeof event !== "object" || Array.isArray(event)) {
    return { blocked: true, reasons: ["hook input is not a JSON object; blocking because the write cannot be checked"] };
  }
  const readFile = deps.readFile ?? defaultReadFile;
  const root = typeof event.cwd === "string" && event.cwd !== "" ? event.cwd : (deps.cwd ?? process.cwd());
  const toolName = typeof event.tool_name === "string" ? event.tool_name : "";
  const input = event.tool_input !== null && typeof event.tool_input === "object" ? event.tool_input : {};
  const entries = stringEntries(input);
  const reasons = [];

  const paths = entries.filter(([k]) => isPathKey(k)).map(([, v]) => v);
  for (const p of paths) {
    if (isEnvFile(p)) reasons.push(`writes to ${path.basename(p)} are blocked (.env and .env.* hold secrets; only .env.example may be written)`);
  }

  for (const [key, value] of entries) {
    if (isPathKey(key) || REMOVED_TEXT_KEYS.has(key)) continue;
    for (const name of secretPatternsIn(value)) reasons.push(`the ${key} content contains what looks like ${name}`);
  }

  for (const p of paths) {
    if (path.basename(p.replace(/\\/g, "/")) !== ".gitignore") continue;
    const abs = path.resolve(root, p);
    const dir = path.relative(root, path.dirname(abs)).replace(/\\/g, "/");
    const after = resultingContent(toolName, input, abs, readFile);
    // For a tool whose result we cannot compute, check every string it carries.
    const texts = after !== undefined ? [after] : entries.filter(([k]) => !isPathKey(k)).map(([, v]) => v);
    for (const text of texts) {
      if (dir === "") {
        for (const line of rootGitignoreKiroLines(text)) reasons.push(`.gitignore line "${line}" would make git ignore .kiro, which must stay committed`);
      } else if (dir === ".kiro" || dir.startsWith(".kiro/")) {
        for (const line of activeLines(text)) reasons.push(`${dir}/.gitignore line "${line}" would make git ignore files in .kiro, which must stay committed`);
      }
    }
  }

  return { blocked: reasons.length > 0, reasons };
}

function main() {
  let raw = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => (raw += chunk));
  process.stdin.on("end", () => {
    let event;
    try {
      event = JSON.parse(raw);
    } catch {
      event = undefined; // reported as a block by checkEvent
    }
    const { blocked, reasons } = checkEvent(event);
    if (blocked) {
      process.stderr.write(`guard-secrets-and-kiro blocked this write:\n${reasons.map((r) => `- ${r}`).join("\n")}\n`);
      process.exit(BLOCK_EXIT_CODE);
    }
    process.exit(0);
  });
}

if (process.argv[1] !== undefined && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) main();

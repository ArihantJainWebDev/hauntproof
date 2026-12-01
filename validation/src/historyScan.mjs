// src/historyScan.mjs
// Shared_Helper: pure scan of `git log -p` text and of working-tree file texts for
// Token_Like_Strings (Requirement 17.12, 17.13). Scope: `validation/results/` only.
// Pure: no I/O, no process, no clock, no randomness. The caller (scripts/scan-history.mjs)
// runs git, reads files and supplies the scan date. Results name commits and files only;
// no function here returns or logs the matched text.
import { TOKEN_RE } from "./secrets.mjs";

/**
 * Scope of the secret scan: `validation/results/` only (its current files and their git
 * history). Test sources, `.kiro/` and `tasks.meta.json` hold a deliberate fake token and
 * are out of scope. The pathspec is relative to the repository root; the commands run there.
 */
export const RESULTS_PATHSPEC = "validation/results";
/** Path prefix a file must start with to be in scope (defence in depth after the pathspec). */
export const RESULTS_PREFIX = `${RESULTS_PATHSPEC}/`;

/** The two git commands of the secret scan, exactly as run by scripts/scan-history.mjs. */
export const WORKING_TREE_COMMAND = Object.freeze(["git", "ls-files", "--", RESULTS_PATHSPEC]);
export const HISTORY_COMMAND = Object.freeze(["git", "log", "-p", "--all", "--", RESULTS_PATHSPEC]);
/** The secret-scan command recorded in secret-scan.json and the Report. */
export const SECRET_SCAN_COMMAND = "node scripts/scan-history.mjs";

/**
 * Number of TOKEN_RE matches in one line.
 * @param {string} line
 * @returns {number}
 */
function countMatches(line) {
  const re = new RegExp(TOKEN_RE.source, "g");
  let n = 0;
  for (let m = re.exec(line); m !== null; m = re.exec(line)) {
    n++;
    if (m[0].length === 0) re.lastIndex++;
  }
  return n;
}

const COMMIT_RE = /^commit ([0-9a-f]{7,64})\b/;
const DIFF_RE = /^diff --git a\/(.+) b\/(.+)$/;

/**
 * Scan `git log -p` text (unscoped; the history pass uses `scanResultsHistory`). Every line counts (added, removed and context
 * lines, commit messages and headers), so a token deleted in a later commit is still found.
 * A location is `<commit>:<file>` for a match inside a file diff and `<commit>` for a match
 * in the commit header or message; locations are unique, in first-seen order.
 * @param {string} text
 * @returns {{ matchCount: number, locations: string[] }}
 */
export function scanGitText(text) {
  const src = typeof text === "string" ? text : String(text);
  let commit = "";
  /** @type {string | null} */
  let file = null;
  let inDiffHeader = false;
  let matchCount = 0;
  /** @type {string[]} */
  const locations = [];
  const seen = new Set();
  for (const line of src.split(/\r?\n/)) {
    const c = COMMIT_RE.exec(line);
    if (c !== null) {
      commit = c[1] ?? "";
      file = null;
      inDiffHeader = false;
      continue;
    }
    const d = DIFF_RE.exec(line);
    if (d !== null) {
      file = d[2] ?? null;
      inDiffHeader = true;
    } else if (inDiffHeader) {
      if (line.startsWith("@@")) inDiffHeader = false;
      else if (line.startsWith("+++ b/")) file = line.slice(6);
      else if (line.startsWith("--- a/") && file === null) file = line.slice(6);
    }
    const n = countMatches(line);
    if (n === 0) continue;
    matchCount += n;
    const where = file === null ? commit || "(unknown commit)" : `${commit || "(unknown commit)"}:${file}`;
    if (!seen.has(where)) {
      seen.add(where);
      locations.push(where);
    }
  }
  return { matchCount, locations };
}

/**
 * Keep only the parts of `git log -p` text that are in scope: commit headers and messages,
 * and the diff sections whose old or new path starts with `prefix`. Every other diff section
 * (from `diff --git` up to the next `diff --git` or `commit` line) is dropped. Pure.
 * @param {string} text
 * @param {string} [prefix]  defaults to RESULTS_PREFIX
 * @returns {string}
 */
export function filterGitTextToPrefix(text, prefix = RESULTS_PREFIX) {
  const src = typeof text === "string" ? text : String(text);
  /** @type {string[]} */
  const kept = [];
  let keep = true;
  for (const line of src.split(/\r?\n/)) {
    if (COMMIT_RE.test(line)) {
      keep = true;
    } else {
      const d = DIFF_RE.exec(line);
      if (d !== null) keep = (d[1] ?? "").startsWith(prefix) || (d[2] ?? "").startsWith(prefix);
    }
    if (keep) kept.push(line);
  }
  return kept.join("\n");
}

/**
 * The history pass of the secret scan: `scanGitText` over the in-scope parts only.
 * @param {string} text  output of HISTORY_COMMAND
 * @returns {{ matchCount: number, locations: string[] }}
 */
export function scanResultsHistory(text) {
  return scanGitText(filterGitTextToPrefix(text, RESULTS_PREFIX));
}

/**
 * Keep only the file names listed by WORKING_TREE_COMMAND that are under `prefix`.
 * @param {readonly string[]} files
 * @param {string} [prefix]  defaults to RESULTS_PREFIX
 * @returns {string[]}
 */
export function filterFilesToPrefix(files, prefix = RESULTS_PREFIX) {
  return files.filter((f) => f.replace(/\\/g, "/").startsWith(prefix));
}

/**
 * Scan working-tree file texts (the files listed by `git ls-files`). Locations are the
 * file names holding a match, in input order.
 * @param {Array<{ file: string, text: string }>} entries
 * @returns {{ matchCount: number, locations: string[] }}
 */
export function scanWorkingTree(entries) {
  let matchCount = 0;
  /** @type {string[]} */
  const locations = [];
  for (const { file, text } of entries) {
    let n = 0;
    for (const line of String(text).split(/\r?\n/)) n += countMatches(line);
    if (n === 0) continue;
    matchCount += n;
    if (!locations.includes(file)) locations.push(file);
  }
  return { matchCount, locations };
}

/**
 * @typedef {{ matchCount: number, locations: string[] }} ScanPassResult
 * @typedef {{
 *   command: string,
 *   gitCommands: string[],
 *   scanDateIso: string,
 *   matchCount: number,
 *   locations: string[],
 *   workingTree: ScanPassResult & { unreadable: string[] },
 *   history: ScanPassResult,
 * }} SecretScanRecord
 */

/**
 * The secret-scan.json record. `scanDateIso` is supplied by the caller (no clock here).
 * Working-tree locations come first, then history locations.
 * @param {{ scanDateIso: string, workingTree: ScanPassResult, unreadable?: string[], history: ScanPassResult }} input
 * @returns {SecretScanRecord}
 */
export function buildSecretScanRecord(input) {
  const { scanDateIso, workingTree, history } = input;
  return {
    command: SECRET_SCAN_COMMAND,
    gitCommands: [WORKING_TREE_COMMAND.join(" "), HISTORY_COMMAND.join(" ")],
    scanDateIso,
    matchCount: workingTree.matchCount + history.matchCount,
    locations: [...workingTree.locations, ...history.locations],
    workingTree: {
      matchCount: workingTree.matchCount,
      locations: [...workingTree.locations],
      unreadable: [...(input.unreadable ?? [])],
    },
    history: { matchCount: history.matchCount, locations: [...history.locations] },
  };
}

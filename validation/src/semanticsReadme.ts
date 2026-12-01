// Real-HA cells of `fixtures/semantics/README.md` (Sim_Side, pure).
// Requirements 16.1, 16.5, 16.6.
//
// `updateSemanticsReadme` takes the README text and the Verdicts (derived from
// Run_Records by `deriveVerdicts`) and returns the new text. Only the
// "Real-HA result" and "Real-HA verdict" cells of the golden-trace rows are
// rewritten, and only for a Scenario whose Verdict is not `not_run`: the result
// cell becomes a link to the Report and the verdict cell the Verdict. Every
// other byte (the File, Scenario and Label cells, the label "Hauntproof output,
// not an HA result", other rows, line endings) is kept. The golden trace files
// themselves are never read or written here. No file, network, clock or
// randomness access.
import type { ScenarioVerdict } from "./verdict";

/** Golden trace files whose rows carry real-HA cells; the Scenario id is the lower-cased stem. */
export const GOLDEN_TRACE_FILES = ["S2-single.trace.json", "S2-restart.trace.json", "S3.trace.json"] as const;

/** The label the golden-trace rows keep (Requirement 16.5). */
export const GOLDEN_TRACE_LABEL = "Hauntproof output, not an HA result";

/** Link from `fixtures/semantics/README.md` to `validation/REPORT.md`. */
export const REPORT_LINK = "[validation/REPORT.md](../../validation/REPORT.md)";

const TRACE_SUFFIX = ".trace.json";
const RESULT_HEADER = "Real-HA result";
const VERDICT_HEADER = "Real-HA verdict";

/** Scenario id of a golden trace file (`S2-single.trace.json` -> `s2-single`). */
export function scenarioIdOfTraceFile(file: string): string {
  return file.slice(0, file.length - TRACE_SUFFIX.length).toLowerCase();
}

/** Splits a Markdown table row `| a | b |` into its trimmed cells, or null for a non-row line. */
function splitRow(line: string): string[] | null {
  const t = line.trim();
  if (!t.startsWith("|") || !t.endsWith("|") || t.length < 2) return null;
  return t.slice(1, -1).split("|").map((c) => c.trim());
}

function joinRow(cells: readonly string[]): string {
  return `|${cells.map((c) => (c === "" ? " " : ` ${c} `)).join("|")}|`;
}

/**
 * Returns `readme` with the real-HA cells of the golden-trace rows set from
 * `verdicts`. Rows of Scenarios without a Verdict, or with Verdict `not_run`,
 * are left as they are; when no row changes the input is returned unchanged.
 */
export function updateSemanticsReadme(readme: string, verdicts: readonly ScenarioVerdict[]): string {
  const byId = new Map(verdicts.map((v) => [v.id, v] as const));
  const goldenFiles = new Set<string>(GOLDEN_TRACE_FILES.map((f) => `\`${f}\``));
  const lines = readme.split("\n");
  let resultCol = -1;
  let verdictCol = -1;
  let changed = false;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    const cr = raw.endsWith("\r") ? "\r" : "";
    const line = cr ? raw.slice(0, -1) : raw;
    const cells = splitRow(line);
    if (cells === null) {
      resultCol = -1;
      verdictCol = -1;
      continue;
    }
    if (cells.includes(RESULT_HEADER) && cells.includes(VERDICT_HEADER)) {
      resultCol = cells.indexOf(RESULT_HEADER);
      verdictCol = cells.indexOf(VERDICT_HEADER);
      continue;
    }
    if (resultCol < 0 || !goldenFiles.has(cells[0] ?? "")) continue;
    if (cells.length <= Math.max(resultCol, verdictCol)) continue;
    const file = cells[0]!.slice(1, -1);
    const v = byId.get(scenarioIdOfTraceFile(file));
    if (!v || v.verdict === "not_run") continue;
    const next = [...cells];
    next[resultCol] = REPORT_LINK;
    next[verdictCol] = v.verdict;
    const rewritten = joinRow(next);
    if (rewritten !== line) {
      lines[i] = rewritten + cr;
      changed = true;
    }
  }
  return changed ? lines.join("\n") : readme;
}

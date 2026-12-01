// src/claims.mjs (Shared; pure, no file, network or clock access)
// Claims check (Requirements 15.8, 16.3, 16.4, 16.8): every agreement number stated in the
// repository README and every landing-page trust-strip string is compared with the Summary
// of the committed Run_Records. The caller reads the files and passes their text in.

/**
 * Mirrors `SummaryEntry` in `src/verdict.ts` (not imported: `.mjs` files never import `.ts`).
 * @typedef {object} SummaryEntry
 * @property {string} id
 * @property {"agree" | "disagree" | "not_run"} verdict
 * @property {number} runs Completed Runs the Verdict was derived from.
 * @property {string} [disagreementClass]
 */

/**
 * Mirrors `Summary` in `src/verdict.ts`.
 * @typedef {object} Summary
 * @property {number} scenariosRun N: P0 Scenarios with a Complete_Run_Set.
 * @property {number} scenariosAgree M: those of N with Verdict `agree`.
 * @property {SummaryEntry[]} perScenario
 * @property {string[]} disagreeOrNotRun
 */

/**
 * @typedef {object} SourceText
 * @property {string} file Path shown in a mismatch (repository-relative, `/` separators).
 * @property {string} text
 */

/**
 * @typedef {"agree_count" | "run_count" | "no_complete_run_set" | "unverifiable"} ClaimMismatchKind
 */

/**
 * @typedef {object} ClaimMismatch
 * @property {string} file
 * @property {number} line 1-based line of the start of the statement.
 * @property {string} statement The statement as found, whitespace collapsed.
 * @property {ClaimMismatchKind} kind
 * @property {number} [stated] The number in the statement (agree_count, run_count).
 * @property {number} [expected] The Summary value it must equal (agree_count, run_count).
 * @property {string} message
 */

/**
 * @typedef {object} ClaimStatement
 * @property {string} file
 * @property {number} line
 * @property {string} statement
 * @property {number | null} agree Stated M, or null when the statement holds no literal M.
 * @property {number | null} run Stated N, or null when the statement holds no literal N.
 */

/** Runs needed for a Complete_Run_Set (Requirement 13.1; same value as `RUNS_PER_SCENARIO` in verdict.ts). */
export const RUNS_FOR_COMPLETE_SET = 3;

const PHRASE = String.raw`Agrees\s+with\s+real\s+Home\s+Assistant`;

// "Agrees with real Home Assistant on M/N [tested scenarios]" and "... on M of N ...".
const RATIO_RE = new RegExp(String.raw`${PHRASE}\s+on\s+(\d+)\s*(?:\/|\s+of\s+)\s*(\d+)`, "gi");
// "Agrees with real Home Assistant on the M scenarios we tested" (Report phrasing, Requirement 16.2).
const COUNT_RE = new RegExp(String.raw`${PHRASE}\s+on\s+(?:the\s+|all\s+)?(\d+)\s+(?:tested\s+)?scenarios?`, "gi");
// Any statement of the phrase, numbered or not.
const ANY_RE = new RegExp(PHRASE, "gi");

/** @param {string} s */
const collapse = (s) => s.replace(/\s+/g, " ").trim();

/** @param {string} text @param {number} index */
function lineAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (text[i] === "\n") line++;
  return line;
}

/**
 * Finds every agreement statement in one text. A statement that starts at the same
 * offset as a numbered form is reported once, with its numbers.
 * @param {SourceText} source
 * @returns {ClaimStatement[]}
 */
export function findClaimStatements(source) {
  const { file, text } = source;
  /** @type {Map<number, ClaimStatement>} */
  const byIndex = new Map();
  for (const m of text.matchAll(RATIO_RE)) {
    byIndex.set(m.index, {
      file,
      line: lineAt(text, m.index),
      statement: collapse(m[0]),
      agree: Number(m[1]),
      run: Number(m[2]),
    });
  }
  for (const m of text.matchAll(COUNT_RE)) {
    if (byIndex.has(m.index)) continue;
    byIndex.set(m.index, {
      file,
      line: lineAt(text, m.index),
      statement: collapse(m[0]),
      agree: Number(m[1]),
      run: null,
    });
  }
  for (const m of text.matchAll(ANY_RE)) {
    if (byIndex.has(m.index)) continue;
    const tail = text.slice(m.index, m.index + m[0].length + 40).split("\n")[0];
    byIndex.set(m.index, {
      file,
      line: lineAt(text, m.index),
      statement: collapse(tail),
      agree: null,
      run: null,
    });
  }
  return [...byIndex.entries()].sort((a, b) => a[0] - b[0]).map(([, s]) => s);
}

/** @param {unknown} n */
const isCount = (n) => typeof n === "number" && Number.isInteger(n) && n >= 0;

/**
 * True when the Summary is well formed and at least one Scenario has 3 completed Runs
 * (a Complete_Run_Set). An absent or malformed Summary gives false.
 * @param {Summary | null | undefined} summary
 */
export function hasCompleteRunSet(summary) {
  if (!isValidSummary(summary)) return false;
  return summary.scenariosRun > 0 || summary.perScenario.some((e) => e.runs >= RUNS_FOR_COMPLETE_SET);
}

/**
 * @param {unknown} summary
 * @returns {summary is Summary}
 */
export function isValidSummary(summary) {
  if (summary === null || typeof summary !== "object") return false;
  const s = /** @type {Record<string, unknown>} */ (summary);
  return (
    isCount(s.scenariosRun) &&
    isCount(s.scenariosAgree) &&
    Array.isArray(s.perScenario) &&
    s.perScenario.every((e) => e !== null && typeof e === "object" && isCount(e.runs))
  );
}

/**
 * Compares every agreement statement with the Summary.
 * - First number (M) must equal `summary.scenariosAgree`; second number (N) must equal
 *   `summary.scenariosRun`, which counts Complete_Run_Sets only (Requirements 15.8, 16.8).
 * - Any statement while no Scenario has 3 completed Runs (or with no Summary) is reported (16.4).
 * - A statement whose numbers are not literal text cannot be checked and is reported.
 * @param {{ readme?: SourceText | null, trustStripSources?: SourceText[], summary?: Summary | null }} input
 * @returns {{ ok: boolean, statements: ClaimStatement[], mismatches: ClaimMismatch[] }}
 */
export function checkClaims({ readme, trustStripSources = [], summary }) {
  const sources = [...(readme ? [readme] : []), ...trustStripSources];
  const statements = sources.flatMap((s) => findClaimStatements(s));
  const complete = hasCompleteRunSet(summary);
  /** @type {ClaimMismatch[]} */
  const mismatches = [];
  for (const st of statements) {
    const at = { file: st.file, line: st.line, statement: st.statement };
    if (!complete) {
      mismatches.push({
        ...at,
        kind: "no_complete_run_set",
        message: "agreement statement present while no Scenario has 3 completed Runs in summary.json",
      });
      continue;
    }
    const s = /** @type {Summary} */ (summary);
    if (st.agree === null && st.run === null) {
      mismatches.push({
        ...at,
        kind: "unverifiable",
        message: "agreement statement holds no literal number to compare with summary.json",
      });
      continue;
    }
    if (st.agree !== null && st.agree !== s.scenariosAgree) {
      mismatches.push({
        ...at,
        kind: "agree_count",
        stated: st.agree,
        expected: s.scenariosAgree,
        message: `states ${st.agree} agreeing Scenarios; summary.json scenariosAgree is ${s.scenariosAgree}`,
      });
    }
    if (st.run !== null && st.run !== s.scenariosRun) {
      mismatches.push({
        ...at,
        kind: "run_count",
        stated: st.run,
        expected: s.scenariosRun,
        message: `states ${st.run} tested Scenarios; summary.json scenariosRun (Complete_Run_Sets) is ${s.scenariosRun}`,
      });
    }
  }
  return { ok: mismatches.length === 0, statements, mismatches };
}

// Unit tests for the claims check (src/claims.mjs) and the semantics README update
// (src/semanticsReadme.ts), task 7.9.
// Requirements: 15.8, 16.3, 16.4, 16.5, 16.6, 16.8.
//
// The repository README, apps/web/src and fixtures/semantics/README.md are read only;
// every rewrite happens on an in-memory copy.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { checkClaims, findClaimStatements, hasCompleteRunSet, isValidSummary } from "../src/claims.mjs";
import type { ClaimsSummary, SourceText } from "../src/claims.mjs";
import {
  GOLDEN_TRACE_FILES,
  GOLDEN_TRACE_LABEL,
  REPORT_LINK,
  scenarioIdOfTraceFile,
  updateSemanticsReadme,
} from "../src/semanticsReadme";
import type { ScenarioVerdict, Verdict } from "../src/verdict";

const VALIDATION_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = resolve(VALIDATION_DIR, "..");
const repoRel = (p: string): string => relative(REPO_ROOT, p).split("\\").join("/");

/** The Summary of the task 7.6 N/M example: Complete_Run_Sets for S1 and S2-single only. */
const NM_SUMMARY: ClaimsSummary = {
  scenariosRun: 2,
  scenariosAgree: 2,
  perScenario: [
    { id: "s1", verdict: "agree", runs: 3 },
    { id: "s2-single", verdict: "agree", runs: 3 },
    { id: "s2-restart", verdict: "not_run", runs: 0 },
    { id: "s3", verdict: "not_run", runs: 2 },
  ],
  disagreeOrNotRun: ["s2-restart", "s3"],
};

/** No Scenario has 3 completed Runs. */
const EMPTY_SUMMARY: ClaimsSummary = {
  scenariosRun: 0,
  scenariosAgree: 0,
  perScenario: [
    { id: "s1", verdict: "not_run", runs: 2 },
    { id: "s2-single", verdict: "not_run", runs: 0 },
    { id: "s2-restart", verdict: "not_run", runs: 0 },
    { id: "s3", verdict: "not_run", runs: 1 },
  ],
  disagreeOrNotRun: ["s1", "s2-single", "s2-restart", "s3"],
};

const readme = (text: string): SourceText => ({ file: "README.md", text });
const strip = (text: string): SourceText => ({ file: "apps/web/src/features/landing/Landing.tsx", text });

describe("claims check: README numbers", () => {
  it("reports a README number that differs from the Summary", () => {
    const r = checkClaims({
      readme: readme("# Hauntproof\n\nAgrees with real Home Assistant on 3/4 tested scenarios.\n"),
      summary: NM_SUMMARY,
    });
    expect(r.ok).toBe(false);
    expect(r.mismatches.map((m) => [m.kind, m.stated, m.expected, m.line])).toEqual([
      ["agree_count", 3, 2, 3],
      ["run_count", 4, 2, 3],
    ]);
  });

  it("passes when the README numbers match the Summary, in the M/N, M of N and Report phrasings", () => {
    const text = [
      "Agrees with real Home Assistant on 2/2 tested scenarios.",
      "Agrees with real Home Assistant on 2 of 2 tested scenarios.",
      "Agrees with real Home Assistant on the 2 scenarios we tested (results in repo).",
    ].join("\n");
    const r = checkClaims({ readme: readme(text), summary: NM_SUMMARY });
    expect(r.mismatches).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.statements.map((s) => [s.line, s.agree, s.run])).toEqual([
      [1, 2, 2],
      [2, 2, 2],
      [3, 2, null],
    ]);
  });

  it("reports a statement while no Scenario has 3 completed Runs, and with no Summary", () => {
    const text = "Agrees with real Home Assistant on 0/0 tested scenarios.\n";
    expect(hasCompleteRunSet(EMPTY_SUMMARY)).toBe(false);
    for (const summary of [EMPTY_SUMMARY, null, undefined]) {
      const r = checkClaims({ readme: readme(text), summary });
      expect(r.ok).toBe(false);
      expect(r.mismatches.map((m) => m.kind)).toEqual(["no_complete_run_set"]);
    }
  });

  it("reports a statement with no literal number as unverifiable", () => {
    const r = checkClaims({ readme: readme("Agrees with real Home Assistant on every scenario.\n"), summary: NM_SUMMARY });
    expect(r.mismatches.map((m) => m.kind)).toEqual(["unverifiable"]);
  });

  it("passes with no statement at all, whatever the Summary", () => {
    for (const summary of [NM_SUMMARY, EMPTY_SUMMARY, null]) {
      expect(checkClaims({ readme: readme("# Hauntproof\n"), summary })).toEqual({ ok: true, statements: [], mismatches: [] });
    }
  });

  it("treats a malformed Summary as invalid", () => {
    expect(isValidSummary(NM_SUMMARY)).toBe(true);
    expect(isValidSummary({ ...NM_SUMMARY, scenariosRun: -1 })).toBe(false);
    expect(isValidSummary({ scenariosRun: 2, scenariosAgree: 2 })).toBe(false);
    expect(isValidSummary(null)).toBe(false);
  });
});

describe("claims check: trust strip against the task 7.6 N/M Summary", () => {
  const line = (m: number, n: number) => `<li>Agrees with real Home Assistant on ${m}/${n} tested scenarios</li>`;

  it('"2/2" passes', () => {
    const r = checkClaims({ trustStripSources: [strip(line(2, 2))], summary: NM_SUMMARY });
    expect(r.ok).toBe(true);
    expect(r.statements).toHaveLength(1);
  });

  it('"2/3" and "2/4" are reported as run_count mismatches (N counts Complete_Run_Sets only)', () => {
    for (const n of [3, 4]) {
      const r = checkClaims({ trustStripSources: [strip(line(2, n))], summary: NM_SUMMARY });
      expect(r.ok).toBe(false);
      expect(r.mismatches).toHaveLength(1);
      expect(r.mismatches[0]).toMatchObject({ kind: "run_count", stated: n, expected: 2, file: strip("").file, line: 1 });
    }
  });

  it("finds a statement split over lines and reports its start line", () => {
    const [st] = findClaimStatements(strip("<p>\n  Agrees with real Home Assistant\n  on 2/3 tested scenarios\n</p>"));
    expect(st).toMatchObject({ line: 2, agree: 2, run: 3, statement: "Agrees with real Home Assistant on 2/3" });
  });
});

const TEXT_EXT = /\.(?:[cm]?[jt]sx?|html?|css|md|json|svg)$/i;

function readTextTree(dir: string): SourceText[] {
  if (!existsSync(dir)) return [];
  const out: SourceText[] = [];
  const visit = (d: string): void => {
    for (const name of readdirSync(d).sort()) {
      if (name === "node_modules") continue;
      const full = join(d, name);
      if (statSync(full).isDirectory()) visit(full);
      else if (TEXT_EXT.test(name)) out.push({ file: repoRel(full), text: readFileSync(full, "utf8") });
    }
  };
  visit(dir);
  return out;
}

describe("claims check: the real repository", () => {
  it("the repository README, apps/web/src and validation/summary.json give no mismatch", () => {
    const readmeName = readdirSync(REPO_ROOT).find((n) => n.toLowerCase() === "readme.md");
    const repoReadme = readmeName
      ? { file: readmeName, text: readFileSync(join(REPO_ROOT, readmeName), "utf8") }
      : null;
    const summaryPath = join(VALIDATION_DIR, "summary.json");
    const summary = existsSync(summaryPath) ? (JSON.parse(readFileSync(summaryPath, "utf8")) as ClaimsSummary) : null;
    const trustStripSources = readTextTree(join(REPO_ROOT, "apps", "web", "src"));
    expect(trustStripSources.length).toBeGreaterThan(0);
    const r = checkClaims({ readme: repoReadme, trustStripSources, summary });
    expect(r.mismatches).toEqual([]);
    expect(r.ok).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// fixtures/semantics/README.md
// ---------------------------------------------------------------------------

// The update assertions run on a frozen copy of the README as it was before any
// real-HA update (`git show 51f0710:fixtures/semantics/README.md`, LF endings),
// so they do not depend on which cells the Agreement_Test has filled in the live
// file. Each assertion runs on the LF copy and on a CRLF copy of it.
const SEMANTICS_README_BASE = readFileSync(join(VALIDATION_DIR, "test", "fixtures", "semantics-README.base.md"), "utf8");
const BASES: ReadonlyArray<readonly [string, string]> = [
  ["LF", SEMANTICS_README_BASE],
  ["CRLF", SEMANTICS_README_BASE.replace(/\n/g, "\r\n")],
];
const LIVE_SEMANTICS_README_PATH = join(REPO_ROOT, "fixtures", "semantics", "README.md");

function verdict(id: string, v: Verdict): ScenarioVerdict {
  const runs = v === "not_run" ? 0 : 3;
  return {
    id,
    verdict: v,
    runs: [],
    completedRuns: runs,
    completeRunSet: runs >= 3,
    disagreeingRuns: v === "disagree" ? [2] : [],
    notCompleted: [],
  };
}

const cellsOf = (line: string): string[] => line.trim().slice(1, -1).split("|").map((c) => c.trim());
const goldenRowIndex = (lines: string[], file: string): number =>
  lines.findIndex((l) => l.startsWith(`| \`${file}\``));

const labelCount = (t: string): number => t.split(GOLDEN_TRACE_LABEL).length - 1;

describe.each(BASES)("semantics README update (on the frozen pre-update copy, %s)", (_eol, SEMANTICS_README) => {
  const verdicts = [
    verdict("s1", "agree"),
    verdict("s2-single", "agree"),
    verdict("s2-restart", "disagree"),
    verdict("s3", "agree"),
  ];
  const updated = updateSemanticsReadme(SEMANTICS_README, verdicts);
  const before = SEMANTICS_README.split("\n");
  const after = updated.split("\n");

  it("the frozen copy has empty real-HA cells in every golden-trace row", () => {
    for (const file of GOLDEN_TRACE_FILES) {
      const i = goldenRowIndex(before, file);
      expect(i, file).toBeGreaterThanOrEqual(0);
      expect(cellsOf(before[i]!.replace(/\r$/, "")).slice(3)).toEqual(["", ""]);
    }
  });

  it("changes only the golden-trace rows, keeping every other line and the line endings", () => {
    expect(after).toHaveLength(before.length);
    const rows = new Set(GOLDEN_TRACE_FILES.map((f) => goldenRowIndex(before, f)));
    expect(rows.has(-1)).toBe(false);
    for (let i = 0; i < before.length; i++) {
      if (rows.has(i)) {
        expect(after[i], `row ${i}`).not.toBe(before[i]);
        expect(after[i]!.endsWith("\r")).toBe(before[i]!.endsWith("\r"));
      } else {
        expect(after[i], `line ${i}`).toBe(before[i]);
      }
    }
  });

  it("changes only the Real-HA result and Real-HA verdict cells, and the label stays", () => {
    const expected: Record<string, Verdict> = { "s2-single": "agree", "s2-restart": "disagree", s3: "agree" };
    for (const file of GOLDEN_TRACE_FILES) {
      const i = goldenRowIndex(before, file);
      const b = cellsOf(before[i]!.replace(/\r$/, ""));
      const a = cellsOf(after[i]!.replace(/\r$/, ""));
      expect(a.slice(0, 3)).toEqual(b.slice(0, 3));
      expect(a[2]).toBe(GOLDEN_TRACE_LABEL);
      expect(a[3]).toBe(REPORT_LINK);
      expect(a[4]).toBe(expected[scenarioIdOfTraceFile(file)]);
    }
    expect(labelCount(updated)).toBe(labelCount(SEMANTICS_README));
    expect(labelCount(updated)).toBe(GOLDEN_TRACE_FILES.length);
  });

  it("leaves a not_run Scenario's row unchanged and returns the text unchanged when all are not_run", () => {
    const partial = updateSemanticsReadme(SEMANTICS_README, [
      verdict("s2-single", "agree"),
      verdict("s2-restart", "not_run"),
      verdict("s3", "not_run"),
    ]).split("\n");
    for (const file of ["S2-restart.trace.json", "S3.trace.json"]) {
      const i = goldenRowIndex(before, file);
      expect(partial[i]).toBe(before[i]);
    }
    expect(partial[goldenRowIndex(before, "S2-single.trace.json")]).not.toBe(before[goldenRowIndex(before, "S2-single.trace.json")]);
    const none = ["s1", "s2-single", "s2-restart", "s3"].map((id) => verdict(id, "not_run"));
    expect(updateSemanticsReadme(SEMANTICS_README, none)).toBe(SEMANTICS_README);
    expect(updateSemanticsReadme(SEMANTICS_README, [])).toBe(SEMANTICS_README);
  });

  it("is idempotent", () => {
    expect(updateSemanticsReadme(updated, verdicts)).toBe(updated);
  });
});

describe("semantics README: the live fixtures/semantics/README.md", () => {
  // Valid both before and after the Agreement_Test has filled real-HA cells.
  it("is a fixed point for the current Verdicts and differs from the base only in real-HA cells", () => {
    const live = readFileSync(LIVE_SEMANTICS_README_PATH, "utf8");
    const summaryPath = join(VALIDATION_DIR, "summary.json");
    const summary = existsSync(summaryPath) ? (JSON.parse(readFileSync(summaryPath, "utf8")) as ClaimsSummary) : null;
    const current = (summary?.perScenario ?? []).map((e) => verdict(e.id, e.verdict as Verdict));

    const once = updateSemanticsReadme(live, current);
    expect(updateSemanticsReadme(once, current)).toBe(once);

    // Compare line by line, ignoring line endings (the working copy may be CRLF).
    const baseLines = SEMANTICS_README_BASE.split("\n");
    const liveLines = live.split("\n").map((l) => l.replace(/\r$/, ""));
    expect(liveLines).toHaveLength(baseLines.length);
    const rows = new Set(GOLDEN_TRACE_FILES.map((f) => goldenRowIndex(baseLines, f)));
    for (let i = 0; i < baseLines.length; i++) {
      if (!rows.has(i)) {
        expect(liveLines[i], `line ${i}`).toBe(baseLines[i]);
        continue;
      }
      const b = cellsOf(baseLines[i]!);
      const l = cellsOf(liveLines[i]!);
      expect(l.slice(0, 3), `row ${i}`).toEqual(b.slice(0, 3));
      expect([["", ""], [REPORT_LINK, "agree"], [REPORT_LINK, "disagree"]]).toContainEqual(l.slice(3));
    }
    expect(labelCount(live)).toBe(GOLDEN_TRACE_FILES.length);
  });
});

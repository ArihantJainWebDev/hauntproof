/**
 * Hollow House acceptance helper (task 9.1). Requirements 15.4, 15.5, 15.6, F-02.
 *
 * The canonical way for the fix acceptance tests (tasks 9.2 to 9.4, 10, 12.6) to:
 * - load the Hollow House YAML, house spec and layout from `fixtures/samples/hollow-house/`;
 * - run `explore` once per test file with seed 42, the default budget and no clock (15.6);
 * - select each Original_Finding from a `fixtures/samples/expected.json` entry by
 *   `ghostClass`, `monitorSentence` and `involvedAutomationIds` (15.4);
 * - build the FixInput, propose one template and re-verify it;
 * - log the seed and counterexample path of every Fix_Report (15.5).
 *
 * `involvedAutomationIds` is compared as a set (sorted, duplicates kept): `expected.json`
 * was written by hand before the explorer existed, and the explorer orders the ids by the
 * causal chain, so the listed order carries no meaning there. `orderMatches` reports
 * whether the order also agrees, for information.
 *
 * No match or more than one match is returned as an error value listing the candidates;
 * the helper never picks one silently. `requireFindingFor` turns that value into a test
 * failure with the same text.
 *
 * Hauntproof output, not an HA result.
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_ASSUMPTIONS,
  DEFAULT_BUDGET,
  collectKnownEntities,
  explore,
  parseAutomations,
  parseHouseSpec,
  proposeFixes,
  reverifyFix,
} from "../../src";
import type {
  Budget,
  Finding,
  FixInput,
  FixProposal,
  FixReport,
  GhostClass,
  IR,
  Layout,
  Monitor,
  ProposalEntry,
  ReverifyOutcome,
  TemplateName,
} from "../../src";

const SAMPLES = fileURLToPath(new URL("../../../../fixtures/samples/", import.meta.url));

/** Reads a sample file with CRLF normalised to LF (D-FIX-1). */
function readSample(relative: string): string {
  return fs.readFileSync(`${SAMPLES}${relative}`, "utf8").replace(/\r\n/g, "\n");
}

// ---------------------------------------------------------------------------
// expected.json
// ---------------------------------------------------------------------------

export interface ExpectedFixOutcome {
  template: string;
  expectedReverification: string;
  status: string;
}

export interface ExpectedGhost {
  id: string;
  ghostClass: GhostClass;
  monitorSentence: string;
  involvedAutomationIds: string[];
  expectedFixOutcomes?: ExpectedFixOutcome[];
}

/** The `expected.json` ids of the two P0 ghosts. */
export const LUX_LOOP_EXPECTED_ID = "hollow-lux-loop";
export const HALLWAY_PHANTOM_EXPECTED_ID = "hollow-hallway-premature-off";

/** Every `houses["hollow-house"].expectedGhosts` entry of `fixtures/samples/expected.json`. */
export function expectedHollowGhosts(): ExpectedGhost[] {
  const json = JSON.parse(readSample("expected.json")) as {
    houses: Record<string, { expectedGhosts: ExpectedGhost[] }>;
  };
  const house = json.houses["hollow-house"];
  if (house === undefined) throw new Error("expected.json has no hollow-house entry");
  return house.expectedGhosts;
}

/** The `expected.json` entry with this id. Fails the test when there is none. */
export function expectedGhost(id: string): ExpectedGhost {
  const entry = expectedHollowGhosts().find((g) => g.id === id);
  if (entry === undefined) {
    throw new Error(`expected.json has no hollow-house ghost "${id}"; ids: ${expectedHollowGhosts().map((g) => g.id).join(", ")}`);
  }
  return entry;
}

// ---------------------------------------------------------------------------
// Loading and exploring
// ---------------------------------------------------------------------------

export interface HollowHouse {
  yaml: string;
  ir: IR;
  layout: Layout;
  monitors: Monitor[];
}

/** The Hollow House sample. Fails the test on any error diagnostic in the IR or spec. */
export function loadHollowHouse(): HollowHouse {
  const yaml = readSample("hollow-house/automations.yaml");
  const layout = JSON.parse(readSample("hollow-house/layout.json")) as Layout;
  const ir = parseAutomations(yaml);
  const spec = parseHouseSpec(readSample("hollow-house/house.ears"), collectKnownEntities(ir, layout));
  const errors = [...ir.diagnostics, ...spec.diagnostics].filter((d) => d.severity === "error");
  if (errors.length > 0) {
    throw new Error(`Hollow House has error diagnostics: ${errors.map((d) => d.message).join("; ")}`);
  }
  return { yaml, ir, layout, monitors: spec.monitors };
}

/** Seed 42 and the default budget (300 runs, ≤20 commands, 8 s timeout unused without a clock). */
export const HOLLOW_BUDGET: Readonly<Budget> = Object.freeze({ ...DEFAULT_BUDGET, seed: 42 });

export interface HollowExploration {
  house: HollowHouse;
  budget: Budget;
  findings: Finding[];
}

let memo: HollowExploration | undefined;

/**
 * `explore` on the Hollow House with seed 42, the default budget and no clock (15.6).
 * Memoised per module instance, so once per test file (Vitest isolates files).
 */
export function exploreHollowHouse(): HollowExploration {
  if (memo !== undefined) return memo;
  const house = loadHollowHouse();
  const budget: Budget = { ...HOLLOW_BUDGET };
  const out = explore({ ir: house.ir, monitors: house.monitors, layout: house.layout, options: { budget } });
  if (!out.ok) throw new Error(`explore failed on the Hollow House: ${JSON.stringify(out.error)}`);
  memo = { house, budget, findings: out.result.findings };
  return memo;
}

// ---------------------------------------------------------------------------
// Finding selection (15.4, F-02)
// ---------------------------------------------------------------------------

export type FindingMatch =
  | { ok: true; finding: Finding; orderMatches: boolean }
  | { ok: false; reason: "no_match" | "several_matches"; message: string; candidates: Finding[] };

function sortedIds(ids: readonly string[]): string {
  return JSON.stringify([...ids].sort());
}

function describeCandidate(f: Finding): string {
  return `${f.id} [${f.ghostClass}] "${f.violation.sentence}" involved ${JSON.stringify(f.involvedAutomationIds)}`;
}

/** True when the finding matches the entry on ghost class, sentence and involved ids as a set. */
export function matchesExpected(f: Finding, entry: ExpectedGhost): boolean {
  return (
    f.ghostClass === entry.ghostClass &&
    f.violation.sentence === entry.monitorSentence &&
    sortedIds(f.involvedAutomationIds) === sortedIds(entry.involvedAutomationIds)
  );
}

/**
 * The one finding matching an `expected.json` entry (given as the entry or its id).
 * No match or several matches is an error value; `candidates` lists the findings that
 * were considered (all findings when nothing matched, the matches otherwise).
 */
export function findingFor(entryOrId: ExpectedGhost | string, findings?: readonly Finding[]): FindingMatch {
  const entry = typeof entryOrId === "string" ? expectedGhost(entryOrId) : entryOrId;
  const pool = findings ?? exploreHollowHouse().findings;
  const matches = pool.filter((f) => matchesExpected(f, entry));
  if (matches.length === 1) {
    const finding = matches[0]!;
    const orderMatches = JSON.stringify(finding.involvedAutomationIds) === JSON.stringify(entry.involvedAutomationIds);
    return { ok: true, finding, orderMatches };
  }
  const none = matches.length === 0;
  const candidates = none ? [...pool] : matches;
  return {
    ok: false,
    reason: none ? "no_match" : "several_matches",
    message:
      `${none ? "no finding" : `${matches.length} findings`} match expected.json "${entry.id}" ` +
      `(${entry.ghostClass}, "${entry.monitorSentence}", ${JSON.stringify(entry.involvedAutomationIds)}); ` +
      `candidates: ${candidates.length === 0 ? "none" : candidates.map(describeCandidate).join(" | ")}`,
    candidates,
  };
}

/** `findingFor`, failing the test with the candidate list when it does not match exactly one. */
export function requireFindingFor(entryOrId: ExpectedGhost | string, findings?: readonly Finding[]): Finding {
  const m = findingFor(entryOrId, findings);
  if (!m.ok) throw new Error(m.message);
  return m.finding;
}

// ---------------------------------------------------------------------------
// FixInput, proposal, re-verification
// ---------------------------------------------------------------------------

/** The FixInput for a Hollow House finding: seed 42, default budget, default assumptions, no clock. */
export function fixInputFor(finding: Finding, extra: Partial<FixInput> = {}): FixInput {
  const { house, budget, findings } = exploreHollowHouse();
  return {
    finding,
    findings,
    ir: house.ir,
    yaml: house.yaml,
    monitors: house.monitors,
    layout: house.layout,
    budget: { ...budget },
    assumptions: { ...DEFAULT_ASSUMPTIONS, ambientLux: { ...DEFAULT_ASSUMPTIONS.ambientLux } },
    ...extra,
  };
}

/** Every proposal entry for the finding. Fails the test on a proposal-step error. */
export function proposalsFor(finding: Finding, extra: Partial<FixInput> = {}): ProposalEntry[] {
  const result = proposeFixes(fixInputFor(finding, extra));
  if (!result.ok) throw new Error(`proposeFixes failed for ${finding.id}: ${JSON.stringify(result.error)}`);
  return result.entries;
}

/** The applicable proposal of one template. Fails the test with the reason when not applicable. */
export function proposalFor(finding: Finding, templateName: TemplateName, extra: Partial<FixInput> = {}): FixProposal {
  const entry = proposalsFor(finding, extra).find((e) => e.templateName === templateName);
  if (entry === undefined) throw new Error(`no ${templateName} entry for ${finding.id}`);
  if (!entry.applicable) throw new Error(`${templateName} is not applicable to ${finding.id}: ${entry.reason}`);
  return entry;
}

/** Proposes and re-verifies one template, logs the report (15.5), and returns it. */
export function reverify(finding: Finding, templateName: TemplateName, extra: Partial<FixInput> = {}): FixReport {
  const input = fixInputFor(finding, extra);
  const proposal = proposalFor(finding, templateName, extra);
  const result = reverifyFix(input, proposal);
  if (!result.ok) throw new Error(`reverifyFix ${templateName} failed for ${finding.id}: ${JSON.stringify(result.error)}`);
  logFixReport(`${finding.id} + ${templateName}`, result.report);
  return result.report;
}

// ---------------------------------------------------------------------------
// Logging (15.5)
// ---------------------------------------------------------------------------

function describeOutcome(o: ReverifyOutcome): string {
  switch (o.kind) {
    case "no_violation_in_bound":
      return o.kind;
    case "ghost_persists":
      return `${o.kind} (carried seed ${String(o.counterexample.seed)}, path ${o.counterexample.path})`;
    case "new_ghost_introduced":
      return `${o.kind} (${o.finding.id}, seed ${String(o.finding.counterexample.seed)}, path ${o.finding.counterexample.path})`;
  }
}

/** The lines `logFixReport` prints, built from the report only. */
export function fixReportLines(label: string, report: FixReport): string[] {
  const r = report.fixResult;
  return [
    `fix report ${label} (Hauntproof output, not an HA result)`,
    `  original counterexample: seed ${String(report.originalSeed)}, path ${report.originalPath}`,
    `  reverify seeds: ${JSON.stringify(report.reverifySeeds)}`,
    `  verdict: ${describeOutcome(r.outcome)}`,
    `  replayedOriginal: ${describeOutcome(r.replayedOriginal)}`,
    `  freshOutcome: ${describeOutcome(report.freshOutcome)}`,
    `  bound: sequences ${String(r.bound.sequences)}, maxCommands ${String(r.bound.maxCommands)}, timedOut ${String(r.bound.timedOut)}`,
    `  pre-existing ghosts: ${JSON.stringify(report.preExistingGhosts.map((f) => f.id))}; new ghosts: ${JSON.stringify(report.newGhosts.map((f) => f.id))}`,
  ];
}

/** Prints the seed and counterexample path, reverify seeds and verdict of a Fix_Report (15.5). */
export function logFixReport(label: string, report: FixReport): void {
  console.info(fixReportLines(label, report).join("\n"));
}

/** Prints the seed and counterexample path of a selected Original_Finding. */
export function logFinding(label: string, finding: Finding): void {
  console.info(
    `finding ${label}: ${finding.id}, seed ${String(finding.counterexample.seed)}, path ${finding.counterexample.path}, ` +
      `involved ${JSON.stringify(finding.involvedAutomationIds)} (Hauntproof output, not an HA result)`,
  );
}

// Unit tests for the finalisation gates of `writeReport` in src/reportWriter.ts (task 7.8).
// Requirements: 13.3, 14.4, 14.5, 14.6, 14.7, 17.8, 17.13.
//
// The Runs are synthetic in-memory LoadedRuns. Their comparisons come from the real Comparator,
// the Hauntproof side from the real Hauntproof_Runner, and the Verdicts from `deriveVerdicts`.
// The History_Scan record is built with the real `buildSecretScanRecord`.
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { compare, TOLERANCE_MS } from "../src/comparator";
import type { Comparison, EntitySequences } from "../src/comparator";
import { SECRET_SCAN_COMMAND, buildSecretScanRecord } from "../src/historyScan.mjs";
import type { SecretScanRecord } from "../src/historyScan.mjs";
import { comparedWindowMs, hpFlips, hpSequences } from "../src/normalise";
import {
  agreementSentence,
  classificationProblems,
  nondeterminismEvidence,
  runKey,
  writeReport,
} from "../src/reportWriter";
import type { HaTraceFile, RunDetail, WriteReportInput, WriteReportResult } from "../src/reportWriter";
import { runHauntproof } from "../src/runner";
import type { HauntproofTrace } from "../src/runner";
import { HA_RUN_SCHEMA } from "../src/runRecord.mjs";
import type { HaRunFile } from "../src/runRecord.mjs";
import { listLaterScope, listP0, loadScenario } from "../src/scenario.mjs";
import type { ScenarioDefinition } from "../src/scenario.mjs";
import { buildSimParams } from "../src/simParams";
import { deriveVerdicts, summarize } from "../src/verdict";
import type { Classification, LoadedRun } from "../src/verdict";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function loadOk(id: string): ScenarioDefinition {
  const r = loadScenario(id);
  if (!r.ok) throw new Error(`loadScenario(${id}) failed: ${r.error}`);
  return r.def;
}

function idsOrThrow(r: { ok: true; ids: string[] } | { ok: false; error: string }, what: string): string[] {
  if (!r.ok) throw new Error(`${what} failed: ${r.error}`);
  return r.ids;
}

const P0 = idsOrThrow(listP0(), "listP0");
const LATER = idsOrThrow(listLaterScope(), "listLaterScope");
const DEFS = P0.map(loadOk);
const DEF = Object.fromEntries(DEFS.map((d) => [d.json.id, d])) as Record<string, ScenarioDefinition>;

const REPORT_DIR = resolve("finalise-test-fixture");
const RESULTS_DIR = join(REPORT_DIR, "results");

const T0_ISO = "2025-01-01T00:00:00.000Z";
const T0_MS = Date.parse(T0_ISO);
/** The newest `finishedAtIso` of the fixture Runs. */
const NEWEST_FINISHED_ISO = "2025-01-01T12:00:00.000Z";
const SCAN_AFTER_ISO = "2025-01-02T08:30:00.000Z";
const SCAN_BEFORE_ISO = "2025-01-01T11:59:59.000Z";

function iso(offsetMs: number): string {
  return new Date(T0_MS + offsetMs).toISOString();
}

function hauntproof(def: ScenarioDefinition): HauntproofTrace {
  const params = buildSimParams(def);
  if (!params.ok) throw new Error(`buildSimParams(${def.json.id}) failed: ${JSON.stringify(params.error)}`);
  const r = runHauntproof(params.hp);
  if (!r.ok) throw new Error(`runHauntproof(${def.json.id}) failed: ${JSON.stringify(r.error)}`);
  return r.run;
}

function haRun(def: ScenarioDefinition, n: number, finishedAtIso: string): HaRunFile {
  return {
    schema: HA_RUN_SCHEMA,
    scenarioId: def.json.id,
    run: n,
    scenarioSha256: def.scenarioSha256,
    status: "completed",
    statusReason: null,
    t0HaIso: T0_ISO,
    finishedAtIso,
    windowEndMs: def.json.schedule.endMs,
  };
}

function loadedRun(def: ScenarioDefinition, n: number, file: HaRunFile, comparison: Comparison): LoadedRun {
  return {
    scenarioId: def.json.id,
    run: n,
    dir: join(RESULTS_DIR, def.json.id, `run-${n}`),
    status: "completed",
    reason: null,
    haRun: file,
    comparison,
  };
}

function compareFor(def: ScenarioDefinition, ha: EntitySequences, hp: EntitySequences, flips?: { ha: number[]; hp: number[] }): Comparison {
  return compare(ha, hp, {
    toleranceMs: TOLERANCE_MS,
    comparedWindowMs: comparedWindowMs(def.json.schedule.endMs),
    entities: def.json.helpers.map((h) => h.entityId),
    isS1: def.json.usesLux,
    ...(flips === undefined ? {} : { flips }),
  });
}

function lightOf(def: ScenarioDefinition): string {
  const h = def.json.helpers.find((x) => x.role === "light");
  if (h === undefined) throw new Error(`${def.json.id} has no light Helper`);
  return h.entityId;
}

/** One HA_Trace with a single `action/2` step at `atMs` after T0. */
function trace(atMs: number): HaTraceFile {
  return {
    automation: "s2_motion_light",
    file: "ha-traces/s2_motion_light/1.json",
    trace: {
      timestamp: { start: iso(0), finish: iso(atMs + 50) },
      trace: { "action/2": [{ path: "action/2", timestamp: iso(atMs) }] },
    },
  };
}

/** How the s2-single Runs are built. */
type S2Shape =
  /** Run-1 HA equals Hauntproof, run-2 HA light-off is late; HA_Traces at the two HA offsets. */
  | "varying"
  /** Both Runs have the same late HA light-off and the same HA_Traces. */
  | "identical"
  /** HA sides differ but both HA_Traces put the step at the same offset. */
  | "differ_no_timing"
  /** One disagreeing Run with no HA_Trace. */
  | "single";

const SHIFT_MS = 7000;

interface Fixture {
  runs: LoadedRun[];
  details: Record<string, RunDetail>;
}

/**
 * - s1: 3 completed Runs where the HA side equals the Hauntproof side (agree, Complete_Run_Set).
 * - s2-single: completed Runs of which at least one disagrees, shaped by `shape`.
 * - s2-restart, s3: no Run.
 */
function fixture(shape: S2Shape): Fixture {
  const runs: LoadedRun[] = [];
  const details: Record<string, RunDetail> = {};

  const s1 = DEF.s1!;
  const s1Hp = hauntproof(s1);
  const s1Seqs = hpSequences(s1Hp, s1, s1.json.schedule.endMs);
  const s1Flips = hpFlips(s1Hp, s1, s1.json.schedule.endMs);
  for (let n = 1; n <= 3; n++) {
    const finished = n === 3 ? NEWEST_FINISHED_ISO : `2025-01-01T0${n}:00:00.000Z`;
    runs.push(loadedRun(s1, n, haRun(s1, n, finished), compareFor(s1, s1Seqs, s1Seqs, { ha: s1Flips, hp: s1Flips })));
    details[runKey("s1", n)] = { sequences: { ha: s1Seqs, hp: s1Seqs } };
  }

  const s2 = DEF["s2-single"]!;
  const light = lightOf(s2);
  const hpSeqs = hpSequences(hauntproof(s2), s2, s2.json.schedule.endMs);
  const offIndex = (hpSeqs[light] ?? []).findIndex((e) => e.value === "off");
  if (offIndex < 0) throw new Error("s2-single Hauntproof output has no light off");
  const hpOffMs = hpSeqs[light]![offIndex]!.offsetMs;
  const shifted = (by: number): EntitySequences => ({
    ...hpSeqs,
    [light]: (hpSeqs[light] ?? []).map((e, i) => (i === offIndex ? { ...e, offsetMs: e.offsetMs + by } : e)),
  });
  const late = shifted(SHIFT_MS);

  const plan: Array<{ ha: EntitySequences; traceAt?: number }> =
    shape === "varying"
      ? [{ ha: hpSeqs, traceAt: hpOffMs }, { ha: late, traceAt: hpOffMs + SHIFT_MS }]
      : shape === "identical"
        ? [{ ha: late, traceAt: hpOffMs + SHIFT_MS }, { ha: late, traceAt: hpOffMs + SHIFT_MS }]
        : shape === "differ_no_timing"
          ? [{ ha: shifted(SHIFT_MS + 2000), traceAt: hpOffMs + SHIFT_MS }, { ha: late, traceAt: hpOffMs + SHIFT_MS }]
          : [{ ha: late }];
  plan.forEach((p, i) => {
    const n = i + 1;
    runs.push(loadedRun(s2, n, haRun(s2, n, `2025-01-01T0${4 + n}:00:00.000Z`), compareFor(s2, p.ha, hpSeqs)));
    const d: RunDetail = { sequences: { ha: p.ha, hp: hpSeqs } };
    if (p.traceAt !== undefined) d.haTraces = [trace(p.traceAt)];
    details[runKey("s2-single", n)] = d;
  });

  return { runs, details };
}

function cleanRecord(scanDateIso: string = SCAN_AFTER_ISO): SecretScanRecord {
  return buildSecretScanRecord({
    scanDateIso,
    workingTree: { matchCount: 0, locations: [] },
    history: { matchCount: 0, locations: [] },
  });
}

const VALID_ASSUMPTION: Classification = {
  class: "our_assumption",
  evidence: "Synthetic evidence line for the test.",
  assumptionId: "R-15",
};

function input(
  opts: {
    shape?: S2Shape;
    classification?: Classification | null;
    record?: SecretScanRecord | null;
    resultsScanMatches?: WriteReportInput["resultsScanMatches"];
  } = {},
): WriteReportInput {
  const fx = fixture(opts.shape ?? "single");
  const c = opts.classification === undefined ? VALID_ASSUMPTION : opts.classification;
  const classifications: Record<string, Classification | undefined> = c === null ? {} : { "s2-single": c };
  return {
    verdicts: deriveVerdicts(fx.runs, classifications, P0),
    defs: DEFS,
    laterScope: LATER,
    reportDir: REPORT_DIR,
    details: fx.details,
    resultsScanMatches: opts.resultsScanMatches ?? [],
    secretScanRecord: opts.record === undefined ? cleanRecord() : opts.record,
  };
}

const AGREEMENT_PREFIX = "Agrees with real Home Assistant";

/** A refused Report: `final: false`, a reason matching `reason`, "Not final" banner with it, no agreement sentence. */
function expectRefused(r: WriteReportResult, reason: RegExp): void {
  expect(r.final).toBe(false);
  expect(r.notFinalReasons.some((x) => reason.test(x)), `reasons: ${JSON.stringify(r.notFinalReasons)}`).toBe(true);
  expect(r.text).toContain("**Not final.**");
  for (const x of r.notFinalReasons) expect(r.text).toContain(`- ${x}`);
  expect(r.text).not.toContain(AGREEMENT_PREFIX);
  expect(r.text).not.toContain(agreementSentence(r.summary));
}

// ---------------------------------------------------------------------------
// The valid set
// ---------------------------------------------------------------------------

describe("writeReport with a valid set", () => {
  const inp = input();
  const r = writeReport(inp);

  it("derives the intended Verdicts and Summary", () => {
    const byId = Object.fromEntries(inp.verdicts.map((v) => [v.id, v.verdict]));
    expect(byId).toEqual({ s1: "agree", "s2-single": "disagree", "s2-restart": "not_run", s3: "not_run" });
    expect(r.summary).toEqual(summarize(inp.verdicts));
    expect(r.summary.scenariosRun).toBe(1);
    expect(r.summary.scenariosAgree).toBe(1);
  });

  it("is final with no reason and no 'Not final' banner", () => {
    expect(r.notFinalReasons).toEqual([]);
    expect(r.final).toBe(true);
    expect(r.text).not.toContain("Not final");
  });

  it("contains the agreement sentence", () => {
    expect(r.text).toContain(agreementSentence(r.summary));
  });

  it("records the secret-scan command, scan date and result", () => {
    const rec = inp.secretScanRecord!;
    expect(rec.command).toBe(SECRET_SCAN_COMMAND);
    expect(r.text).toContain("## Secret scan");
    expect(r.text).toContain(`- Command: \`${SECRET_SCAN_COMMAND}\``);
    for (const g of rec.gitCommands) expect(r.text).toContain(`- Git command: \`${g}\``);
    expect(r.text).toContain(`- Scan date: ${SCAN_AFTER_ISO}`);
    expect(r.text).toContain("- Result: no Token_Like_String found");
  });

  it("accepts a History_Scan dated exactly at the newest Run_Record", () => {
    expect(writeReport(input({ record: cleanRecord(NEWEST_FINISHED_ISO) })).final).toBe(true);
  });

  it("accepts each valid Disagreement_Class with its evidence", () => {
    const bug: Classification = { class: "our_bug", evidence: "e", bugfixSpec: "bugfix-s2-single-timer" };
    const bugPath: Classification = { class: "our_bug", evidence: "e", bugfixSpec: ".kiro/specs/bugfix-s2-single-timer/" };
    const nd: Classification = { class: "ha_nondeterminism", evidence: "e" };
    for (const id of ["A-ORD", "A-ORD-2", "A-ORD-3", "R-15", "E-01"]) {
      expect(writeReport(input({ classification: { ...VALID_ASSUMPTION, assumptionId: id } })).final, id).toBe(true);
    }
    expect(writeReport(input({ classification: bug })).final).toBe(true);
    expect(writeReport(input({ classification: bugPath })).final).toBe(true);
    const ndInput = input({ shape: "varying", classification: nd });
    expect(nondeterminismEvidence(ndInput.verdicts.find((v) => v.id === "s2-single")!, ndInput.details)).toEqual({
      haSidesDiffer: true,
      timingVariation: true,
    });
    expect(writeReport(ndInput).final).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Refusals
// ---------------------------------------------------------------------------

describe("writeReport refuses to finalise", () => {
  it("when the Results_Scan has a match (17.8)", () => {
    const file = join(RESULTS_DIR, "s1", "run-1", "raw-capture.json");
    const r = writeReport(input({ resultsScanMatches: [{ file }] }));
    expectRefused(r, /^Results_Scan found a Token_Like_String in /);
    expect(r.notFinalReasons.join("\n")).toContain("s1/run-1/raw-capture.json");
  });

  it("when the History_Scan record is missing (17.13)", () => {
    const r = writeReport(input({ record: null }));
    expectRefused(r, /secret-scan\.json` is missing/);
    expect(r.text).toContain("No History_Scan record");
  });

  it("when the History_Scan record has a match (17.13)", () => {
    const location = "0123abc:validation/results/s1/run-1/ha.json";
    const record = buildSecretScanRecord({
      scanDateIso: SCAN_AFTER_ISO,
      workingTree: { matchCount: 0, locations: [] },
      history: { matchCount: 1, locations: [location] },
    });
    const r = writeReport(input({ record }));
    expectRefused(r, /^History_Scan found 1 Token_Like_String match\(es\) in /);
    expect(r.text).toContain(`- Result: 1 match(es) in ${location}`);
  });

  it("when the History_Scan is older than the newest Run_Record (stale scan)", () => {
    const r = writeReport(input({ record: cleanRecord(SCAN_BEFORE_ISO) }));
    expectRefused(r, /is older than the newest Run_Record/);
    expect(r.notFinalReasons.join("\n")).toContain(NEWEST_FINISHED_ISO);
    expect(r.text).toContain(`- Scan date: ${SCAN_BEFORE_ISO}`);
  });

  it("when the History_Scan date is not an ISO date", () => {
    const r = writeReport(input({ record: cleanRecord("yesterday") }));
    expectRefused(r, /is not an ISO date/);
  });

  it("when a disagree Scenario has no Disagreement_Class (13.3)", () => {
    const inp = input({ classification: null });
    const r = writeReport(inp);
    expectRefused(r, /^s2-single: Verdict disagree has no Disagreement_Class/);
    expect(classificationProblems(inp.verdicts.find((v) => v.id === "s2-single")!, inp.details)).toHaveLength(1);
  });

  it("when ha_nondeterminism is set while the HA sides are identical (14.4, 14.5)", () => {
    const inp = input({ shape: "identical", classification: { class: "ha_nondeterminism", evidence: "e" } });
    const v = inp.verdicts.find((x) => x.id === "s2-single")!;
    expect(v.verdict).toBe("disagree");
    expect(nondeterminismEvidence(v, inp.details)).toEqual({ haSidesDiffer: false, timingVariation: false });
    const r = writeReport(inp);
    expectRefused(r, /ha_nondeterminism needs HA sides that differ/);
    expectRefused(r, /ha_nondeterminism needs HA_Traces with timing variation/);
  });

  it("when ha_nondeterminism is set while the HA_Traces show no timing variation (14.4, 14.5)", () => {
    const inp = input({ shape: "differ_no_timing", classification: { class: "ha_nondeterminism", evidence: "e" } });
    const v = inp.verdicts.find((x) => x.id === "s2-single")!;
    expect(nondeterminismEvidence(v, inp.details)).toEqual({ haSidesDiffer: true, timingVariation: false });
    const r = writeReport(inp);
    expectRefused(r, /ha_nondeterminism needs HA_Traces with timing variation/);
    expect(r.notFinalReasons.some((x) => /HA sides that differ/.test(x))).toBe(false);
  });

  it("when ha_nondeterminism rests on a single Run with no HA_Trace (14.4)", () => {
    const r = writeReport(input({ shape: "single", classification: { class: "ha_nondeterminism", evidence: "e" } }));
    expectRefused(r, /ha_nondeterminism needs HA sides that differ/);
  });

  it("when our_assumption lacks an assumption ID or names an unknown one (14.6)", () => {
    const missing = writeReport(input({ classification: { class: "our_assumption", evidence: "e" } }));
    expectRefused(missing, /^s2-single: our_assumption must name an assumption ID/);
    for (const bad of ["", "R-1", "X-01", "A-ORD-4", "r-15"]) {
      const r = writeReport(input({ classification: { class: "our_assumption", evidence: "e", assumptionId: bad } }));
      expectRefused(r, /^s2-single: our_assumption must name an assumption ID/);
      expect(r.notFinalReasons.join("\n")).toContain(`got ${JSON.stringify(bad)}`);
    }
  });

  it("when our_bug lacks a bugfix-* spec link (14.7)", () => {
    const missing = writeReport(input({ classification: { class: "our_bug", evidence: "e" } }));
    expectRefused(missing, /^s2-single: our_bug must link the bugfix-\* spec/);
    for (const bad of ["feature-x", ".kiro/specs/ha-agreement/", "bugfix-"]) {
      const r = writeReport(input({ classification: { class: "our_bug", evidence: "e", bugfixSpec: bad } }));
      expectRefused(r, /our_bug must link the bugfix-\* spec.*got /);
    }
  });

  it("lists every reason when several gates refuse", () => {
    const r = writeReport(input({ classification: null, record: null, resultsScanMatches: ["results/s1/run-1/ha.json"] }));
    expect(r.final).toBe(false);
    expect(r.notFinalReasons).toHaveLength(3);
    expectRefused(r, /^Results_Scan/);
  });
});

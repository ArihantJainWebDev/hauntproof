// Verdicts and Summary (Sim_Side). Requirements 12.9, 13, 14.3, 15.1, 15.8,
// 15.9, 15.12, 18.3.
//
// Two layers, kept apart:
// - File loading (`loadRuns`, `loadClassifications`) reads Run_Records and
//   classification files through `readRunFile` and `node:fs`. It never writes:
//   `classification.json` is human input and is never created by code.
// - Derivation (`checkHaRunFile`, `deriveVerdicts`, `summarize`) is pure: its
//   result depends only on its arguments, with no file, network, clock or
//   randomness access (Requirement 15.11).
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Comparison } from "./comparator";
import { HA_RUN_SCHEMA, readRunFile } from "./runRecord.mjs";
import type { HaRunFile } from "./runRecord.mjs";
import type { ScenarioDefinition } from "./scenario.mjs";

/** Runs needed for a Complete_Run_Set and an `agree` Verdict (Requirement 13.1). */
export const RUNS_PER_SCENARIO = 3;

export type Verdict = "agree" | "disagree" | "not_run";
export type DisagreementClass = "our_bug" | "our_assumption" | "ha_nondeterminism";
const DISAGREEMENT_CLASSES: readonly DisagreementClass[] = ["our_bug", "our_assumption", "ha_nondeterminism"];

/**
 * Status of one loaded Run after the schema and Scenario_Hash checks.
 * - `completed`: `ha.json` is valid, says `completed`, and carries the current Scenario_Hash.
 * - `failed`: `ha.json` is valid and says `failed` (reason from `statusReason`).
 * - `stale`: `ha.json` is valid but its Scenario_Hash differs (reason `scenario_changed`, Requirement 12.9).
 * - `invalid`: `ha.json` is missing, unreadable or fails the `hauntproof.ha-run/1` schema.
 */
export type LoadedRunStatus = "completed" | "failed" | "stale" | "invalid";

export interface LoadedRun {
  scenarioId: string;
  /** The `<n>` of `run-<n>`. */
  run: number;
  /** Absolute path of the `run-<n>/` directory. */
  dir: string;
  status: LoadedRunStatus;
  /** Null only for `completed`. */
  reason: string | null;
  /** The parsed HA_Run_File; absent for `invalid`. */
  haRun?: HaRunFile;
  /** Set by the Agreement_Test for `completed` Runs only; never for stale Runs (Requirement 12.9). */
  comparison?: Comparison;
}

export interface SchemaError {
  scenarioId: string;
  run: number;
  dir: string;
  error: string;
}

export interface LoadRunsResult {
  runs: LoadedRun[];
  /** One entry per `invalid` Run; the Agreement_Test turns each into a failure (Requirement 15.10). */
  schemaErrors: SchemaError[];
}

/** Human input from `results/<scenario>/classification.json` (Requirement 14.3). */
export interface Classification {
  class: DisagreementClass;
  evidence: string;
  /** Required for `our_assumption` (checked by the Report_Writer, Requirement 14.6). */
  assumptionId?: string;
  /** Required for `our_bug` (checked by the Report_Writer, Requirement 14.7). */
  bugfixSpec?: string;
}

export interface ClassificationError {
  scenarioId: string;
  error: string;
}

export interface LoadClassificationsResult {
  classifications: Record<string, Classification | undefined>;
  /** A present but malformed `classification.json`; treated as no classification. */
  errors: ClassificationError[];
}

export interface RunNote {
  run: number;
  status: Exclude<LoadedRunStatus, "completed"> | "not_compared";
  reason: string;
}

export interface ScenarioVerdict {
  id: string;
  verdict: Verdict;
  /** Every Run_Record of the Scenario, sorted by run number, including reproduction Runs. */
  runs: LoadedRun[];
  /** Runs with status `completed`, the current Scenario_Hash and a comparison result. */
  completedRuns: number;
  /** At least `RUNS_PER_SCENARIO` completed Runs (Glossary: Complete_Run_Set). */
  completeRunSet: boolean;
  /** Completed Runs whose comparison does not agree. */
  disagreeingRuns: number[];
  /** Runs that are not completed (failed, stale, invalid, or completed but not compared), with reasons (Requirement 13.4). */
  notCompleted: RunNote[];
  classification?: Classification;
}

export interface SummaryEntry {
  id: string;
  verdict: Verdict;
  /** Completed Runs the Verdict was derived from. */
  runs: number;
  disagreementClass?: string;
}

export interface Summary {
  /** N: P0 Scenarios with a Complete_Run_Set. */
  scenariosRun: number;
  /** M: those of N with Verdict `agree`. */
  scenariosAgree: number;
  perScenario: SummaryEntry[];
  disagreeOrNotRun: string[];
}

// ---------------------------------------------------------------------------
// Pure: HA_Run_File schema check
// ---------------------------------------------------------------------------

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === "string");
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

const OPTIONAL_STRINGS = ["imageDigest", "haVersion", "gitCommit", "nodeVersion", "finishedAtIso"] as const;
const SAFETY_STOP_REASONS = ["schedule_end", "timeout_30s", "flips_20", "error"];

/**
 * Checks `value` against the `hauntproof.ha-run/1` schema. When `expected` is
 * given, `scenarioId` and `run` must also match the directory the file was read from.
 */
export function checkHaRunFile(
  value: unknown,
  expected?: { scenarioId: string; run: number },
): { ok: true; haRun: HaRunFile } | { ok: false; error: string } {
  if (!isRecord(value)) return { ok: false, error: "not_an_object" };
  if (value.schema !== HA_RUN_SCHEMA) return { ok: false, error: `wrong_schema:${String(value.schema)}` };
  if (typeof value.scenarioId !== "string") return { ok: false, error: "scenarioId" };
  if (!Number.isInteger(value.run) || (value.run as number) < 1) return { ok: false, error: "run" };
  if (typeof value.scenarioSha256 !== "string" || !/^[0-9a-f]{64}$/.test(value.scenarioSha256)) {
    return { ok: false, error: "scenarioSha256" };
  }
  if (value.status !== "completed" && value.status !== "failed") return { ok: false, error: "status" };
  if (value.statusReason !== null && typeof value.statusReason !== "string") {
    return { ok: false, error: "statusReason" };
  }
  if (value.status === "failed" && (typeof value.statusReason !== "string" || value.statusReason === "")) {
    return { ok: false, error: "statusReason" };
  }
  for (const key of OPTIONAL_STRINGS) {
    if (value[key] !== undefined && typeof value[key] !== "string") return { ok: false, error: key };
  }
  if (value.t0HaIso !== undefined && value.t0HaIso !== null && typeof value.t0HaIso !== "string") {
    return { ok: false, error: "t0HaIso" };
  }
  if (value.windowEndMs !== undefined && !isFiniteNumber(value.windowEndMs)) return { ok: false, error: "windowEndMs" };
  if (value.flipsSeen !== undefined && !isFiniteNumber(value.flipsSeen)) return { ok: false, error: "flipsSeen" };
  if (value.warnings !== undefined && !isStringArray(value.warnings)) return { ok: false, error: "warnings" };
  if (value.driverCalls !== undefined) {
    if (!Array.isArray(value.driverCalls)) return { ok: false, error: "driverCalls" };
    for (const c of value.driverCalls) {
      if (
        !isRecord(c) ||
        !isFiniteNumber(c.scheduledAtMs) ||
        !isFiniteNumber(c.sentAtMs) ||
        typeof c.localSendIso !== "string" ||
        typeof c.path !== "string" ||
        typeof c.entityId !== "string" ||
        !isFiniteNumber(c.status) ||
        (c.contextId !== undefined && typeof c.contextId !== "string")
      ) {
        return { ok: false, error: "driverCalls" };
      }
    }
  }
  if (value.automationsOn !== undefined) {
    const a = value.automationsOn;
    if (!isRecord(a) || !isFiniteNumber(a.status) || typeof a.allOn !== "boolean" || !isStringArray(a.entities)) {
      return { ok: false, error: "automationsOn" };
    }
  }
  if (value.safetyStop !== undefined) {
    const s = value.safetyStop;
    if (
      !isRecord(s) ||
      !SAFETY_STOP_REASONS.includes(s.reason as string) ||
      !isFiniteNumber(s.offsetMs) ||
      !isStringArray(s.automations)
    ) {
      return { ok: false, error: "safetyStop" };
    }
  }
  if (value.files !== undefined) {
    const f = value.files;
    if (
      !isRecord(f) ||
      typeof f.rawCapture !== "string" ||
      typeof f.haTraces !== "string" ||
      typeof f.generated !== "string" ||
      typeof f.scenario !== "string"
    ) {
      return { ok: false, error: "files" };
    }
  }
  if (value.status === "completed" && !isFiniteNumber(value.windowEndMs)) {
    return { ok: false, error: "windowEndMs" };
  }
  if (expected) {
    if (value.scenarioId !== expected.scenarioId) return { ok: false, error: "scenarioId_mismatch" };
    if (value.run !== expected.run) return { ok: false, error: "run_mismatch" };
  }
  return { ok: true, haRun: value as unknown as HaRunFile };
}

/** Classifies one checked HA_Run_File against the current Scenario_Hash (Requirement 12.9). */
export function runStatus(haRun: HaRunFile, currentSha256: string): { status: LoadedRunStatus; reason: string | null } {
  if (haRun.scenarioSha256 !== currentSha256) return { status: "stale", reason: "scenario_changed" };
  if (haRun.status === "failed") return { status: "failed", reason: haRun.statusReason ?? "failed" };
  return { status: "completed", reason: null };
}

/** Parses the shape of a `classification.json` value; the evidence rules of 14.4–14.7 are the Report_Writer's. */
export function parseClassification(value: unknown): { ok: true; value: Classification } | { ok: false; error: string } {
  if (!isRecord(value)) return { ok: false, error: "not_an_object" };
  if (!DISAGREEMENT_CLASSES.includes(value.class as DisagreementClass)) return { ok: false, error: "class" };
  if (typeof value.evidence !== "string" || value.evidence.trim() === "") return { ok: false, error: "evidence" };
  if (value.assumptionId !== undefined && typeof value.assumptionId !== "string") {
    return { ok: false, error: "assumptionId" };
  }
  if (value.bugfixSpec !== undefined && typeof value.bugfixSpec !== "string") return { ok: false, error: "bugfixSpec" };
  const c: Classification = { class: value.class as DisagreementClass, evidence: value.evidence };
  if (value.assumptionId !== undefined) c.assumptionId = value.assumptionId as string;
  if (value.bugfixSpec !== undefined) c.bugfixSpec = value.bugfixSpec as string;
  return { ok: true, value: c };
}

// ---------------------------------------------------------------------------
// Pure: Verdicts and Summary
// ---------------------------------------------------------------------------

/**
 * Derives one Verdict per P0 Scenario from Run_Records only (Requirement 13.5).
 * A completed Run counts only once the Agreement_Test has attached its comparison.
 * - `disagree`: at least one completed Run does not agree (Requirement 13.3), even with fewer than 3 completed Runs.
 * - `agree`: at least 3 completed Runs and all agree (Requirement 13.2).
 * - `not_run`: otherwise, including no `ha.json` at all (Requirements 13.4, 15.9).
 * Runs of Scenarios not in `p0Ids` (for example later scope) are ignored (Requirement 18.3).
 */
export function deriveVerdicts(
  runs: readonly LoadedRun[],
  classifications: Readonly<Record<string, Classification | undefined>>,
  p0Ids: readonly string[],
): ScenarioVerdict[] {
  return p0Ids.map((id) => {
    const own = runs.filter((r) => r.scenarioId === id).sort((a, b) => a.run - b.run);
    const completed: LoadedRun[] = [];
    const notCompleted: RunNote[] = [];
    for (const r of own) {
      if (r.status === "completed") {
        if (r.comparison) completed.push(r);
        else notCompleted.push({ run: r.run, status: "not_compared", reason: "no_comparison" });
      } else {
        notCompleted.push({ run: r.run, status: r.status, reason: r.reason ?? r.status });
      }
    }
    const disagreeingRuns = completed.filter((r) => r.comparison?.agree !== true).map((r) => r.run);
    const completeRunSet = completed.length >= RUNS_PER_SCENARIO;
    const verdict: Verdict = disagreeingRuns.length > 0 ? "disagree" : completeRunSet ? "agree" : "not_run";
    const v: ScenarioVerdict = {
      id,
      verdict,
      runs: own,
      completedRuns: completed.length,
      completeRunSet,
      disagreeingRuns,
      notCompleted,
    };
    const c = classifications[id];
    if (c) v.classification = c;
    return v;
  });
}

/**
 * Builds the Summary (Requirement 15.8). N counts only Scenarios with a
 * Complete_Run_Set; M counts those of N with Verdict `agree`. A `not_run` or
 * partially-run Scenario (even one with Verdict `disagree`) counts in neither,
 * but is listed in `perScenario` and `disagreeOrNotRun`.
 */
export function summarize(verdicts: readonly ScenarioVerdict[]): Summary {
  const counted = verdicts.filter((v) => v.completeRunSet);
  return {
    scenariosRun: counted.length,
    scenariosAgree: counted.filter((v) => v.verdict === "agree").length,
    perScenario: verdicts.map((v) => {
      const e: SummaryEntry = { id: v.id, verdict: v.verdict, runs: v.completedRuns };
      if (v.verdict === "disagree" && v.classification) e.disagreementClass = v.classification.class;
      return e;
    }),
    disagreeOrNotRun: verdicts.filter((v) => v.verdict !== "agree").map((v) => v.id),
  };
}

// ---------------------------------------------------------------------------
// File loading (reads only)
// ---------------------------------------------------------------------------

const RUN_DIR_RE = /^run-([1-9]\d*)$/;

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Sorted run numbers of `results/<scenario>/run-<n>/`; [] when the directory is absent. */
function listRunNumbers(scenarioDir: string): number[] {
  if (!isDir(scenarioDir)) return [];
  const out: number[] = [];
  for (const name of readdirSync(scenarioDir)) {
    const m = RUN_DIR_RE.exec(name);
    if (m && isDir(join(scenarioDir, name))) out.push(Number(m[1]));
  }
  return out.sort((a, b) => a - b);
}

/**
 * Reads every `results/<scenario>/run-<n>/ha.json` for the given definitions.
 * A missing results directory gives no Runs, so every Scenario is `not_run`.
 */
export function loadRuns(resultsDir: string, defs: readonly ScenarioDefinition[]): LoadRunsResult {
  const runs: LoadedRun[] = [];
  const schemaErrors: SchemaError[] = [];
  for (const def of defs) {
    const scenarioId = def.json.id;
    const scenarioDir = join(resultsDir, scenarioId);
    for (const run of listRunNumbers(scenarioDir)) {
      const dir = join(scenarioDir, `run-${run}`);
      const read = readRunFile(dir, "ha.json");
      const checked = read.ok ? checkHaRunFile(read.value, { scenarioId, run }) : { ok: false as const, error: read.reason };
      if (!checked.ok) {
        runs.push({ scenarioId, run, dir, status: "invalid", reason: `schema:${checked.error}` });
        schemaErrors.push({ scenarioId, run, dir, error: checked.error });
        continue;
      }
      const { status, reason } = runStatus(checked.haRun, def.scenarioSha256);
      runs.push({ scenarioId, run, dir, status, reason, haRun: checked.haRun });
    }
  }
  return { runs, schemaErrors };
}

/** Reads `results/<scenario>/classification.json` for each id when present; never creates it. */
export function loadClassifications(resultsDir: string, scenarioIds: readonly string[]): LoadClassificationsResult {
  const classifications: Record<string, Classification | undefined> = {};
  const errors: ClassificationError[] = [];
  for (const id of scenarioIds) {
    const dir = join(resultsDir, id);
    if (!existsSync(join(dir, "classification.json"))) continue;
    const read = readRunFile(dir, "classification.json");
    if (!read.ok) {
      errors.push({ scenarioId: id, error: read.reason });
      continue;
    }
    const parsed = parseClassification(read.value);
    if (parsed.ok) classifications[id] = parsed.value;
    else errors.push({ scenarioId: id, error: parsed.error });
  }
  return { classifications, errors };
}

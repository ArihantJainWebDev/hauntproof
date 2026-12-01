// Agreement flow (Sim_Side). Requirements 6.3, 6.12, 11.1, 12.1, 12.2, 12.3,
// 12.10, 13.5, 15.1, 15.9, 15.10, 15.11, 16.1, 16.6.
//
// `runAgreement` is what `test/agreement.test.ts` calls. Per P0 Scenario it runs
// the Hauntproof side, compares it with every completed HA Run of the current
// Scenario_Hash, adds `hauntproof-parameters.json`, `hauntproof-trace.json` and
// `comparison.json` to that Run_Record (through `writeRunFile`), then derives
// the Verdicts and writes `REPORT.md`, `summary.json` and the real-HA cells of
// `fixtures/semantics/README.md`.
//
// This module does file I/O, so it is not one of the pure modules, but it has
// no network, process, clock or randomness access: every date in its output
// comes from a recorded file, and two calls on the same files give
// byte-identical output. It never writes `ha.json`, `raw-capture.json`, an
// HA_Trace or `classification.json`. No HA_Token is read here; the Secret_Check
// of `writeRunFile` still applies the Token_Like_String pattern.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { TraceStep } from "@hauntproof/engine";
import type { Comparison, EntitySequences, FlipReport } from "./comparator";
import { compare, TOLERANCE_MS } from "./comparator";
import type { SecretScanRecord } from "./historyScan.mjs";
import { comparedWindowMs, haFlips, haSequences, hpFlips, hpSequences } from "./normalise";
import type { RawCapture } from "./normalise";
import type { HaTraceFile, RunDetail } from "./reportWriter";
import { classificationProblems, runKey, writeReport } from "./reportWriter";
import { runHauntproof } from "./runner";
import type { HauntproofTrace } from "./runner";
import { knownLimitations, readRunFile, stableStringify, writeRunFile } from "./runRecord.mjs";
import type { HaRunFile } from "./runRecord.mjs";
import { listLaterScope, listP0, loadScenario } from "./scenario.mjs";
import type { ScenarioDefinition } from "./scenario.mjs";
import { resultsScan, scanText } from "./secrets.mjs";
import type { HauntproofParameters } from "./simParams";
import { buildSimParams } from "./simParams";
import { updateSemanticsReadme } from "./semanticsReadme";
import type { LoadedRun, ScenarioVerdict } from "./verdict";
import { deriveVerdicts, loadClassifications, loadRuns } from "./verdict";

export interface AgreementOptions {
  /** The `validation/` directory: holds `scenarios/`, `results/`, `secret-scan.json`, `REPORT.md`, `summary.json`. */
  validationDir: string;
  /** The repository root: `packages/engine/package.json` is read, `fixtures/semantics/README.md` updated. */
  repoRoot: string;
}

export interface AgreementResult {
  verdicts: ScenarioVerdict[];
  /** From `writeReport`: whether every finalisation gate passed. */
  final: boolean;
  notFinalReasons: string[];
  /**
   * What fails the Agreement_Test (Requirement 15.10): Results_Scan matches,
   * HA_Run_File schema errors and `disagree` Scenarios without a valid
   * Disagreement_Class. Harness errors that stop the flow from producing a
   * comparison or a Report (a Scenario_Definition that does not load, a
   * refused Sim_Side write) are listed too, so they never pass silently.
   * `agree`, `not_run` and a classified `disagree` add nothing.
   */
  failures: string[];
}

/** Content of `comparison.json` (design: Files the Agreement_Test adds). */
export interface ComparisonRecord extends Comparison {
  scenarioId: string;
  run: number;
  scenarioSha256: string;
  engineVersion: string;
  toleranceMs: number;
  windowEndMs: number;
  comparedWindowMs: number;
  entities: string[];
  sequences: { ha: EntitySequences; hp: EntitySequences };
  knownLimitations: string[];
}

const SIM_FILES = {
  parameters: "hauntproof-parameters.json",
  trace: "hauntproof-trace.json",
  comparison: "comparison.json",
} as const;

const DEFAULT_RAW_CAPTURE = "raw-capture.json";
const DEFAULT_HA_TRACES = "ha-traces";
const GZ = ".gz";

const toPosix = (p: string): string => p.replace(/\\/g, "/");
const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const stripGz = (name: string): string => (name.toLowerCase().endsWith(GZ) ? name.slice(0, -GZ.length) : name);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === "string");
}

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Every file under `dir`, relative to `base`, POSIX separators, sorted. */
function listFilesRel(dir: string, base: string): string[] {
  if (!isDir(dir)) return [];
  const out: string[] = [];
  const visit = (d: string): void => {
    for (const name of readdirSync(d).sort(byCodeUnit)) {
      const full = join(d, name);
      if (isDir(full)) visit(full);
      else out.push(toPosix(relative(base, full)));
    }
  };
  visit(dir);
  return out.sort(byCodeUnit);
}

/** Writes `text` only when the file is absent or differs, so an unchanged re-run touches nothing. */
function writeIfChanged(path: string, text: string): void {
  if (existsSync(path) && readFileSync(path, "utf8") === text) return;
  writeFileSync(path, text);
}

/** The `version` of `@hauntproof/engine`, read from its `package.json` (Requirement 12.3). */
function engineVersion(repoRoot: string): { ok: true; version: string } | { ok: false; error: string } {
  try {
    const pkg: unknown = JSON.parse(readFileSync(join(repoRoot, "packages", "engine", "package.json"), "utf8"));
    if (isRecord(pkg) && typeof pkg.version === "string") return { ok: true, version: pkg.version };
    return { ok: false, error: "packages/engine/package.json has no version" };
  } catch {
    return { ok: false, error: "packages/engine/package.json is unreadable" };
  }
}

/** Parses `secret-scan.json`; null when absent or not of the SecretScanRecord shape (the gate then refuses). */
function parseSecretScanRecord(value: unknown): SecretScanRecord | null {
  if (!isRecord(value)) return null;
  const pass = (p: unknown): boolean => isRecord(p) && typeof p.matchCount === "number" && isStringArray(p.locations);
  if (
    typeof value.command !== "string" ||
    !isStringArray(value.gitCommands) ||
    typeof value.scanDateIso !== "string" ||
    typeof value.matchCount !== "number" ||
    !isStringArray(value.locations) ||
    !pass(value.workingTree) ||
    !isStringArray((value.workingTree as Record<string, unknown>).unreadable) ||
    !pass(value.history)
  ) {
    return null;
  }
  return value as unknown as SecretScanRecord;
}

/** Every HA_Trace file of a Run (`ha-traces/<automation>/<run_id>.json[.gz]`). */
function readHaTraces(runDir: string, haRun: HaRunFile | undefined): HaTraceFile[] {
  const tracesRel = (haRun?.files?.haTraces ?? DEFAULT_HA_TRACES).replace(/[\\/]+$/, "");
  const out: HaTraceFile[] = [];
  for (const file of listFilesRel(join(runDir, tracesRel), runDir)) {
    const name = stripGz(file);
    if (!name.toLowerCase().endsWith(".json")) continue;
    const read = readRunFile(runDir, name);
    if (!read.ok) continue;
    const inner = file.slice(toPosix(tracesRel).length + 1);
    const automation = inner.includes("/") ? inner.slice(0, inner.indexOf("/")) : stripGz(inner);
    out.push({ automation, file, trace: read.value });
  }
  return out;
}

/** The `Comparison` part of a recorded `comparison.json`, for Runs this flow does not re-compare. */
function recordedComparison(runDir: string): { comparison: Comparison; sequences?: RunDetail["sequences"] } | undefined {
  if (!existsSync(join(runDir, SIM_FILES.comparison)) && !existsSync(join(runDir, SIM_FILES.comparison + GZ))) {
    return undefined;
  }
  const read = readRunFile(runDir, SIM_FILES.comparison);
  if (!read.ok || !isRecord(read.value)) return undefined;
  const v = read.value;
  if (typeof v.agree !== "boolean" || !Array.isArray(v.diff)) return undefined;
  const comparison: Comparison = { agree: v.agree, diff: v.diff as Comparison["diff"] };
  if (isRecord(v.flips)) comparison.flips = v.flips as unknown as FlipReport;
  const seq = v.sequences;
  if (isRecord(seq) && isRecord(seq.ha) && isRecord(seq.hp)) {
    return { comparison, sequences: { ha: seq.ha as EntitySequences, hp: seq.hp as EntitySequences } };
  }
  return { comparison };
}

function declaredEntities(def: ScenarioDefinition): string[] {
  return [...new Set(def.json.helpers.map((h) => h.entityId))].sort(byCodeUnit);
}

/**
 * The Scenario with the S1 Flip check. Only S1 couples a light to a lux
 * sensor that its own automations read, so the definition's `usesLux` flag
 * identifies it without naming the Scenario.
 */
function hasFlipCheck(def: ScenarioDefinition): boolean {
  return def.json.usesLux === true;
}

interface HauntproofSide {
  hp: HauntproofParameters;
  run: HauntproofTrace;
}

/**
 * Compares one completed Run and writes the three Sim_Side files into its
 * directory. Returns the comparison and the Run detail, or the reasons the
 * Run could not be compared (a missing Raw_Capture leaves it "not compared").
 */
function compareRun(
  run: LoadedRun,
  def: ScenarioDefinition,
  side: HauntproofSide,
  version: string,
): { comparison?: Comparison; detail: RunDetail; writeErrors: string[] } {
  const haRun = run.haRun as HaRunFile;
  const detail: RunDetail = {};
  const writeErrors: string[] = [];
  const windowEndMs = haRun.windowEndMs as number;

  const rawName = stripGz(haRun.files?.rawCapture ?? DEFAULT_RAW_CAPTURE);
  const raw = readRunFile(run.dir, rawName);
  if (!raw.ok || !isRecord(raw.value)) return { detail, writeErrors };
  const capture = raw.value as unknown as RawCapture;

  const driverContextIds = (haRun.driverCalls ?? [])
    .map((c) => c.contextId)
    .filter((id): id is string => typeof id === "string");
  const ha = haSequences(capture, def, driverContextIds, windowEndMs);
  const hp = hpSequences(side.run, def, windowEndMs);
  const entities = declaredEntities(def);
  const isS1 = hasFlipCheck(def);
  const comparison = compare(ha, hp, {
    toleranceMs: TOLERANCE_MS,
    comparedWindowMs: comparedWindowMs(windowEndMs),
    entities,
    isS1,
    ...(isS1 ? { flips: { ha: haFlips(capture, def, windowEndMs), hp: hpFlips(side.run, def, windowEndMs) } } : {}),
  });

  const record: ComparisonRecord = {
    ...comparison,
    scenarioId: run.scenarioId,
    run: run.run,
    scenarioSha256: def.scenarioSha256,
    engineVersion: version,
    toleranceMs: TOLERANCE_MS,
    windowEndMs,
    comparedWindowMs: comparedWindowMs(windowEndMs),
    entities,
    sequences: { ha, hp },
    knownLimitations: knownLimitations(def),
  };
  const files: Array<[string, unknown]> = [
    [SIM_FILES.parameters, side.hp],
    [SIM_FILES.trace, { trace: side.run.trace, warnings: side.run.warnings, finalState: side.run.finalState }],
    [SIM_FILES.comparison, record],
  ];
  for (const [name, content] of files) {
    // No HA_Token on the Sim_Side; the Token_Like_String pattern still applies.
    const w = writeRunFile(run.dir, name, content, {});
    if (!w.ok) writeErrors.push(`${run.scenarioId}/run-${run.run}: ${w.reason}`);
  }
  detail.sequences = { ha, hp };
  detail.hpTrace = { trace: side.run.trace as readonly TraceStep[] };
  return { comparison, detail, writeErrors };
}

/**
 * Runs the Agreement flow over `validationDir` and returns the Verdicts, the
 * finalisation result and the test failures. With an empty or absent
 * `results/` every Scenario is `not_run` and `failures` is empty.
 */
export function runAgreement(opts: AgreementOptions): AgreementResult {
  const { validationDir, repoRoot } = opts;
  const scenariosDir = join(validationDir, "scenarios");
  const resultsDir = join(validationDir, "results");
  const failures: string[] = [];

  const p0 = listP0(scenariosDir);
  const later = listLaterScope(scenariosDir);
  if (!p0.ok) return { verdicts: [], final: false, notFinalReasons: [], failures: [`scenarios/index.json: ${p0.error}`] };
  if (!later.ok) failures.push(`scenarios/index.json: ${later.error}`);

  const version = engineVersion(repoRoot);
  if (!version.ok) failures.push(version.error);
  const versionText = version.ok ? version.version : "unknown";

  // Hauntproof side, once per Scenario (Requirements 6.3, 6.12).
  const defs: ScenarioDefinition[] = [];
  const sides = new Map<string, HauntproofSide>();
  for (const id of p0.ids) {
    const loaded = loadScenario(id, scenariosDir);
    if (!loaded.ok) {
      failures.push(`scenario ${id}: ${loaded.error}`);
      continue;
    }
    defs.push(loaded.def);
    const params = buildSimParams(loaded.def);
    if (!params.ok) {
      // A Command_Mapping error is a harness failure: the Agreement_Test fails naming it.
      const { code, ...detail } = params.error;
      const detailText = Object.keys(detail).length > 0 ? ` ${stableStringify(detail).trim()}` : "";
      failures.push(`scenario ${id}: ${code}${detailText}`);
      continue;
    }
    const sim = runHauntproof(params.hp);
    if (!sim.ok) {
      failures.push(`scenario ${id}: ${sim.error.code} at ${sim.error.path}`);
      continue;
    }
    sides.set(id, { hp: params.hp, run: sim.run });
  }

  // HA side: every Run_Record, compared when completed with the current Scenario_Hash.
  const { runs, schemaErrors } = loadRuns(resultsDir, defs);
  for (const e of schemaErrors) {
    failures.push(`schema: ${toPosix(relative(validationDir, join(e.dir, "ha.json")))}: ${e.error}`);
  }
  const defById = new Map(defs.map((d) => [d.json.id as string, d] as const));
  const details: Record<string, RunDetail> = {};
  for (const run of runs) {
    let detail: RunDetail = {};
    const def = defById.get(run.scenarioId);
    const side = sides.get(run.scenarioId);
    if (run.status === "completed" && def !== undefined && side !== undefined) {
      const result = compareRun(run, def, side, versionText);
      detail = result.detail;
      failures.push(...result.writeErrors);
      if (result.comparison !== undefined && result.writeErrors.length === 0) run.comparison = result.comparison;
    } else if (run.status !== "completed") {
      // Stale or failed Runs keep any earlier recorded comparison in the Report (Requirement 14.8);
      // they get no new comparison (Requirement 12.9).
      const recorded = recordedComparison(run.dir);
      if (recorded !== undefined) {
        detail.recordedComparison = recorded.comparison;
        if (recorded.sequences !== undefined) detail.sequences = recorded.sequences;
      }
    }
    detail.haTraces = readHaTraces(run.dir, run.haRun);
    detail.artifacts = listFilesRel(run.dir, run.dir);
    details[runKey(run.scenarioId, run.run)] = detail;
  }

  // Verdicts from Run_Records only (Requirements 13.5, 15.1).
  const ids = defs.map((d) => d.json.id as string);
  const { classifications, errors: classificationErrors } = loadClassifications(resultsDir, ids);
  const verdicts = deriveVerdicts(runs, classifications, ids);
  for (const v of verdicts) {
    const problems = classificationProblems(v, details);
    if (problems.length === 0) continue;
    const parseError = classificationErrors.find((e) => e.scenarioId === v.id);
    for (const p of problems) {
      failures.push(`classification: ${p}${parseError === undefined ? "" : ` (classification.json: ${parseError.error})`}`);
    }
  }

  // Results_Scan over everything now in results/, including the files written above.
  const matches = resultsScan(resultsDir).map((m) => ({ file: toPosix(relative(validationDir, m.file)) }));
  for (const m of matches) failures.push(`Results_Scan: Token_Like_String in ${m.file}`);

  const scanRead = existsSync(join(validationDir, "secret-scan.json"))
    ? readRunFile(validationDir, "secret-scan.json")
    : undefined;
  const secretScanRecord = scanRead !== undefined && scanRead.ok ? parseSecretScanRecord(scanRead.value) : null;

  const report = writeReport({
    verdicts,
    defs,
    laterScope: later.ok ? later.ids : [],
    reportDir: validationDir,
    details,
    resultsScanMatches: matches,
    secretScanRecord,
  });

  const outputs: Array<[string, string]> = [
    ["REPORT.md", report.text],
    ["summary.json", stableStringify(report.summary)],
  ];
  for (const [name, text] of outputs) {
    if (scanText(text).match) {
      failures.push(`secret_in:${name}`);
      continue;
    }
    writeIfChanged(join(validationDir, name), text);
  }

  // Real-HA cells of the golden-trace rows (Requirements 16.1, 16.6); the README keeps its line endings.
  const readmePath = join(repoRoot, "fixtures", "semantics", "README.md");
  if (existsSync(readmePath)) {
    const readme = readFileSync(readmePath, "utf8");
    const updated = updateSemanticsReadme(readme, verdicts);
    if (updated !== readme) writeFileSync(readmePath, updated);
  }

  return { verdicts, final: report.final, notFinalReasons: report.notFinalReasons, failures };
}

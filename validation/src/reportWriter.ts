// Report_Writer (Sim_Side, pure). Requirements 4.5, 6.13, 14.2, 14.8, 14.9,
// 15.2 to 15.7, 15.11, 16.2, 16.4, 16.7, 18.3.
//
// `renderReport` builds the text of `validation/REPORT.md` from the Verdicts
// (derived from Run_Records by `deriveVerdicts`), the Scenario_Definitions and
// the per-Run details the Agreement_Test has read from disk. It is a pure
// function of its arguments: no file, network, clock or randomness access, and
// the same input always gives the same string (Requirement 15.11). Every
// result value in the text comes from the input; the only fixed text is the
// scope statements, the Semantics_Register row titles and labels.
//
// The finalisation gates (task 7.3) wrap this text builder: `RenderOptions`
// lets them add a preamble (for example a "Not final" banner), drop the
// agreement sentence and append sections (for example the secret-scan record).
import { relative } from "node:path";
import type { TraceStep } from "@hauntproof/engine";
import type { Comparison, DiffEntry, EntitySequences, SeqEntry } from "./comparator";
import { TOLERANCE_MS } from "./comparator";
import { knownLimitations } from "./runRecord.mjs";
import type { ScenarioDefinition } from "./scenario.mjs";
import type { SecretScanRecord } from "./historyScan.mjs";
import type { ScanFileMatch } from "./secrets.mjs";
import type { LoadedRun, ScenarioVerdict, Summary } from "./verdict";
import { summarize } from "./verdict";

// ---------------------------------------------------------------------------
// Input types
// ---------------------------------------------------------------------------

/** One stored HA_Trace of a Run (`ha-traces/<automation>/<run_id>.json`). */
export interface HaTraceFile {
  /** Automation the trace belongs to (the directory name under `ha-traces/`). */
  automation: string;
  /** Path of the trace file relative to the run directory. */
  file: string;
  /** The parsed HA_Trace JSON as retrieved from HA. */
  trace: unknown;
}

/**
 * What the Agreement_Test read from one run directory, beyond `ha.json`.
 * Every field is optional; a missing field is reported as "not recorded".
 */
export interface RunDetail {
  /** Entity_Sequences of both sides for this Run (the HA result and the Hauntproof result). */
  sequences?: { ha: EntitySequences; hp: EntitySequences };
  /**
   * The `comparison.json` on disk. Used when the LoadedRun carries no comparison,
   * for example a Run made stale by a later Scenario_Definition change, so that its
   * recorded disagreement stays listed (Requirement 14.8).
   */
  recordedComparison?: Comparison;
  /** Every HA_Trace of the Run (Requirement 14.2). */
  haTraces?: HaTraceFile[];
  /** The Hauntproof_Trace of the Run (Requirement 14.2). */
  hpTrace?: { trace: readonly TraceStep[] };
  /** Every file of the run directory, relative to it (for example `ha.json`, `raw-capture.json.gz`). */
  artifacts?: string[];
}

export interface ReportInput {
  /** From `deriveVerdicts`, in report order (the P0 order of `scenarios/index.json`). */
  verdicts: readonly ScenarioVerdict[];
  /** The current Scenario_Definition of every P0 Scenario. */
  defs: readonly ScenarioDefinition[];
  /** The later-scope Scenario names, from `listLaterScope()` (Requirement 18.3). */
  laterScope: readonly string[];
  /** Directory that holds `REPORT.md` (`validation/`); links are relative to it. */
  reportDir: string;
  /** Keyed by `runKey(scenarioId, run)`. */
  details?: Readonly<Record<string, RunDetail | undefined>>;
}

/** Hooks for the finalisation gates (task 7.3). */
export interface RenderOptions {
  /** Lines placed directly under the title. */
  preamble?: readonly string[];
  /** Leave out the agreement sentence even when the Summary allows it. */
  omitAgreementSentence?: boolean;
  /** Lines placed at the end of the Report. */
  appendix?: readonly string[];
  /**
   * Replaces the "No agreement statement" line when the sentence is left out,
   * so a refused Report does not claim that no Scenario agrees.
   */
  noAgreementNote?: string;
}

/** Key of `ReportInput.details` for one Run. */
export function runKey(scenarioId: string, run: number): string {
  return `${scenarioId}/run-${run}`;
}

// ---------------------------------------------------------------------------
// Fixed text
// ---------------------------------------------------------------------------

/** The agreement sentence of Requirement 16.2, filled with M from the Summary. */
export function agreementSentence(summary: Summary): string {
  return `Agrees with real Home Assistant on the ${summary.scenariosAgree} scenarios we tested (results in repo).`;
}

export const SCOPE_STATEMENT =
  "This harness validates automation semantics (triggers, conditions, modes and timers) and the coupling " +
  "between automations and the lux sensor. It does not validate real-world lux physics: the HA " +
  "Sensor_Reporter encodes the same formula as the Hauntproof environment model.";

export const SENSOR_REPORTER_STATEMENT =
  "On the Hauntproof side the HA Sensor_Reporter is replaced by the Hauntproof environment model. This " +
  "substitution is part of what each Scenario that uses lux cross-checks.";

export const A_ORD_STATEMENT =
  "S1 to S3 test end-to-end timing that depends on A-ORD. They do not test A-ORD, A-ORD-2 or A-ORD-3 " +
  `themselves, because same-instant order is not observable at the ±${TOLERANCE_MS} ms tolerance.`;

export const GOLDEN_TRACE_NOTE =
  "This harness Scenario uses Helper entity IDs, while the golden traces in `fixtures/semantics/` use " +
  "`light.hall`, `binary_sensor.hall_motion` and `binary_sensor.front_door`. The golden traces are a " +
  "related but separate Hauntproof output that was not compared with HA.";

interface RegisterRow {
  id: string;
  title: string;
  note?: string;
}

const REGISTER_TITLES: Readonly<Record<string, string>> = {
  "R-01": "`state` trigger `from`/`to` matching",
  "R-03": "Setting a state to its current value",
  "R-04": "`state` + `for`: how waits start and end",
  "R-05": "`state` + `for`, single `to` state: leave and return restarts the timer",
  "R-06": "`state` + `for` with neither `from` nor `to`",
  "R-07": "Multi-entity triggers with `for`",
  "R-08": "`numeric_state` fires only on crossing",
  "R-09": "`numeric_state` initial state and non-numeric values",
  "R-11": "`numeric_state` with `for`",
  "R-12": "Conditions evaluated once at trigger time",
  "R-13": "Conditions of a `for` trigger are evaluated at expiry",
  "R-15": "`single`: re-trigger ignored",
  "R-16": "`restart`: stops the run including a pending `delay`",
  "R-17": "A stopped run executes no further action",
  "R-20": "Order of triggers matched by one event across automations (A-ORD-3)",
  "R-21": "Run actions execute inline up to the first `delay` (A-ORD-2)",
  "R-22": "Order of same-instant timer vs state event (A-ORD)",
  "R-27": "Environment command to entity mapping",
  "R-28": "Service action semantics",
  "R-34": "`state` + `for` with only `from` set",
  "R-37": "A `for:` expiry and a cancelling change at the same instant",
};

function row(id: string, note?: string): RegisterRow {
  const r: RegisterRow = { id, title: REGISTER_TITLES[id] ?? id };
  if (note !== undefined) r.note = note;
  return r;
}

/**
 * Semantics_Register rows whose "Tested against real HA by" column names the
 * Scenario group (Requirement 15.3). S2 covers both S2 variants.
 */
const REGISTER_BY_GROUP: Readonly<Record<string, readonly RegisterRow[]>> = {
  S1: [row("R-01"), row("R-08", "indirectly"), row("R-12"), row("R-21"), row("R-28")],
  S2: [row("R-01"), row("R-03"), row("R-15"), row("R-16"), row("R-17"), row("R-21"), row("R-27"), row("R-28")],
  S3: [row("R-01"), row("R-04"), row("R-05"), row("R-27")],
};

/** Environment-model decisions S1 exercises (Requirement 15.3). */
const ENV_DECISIONS_BY_GROUP: Readonly<Record<string, readonly RegisterRow[]>> = {
  S1: [
    { id: "E-01", title: "Restart reporter: at most one pending report per sensor" },
    { id: "E-05", title: "A report is a delay from the change, not a periodic tick" },
  ],
};

/** Scenario groups whose Report section carries the golden-trace note (Requirement 16.7). */
const GOLDEN_TRACE_GROUPS: ReadonlySet<string> = new Set(["S2", "S3"]);

const SAME_INSTANT = `same-instant order, not observable at the ±${TOLERANCE_MS} ms tolerance`;

/** Rows not validated against real HA by this spec (Requirement 15.6). */
const NOT_VALIDATED: readonly RegisterRow[] = [
  row("R-06", "later scope"),
  row("R-07", "later scope"),
  row("R-09", "later scope"),
  row("R-11", "later scope"),
  row("R-13", "later scope"),
  row("R-20", SAME_INSTANT),
  row("R-22", SAME_INSTANT),
  row("R-34", "later scope"),
  row("R-37", SAME_INSTANT),
];

// ---------------------------------------------------------------------------
// Formatting helpers (pure)
// ---------------------------------------------------------------------------

const NOT_RUN = "not run";
const NOT_RECORDED = "not recorded";

function byCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Single-line JSON with sorted keys at every level. */
function canonicalJson(value: unknown): string {
  const text = JSON.stringify(value, (_k, v: unknown) => {
    if (!isRecord(v)) return v;
    const sorted: Record<string, unknown> = {};
    for (const k of Object.keys(v).sort(byCodeUnit)) sorted[k] = v[k];
    return sorted;
  });
  return typeof text === "string" ? text : String(value);
}

/** A Markdown table cell: no line breaks, `|` escaped. */
function cell(text: string): string {
  return text.replace(/\r?\n/g, " ").replace(/\|/g, "\\|");
}

/** Inline code that survives backticks in the content. */
function code(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(longest + 1);
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
}

/** A fenced block whose fence is longer than any backtick run in the content. */
function fenced(lang: string, text: string): string[] {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  const body = text.replace(/\r\n/g, "\n").replace(/\n+$/, "");
  return [`${fence}${lang}`, ...body.split("\n"), fence];
}

function posix(path: string): string {
  return path.replace(/\\/g, "/");
}

function link(label: string, target: string): string {
  return `[${label.replace(/[[\]]/g, "\\$&")}](${encodeURI(target)})`;
}

function formatValue(v: number | string): string {
  return typeof v === "number" ? String(v) : JSON.stringify(v);
}

function formatEntry(e: SeqEntry | undefined): string {
  return e === undefined ? "none" : `${formatValue(e.value)} @ ${e.offsetMs} ms`;
}

function formatSequences(seqs: EntitySequences): string {
  const ids = Object.keys(seqs).sort(byCodeUnit);
  if (ids.length === 0) return "no entity recorded";
  return ids
    .map((id) => {
      const seq = seqs[id] ?? [];
      const body = seq.length === 0 ? "no change" : seq.map((e) => formatEntry(e)).join(", ");
      return `${code(id)}: ${body}`;
    })
    .join("; ");
}

/** The Scenario group used by the register table: `s2-restart` → `S2`. */
function groupOf(id: string): string {
  const head = id.split("-")[0] ?? id;
  return head.toUpperCase();
}

function comparisonOf(run: LoadedRun, detail: RunDetail | undefined): Comparison | undefined {
  return run.comparison ?? detail?.recordedComparison;
}

// ---------------------------------------------------------------------------
// Diff-position evidence (Requirement 14.2)
// ---------------------------------------------------------------------------

interface HaTraceEntry {
  automation: string;
  file: string;
  path: string;
  offsetMs: number;
  detail: string;
}

/** Every timestamped step of an HA_Trace, with its offset from T0. */
function haTraceEntries(t: HaTraceFile, t0Ms: number): HaTraceEntry[] {
  const out: HaTraceEntry[] = [];
  const trace = isRecord(t.trace) ? t.trace : undefined;
  if (trace === undefined) return out;
  const ts = isRecord(trace.timestamp) ? trace.timestamp : undefined;
  if (ts !== undefined) {
    for (const key of ["start", "finish"]) {
      const iso = ts[key];
      if (typeof iso !== "string") continue;
      const ms = Date.parse(iso);
      if (!Number.isFinite(ms)) continue;
      out.push({ automation: t.automation, file: t.file, path: `run ${key}`, offsetMs: ms - t0Ms, detail: "" });
    }
  }
  const steps = isRecord(trace.trace) ? trace.trace : undefined;
  if (steps !== undefined) {
    for (const path of Object.keys(steps).sort(byCodeUnit)) {
      const list = steps[path];
      if (!Array.isArray(list)) continue;
      for (const step of list) {
        if (!isRecord(step) || typeof step.timestamp !== "string") continue;
        const ms = Date.parse(step.timestamp);
        if (!Number.isFinite(ms)) continue;
        const detail: Record<string, unknown> = {};
        for (const k of ["result", "error", "changed_variables"]) if (step[k] !== undefined) detail[k] = step[k];
        out.push({
          automation: t.automation,
          file: t.file,
          path,
          offsetMs: ms - t0Ms,
          detail: Object.keys(detail).length === 0 ? "" : canonicalJson(detail),
        });
      }
    }
  }
  return out;
}

function diffWindow(d: DiffEntry): { lo: number; hi: number } {
  const offsets = [d.ha?.offsetMs, d.hp?.offsetMs].filter((o): o is number => typeof o === "number");
  if (offsets.length === 0) return { lo: 0, hi: 0 };
  return { lo: Math.min(...offsets) - TOLERANCE_MS, hi: Math.max(...offsets) + TOLERANCE_MS };
}

function evidenceLines(d: DiffEntry, run: LoadedRun, detail: RunDetail | undefined, runRel: string): string[] {
  const { lo, hi } = diffWindow(d);
  const lines: string[] = [`  - HA_Trace entries from ${lo} ms to ${hi} ms after T0:`];

  const t0Iso = run.haRun?.t0HaIso;
  const t0Ms = typeof t0Iso === "string" ? Date.parse(t0Iso) : Number.NaN;
  if (detail?.haTraces === undefined) {
    lines.push(`    - ${NOT_RECORDED}`);
  } else if (!Number.isFinite(t0Ms)) {
    lines.push("    - T0 not recorded in `ha.json`, so HA_Trace entries cannot be placed");
  } else {
    const entries = [...detail.haTraces]
      .sort((a, b) => byCodeUnit(a.file, b.file))
      .flatMap((t) => haTraceEntries(t, t0Ms))
      .filter((e) => e.offsetMs >= lo && e.offsetMs <= hi)
      .sort((a, b) => a.offsetMs - b.offsetMs || byCodeUnit(a.file, b.file) || byCodeUnit(a.path, b.path));
    if (entries.length === 0) lines.push("    - none in this interval");
    for (const e of entries) {
      const tail = e.detail === "" ? "" : ` ${code(e.detail)}`;
      lines.push(
        `    - ${e.offsetMs} ms: ${code(e.automation)} ${code(e.path)}${tail} (${link(e.file, `${runRel}/${posix(e.file)}`)})`,
      );
    }
  }

  lines.push(`  - Hauntproof_Trace steps from ${lo} ms to ${hi} ms:`);
  const steps = detail?.hpTrace?.trace;
  if (steps === undefined) {
    lines.push(`    - ${NOT_RECORDED}`);
  } else {
    const inWindow = steps.filter((s) => typeof s.time === "number" && s.time >= lo && s.time <= hi);
    if (inWindow.length === 0) lines.push("    - none in this interval");
    for (const s of inWindow) lines.push(`    - step ${s.index}, ${s.time} ms: ${code(canonicalJson(s))}`);
  }
  return lines;
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

function artifactNames(run: LoadedRun, detail: RunDetail | undefined): string[] {
  if (detail?.artifacts !== undefined) return [...new Set(detail.artifacts.map(posix))].sort(byCodeUnit);
  const names = new Set<string>();
  if (run.haRun !== undefined) names.add("ha.json");
  const files = run.haRun?.files;
  if (files !== undefined) for (const f of [files.rawCapture, files.haTraces, files.generated, files.scenario]) names.add(posix(f));
  if (comparisonOf(run, detail) !== undefined) {
    for (const f of ["hauntproof-parameters.json", "hauntproof-trace.json", "comparison.json"]) names.add(f);
  }
  return [...names].sort(byCodeUnit);
}

function runStatusText(run: LoadedRun): string {
  return run.reason === null ? run.status : `${run.status} (${run.reason})`;
}

function haResultText(run: LoadedRun, detail: RunDetail | undefined, cmp: Comparison | undefined): string {
  if (run.status !== "completed") return NOT_RUN;
  const parts: string[] = [];
  if (detail?.sequences !== undefined) parts.push(formatSequences(detail.sequences.ha));
  if (cmp?.flips !== undefined) parts.push(`Flips: ${cmp.flips.ha.count} at [${cmp.flips.ha.offsets.join(", ")}] ms`);
  return parts.length === 0 ? NOT_RECORDED : parts.join("; ");
}

function hpResultText(run: LoadedRun, detail: RunDetail | undefined, cmp: Comparison | undefined): string {
  if (run.status !== "completed") return NOT_RUN;
  const parts: string[] = [];
  if (detail?.sequences !== undefined) parts.push(formatSequences(detail.sequences.hp));
  if (cmp?.flips !== undefined) parts.push(`Flips: ${cmp.flips.hp.count} at [${cmp.flips.hp.offsets.join(", ")}] ms`);
  return parts.length === 0 ? NOT_RECORDED : parts.join("; ");
}

function comparisonText(run: LoadedRun, cmp: Comparison | undefined): string {
  if (cmp === undefined) return run.status === "completed" ? "not compared" : NOT_RUN;
  const stale = run.comparison === undefined ? " (recorded earlier)" : "";
  return cmp.agree ? `agree${stale}` : `disagree (Diff entries: ${cmp.diff.length})${stale}`;
}

function definitionLines(def: ScenarioDefinition): string[] {
  const j = def.json;
  const lines: string[] = ["#### Definition", ""];
  lines.push(`Scenario_Hash: ${code(def.scenarioSha256)}`, "");
  lines.push("| Helper | Domain | Role | Initial |", "|---|---|---|---|");
  for (const h of j.helpers) lines.push(`| ${code(h.entityId)} | ${h.domain} | ${h.role} | ${code(h.initial)} |`);
  lines.push("");
  const params = Object.keys(j.params)
    .sort(byCodeUnit)
    .map((k) => `${k} = ${String((j.params as Record<string, unknown>)[k])}`);
  lines.push(`Physical_Parameters: ${params.length === 0 ? "none" : params.join(", ")}`, "");
  lines.push("Stimulus_Schedule:", "");
  for (const s of j.schedule.stimuli) lines.push(`- ${s.atMs} ms after T0: ${code(s.action)} on ${code(s.entityId)}`);
  lines.push(`- end of the Observation_Window: ${j.schedule.endMs} ms after T0`, "");
  lines.push("Scenario_Automations (the same bytes run on both sides):", "");
  lines.push(...fenced("yaml", def.automationsYaml), "");
  return lines;
}

function registerLines(group: string): string[] {
  const rows = REGISTER_BY_GROUP[group] ?? [];
  const env = ENV_DECISIONS_BY_GROUP[group] ?? [];
  const lines: string[] = ["#### Semantics_Register rows this Scenario tests", ""];
  if (rows.length === 0 && env.length === 0) return [...lines, "None.", ""];
  lines.push("| ID | Item |", "|---|---|");
  for (const r of rows) lines.push(`| ${r.id} | ${cell(r.title)}${r.note === undefined ? "" : ` (${r.note})`} |`);
  for (const r of env) lines.push(`| ${r.id} | ${cell(r.title)} (environment-model decision) |`);
  lines.push("");
  return lines;
}

function classificationLines(v: ScenarioVerdict): string[] {
  const c = v.classification;
  if (c === undefined) return ["Disagreement_Class: not classified yet (required before the Report is final)", ""];
  const lines = [`Disagreement_Class: ${code(c.class)}`, ""];
  if (c.assumptionId !== undefined) lines.push(`Assumption: ${code(c.assumptionId)}`, "");
  if (c.bugfixSpec !== undefined) {
    const target = /^bugfix-[\w-]+$/.test(c.bugfixSpec) ? `../.kiro/specs/${c.bugfixSpec}/` : c.bugfixSpec;
    lines.push(`Bugfix spec: ${link(c.bugfixSpec, target)}`, "");
  }
  lines.push("Evidence:", "", ...c.evidence.replace(/\r\n/g, "\n").split("\n").map((l) => `> ${l}`), "");
  return lines;
}

function disagreementLines(
  v: ScenarioVerdict,
  details: Readonly<Record<string, RunDetail | undefined>>,
  reportDir: string,
): string[] {
  const lines: string[] = [];
  for (const run of v.runs) {
    const detail = details[runKey(run.scenarioId, run.run)];
    const cmp = comparisonOf(run, detail);
    if (cmp === undefined || cmp.agree) continue;
    const runRel = posix(relative(reportDir, run.dir));
    const stale = run.comparison === undefined ? ` (recorded earlier; Run now ${runStatusText(run)})` : "";
    lines.push(`##### Disagreement in ${link(`run-${run.run}`, runRel)}${stale}`, "");
    if (cmp.flips !== undefined) {
      lines.push(
        `Flips: HA ${cmp.flips.ha.count} at [${cmp.flips.ha.offsets.join(", ")}] ms, ` +
          `Hauntproof ${cmp.flips.hp.count} at [${cmp.flips.hp.offsets.join(", ")}] ms`,
        "",
      );
    }
    if (cmp.diff.length === 0) lines.push("The Diff is empty; the Run disagrees on the Flip check only.", "");
    const sorted = [...cmp.diff].sort((a, b) => byCodeUnit(a.entityId, b.entityId) || a.position - b.position);
    for (const d of sorted) {
      lines.push(
        `- ${code(d.entityId)} position ${d.position}, ${d.kind}: HA ${formatEntry(d.ha)}, Hauntproof ${formatEntry(d.hp)}`,
      );
      lines.push(...evidenceLines(d, run, detail, runRel));
    }
    lines.push("");
  }
  return lines;
}

function scenarioLines(
  v: ScenarioVerdict,
  def: ScenarioDefinition | undefined,
  details: Readonly<Record<string, RunDetail | undefined>>,
  reportDir: string,
): string[] {
  const group = groupOf(v.id);
  const lines: string[] = [`### ${v.id}`, ""];
  const anyCompleted = v.runs.some((r) => r.status === "completed");

  lines.push(`Verdict: **${v.verdict}** (${v.completedRuns} completed and compared Runs)`, "");
  if (v.verdict === "disagree") lines.push(...classificationLines(v));

  if (def === undefined) {
    lines.push("Scenario_Definition: not loaded", "");
  } else {
    lines.push(...definitionLines(def));
    lines.push("#### Expected from HA docs", "", "Quotation from `07` §3.2, not a result:", "");
    lines.push(...def.json.expectedFromHaDocs.replace(/\r\n/g, "\n").split("\n").map((l) => `> ${l}`), "");
  }

  const digests = [...new Set(v.runs.map((r) => r.haRun?.imageDigest).filter((x): x is string => typeof x === "string"))].sort(byCodeUnit);
  const versions = [...new Set(v.runs.map((r) => r.haRun?.haVersion).filter((x): x is string => typeof x === "string"))].sort(byCodeUnit);
  lines.push("#### Environment", "");
  lines.push(`- Image_Digest: ${digests.length === 0 ? NOT_RUN : digests.map(code).join(", ")}`);
  lines.push(`- HA_Version: ${versions.length === 0 ? NOT_RUN : versions.map(code).join(", ")}`, "");

  lines.push("#### Results", "");
  lines.push("| Run | Status | HA result | Hauntproof result | Comparison |", "|---|---|---|---|---|");
  if (!anyCompleted && v.runs.length === 0) {
    lines.push(`| ${NOT_RUN} | ${NOT_RUN} | ${NOT_RUN} | ${NOT_RUN} | ${NOT_RUN} |`);
  } else if (!anyCompleted) {
    for (const run of v.runs) {
      lines.push(`| run-${run.run} | ${cell(runStatusText(run))} | ${NOT_RUN} | ${NOT_RUN} | ${NOT_RUN} |`);
    }
  } else {
    for (const run of v.runs) {
      const detail = details[runKey(run.scenarioId, run.run)];
      const cmp = comparisonOf(run, detail);
      lines.push(
        `| run-${run.run} | ${cell(runStatusText(run))} | ${cell(haResultText(run, detail, cmp))} | ` +
          `${cell(hpResultText(run, detail, cmp))} | ${cell(comparisonText(run, cmp))} |`,
      );
    }
  }
  lines.push("");
  if (v.notCompleted.length > 0) {
    lines.push("Runs not counted:", "");
    for (const n of v.notCompleted) lines.push(`- run-${n.run}: ${n.status} (${n.reason})`);
    lines.push("");
  }

  const disagreements = disagreementLines(v, details, reportDir);
  if (disagreements.length > 0) lines.push("#### Disagreements", "", ...disagreements);

  lines.push(...registerLines(group));

  lines.push("#### Known limitations", "");
  const limits = def === undefined ? [] : knownLimitations(def);
  if (def?.json.usesLux === true) lines.push(`- ${SENSOR_REPORTER_STATEMENT}`);
  for (const l of limits) lines.push(`- ${l}`);
  if (def?.json.usesLux !== true && limits.length === 0) lines.push("- None beyond the scope statements above.");
  lines.push("");

  if (GOLDEN_TRACE_GROUPS.has(group)) lines.push("#### Golden traces", "", GOLDEN_TRACE_NOTE, "");

  lines.push("#### Run_Record artifacts", "");
  if (v.runs.length === 0) {
    lines.push(`- ${NOT_RUN}`);
  } else {
    for (const run of v.runs) {
      const detail = details[runKey(run.scenarioId, run.run)];
      const runRel = posix(relative(reportDir, run.dir));
      const names = artifactNames(run, detail);
      const files = names.length === 0 ? "no artifact recorded" : names.map((n) => link(n, `${runRel}/${n}`)).join(", ");
      lines.push(`- ${link(`run-${run.run}`, runRel)}: ${files}`);
    }
  }
  lines.push("");
  return lines;
}

function summaryLines(summary: Summary, verdicts: readonly ScenarioVerdict[]): string[] {
  const lines: string[] = ["## Summary", ""];
  lines.push("| Scenario | Verdict | Completed Runs | Complete_Run_Set | Disagreement_Class |", "|---|---|---|---|---|");
  for (const v of verdicts) {
    const entry = summary.perScenario.find((e) => e.id === v.id);
    lines.push(
      `| ${v.id} | ${v.verdict} | ${v.completedRuns} | ${v.completeRunSet ? "yes" : "no"} | ${entry?.disagreementClass ?? ""} |`,
    );
  }
  lines.push("");
  lines.push(`- Scenarios run (N, P0 Scenarios with a Complete_Run_Set): ${summary.scenariosRun}`);
  lines.push(`- Scenarios that agree (M): ${summary.scenariosAgree}`);
  lines.push(
    `- Verdict disagree or not run: ${summary.disagreeOrNotRun.length === 0 ? "none" : summary.disagreeOrNotRun.join(", ")}`,
    "",
  );
  return lines;
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * The Report text. The agreement sentence appears only when at least one P0
 * Scenario has a Complete_Run_Set (3 completed Runs) and at least one agrees,
 * with M and N taken from `summarize(verdicts)` (Requirements 16.2, 16.4).
 */
export function renderReport(input: ReportInput, options: RenderOptions = {}): string {
  const verdicts = input.verdicts;
  const summary = summarize(verdicts);
  const details = input.details ?? {};
  const defsById = new Map(input.defs.map((d) => [d.json.id as string, d]));

  const lines: string[] = ["# Home Assistant agreement report", ""];
  if (options.preamble !== undefined && options.preamble.length > 0) lines.push(...options.preamble, "");
  lines.push(
    "Generated by the Agreement_Test from the Run_Records under `results/`. Every result value below comes " +
      "from a recorded Run; do not edit this file by hand.",
    "",
  );

  const showAgreement =
    options.omitAgreementSentence !== true && summary.scenariosRun >= 1 && summary.scenariosAgree >= 1;
  if (showAgreement) {
    lines.push(
      agreementSentence(summary),
      "",
      `${summary.scenariosAgree} of ${summary.scenariosRun} P0 scenarios with 3 completed Runs agree (\`summary.json\`).`,
      "",
    );
  } else {
    lines.push(options.noAgreementNote ?? "No agreement statement: no P0 Scenario has 3 completed Runs that agree.", "");
  }

  lines.push(...summaryLines(summary, verdicts));

  lines.push("## Scope", "");
  lines.push(`- ${SCOPE_STATEMENT}`);
  lines.push(`- ${SENSOR_REPORTER_STATEMENT}`);
  lines.push(`- ${A_ORD_STATEMENT}`);
  lines.push(`- Tolerance: ±${TOLERANCE_MS} ms on each offset from T0.`, "");

  lines.push("## Scenarios", "");
  for (const v of verdicts) lines.push(...scenarioLines(v, defsById.get(v.id), details, input.reportDir));

  lines.push("## Not validated against real HA by this spec", "");
  lines.push("| ID | Item | Reason |", "|---|---|---|");
  for (const r of NOT_VALIDATED) lines.push(`| ${r.id} | ${cell(r.title)} | ${r.note ?? ""} |`);
  lines.push("");

  lines.push("## Later scope", "");
  if (input.laterScope.length === 0) lines.push("- none");
  for (const id of input.laterScope) lines.push(`- ${id}: not run (later scope)`);
  lines.push("");

  if (options.appendix !== undefined && options.appendix.length > 0) lines.push(...options.appendix, "");

  return `${lines.join("\n").replace(/\n+$/, "")}\n`;
}

// ---------------------------------------------------------------------------
// Finalisation gates (task 7.3). Requirements 13.3, 14.3 to 14.7, 17.8, 17.13.
// ---------------------------------------------------------------------------

/** Assumption IDs `our_assumption` may name (Requirement 14.6). */
export const ASSUMPTION_ID_RE = /^(?:A-ORD(?:-2|-3)?|R-\d{2}|E-\d{2})$/;

/** A `bugfix-*` spec name, or a path to `.kiro/specs/bugfix-*` (Requirement 14.7). */
export const BUGFIX_SPEC_RE = /^(?:bugfix-[\w-]+|(?:.*\/)?\.kiro\/specs\/bugfix-[\w-]+\/?)$/;

export interface WriteReportInput extends ReportInput {
  /** What `resultsScan(validation/results)` returned; any entry is a match (Requirement 17.8). */
  resultsScanMatches: ReadonlyArray<string | ScanFileMatch>;
  /** The parsed `validation/secret-scan.json`, or null when it is absent (Requirement 17.13). */
  secretScanRecord: SecretScanRecord | null;
}

export interface WriteReportResult {
  /** The text of `REPORT.md`, final or marked "Not final". */
  text: string;
  /** From `summarize(verdicts)`; the content of `summary.json`. */
  summary: Summary;
  final: boolean;
  /** Empty exactly when `final` is true. */
  notFinalReasons: string[];
}

/** Whether the HA sides of a Scenario's Runs differ and its HA_Traces vary in time (Requirement 14.4). */
export interface NondeterminismEvidence {
  /** At least two completed Runs have recorded HA Entity_Sequences that are not identical. */
  haSidesDiffer: boolean;
  /** The same HA_Trace entry lies more than the Tolerance apart (from T0) in two Runs. */
  timingVariation: boolean;
}

function completedRunsWithDetail(
  v: ScenarioVerdict,
  details: Readonly<Record<string, RunDetail | undefined>>,
): Array<{ run: LoadedRun; detail: RunDetail | undefined }> {
  return v.runs
    .filter((r) => r.status === "completed")
    .map((run) => ({ run, detail: details[runKey(run.scenarioId, run.run)] }));
}

/**
 * Evidence for `ha_nondeterminism`, from the Scenario's own Runs only.
 * Timing variation: an HA_Trace entry (same automation, same step path, same
 * occurrence in time order) whose offset from T0 differs by more than
 * `TOLERANCE_MS` between two Runs, for example a delay finishing late. A
 * smaller spread cannot explain a Diff, because the Comparator already
 * tolerates it.
 */
export function nondeterminismEvidence(
  v: ScenarioVerdict,
  details: Readonly<Record<string, RunDetail | undefined>> = {},
): NondeterminismEvidence {
  const runs = completedRunsWithDetail(v, details);

  const haTexts = new Set(
    runs.flatMap(({ detail }) => (detail?.sequences === undefined ? [] : [canonicalJson(detail.sequences.ha)])),
  );
  const haSidesDiffer = haTexts.size >= 2;

  const spread = new Map<string, { min: number; max: number }>();
  for (const { run, detail } of runs) {
    const t0Iso = run.haRun?.t0HaIso;
    const t0Ms = typeof t0Iso === "string" ? Date.parse(t0Iso) : Number.NaN;
    if (detail?.haTraces === undefined || !Number.isFinite(t0Ms)) continue;
    const byKey = new Map<string, number[]>();
    for (const t of detail.haTraces) {
      for (const e of haTraceEntries(t, t0Ms)) {
        const k = `${e.automation}\u0000${e.path}`;
        const list = byKey.get(k) ?? [];
        list.push(e.offsetMs);
        byKey.set(k, list);
      }
    }
    for (const [k, offsets] of byKey) {
      offsets.sort((a, b) => a - b);
      offsets.forEach((ms, i) => {
        const key = `${k}\u0000${i}`;
        const s = spread.get(key);
        if (s === undefined) spread.set(key, { min: ms, max: ms });
        else spread.set(key, { min: Math.min(s.min, ms), max: Math.max(s.max, ms) });
      });
    }
  }
  const timingVariation = [...spread.values()].some((s) => s.max - s.min > TOLERANCE_MS);
  return { haSidesDiffer, timingVariation };
}

/**
 * Why the classification of a `disagree` Scenario does not meet the evidence
 * rules of Requirement 14; empty when it does, and for any other Verdict.
 */
export function classificationProblems(
  v: ScenarioVerdict,
  details: Readonly<Record<string, RunDetail | undefined>> = {},
): string[] {
  if (v.verdict !== "disagree") return [];
  const c = v.classification;
  if (c === undefined) {
    return [`${v.id}: Verdict disagree has no Disagreement_Class (results/${v.id}/classification.json)`];
  }
  const problems: string[] = [];
  if (c.class === "ha_nondeterminism") {
    const ev = nondeterminismEvidence(v, details);
    if (!ev.haSidesDiffer) {
      problems.push(
        `${v.id}: ha_nondeterminism needs HA sides that differ between the Scenario's Runs, but they are identical or not recorded; use our_bug or our_assumption`,
      );
    }
    if (!ev.timingVariation) {
      problems.push(
        `${v.id}: ha_nondeterminism needs HA_Traces with timing variation beyond ±${TOLERANCE_MS} ms between Runs, but none is shown; use our_bug or our_assumption`,
      );
    }
  }
  if (c.class === "our_assumption" && (c.assumptionId === undefined || !ASSUMPTION_ID_RE.test(c.assumptionId))) {
    problems.push(
      `${v.id}: our_assumption must name an assumption ID (A-ORD, A-ORD-2, A-ORD-3, R-xx or E-xx)` +
        (c.assumptionId === undefined ? "" : `, got ${JSON.stringify(c.assumptionId)}`),
    );
  }
  if (c.class === "our_bug" && (c.bugfixSpec === undefined || !BUGFIX_SPEC_RE.test(c.bugfixSpec))) {
    problems.push(
      `${v.id}: our_bug must link the bugfix-* spec opened for the bug` +
        (c.bugfixSpec === undefined ? "" : `, got ${JSON.stringify(c.bugfixSpec)}`),
    );
  }
  return problems;
}

/** The newest `finishedAtIso` of every loaded Run_Record, or undefined when none is recorded. */
function newestFinished(verdicts: readonly ScenarioVerdict[]): { iso: string; ms: number } | undefined {
  let newest: { iso: string; ms: number } | undefined;
  for (const v of verdicts) {
    for (const r of v.runs) {
      const iso = r.haRun?.finishedAtIso;
      if (typeof iso !== "string") continue;
      const ms = Date.parse(iso);
      if (Number.isFinite(ms) && (newest === undefined || ms > newest.ms)) newest = { iso, ms };
    }
  }
  return newest;
}

function secretScanReasons(record: SecretScanRecord | null, verdicts: readonly ScenarioVerdict[]): string[] {
  if (record === null) return ["History_Scan record `secret-scan.json` is missing; run `pnpm --filter @hauntproof/validation ha:scan-history`"];
  const reasons: string[] = [];
  if (record.matchCount > 0) {
    const where = record.locations.length === 0 ? "" : ` in ${[...record.locations].sort(byCodeUnit).join(", ")}`;
    reasons.push(`History_Scan found ${record.matchCount} Token_Like_String match(es)${where}`);
  }
  const scanMs = Date.parse(record.scanDateIso);
  if (!Number.isFinite(scanMs)) {
    reasons.push(`History_Scan date ${JSON.stringify(record.scanDateIso)} is not an ISO date`);
  } else {
    const newest = newestFinished(verdicts);
    if (newest !== undefined && scanMs < newest.ms) {
      reasons.push(`History_Scan of ${record.scanDateIso} is older than the newest Run_Record (finished ${newest.iso})`);
    }
  }
  return reasons;
}

function secretScanLines(record: SecretScanRecord | null): string[] {
  const lines: string[] = ["## Secret scan", ""];
  if (record === null) return [...lines, "No History_Scan record (`secret-scan.json`) was found."];
  lines.push(`- Command: ${code(record.command)}`);
  for (const g of record.gitCommands) lines.push(`- Git command: ${code(g)}`);
  lines.push(`- Scan date: ${record.scanDateIso}`);
  const result =
    record.matchCount === 0
      ? "no Token_Like_String found"
      : `${record.matchCount} match(es) in ${[...record.locations].sort(byCodeUnit).join(", ") || "unnamed locations"}`;
  lines.push(`- Result: ${result}`);
  lines.push(
    `- Tracked files under \`validation/results/\`: ${record.workingTree.matchCount} match(es)` +
      (record.workingTree.unreadable.length === 0 ? "" : `, unreadable: ${[...record.workingTree.unreadable].sort(byCodeUnit).join(", ")}`),
  );
  lines.push(`- Git history of \`validation/results/\`: ${record.history.matchCount} match(es)`);
  return lines;
}

/**
 * The Report with its finalisation gates. Pure: every input, including the
 * Results_Scan matches and the History_Scan record, is passed in by the caller.
 * When any gate refuses, the Report is marked "Not final" with the reasons and
 * leaves out the agreement sentence (Requirements 17.8, 17.13). The secret-scan
 * command, date and result are recorded in every Report that has a record.
 */
export function writeReport(input: WriteReportInput): WriteReportResult {
  const details = input.details ?? {};
  const reasons: string[] = [];

  const matchedFiles = [
    ...new Set(input.resultsScanMatches.map((m) => posix(typeof m === "string" ? m : m.file))),
  ].sort(byCodeUnit);
  if (matchedFiles.length > 0) reasons.push(`Results_Scan found a Token_Like_String in ${matchedFiles.join(", ")}`);

  reasons.push(...secretScanReasons(input.secretScanRecord, input.verdicts));
  for (const v of input.verdicts) reasons.push(...classificationProblems(v, details));

  const final = reasons.length === 0;
  const options: RenderOptions = { appendix: secretScanLines(input.secretScanRecord) };
  if (!final) {
    options.preamble = ["**Not final.** This Report cannot be finalised until these are resolved:", "", ...reasons.map((r) => `- ${r}`)];
    options.omitAgreementSentence = true;
    options.noAgreementNote = "No agreement statement: this Report is not final (see the reasons above).";
  }
  return { text: renderReport(input, options), summary: summarize(input.verdicts), final, notFinalReasons: reasons };
}

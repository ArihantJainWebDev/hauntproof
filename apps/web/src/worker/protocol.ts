/**
 * Versioned message protocol between the UI and the engine Web Worker
 * (haunted-twin-ui design). Payloads are structured-clone-safe data only: no
 * functions, DOM values or class instances. Shared by the worker and the client.
 */
import type { Assumptions, Budget, ExploredBound, Finding, FixReport, IR, InvestigationResult, Layout, ProposalEntry, TemplateName, TraceAnnotation } from "@hauntproof/engine";
/**
 * 2: `done` carries a causal annotation (M6) per finding.
 * 3: one `fix` request proposes every M7 template and re-verifies each applicable one,
 * streaming proposals, progress and one report per template. Older messages are rejected.
 */
export const PROTOCOL_VERSION = 3 as const;
type V = typeof PROTOCOL_VERSION;
/** The M6 annotation of one finding's counterexample, or why there is none. */
export type FindingAnnotation =
  | { findingId: string; ok: true; annotation: TraceAnnotation }
  | { findingId: string; ok: false; reason: string };
/**
 * What a fix check needs, all from one séance: the finding and its siblings, the IR and
 * the exact YAML text it was parsed from, the house spec, and the layout, budget and
 * assumptions the séance ran with. The worker derives the monitors from the spec.
 */
export interface FixRequestPayload {
  finding: Finding;
  findings: Finding[];
  ir: IR;
  yaml: string;
  spec: string;
  layout: Layout;
  budget: Budget;
  assumptions: Assumptions;
}
export type WorkerRequest =
  /** `environment: false` runs with the environment model off (the counterfactual of MWP-5b). Absent means on. */
  | { version: V; kind: "start"; runId: string; ir: IR; spec: string; layout: Layout; budget: Budget; environment?: boolean }
  | { version: V; kind: "cancel"; runId: string }
  | ({ version: V; kind: "fix"; requestId: string } & FixRequestPayload);
export type WorkerEvent =
  | { version: V; kind: "progress"; runId: string; sequences: number; elapsedMs: number }
  | { version: V; kind: "done"; runId: string; result: InvestigationResult; annotations: FindingAnnotation[] }
  | { version: V; kind: "timeout"; runId: string; bound: ExploredBound; assumptions: Assumptions }
  /** One entry per template, in engine order; applicable ones are re-verified next, in the same order. */
  | { version: V; kind: "fix-proposals"; requestId: string; entries: ProposalEntry[] }
  | { version: V; kind: "fix-progress"; requestId: string; templateName: TemplateName; sequences: number; seedIndex: number; totalRuns: number }
  | { version: V; kind: "fix-report"; requestId: string; templateName: TemplateName; report: FixReport }
  | { version: V; kind: "fix-template-failed"; requestId: string; templateName: TemplateName; message: string }
  /** Every applicable template has a report or a failure. */
  | { version: V; kind: "fix-done"; requestId: string }
  | { version: V; kind: "failed"; id: string; scope: "investigation" | "fix"; message: string };
export type ParsedEvent =
  | { ok: true; event: WorkerEvent }
  | { ok: false; reason: "version" | "malformed"; detail: string };
const TEMPLATE_NAMES: readonly string[] = ["restart_mode", "hysteresis", "for_stabilisation", "motion_clear_off"] satisfies readonly TemplateName[];
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isCount = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0;
const isId = (value: unknown) => typeof value === "string" && value.length > 0;
const isTemplateName = (value: unknown): value is TemplateName => typeof value === "string" && TEMPLATE_NAMES.includes(value);
function isBound(value: unknown): value is ExploredBound {
  return isObject(value) && isCount(value.sequences) && isCount(value.maxCommands) && Array.isArray(value.seeds) && value.seeds.every((s) => typeof s === "number") && typeof value.timedOut === "boolean";
}
function isAnnotations(value: unknown): value is FindingAnnotation[] {
  return Array.isArray(value) && value.every((item) => isObject(item) && isId(item.findingId) && (item.ok === true ? isObject(item.annotation) && Array.isArray(item.annotation.steps) : item.ok === false && typeof item.reason === "string"));
}
function isResult(value: unknown): value is InvestigationResult {
  return isObject(value) && Array.isArray(value.findings) && isBound(value.bound) && isObject(value.budget) && isObject(value.assumptions) && isObject(value.layout) && isObject(value.coverage) && typeof value.engineVersion === "string";
}
function isProposalEntry(value: unknown): value is ProposalEntry {
  if (!isObject(value) || !isTemplateName(value.templateName)) return false;
  if (value.applicable === false) return typeof value.reason === "string";
  return value.applicable === true && typeof value.diff === "string" && typeof value.patchedYaml === "string" && typeof value.rationale === "string"
    && Array.isArray(value.assumes) && value.assumes.every((a) => typeof a === "string") && isObject(value.target) && isObject(value.patchedIr);
}
const isOutcome = (value: unknown) => isObject(value) && (value.kind === "no_violation_in_bound" || value.kind === "ghost_persists" || value.kind === "new_ghost_introduced");
function isReport(value: unknown): value is FixReport {
  if (!isObject(value) || !isTemplateName(value.templateName)) return false;
  const fix = value.fixResult;
  return isObject(fix) && isOutcome(fix.outcome) && isOutcome(fix.replayedOriginal) && isBound(fix.bound) && typeof fix.diff === "string"
    && isOutcome(value.freshOutcome) && typeof value.verdictText === "string" && typeof value.patchedYaml === "string"
    && Array.isArray(value.preExistingGhosts) && Array.isArray(value.newGhosts) && Array.isArray(value.reverifySeeds);
}
/**
 * Validates the envelope of a message from the worker. It checks the version,
 * the kind, the identifiers and the fields the UI reads directly; nested engine
 * data is typed by the engine and is not re-validated field by field here.
 */
export function parseWorkerEvent(raw: unknown): ParsedEvent {
  if (!isObject(raw)) return { ok: false, reason: "malformed", detail: "not an object" };
  if (raw.version !== PROTOCOL_VERSION) return { ok: false, reason: "version", detail: `protocol version ${String(raw.version)}` };
  const bad = (detail: string): ParsedEvent => ({ ok: false, reason: "malformed", detail });
  const good = { ok: true, event: raw as WorkerEvent } as const;
  switch (raw.kind) {
    case "progress":
      return isId(raw.runId) && isCount(raw.sequences) && isCount(raw.elapsedMs) ? good : bad("progress fields");
    case "done":
      return isId(raw.runId) && isResult(raw.result) && isAnnotations(raw.annotations) ? good : bad("done fields");
    case "timeout":
      return isId(raw.runId) && isBound(raw.bound) && isObject(raw.assumptions) ? good : bad("timeout fields");
    case "fix-proposals":
      return isId(raw.requestId) && Array.isArray(raw.entries) && raw.entries.every(isProposalEntry) ? good : bad("fix-proposals fields");
    case "fix-progress":
      return isId(raw.requestId) && isTemplateName(raw.templateName) && isCount(raw.sequences) && isCount(raw.seedIndex) && isCount(raw.totalRuns) ? good : bad("fix-progress fields");
    case "fix-report":
      return isId(raw.requestId) && isTemplateName(raw.templateName) && isReport(raw.report) && raw.report.templateName === raw.templateName ? good : bad("fix-report fields");
    case "fix-template-failed":
      return isId(raw.requestId) && isTemplateName(raw.templateName) && typeof raw.message === "string" ? good : bad("fix-template-failed fields");
    case "fix-done":
      return isId(raw.requestId) ? good : bad("fix-done fields");
    case "failed":
      return isId(raw.id) && (raw.scope === "investigation" || raw.scope === "fix") && typeof raw.message === "string" ? good : bad("failed fields");
    default:
      return bad(`unknown kind ${String(raw.kind)}`);
  }
}

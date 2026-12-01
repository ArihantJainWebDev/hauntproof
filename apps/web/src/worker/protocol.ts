/**
 * Versioned message protocol between the UI and the engine Web Worker
 * (haunted-twin-ui design). Payloads are structured-clone-safe data only: no
 * functions, DOM values or class instances. Shared by the worker and the client.
 */
import type { Assumptions, Budget, ExploredBound, Finding, FixResult, FixTemplateId, IR, InvestigationResult, Layout, TraceAnnotation } from "@hauntproof/engine";

/** 2: `done` carries a causal annotation (M6) per finding. A version 1 message is rejected. */
export const PROTOCOL_VERSION = 2 as const;
type V = typeof PROTOCOL_VERSION;

/** The M6 annotation of one finding's counterexample, or why there is none. */
export type FindingAnnotation =
  | { findingId: string; ok: true; annotation: TraceAnnotation }
  | { findingId: string; ok: false; reason: string };

export type WorkerRequest =
  /** `environment: false` runs with the environment model off (the counterfactual of MWP-5b). Absent means on. */
  | { version: V; kind: "start"; runId: string; ir: IR; spec: string; layout: Layout; budget: Budget; environment?: boolean }
  | { version: V; kind: "cancel"; runId: string }
  | { version: V; kind: "fix"; requestId: string; finding: Finding; template: FixTemplateId; ir: IR; spec: string; budget: Budget }
  | { version: V; kind: "reverify"; requestId: string; fix: FixResult; spec: string; budget: Budget };

export type WorkerEvent =
  | { version: V; kind: "progress"; runId: string; sequences: number; elapsedMs: number }
  | { version: V; kind: "done"; runId: string; result: InvestigationResult; annotations: FindingAnnotation[] }
  | { version: V; kind: "timeout"; runId: string; bound: ExploredBound; assumptions: Assumptions }
  | { version: V; kind: "fix-result"; requestId: string; result: FixResult }
  | { version: V; kind: "failed"; id: string; scope: "investigation" | "fix" | "reverify"; message: string };

export type ParsedEvent =
  | { ok: true; event: WorkerEvent }
  | { ok: false; reason: "version" | "malformed"; detail: string };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isCount = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0;
const isId = (value: unknown) => typeof value === "string" && value.length > 0;

function isBound(value: unknown): value is ExploredBound {
  return isObject(value) && isCount(value.sequences) && isCount(value.maxCommands) && Array.isArray(value.seeds) && value.seeds.every((s) => typeof s === "number") && typeof value.timedOut === "boolean";
}

function isAnnotations(value: unknown): value is FindingAnnotation[] {
  return Array.isArray(value) && value.every((item) => isObject(item) && isId(item.findingId) && (item.ok === true ? isObject(item.annotation) && Array.isArray(item.annotation.steps) : item.ok === false && typeof item.reason === "string"));
}

function isResult(value: unknown): value is InvestigationResult {
  return isObject(value) && Array.isArray(value.findings) && isBound(value.bound) && isObject(value.budget) && isObject(value.assumptions) && isObject(value.layout) && isObject(value.coverage) && typeof value.engineVersion === "string";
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
  switch (raw.kind) {
    case "progress":
      return isId(raw.runId) && isCount(raw.sequences) && isCount(raw.elapsedMs) ? { ok: true, event: raw as WorkerEvent } : bad("progress fields");
    case "done":
      return isId(raw.runId) && isResult(raw.result) && isAnnotations(raw.annotations) ? { ok: true, event: raw as WorkerEvent } : bad("done fields");
    case "timeout":
      return isId(raw.runId) && isBound(raw.bound) && isObject(raw.assumptions) ? { ok: true, event: raw as WorkerEvent } : bad("timeout fields");
    case "fix-result":
      return isId(raw.requestId) && isObject(raw.result) ? { ok: true, event: raw as WorkerEvent } : bad("fix-result fields");
    case "failed":
      return isId(raw.id) && (raw.scope === "investigation" || raw.scope === "fix" || raw.scope === "reverify") && typeof raw.message === "string"
        ? { ok: true, event: raw as WorkerEvent }
        : bad("failed fields");
    default:
      return bad(`unknown kind ${String(raw.kind)}`);
  }
}

import type { Action, Condition, Diagnostic, IR, Opaque, Trigger } from "@hauntproof/engine";

export type MarkerSeverity = Diagnostic["severity"];

export interface GutterMarker {
  line: number;
  severity: MarkerSeverity;
  label: string;
  source: "parser" | "spec" | "coverage";
  mock: boolean;
}

/** The parser's CoverageItem reason for queued/parallel (ingest-and-ir REASON_MODE_APPROXIMATED). */
export const MODE_APPROXIMATED_REASON = "mode approximated as single";
export const MODE_APPROXIMATED_LABEL = "Mode approximated as single";
export const UNKNOWN_PREFIX = "Modelled as unknown (non-deterministic): ";
export const NO_OP_PREFIX = "Modelled as a no-op: ";

const SEVERITY_RANK: Record<MarkerSeverity, number> = { error: 0, warning: 1, info: 2 };

function opaqueConditions(condition: Condition): Opaque[] {
  switch (condition.kind) {
    case "opaque":
      return [condition];
    case "and":
    case "or":
    case "not":
      return condition.conditions.flatMap(opaqueConditions);
    default:
      return [];
  }
}

const opaqueTriggers = (triggers: Trigger[]) => triggers.filter((t): t is Opaque => t.kind === "opaque");
const opaqueActions = (actions: Action[]) => actions.filter((a): a is Opaque => a.kind === "opaque");

/** Removes repeated (line, label) pairs, keeping the first. Sorted by line, then severity. */
export function dedupeMarkers(markers: GutterMarker[]): GutterMarker[] {
  const seen = new Set<string>();
  const out: GutterMarker[] = [];
  for (const marker of markers) {
    const key = `${marker.line}\u0000${marker.label}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(marker);
  }
  return out.sort((a, b) => a.line - b.line || SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);
}

/** Markers for diagnostics that carry a range (YAML parser or house-spec check). */
export function diagnosticMarkers(diagnostics: Diagnostic[], source: GutterMarker["source"], mock: boolean): GutterMarker[] {
  return diagnostics.flatMap((d) => (d.range ? [{ line: d.range.start.line, severity: d.severity, label: d.message, source, mock }] : []));
}

/**
 * YAML editor markers (Req 3.3, 3.7–3.9): one per distinct (line, label) from
 * ranged diagnostics, opaque triggers and conditions, opaque actions, and
 * coverage items for approximated modes.
 */
export function gutterMarkers(ir: IR): GutterMarker[] {
  const markers = diagnosticMarkers(ir.diagnostics, "parser", false);
  const coverage = (node: Opaque, prefix: string): GutterMarker[] =>
    node.range ? [{ line: node.range.start.line, severity: "warning", label: `${prefix}${node.reason}`, source: "coverage", mock: false }] : [];
  for (const automation of ir.automations) {
    for (const node of opaqueTriggers(automation.triggers)) markers.push(...coverage(node, UNKNOWN_PREFIX));
    for (const node of automation.conditions.flatMap(opaqueConditions)) markers.push(...coverage(node, UNKNOWN_PREFIX));
    for (const node of opaqueActions(automation.actions)) markers.push(...coverage(node, NO_OP_PREFIX));
  }
  for (const item of ir.coverage.unsupported) {
    if (item.reason === MODE_APPROXIMATED_REASON && item.range) {
      markers.push({ line: item.range.start.line, severity: "warning", label: MODE_APPROXIMATED_LABEL, source: "coverage", mock: false });
    }
  }
  return dedupeMarkers(markers);
}

/**
 * Independent reference for Property 1: walks the IR generically and records
 * every opaque node by the array it sits in, instead of following the typed shape.
 */
export function referenceMarkers(ir: IR): Array<{ line: number; label: string }> {
  const pairs = new Map<string, { line: number; label: string }>();
  const add = (line: number, label: string) => pairs.set(`${line}\u0000${label}`, { line, label });
  for (const d of ir.diagnostics) if (d.range) add(d.range.start.line, d.message);
  const walk = (value: unknown, inActions: boolean) => {
    if (Array.isArray(value)) {
      value.forEach((item) => walk(item, inActions));
      return;
    }
    if (typeof value !== "object" || value === null) return;
    const node = value as Record<string, unknown>;
    if (node.kind === "opaque") {
      const range = node.range as { start: { line: number } } | undefined;
      if (range) add(range.start.line, `${inActions ? NO_OP_PREFIX : UNKNOWN_PREFIX}${String(node.reason)}`);
      return;
    }
    for (const [key, child] of Object.entries(node)) walk(child, inActions || key === "actions");
  };
  for (const automation of ir.automations) {
    walk(automation.triggers, false);
    walk(automation.conditions, false);
    walk(automation.actions, true);
  }
  for (const item of ir.coverage.unsupported) {
    if (item.reason === MODE_APPROXIMATED_REASON && item.range) add(item.range.start.line, MODE_APPROXIMATED_LABEL);
  }
  return [...pairs.values()];
}

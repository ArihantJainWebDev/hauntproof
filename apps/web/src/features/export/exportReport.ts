import type { Assumptions, Budget, Counterexample, Coverage, ExploredBound, Finding, InvestigationResult, TraceAnnotation } from "@hauntproof/engine";
import type { AnnotationMap } from "../../services/types";
import { assumptionRows, boundRows, A_ORD_TEXT } from "../../components/AssumptionsPanel";
import { GHOST_LABEL } from "../../components/GhostGlyph";
import { caseNumber } from "../investigation/FindingCard";
import { eventLabel } from "../replay/traceProjection";

export const REPORT_FORMAT = "hauntproof-report" as const;
/** 2: adds `annotations`, the engine's step explanations (M6) by finding id. */
export const REPORT_VERSION = 2 as const;
export const MARKDOWN_FILENAME = "hauntproof-report.md";
export const JSON_FILENAME = "hauntproof-report.json";
/** Patched automations from a fix template. Fixed name, never derived from user text (Req 6.7). */
export const PATCHED_YAML_FILENAME = "hauntproof-patched-automations.yaml";

export const LIMITATIONS = [
  "Results come from a simulation of Home Assistant automation timing and a simple room-light model, not from your real house.",
  "A finding is a replayable sequence that breaks a house rule under the stated assumptions. No finding means none was found within the explored bound, nothing more.",
  "Constructs listed under coverage as not modelled were treated as unknown (triggers, conditions) or as doing nothing (actions).",
];

export interface Report {
  format: typeof REPORT_FORMAT;
  version: typeof REPORT_VERSION;
  /** True when the result came from the labelled development mock. */
  mock: boolean;
  engineVersion: string;
  budget: Budget;
  bound: ExploredBound;
  assumptions: Assumptions;
  coverage: Coverage;
  findings: Finding[];
  /** The engine's explanation of each counterexample step (M6), by finding id. A finding without one is absent. */
  annotations: Record<string, TraceAnnotation>;
  limitations: string[];
}

export function buildReport(result: InvestigationResult, mock: boolean, annotations: AnnotationMap = {}): Report {
  const explained: Record<string, TraceAnnotation> = {};
  for (const finding of result.findings) {
    const entry = annotations[finding.id];
    if (entry?.ok) explained[finding.id] = entry.annotation;
  }
  return {
    format: REPORT_FORMAT,
    version: REPORT_VERSION,
    mock,
    engineVersion: result.engineVersion,
    budget: result.budget,
    bound: result.bound,
    assumptions: result.assumptions,
    coverage: result.coverage,
    findings: result.findings,
    annotations: explained,
    limitations: LIMITATIONS,
  };
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isNumber = (v: unknown) => typeof v === "number" && Number.isFinite(v);

/** Schema check for an exported or imported report. */
export function isReport(value: unknown): value is Report {
  if (!isObject(value)) return false;
  const { budget, bound, coverage, findings } = value;
  return value.format === REPORT_FORMAT
    && value.version === REPORT_VERSION
    && typeof value.mock === "boolean"
    && typeof value.engineVersion === "string"
    && isObject(budget) && ["numRuns", "maxCommands", "timeoutMs", "seed"].every((k) => isNumber(budget[k]))
    && isObject(bound) && isNumber(bound.sequences) && isNumber(bound.maxCommands) && Array.isArray(bound.seeds) && typeof bound.timedOut === "boolean"
    && isObject(value.assumptions)
    && isObject(coverage) && isNumber(coverage.supported) && isNumber(coverage.total) && Array.isArray(coverage.unsupported)
    && Array.isArray(findings) && findings.every((f) => isObject(f) && typeof f.id === "string" && typeof f.title === "string" && isObject(f.counterexample) && Array.isArray((f.counterexample as Record<string, unknown>).trace))
    && isObject(value.annotations) && Object.values(value.annotations).every((a) => isObject(a) && Array.isArray(a.steps))
    && Array.isArray(value.limitations) && value.limitations.every((l) => typeof l === "string");
}

export type Serialized = { ok: true; text: string } | { ok: false; reason: string };

/** Versioned JSON. Rejects data that is incomplete or does not survive a JSON round trip. */
export function reportJson(report: Report): Serialized {
  const text = JSON.stringify(report, null, 2);
  const reparsed: unknown = JSON.parse(text);
  if (!isReport(reparsed)) return { ok: false, reason: "The result is incomplete, so it was not exported." };
  if (JSON.stringify(reparsed) !== JSON.stringify(report)) return { ok: false, reason: "The result contains values JSON cannot hold, so it was not exported." };
  return { ok: true, text: `${text}\n` };
}

/** Escapes Markdown syntax in user-derived text so it stays literal. */
export function md(text: string): string {
  return text.replace(/[\\`*_{}[\]()#+\-.!|<>~]/g, (c) => `\\${c}`).replace(/\r?\n/g, " ");
}

const code = (text: string) => `\`${text.replace(/`/g, "'")}\``;

function commandText(cx: Counterexample) {
  return cx.commands.map((command, i) => `${i + 1}. ${code(JSON.stringify(command))}`);
}

/** Deterministic Markdown report: same report in, same text out. */
export function reportMarkdown(report: Report): string {
  const out: string[] = ["# Hauntproof report", ""];
  if (report.mock) out.push("> **Mock data.** This report was made from labelled development data. It is not an engine result.", "");
  out.push(
    `- Engine: ${code(report.engineVersion)}`,
    `- Budget: ${report.budget.numRuns} sequences, ≤${report.budget.maxCommands} events each, ${report.budget.timeoutMs} ms limit, seed ${report.budget.seed}`,
    `- Explored: ${report.bound.sequences} sequences of ≤${report.bound.maxCommands} events, seeds ${report.bound.seeds.join(", ")}${report.bound.timedOut ? ", stopped by the time limit" : ""}`,
    `- Coverage: ${report.coverage.supported}/${report.coverage.total} constructs modelled`,
    "",
    `## Findings (${report.findings.length})`,
    "",
  );
  if (report.findings.length === 0) {
    out.push(`No ghosts found in ${report.bound.sequences} sequences of ≤${report.bound.maxCommands} events. That is a bound, not a proof.`, "");
  }
  report.findings.forEach((finding, i) => {
    const cx = finding.counterexample;
    out.push(
      `### ${caseNumber(i)}: ${GHOST_LABEL[finding.ghostClass]}`,
      "",
      md(finding.title),
      "",
      `- Rule broken: ${md(finding.violation.sentence)}`,
      `- First violation: step ${finding.violation.stepIndex + 1}, ${finding.violation.time} ms`,
      `- Automations: ${finding.involvedAutomationIds.map(code).join(", ")}`,
      `- Replay: seed ${cx.seed}, path ${code(cx.path)}${cx.locallyMinimal === true ? ", locally minimal (removing any step makes the ghost disappear)" : ""}`,
      "",
      "Commands:",
      "",
      ...commandText(cx),
      "",
      `Causal steps, up to the first violation${report.annotations[finding.id] ? " (explanations from the engine)" : ""}:`,
      "",
      ...cx.trace.slice(0, finding.violation.stepIndex + 1).map((step, position) => {
        const note = report.annotations[finding.id]?.steps[position];
        if (note) return `${step.index + 1}. ${step.time} ms, ${step.channel}: ${md(note.line)}${step.index === finding.violation.stepIndex ? " **first violation**" : ""}`;
        const why = step.cause ? ` (why: ${code(step.cause.automationId)}, ${md(step.cause.triggerDescription)}, ${step.cause.runOutcome})` : "";
        const lux = step.lux ? `; ${md(step.lux.area)} lux ${step.lux.old} → ${step.lux.new}` : "";
        return `${step.index + 1}. ${step.time} ms, ${step.channel}: ${md(eventLabel(step))}${lux}${why}${step.index === finding.violation.stepIndex ? " **first violation**" : ""}`;
      }),
      "",
      ...(cx.trace.length > finding.violation.stepIndex + 1
        ? [`The trace continues for ${cx.trace.length - finding.violation.stepIndex - 1} more steps after the violation; the JSON report has all of them.`, ""]
        : []),
    );
  });
  out.push("## Coverage", "");
  if (report.coverage.unsupported.length === 0) out.push("Every parsed construct is modelled.", "");
  else out.push(...report.coverage.unsupported.map((item) => `- ${code(item.automationId)}: ${md(item.reason)}${item.range ? ` (line ${item.range.start.line})` : ""}`), "");
  out.push("## Assumptions", "", `- ${A_ORD_TEXT}`, ...assumptionRows(report.assumptions).map(([k, v]) => `- ${k}: ${v}`), "");
  out.push("## Explored bound", "", ...boundRows(report.bound).map(([k, v]) => `- ${k}: ${v}`), "");
  out.push("## Limitations", "", ...report.limitations.map((l) => `- ${l}`), "");
  return out.join("\n");
}

/** Saves text with a fixed, safe filename. Nothing leaves the browser. */
export function downloadText(filename: typeof MARKDOWN_FILENAME | typeof JSON_FILENAME | typeof PATCHED_YAML_FILENAME, text: string, mime: string) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

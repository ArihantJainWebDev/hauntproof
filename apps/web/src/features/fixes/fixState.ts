/**
 * Fix-check state for one finding (haunted-twin-ui 7.1): a request ID, then one typed
 * state per template. Pure; FixPanel feeds it the service's events.
 */
import type { FixProgress, FixProposal, FixReport, TemplateName } from "@hauntproof/engine";
import type { FixEvent } from "../../services/types";
export type TemplateState =
  | { templateName: TemplateName; status: "not_applicable"; reason: string }
  | { templateName: TemplateName; status: "queued"; proposal: FixProposal }
  /** `progress` is null until the engine reports the first counter for this template. */
  | { templateName: TemplateName; status: "verifying"; proposal: FixProposal; progress: FixProgress | null }
  | { templateName: TemplateName; status: "verified"; proposal: FixProposal; report: FixReport }
  | { templateName: TemplateName; status: "failed"; proposal: FixProposal; message: string };
export type FixCheckState =
  | { status: "idle" }
  | { status: "proposing"; requestId: number }
  | { status: "checking" | "done"; requestId: number; templates: TemplateState[] }
  /** `templates` keeps every report that arrived before the check stopped. */
  | { status: "failed"; requestId: number; message: string; templates: TemplateState[] };
export type FixAction =
  | { type: "start"; requestId: number }
  | { type: "event"; requestId: number; event: FixEvent };
export const FIX_STOPPED = "The check stopped before this template finished.";
/** The engine re-verifies applicable templates in order, so the first queued one is next. */
function startNext(templates: TemplateState[]): TemplateState[] {
  if (templates.some((t) => t.status === "verifying")) return templates;
  const next = templates.findIndex((t) => t.status === "queued");
  if (next < 0) return templates;
  return templates.map((t, i) => (i === next && t.status === "queued" ? { ...t, status: "verifying", progress: null } : t));
}
function update(templates: TemplateState[], name: TemplateName, change: (t: Extract<TemplateState, { proposal: FixProposal }>) => TemplateState): TemplateState[] {
  return templates.map((t) => (t.templateName === name && t.status !== "not_applicable" ? change(t) : t));
}
/** Marks every unfinished template as stopped. */
function stopOpen(templates: TemplateState[], message: string): TemplateState[] {
  return templates.map((t) => (t.status === "queued" || t.status === "verifying" ? { templateName: t.templateName, status: "failed", proposal: t.proposal, message } : t));
}
export function fixReducer(state: FixCheckState, action: FixAction): FixCheckState {
  if (action.type === "start") return { status: "proposing", requestId: action.requestId };
  // An event for an older request, or one after the check ended, changes nothing.
  if (state.status === "idle" || state.requestId !== action.requestId) return state;
  if (state.status === "done" || state.status === "failed") return state;
  const { event } = action;
  const templates = state.status === "checking" ? state.templates : [];
  switch (event.kind) {
    case "proposals": {
      if (state.status !== "proposing") return state;
      const initial: TemplateState[] = event.entries.map((entry) =>
        entry.applicable
          ? { templateName: entry.templateName, status: "queued", proposal: entry }
          : { templateName: entry.templateName, status: "not_applicable", reason: entry.reason },
      );
      return { status: "checking", requestId: state.requestId, templates: startNext(initial) };
    }
    case "progress":
      if (state.status !== "checking") return state;
      return { ...state, templates: update(templates, event.templateName, (t) => (t.status === "verifying" || t.status === "queued" ? { templateName: t.templateName, status: "verifying", proposal: t.proposal, progress: event.progress } : t)) };
    case "report":
      if (state.status !== "checking") return state;
      return { ...state, templates: startNext(update(templates, event.templateName, (t) => ({ templateName: t.templateName, status: "verified", proposal: t.proposal, report: event.report }))) };
    case "template-failed":
      if (state.status !== "checking") return state;
      return { ...state, templates: startNext(update(templates, event.templateName, (t) => ({ templateName: t.templateName, status: "failed", proposal: t.proposal, message: event.message }))) };
    case "done":
      return { status: "done", requestId: state.requestId, templates: stopOpen(templates, FIX_STOPPED) };
    case "failed":
      return { status: "failed", requestId: state.requestId, message: event.message, templates: stopOpen(templates, FIX_STOPPED) };
  }
}

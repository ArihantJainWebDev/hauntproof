import { useEffect, useReducer, useRef } from "react";
import type { Assumptions, Finding, FixProposal, FixReport, ReverifyOutcome, TemplateName } from "@hauntproof/engine";
import { CircleCheck, CircleSlash, Download, FilePen, Hourglass, Info, Play, RotateCcw, Square, TriangleAlert } from "lucide-react";
import { GHOST_LABEL } from "../../components/GhostGlyph";
import type { FixHandle, FixRequest, FixService } from "../../services/types";
import { PATCHED_YAML_FILENAME, downloadText } from "../export/exportReport";
import { applyUnifiedDiff } from "./applyDiff";
import { parseUnifiedDiff } from "./diff";
import { TEMPLATE_NAME, VERDICT_LABEL, freshOutcomeText, progressText, replayOutcomeText, type Verdict } from "./fixCopy";
import { fixReducer, type TemplateState } from "./fixState";
interface FixPanelProps {
  service: FixService;
  /** The séance this finding came from, or null when there is none to check against. */
  request: FixRequest | null;
  /** The current automations.yaml text; Apply and Download patch it with the fix diff. */
  yaml: string;
  /** Replaces the editor text with the patched YAML. Absent where editing is not possible. */
  onApply?: (patchedYaml: string, templateName: TemplateName) => void;
  /** Opens a counterexample returned by re-verification in the replay. */
  onReplay?: (finding: Finding) => void;
}
export const FIX_CANCELLED = "You stopped the fix check.";
export const FIX_NO_SEANCE = "Hold a séance first. Fixes are checked against the automations, house spec and budget of that séance.";
const VERDICT_STYLE: Record<Verdict, { Icon: typeof Info; tone: string }> = {
  no_violation_in_bound: { Icon: CircleCheck, tone: "text-ok border-ok/50" },
  ghost_persists: { Icon: TriangleAlert, tone: "text-ghost border-ghost/50" },
  new_ghost_introduced: { Icon: TriangleAlert, tone: "text-ghost border-ghost/50" },
};
/**
 * Fix proposals with bounded re-verification. Opening the tab starts one check: the
 * engine proposes every template, then re-verifies each applicable one in order.
 * Results for an older request are ignored, and leaving the tab stops the check.
 */
export function FixPanel({ service, request, yaml, onApply, onReplay }: FixPanelProps) {
  const [state, dispatch] = useReducer(fixReducer, { status: "idle" });
  const latest = useRef(0);
  const handle = useRef<FixHandle | null>(null);
  const run = () => {
    if (!request) return;
    handle.current?.cancel();
    const requestId = ++latest.current;
    dispatch({ type: "start", requestId });
    handle.current = service.start(request, (event) => {
      if (requestId === latest.current) dispatch({ type: "event", requestId, event });
    });
  };
  const stop = () => {
    handle.current?.cancel();
    handle.current = null;
    dispatch({ type: "event", requestId: latest.current, event: { kind: "failed", message: FIX_CANCELLED } });
  };
  useEffect(() => {
    if (service.available) run();
    return () => {
      latest.current += 1;
      handle.current?.cancel();
      handle.current = null;
    };
    // A new finding or séance invalidates the previous check.
  }, [service, request]);
  if (!service.available) {
    return <p className="rounded-[8px] border border-border bg-bg p-3 text-[13px] leading-5 text-text-2">{service.unavailableReason ?? "Fixes are not available in this build."}</p>;
  }
  if (!request) return <p className="rounded-[8px] border border-border bg-bg p-3 text-[13px] leading-5 text-text-2">{FIX_NO_SEANCE}</p>;
  const busy = state.status === "proposing" || state.status === "checking";
  const templates = state.status === "checking" || state.status === "done" || state.status === "failed" ? state.templates : [];
  const applicable = templates.filter((t) => t.status !== "not_applicable");
  const notApplicable = templates.filter((t): t is Extract<TemplateState, { status: "not_applicable" }> => t.status === "not_applicable");
  const summary = state.status === "proposing"
    ? "Checking which fix templates apply to this ghost…"
    : state.status === "checking"
      ? "Re-verifying the templates that apply…"
      : state.status === "done"
        ? `${templates.length} template${templates.length === 1 ? "" : "s"} checked, ${applicable.length} ${applicable.length === 1 ? "applies" : "apply"} to this ghost.`
        : "";
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p aria-live="polite" className="text-[13px] text-text-2">{summary}</p>
        {busy
          ? <button className="btn btn-secondary btn-sm" onClick={stop} type="button"><Square aria-hidden="true" size={16} strokeWidth={1.5} /> Stop</button>
          : <button className="btn btn-secondary btn-sm" onClick={run} type="button"><RotateCcw aria-hidden="true" size={16} strokeWidth={1.5} /> Re-run checks</button>}
      </div>
      {state.status === "failed" && (
        <p className="rounded-[8px] border border-ghost/50 bg-bg p-3 text-[13px] text-text" role="alert">{state.message} Re-run the checks to start again.</p>
      )}
      {state.status === "done" && applicable.length === 0 && <p className="text-[13px] text-text-2">No fix template applies to this ghost.</p>}
      {applicable.map((template) => (
        <FixCard
          assumptions={request.assumptions}
          finding={request.finding}
          isMock={service.isMock}
          key={template.templateName}
          numRuns={request.budget.numRuns}
          onApply={onApply}
          onReplay={onReplay}
          template={template}
          yaml={yaml}
        />
      ))}
      {notApplicable.length > 0 && (
        <section aria-label="Templates that do not apply" className="rounded-[8px] border border-border bg-bg p-3">
          <h3 className="text-[12px] font-semibold text-text">Templates that do not apply</h3>
          <ul className="mt-2 flex flex-col gap-2">
            {notApplicable.map((t) => (
              <li className="flex gap-2.5 text-[12px] leading-5 text-text-2" key={t.templateName}>
                <CircleSlash aria-hidden="true" className="mt-0.5 shrink-0" size={16} strokeWidth={1.5} />
                <span><span className="font-mono text-text">{TEMPLATE_NAME[t.templateName]}</span>: {t.reason}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
/** The finding to replay for an outcome that returned evidence, or null. */
export function outcomeFinding(original: Finding, templateName: TemplateName, outcome: ReverifyOutcome, label: string): Finding | null {
  if (outcome.kind === "new_ghost_introduced") return outcome.finding;
  if (outcome.kind !== "ghost_persists") return null;
  const counterexample = outcome.counterexample;
  return {
    ...original,
    id: `${original.id}:${templateName}:${label}`,
    title: `${original.title} (after ${TEMPLATE_NAME[templateName]})`,
    violation: counterexample.violation,
    counterexample,
  };
}
function Outcome({ label, text, evidence, replayLabel, onReplay }: { label: string; text: string; evidence: Finding | null; replayLabel: string; onReplay?: (finding: Finding) => void }) {
  return (
    <div className="min-w-0">
      <p className="text-[12px] leading-5 text-text-2"><span className="font-medium text-text">{label}:</span> {text}</p>
      {evidence && onReplay && (
        <button className="btn btn-ghost btn-sm mt-1" onClick={() => onReplay(evidence)} type="button">
          <Play aria-hidden="true" size={16} strokeWidth={1.5} /> {replayLabel}
        </button>
      )}
    </div>
  );
}
function chip(template: TemplateState): { label: string; Icon: typeof Info; tone: string } {
  switch (template.status) {
    case "verified": {
      const kind = template.report.fixResult.outcome.kind;
      return { label: VERDICT_LABEL[kind], ...VERDICT_STYLE[kind] };
    }
    case "verifying":
      return { label: "Re-verifying", Icon: Hourglass, tone: "text-text-2 border-border" };
    case "queued":
      return { label: "Waiting to re-verify", Icon: Hourglass, tone: "text-text-2 border-border" };
    case "failed":
      return { label: "Check failed", Icon: TriangleAlert, tone: "text-warn border-warn/50" };
    case "not_applicable":
      return { label: "Does not apply", Icon: CircleSlash, tone: "text-text-2 border-border" };
  }
}
interface FixCardProps {
  template: Extract<TemplateState, { proposal: FixProposal }>;
  finding: Finding;
  assumptions: Assumptions;
  numRuns: number;
  isMock: boolean;
  yaml: string;
  onApply?: (patchedYaml: string, templateName: TemplateName) => void;
  onReplay?: (finding: Finding) => void;
}
function FixCard({ template, finding, assumptions: a, numRuns, isMock, yaml, onApply, onReplay }: FixCardProps) {
  const { proposal, templateName } = template;
  const name = TEMPLATE_NAME[templateName];
  const { label, Icon, tone } = chip(template);
  const rows = parseUnifiedDiff(proposal.diff);
  return (
    <article aria-label={`${name}: ${label}`} className="overflow-hidden rounded-[8px] border border-border bg-bg" data-testid="fix-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
        <h3 className="font-mono text-[13px] text-text">{name}</h3>
        <span className="flex items-center gap-1.5">
          {isMock && <span className="chip h-5 px-2 text-[11px] text-warn"><Info aria-hidden="true" size={16} strokeWidth={1.5} /> Mock data</span>}
          <span className={`chip h-6 ${tone}`} data-testid="fix-verdict"><Icon aria-hidden="true" size={16} strokeWidth={1.5} /> {label}</span>
        </span>
      </div>
      <div className="flex flex-col gap-3 p-3">
        <table aria-label="YAML diff" className="w-full border-collapse font-mono text-[12px] leading-5">
          <thead className="sr-only"><tr><th>Old line</th><th>New line</th><th>Change</th></tr></thead>
          <tbody>
            {rows.filter((row) => row.kind !== "file").map((row, i) => (
              <tr className={row.kind === "add" ? "text-ok" : row.kind === "remove" ? "text-ghost" : row.kind === "hunk" ? "text-text-2" : "text-text"} key={i}>
                <td className="w-8 pr-2 text-right align-top tabular-nums text-text-2">{row.oldLine ?? ""}</td>
                <td className="w-8 pr-2 text-right align-top tabular-nums text-text-2">{row.newLine ?? ""}</td>
                <td className="whitespace-pre-wrap break-all">
                  <span aria-hidden="true">{row.kind === "add" ? "+ " : row.kind === "remove" ? "− " : "  "}</span>
                  <span className="sr-only">{row.kind === "add" ? "added: " : row.kind === "remove" ? "removed: " : ""}</span>
                  {row.text}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <section>
          <h4 className="text-[12px] font-semibold text-text">Why this might work</h4>
          <p className="mt-1 whitespace-pre-line text-[12px] leading-5 text-text-2">{proposal.rationale}</p>
        </section>
        <section>
          <h4 className="text-[12px] font-semibold text-text">What it assumes</h4>
          <ul className="mt-1 list-disc pl-4 text-[12px] leading-5 text-text-2">
            {proposal.assumes.map((item) => <li key={item}>{item}</li>)}
            <li>
              Model: sensor reports every {a.reportIntervalMs.toLocaleString("en")} ms, {a.deadbandLux} lx deadband, ambient {a.ambientLux.dark}/{a.ambientLux.dusk}/{a.ambientLux.day} lx, A-ORD ordering
              {a.environmentEnabled ? "" : ", room physics off"}.
            </li>
          </ul>
        </section>
        <section aria-label="Re-verification" className="flex flex-col gap-2 border-t border-border pt-3">
          {template.status === "queued" && <p className="text-[12px] leading-5 text-text-2">Waiting for the template before it to finish re-verifying.</p>}
          {template.status === "verifying" && (
            <p className="text-[12px] leading-5 text-text-2" data-testid="fix-progress">
              Re-verifying on the patch:{" "}
              <span className="font-mono tabular-nums text-text">
                {template.progress
                  ? progressText(template.progress.sequences, template.progress.totalRuns, template.progress.seedIndex, Math.max(1, Math.round(template.progress.totalRuns / numRuns)))
                  : "replaying the stored counterexample"}
              </span>
            </p>
          )}
          {template.status === "failed" && <p className="text-[12px] leading-5 text-warn" role="status">{template.message}</p>}
          {template.status === "verified" && <Verified finding={finding} onReplay={onReplay} report={template.report} templateName={templateName} />}
        </section>
        {template.status === "verified" && <UseFix name={name} onApply={onApply} report={template.report} templateName={templateName} yaml={yaml} />}
      </div>
    </article>
  );
}
function Verified({ report, templateName, finding, onReplay }: { report: FixReport; templateName: TemplateName; finding: Finding; onReplay?: (finding: Finding) => void }) {
  const fix = report.fixResult;
  return (
    <>
      <p className="text-[12px] leading-5 text-text" data-testid="fix-verdict-text">{report.verdictText}</p>
      <Outcome
        evidence={outcomeFinding(finding, templateName, fix.replayedOriginal, "replay")}
        label="Stored counterexample, replayed on the patch"
        onReplay={onReplay}
        replayLabel="Replay this counterexample"
        text={replayOutcomeText(fix.replayedOriginal)}
      />
      <Outcome
        evidence={report.freshOutcome.kind === "ghost_persists" ? outcomeFinding(finding, templateName, report.freshOutcome, "fresh") : null}
        label="Fresh search with the same budget"
        onReplay={onReplay}
        replayLabel="Replay the fresh counterexample"
        text={freshOutcomeText(report.freshOutcome, fix.bound, report.reverifySeeds)}
      />
      {report.newGhosts.length > 0 && (
        <div>
          <p className="text-[12px] font-medium text-ghost">New ghosts on the patch</p>
          <ul className="mt-1 flex flex-col gap-1">
            {report.newGhosts.map((ghost) => (
              <li className="flex flex-wrap items-center gap-2 text-[12px] leading-5 text-text-2" key={ghost.id}>
                <span>{GHOST_LABEL[ghost.ghostClass]}: {ghost.title}</span>
                {onReplay && <button className="btn btn-ghost btn-sm" onClick={() => onReplay(ghost)} type="button"><Play aria-hidden="true" size={16} strokeWidth={1.5} /> Replay the new ghost</button>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {report.preExistingGhosts.length > 0 && (
        <div>
          <p className="text-[12px] font-medium text-text">Other ghosts from the séance, still present</p>
          <ul className="mt-1 list-disc pl-4 text-[12px] leading-5 text-text-2">
            {report.preExistingGhosts.map((ghost) => <li key={ghost.id}>{GHOST_LABEL[ghost.ghostClass]}: {ghost.title}</li>)}
          </ul>
        </div>
      )}
    </>
  );
}
function UseFix({ report, templateName, name, yaml, onApply }: { report: FixReport; templateName: TemplateName; name: string; yaml: string; onApply?: (patchedYaml: string, templateName: TemplateName) => void }) {
  const patched = applyUnifiedDiff(yaml, report.fixResult.diff);
  const kind = report.fixResult.outcome.kind;
  return (
    <section aria-label={`Use the ${name} fix`} className="flex flex-col gap-2 border-t border-border pt-3">
      {patched.ok
        ? (
          <div className="flex flex-wrap gap-2">
            {onApply && <button className="btn btn-secondary btn-sm" onClick={() => onApply(patched.text, templateName)} type="button"><FilePen aria-hidden="true" size={16} strokeWidth={1.5} /> Apply to automations.yaml</button>}
            <button className="btn btn-secondary btn-sm" onClick={() => downloadText(PATCHED_YAML_FILENAME, patched.text, "application/yaml")} type="button"><Download aria-hidden="true" size={16} strokeWidth={1.5} /> Download patched YAML</button>
          </div>
        )
        : <p className="text-[12px] leading-5 text-warn" role="status">This fix cannot be applied to the current text. {patched.reason}</p>}
      {kind !== "no_violation_in_bound" && patched.ok && <p className="text-[12px] leading-5 text-text-2">Applying it does not remove this ghost: {VERDICT_LABEL[kind].toLowerCase()}.</p>}
    </section>
  );
}

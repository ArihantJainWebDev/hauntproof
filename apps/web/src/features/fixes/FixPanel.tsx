import { useEffect, useRef, useState } from "react";
import type { Budget, Finding, FixResult, IR, ReverifyOutcome } from "@hauntproof/engine";
import { CircleCheck, Download, FilePen, Info, Play, RotateCcw, TriangleAlert } from "lucide-react";
import type { FixService } from "../../services/types";
import { PATCHED_YAML_FILENAME, downloadText } from "../export/exportReport";
import { applyUnifiedDiff } from "./applyDiff";
import { parseUnifiedDiff } from "./diff";
import { TEMPLATE_NAME, VERDICT_LABEL, outcomeText, verdict, type Verdict } from "./fixCopy";

type FixState =
  | { status: "pending"; requestId: number }
  | { status: "done"; requestId: number; fixes: FixResult[] }
  | { status: "failed"; requestId: number };

interface FixPanelProps {
  service: FixService;
  finding: Finding;
  ir: IR;
  spec: string;
  budget: Budget;
  /** The automations.yaml text the IR came from; fixes are patched onto it. */
  yaml: string;
  /** Replaces the editor text with the patched YAML. Absent where editing is not possible. */
  onApply?: (patchedYaml: string, fix: FixResult) => void;
  /** Opens a counterexample returned by re-verification in the replay. */
  onReplay?: (finding: Finding) => void;
}

const VERDICT_STYLE: Record<Verdict, { Icon: typeof Info; tone: string }> = {
  no_violation_in_bound: { Icon: CircleCheck, tone: "text-ok border-ok/50" },
  ghost_persists: { Icon: TriangleAlert, tone: "text-ghost border-ghost/50" },
  new_ghost_introduced: { Icon: TriangleAlert, tone: "text-ghost border-ghost/50" },
};

/** Fix proposals with bounded re-verification. Results for an older request are ignored. */
export function FixPanel({ service, finding, ir, spec, budget, yaml, onApply, onReplay }: FixPanelProps) {
  const [state, setState] = useState<FixState | null>(null);
  const latest = useRef(0);

  const request = () => {
    const requestId = ++latest.current;
    setState({ status: "pending", requestId });
    service.propose(finding, ir, spec, budget).then(
      (fixes) => { if (requestId === latest.current) setState({ status: "done", requestId, fixes }); },
      () => { if (requestId === latest.current) setState({ status: "failed", requestId }); },
    );
  };

  useEffect(() => {
    if (service.available) request();
    return () => { latest.current += 1; };
    // A new finding, IR, spec or budget invalidates the previous request.
  }, [service, finding, ir, spec, budget]);

  if (!service.available) {
    return <p className="rounded-[8px] border border-border bg-bg p-3 text-[13px] leading-5 text-text-2">{service.unavailableReason ?? "Fixes are not available in this build."}</p>;
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <p aria-live="polite" className="text-[13px] text-text-2">
          {state?.status === "pending" ? "Checking fix templates against this ghost…" : state?.status === "done" ? `${state.fixes.length} template${state.fixes.length === 1 ? "" : "s"} checked.` : ""}
        </p>
        <button className="btn btn-secondary btn-sm" disabled={state?.status === "pending"} onClick={request} type="button"><RotateCcw aria-hidden="true" size={16} strokeWidth={1.5} /> Re-run checks</button>
      </div>
      {state?.status === "failed" && (
        <p className="rounded-[8px] border border-ghost/50 bg-bg p-3 text-[13px] text-text" role="alert">The fix check stopped before it finished. Re-run the checks.</p>
      )}
      {state?.status === "done" && state.fixes.length === 0 && (
        <p className="text-[13px] text-text-2">No fix template applies to this ghost.</p>
      )}
      {state?.status === "done" && state.fixes.map((fix) => <FixCard finding={finding} fix={fix} isMock={service.isMock} key={fix.template} onApply={onApply} onReplay={onReplay} yaml={yaml} />)}
    </div>
  );
}

/** The finding to replay for an outcome that returned evidence, or null. */
export function outcomeFinding(original: Finding, fix: FixResult, outcome: ReverifyOutcome, label: string): Finding | null {
  if (outcome.kind === "new_ghost_introduced") return outcome.finding;
  if (outcome.kind !== "ghost_persists") return null;
  const counterexample = outcome.counterexample;
  return {
    ...original,
    id: `${original.id}:${fix.template}:${label}`,
    title: `${original.title} (after ${TEMPLATE_NAME[fix.template]})`,
    violation: counterexample.violation,
    counterexample,
  };
}

function Outcome({ label, outcome, fix, finding, onReplay }: { label: string; outcome: ReverifyOutcome; fix: FixResult; finding: Finding; onReplay?: (finding: Finding) => void }) {
  const kind = outcome.kind;
  const { Icon, tone } = VERDICT_STYLE[kind];
  const evidence = onReplay ? outcomeFinding(finding, fix, outcome, label) : null;
  return (
    <div className="flex gap-2.5">
      <Icon aria-hidden="true" className={`mt-0.5 shrink-0 ${tone.split(" ")[0]}`} size={16} strokeWidth={1.5} />
      <div className="min-w-0 flex-1">
        <p className="text-[12px] leading-5 text-text-2"><span className="font-medium text-text">{label}:</span> {outcomeText(outcome, fix.bound)}</p>
        {evidence && onReplay && (
          <button className="btn btn-ghost btn-sm mt-1" onClick={() => onReplay(evidence)} type="button">
            <Play aria-hidden="true" size={16} strokeWidth={1.5} /> Replay {kind === "new_ghost_introduced" ? "the new ghost" : "this counterexample"}
          </button>
        )}
      </div>
    </div>
  );
}

interface FixCardProps {
  fix: FixResult;
  finding: Finding;
  isMock: boolean;
  yaml: string;
  onApply?: (patchedYaml: string, fix: FixResult) => void;
  onReplay?: (finding: Finding) => void;
}

function FixCard({ fix, finding, isMock, yaml, onApply, onReplay }: FixCardProps) {
  const v = verdict(fix);
  const patched = applyUnifiedDiff(yaml, fix.diff);
  const { Icon, tone } = VERDICT_STYLE[v];
  const rows = parseUnifiedDiff(fix.diff);
  const a = fix.assumptions;
  return (
    <article aria-label={`${TEMPLATE_NAME[fix.template]}: ${VERDICT_LABEL[v]}`} className="overflow-hidden rounded-[8px] border border-border bg-bg" data-testid="fix-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
        <h3 className="font-mono text-[13px] text-text">{TEMPLATE_NAME[fix.template]}</h3>
        <span className="flex items-center gap-1.5">
          {isMock && <span className="chip h-5 px-2 text-[11px] text-warn"><Info aria-hidden="true" size={16} strokeWidth={1.5} /> Mock data</span>}
          <span className={`chip h-6 ${tone}`} data-testid="fix-verdict"><Icon aria-hidden="true" size={16} strokeWidth={1.5} /> {VERDICT_LABEL[v]}</span>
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
          <p className="mt-1 text-[12px] leading-5 text-text-2">{fix.rationale}</p>
        </section>
        <section>
          <h4 className="text-[12px] font-semibold text-text">What it assumes</h4>
          <ul className="mt-1 list-disc pl-4 text-[12px] leading-5 text-text-2">
            {fix.assumes.map((item) => <li key={item}>{item}</li>)}
            <li>Model: sensor reports every {a.reportIntervalMs.toLocaleString("en")} ms, {a.deadbandLux} lx deadband, ambient {a.ambientLux.dark}/{a.ambientLux.dusk}/{a.ambientLux.day} lx, A-ORD ordering.</li>
          </ul>
        </section>
        <section aria-label="Re-verification" className="flex flex-col gap-2 border-t border-border pt-3">
          <Outcome finding={finding} fix={fix} label="Stored counterexample, replayed on the patch" onReplay={onReplay} outcome={fix.replayedOriginal} />
          <Outcome finding={finding} fix={fix} label="Fresh search with the same budget" onReplay={onReplay} outcome={fix.outcome} />
        </section>
        <section aria-label="Use this fix" className="flex flex-col gap-2 border-t border-border pt-3">
          {patched.ok
            ? (
              <div className="flex flex-wrap gap-2">
                {onApply && <button className="btn btn-secondary btn-sm" onClick={() => onApply(patched.text, fix)} type="button"><FilePen aria-hidden="true" size={16} strokeWidth={1.5} /> Apply to automations.yaml</button>}
                <button className="btn btn-secondary btn-sm" onClick={() => downloadText(PATCHED_YAML_FILENAME, patched.text, "application/yaml")} type="button"><Download aria-hidden="true" size={16} strokeWidth={1.5} /> Download patched YAML</button>
              </div>
            )
            : <p className="text-[12px] leading-5 text-warn" role="status">This fix cannot be applied to the current text. {patched.reason}</p>}
          {v !== "no_violation_in_bound" && patched.ok && <p className="text-[12px] leading-5 text-text-2">Applying it does not remove this ghost: {VERDICT_LABEL[v].toLowerCase()}.</p>}
        </section>
      </div>
    </article>
  );
}

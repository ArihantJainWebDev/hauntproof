import { useMemo } from "react";
import type { Finding, Layout, TraceStep } from "@hauntproof/engine";
import { PaneHeader } from "../../components/PaneHeader";
import { caseNumber } from "../investigation/FindingCard";
import { projectTrace } from "../replay/traceProjection";
import { Twin } from "../replay/Twin";

const EMPTY_TRACE: TraceStep[] = [];

interface TwinPaneProps {
  layout: Layout | null;
  finding: Finding | null;
  /** True while the YAML editor is empty (Req 14.1). */
  quiet: boolean;
  emptyAction: { label: string; onClick: () => void } | null;
}

export function TwinPane({ layout, finding, quiet, emptyAction }: TwinPaneProps) {
  const hauntedArea = finding?.counterexample.trace.find((step) => step.lux)?.lux?.area ?? null;
  const trace = finding?.counterexample.trace ?? EMPTY_TRACE;
  const violation = finding?.violation.stepIndex ?? 0;
  // The pane shows the first finding at its first violation; the replay drawer steps through it.
  const projection = useMemo(() => projectTrace(trace, layout, violation, violation), [trace, layout, violation]);
  return (
    <>
      <PaneHeader meta={layout ? `layout.json · ${layout.areas.length} rooms` : "no layout loaded"} title="Haunted twin" />
      <div className="flex flex-1 flex-col gap-4 p-4">
        {layout
          ? <>
            <Twin
              assumptions={finding?.counterexample.assumptions ?? null}
              finding={finding}
              label={finding ? `Haunted twin at the first violation of ${caseNumber(0)}` : `Haunted twin: ${layout.areas.length} ${layout.areas.length === 1 ? "room" : "rooms"} from layout.json`}
              layout={layout}
              projection={projection}
              trace={trace}
            />
            {finding && (
              <div className="rounded-[8px] border border-border bg-bg p-3.5">
                <p className="text-[12px] text-text-2">How {caseNumber(0)} travels</p>
                <ol aria-label={`Automations involved in ${caseNumber(0)}`} className="mt-2.5 flex flex-wrap items-center gap-y-2">
                  {finding.involvedAutomationIds.map((id, position) => (
                    <li className="flex items-center" key={id}>
                      {position > 0 && <span aria-hidden="true" className="flex items-center px-1.5"><span className="h-px w-4 border-t border-dashed border-env-lux" /><span className="mx-1.5 font-mono text-[11px] text-env-lux">{hauntedArea ?? "room"}</span><span className="h-px w-4 border-t border-dashed border-env-lux" /></span>}
                      <code className="rounded-[4px] border border-auto/30 px-1.5 py-0.5 font-mono text-[12px] text-auto">{id}</code>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </>
          : (
            <div className="flex h-full min-h-[320px] items-center justify-center rounded-[8px] border border-dashed border-border bg-bg p-6 text-center">
              <div className="max-w-[320px]">
                {quiet && <h2 className="mb-2 font-display text-[26px] leading-tight text-text">This house is suspiciously quiet.</h2>}
                <p className="text-[13px] leading-5 text-text-2">
                  {quiet ? "Load the Hollow House or paste your automations." : "The haunted twin appears here once a séance has a ghost to replay."}
                </p>
                {emptyAction && <button className="btn btn-secondary btn-sm mt-4" onClick={emptyAction.onClick} type="button">{emptyAction.label}</button>}
              </div>
            </div>
          )}
      </div>
      <p className="border-t border-border px-4 py-3 text-[12px] text-text-2">
        {finding ? "Select Replay on a finding to step through its causal chain." : "Replays play here once a séance finds a ghost."}
      </p>
    </>
  );
}

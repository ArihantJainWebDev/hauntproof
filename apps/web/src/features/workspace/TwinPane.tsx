import { useMemo } from "react";
import type { Finding, Layout, TraceAnnotation, TraceStep } from "@hauntproof/engine";
import { ArrowRight, Play } from "lucide-react";
import { GHOST_LABEL, GhostGlyph } from "../../components/GhostGlyph";
import { PaneHeader } from "../../components/PaneHeader";
import { caseNumber } from "../investigation/FindingCard";
import { annotateProjection, projectTrace } from "../replay/traceProjection";
import { Twin } from "../replay/Twin";
import { formatSeconds, hauntedAreaOf } from "../replay/twinModel";

const EMPTY_TRACE: TraceStep[] = [];

interface TwinPaneProps {
  layout: Layout | null;
  finding: Finding | null;
  /** True while the YAML editor is empty (Req 14.1). */
  quiet: boolean;
  emptyAction: { label: string; onClick: () => void } | null;
  /** Opens the replay drawer for the shown finding. */
  onReplay?: (finding: Finding) => void;
  /** The engine's step explanations for `finding` (M6), when it has them. */
  annotation?: TraceAnnotation;
}

export function TwinPane({ layout, finding, quiet, emptyAction, onReplay, annotation }: TwinPaneProps) {
  const hauntedArea = hauntedAreaOf(finding, layout);
  const trace = finding?.counterexample.trace ?? EMPTY_TRACE;
  const violation = finding?.violation.stepIndex ?? 0;
  // The pane shows the first finding at its first violation; the replay drawer steps through it.
  const projection = useMemo(() => annotateProjection(projectTrace(trace, layout, violation, violation, annotation?.initialStates), annotation?.steps[violation]), [trace, layout, violation, annotation]);
  const violationTime = trace[violation]?.time;
  return (
    <>
      <PaneHeader meta={layout ? `layout.json · ${layout.areas.length} rooms` : "no layout loaded"} title="Haunted twin" />
      <div className="flex flex-1 flex-col gap-4 p-4">
        {layout
          ? <>
            {finding && (
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
                <p className="flex items-center gap-2 text-[13px] font-medium text-ghost">
                  <GhostGlyph kind={finding.ghostClass} size={16} />
                  {caseNumber(0)} · {GHOST_LABEL[finding.ghostClass]}
                  <span className="font-normal text-text-2">at its first violation</span>
                </p>
                <p className="font-mono text-[12px] tabular-nums text-text-2">
                  step {violation + 1} of {trace.length}{violationTime !== undefined ? ` · ${formatSeconds(violationTime)}` : ""}
                </p>
              </div>
            )}
            <Twin
              annotation={annotation}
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
                      {position > 0 && (
                        <span aria-hidden="true" className="flex items-center px-1.5">
                          <span className="h-px w-4 border-t border-dashed border-env-lux" />
                          <span className="mx-1.5 rounded-full border border-env-lux/40 px-2 py-px font-mono text-[11px] text-env-lux">{hauntedArea ?? "room"}</span>
                          <ArrowRight className="text-env-lux" size={16} strokeWidth={1.5} />
                        </span>
                      )}
                      <code className="rounded-[4px] border border-auto/40 bg-surface px-1.5 py-0.5 font-mono text-[12px] text-auto">{id}</code>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </>
          : (
            <div className="flex h-full min-h-[320px] items-center justify-center rounded-[8px] border border-dashed border-border bg-bg p-6 text-center">
              <div className="max-w-[340px]">
                <TwinPlaceholder />
                {quiet && <h2 className="mb-2 mt-5 font-display text-[28px] leading-[32px] text-text">This house is suspiciously quiet.</h2>}
                <p className={`text-[13px] leading-5 text-text-2 ${quiet ? "" : "mt-5"}`}>
                  {quiet ? "Load the Hollow House or paste your automations." : "The haunted twin appears here once a séance has a ghost to replay."}
                </p>
                {emptyAction && <button className="btn btn-secondary btn-sm mt-4" onClick={emptyAction.onClick} type="button">{emptyAction.label}</button>}
              </div>
            </div>
          )}
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-border px-4 py-2.5">
        <p className="text-[12px] text-text-2">
          {finding ? "Step through the causal chain, one event at a time." : "Replays play here once a séance finds a ghost."}
        </p>
        {finding && onReplay && (
          <button className="btn btn-secondary btn-sm" onClick={() => onReplay(finding)} type="button">
            <Play aria-hidden="true" size={16} strokeWidth={1.5} /> Replay {caseNumber(0)}
          </button>
        )}
      </div>
    </>
  );
}

/** A blank floorplan outline: decoration for the empty state, hidden from assistive tech. */
function TwinPlaceholder() {
  return (
    <svg aria-hidden="true" className="mx-auto block" fill="none" height={72} viewBox="0 0 120 72" width={120}>
      <rect className="stroke-text-2" height={68} rx={3} strokeWidth={1.5} width={116} x={2} y={2} />
      <path className="stroke-border" d="M60 2v40M2 42h116M84 42v28" strokeWidth={1} />
      <path className="stroke-text-2" d="M36 42h12" strokeWidth={3} />
      <circle className="stroke-border" cx={30} cy={22} r={6} strokeWidth={1} />
      <circle className="stroke-border" cx={90} cy={22} r={6} strokeWidth={1} />
    </svg>
  );
}

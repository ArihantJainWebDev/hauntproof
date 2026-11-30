import type { Finding, TraceStep } from "@hauntproof/engine";
import { PaneHeader } from "../../components/PaneHeader";
import { caseNumber } from "../investigation/FindingCard";
import { CHANNEL } from "../replay/channels";
import { eventLabel } from "../replay/traceProjection";
import { formatSeconds } from "../replay/twinModel";

const EMPTY_TRACE: TraceStep[] = [];

/**
 * Overview of the first finding's trace, placed by simulated time. Markers open the
 * replay at their step; the keyboard path is the labelled Open button.
 */
export function TimelinePane({ finding, onOpen }: { finding: Finding | null; onOpen: (finding: Finding, index?: number) => void }) {
  const trace = finding?.counterexample.trace ?? EMPTY_TRACE;
  const end = Math.max(1, trace.at(-1)?.time ?? 1);
  return (
    <>
      <PaneHeader meta={finding ? `${trace.length} events · ${caseNumber(0)}` : "no trace yet"} title="Timeline" />
      <div className="px-4 py-3">
        {finding
          ? (
            <div className="relative h-9" data-testid="timeline-overview">
              <span aria-hidden="true" className="absolute left-0 right-0 top-1/2 h-px bg-border" />
              {trace.map((step, position) => (
                <button
                  aria-label={`Open the replay of ${caseNumber(0)} at step ${position + 1}, ${formatSeconds(step.time)}: ${eventLabel(step)}`}
                  className={`absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface hover:outline-2 hover:outline-accent ${step.index === finding.violation.stepIndex ? "bg-ghost" : CHANNEL[step.channel].dot}`}
                  key={step.index}
                  onClick={() => onOpen(finding, position)}
                  style={{ left: `${(step.time / end) * 100}%` }}
                  tabIndex={-1}
                  type="button"
                />
              ))}
            </div>
          )
          : <div aria-hidden="true" className="relative h-9"><span className="absolute left-0 right-0 top-1/2 border-t border-dashed border-border" /></div>}
        <div className="mt-1 flex justify-between gap-3 font-mono text-[11px] tabular-nums text-text-2">
          <span>0.0 s</span>
          {finding
            ? <button className="truncate font-sans text-[12px] text-accent underline-offset-2 hover:underline" onClick={() => onOpen(finding)} type="button">Open the replay of {caseNumber(0)}, {trace.length} events</button>
            : <span className="truncate">events appear as ticks after a séance</span>}
          <span>{finding ? `${(end / 1000).toFixed(1)} s` : "–"}</span>
        </div>
      </div>
    </>
  );
}

import type { Finding, TraceStep } from "@hauntproof/engine";
import { PaneHeader } from "../../components/PaneHeader";
import { caseNumber } from "../investigation/FindingCard";

const TICK: Record<TraceStep["channel"], string> = {
  env: "bg-accent",
  automation: "bg-auto",
  sensor: "bg-env-lux",
  state: "bg-text-2",
  timer: "bg-time",
};

/** Static overview of the first finding's trace. The interactive timeline lives in the replay drawer. */
export function TimelinePane({ finding, onOpen }: { finding: Finding | null; onOpen: (finding: Finding) => void }) {
  const trace = finding?.counterexample.trace ?? [];
  const end = Math.max(1, trace.at(-1)?.time ?? 1);
  return (
    <>
      <PaneHeader meta={finding ? `${trace.length} events · ${caseNumber(0)}` : "no trace yet"} title="Timeline" />
      <div className="px-4 py-3">
        {finding
          ? (
            <button aria-label={`Open the replay for ${caseNumber(0)}, ${trace.length} events`} className="group relative block h-9 w-full text-left" onClick={() => onOpen(finding)} type="button">
              <span aria-hidden="true" className="absolute left-0 right-0 top-1/2 h-px bg-border transition-colors duration-[120ms] group-hover:bg-text-2" />
              {trace.map((step) => (
                <span
                  aria-hidden="true"
                  className={`absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface ${step.index === finding.violation.stepIndex ? "bg-ghost" : TICK[step.channel]}`}
                  key={step.index}
                  style={{ left: `${(step.time / end) * 100}%` }}
                />
              ))}
            </button>
          )
          : <div aria-hidden="true" className="relative h-9"><span className="absolute left-0 right-0 top-1/2 border-t border-dashed border-border" /></div>}
        <div className="mt-1 flex justify-between gap-3 font-mono text-[11px] tabular-nums text-text-2">
          <span>0.0 s</span>
          <span className="truncate">{finding ? "env · automation · sensor · violation" : "events appear as ticks after a séance"}</span>
          <span>{finding ? `${(end / 1000).toFixed(1)} s` : "–"}</span>
        </div>
      </div>
    </>
  );
}

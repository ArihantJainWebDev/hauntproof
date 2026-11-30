import type { Finding, TraceStep } from "@hauntproof/engine";
import { Play } from "lucide-react";
import { PaneHeader } from "../../components/PaneHeader";
import { caseNumber } from "../investigation/FindingCard";
import { CHANNEL, CHANNEL_ORDER } from "../replay/channels";
import { eventLabel } from "../replay/traceProjection";
import { formatSeconds } from "../replay/twinModel";

const EMPTY_TRACE: TraceStep[] = [];
const LANE = 18;
const TICKS = [0, 0.25, 0.5, 0.75, 1];

const shortSeconds = (ms: number) => `${(ms / 1000).toLocaleString("en", { maximumFractionDigits: 1 })} s`;

/**
 * Overview of the first finding's trace: one lane per channel, markers placed by
 * simulated time. Markers open the replay at their step; the keyboard path is the
 * labelled Open button.
 */
export function TimelinePane({ finding, onOpen }: { finding: Finding | null; onOpen: (finding: Finding, index?: number) => void }) {
  const trace = finding?.counterexample.trace ?? EMPTY_TRACE;
  const end = Math.max(1, trace.at(-1)?.time ?? 1);
  const lanes = CHANNEL_ORDER.filter((channel) => trace.some((step) => step.channel === channel));
  const violation = finding ? trace.find((step) => step.index === finding.violation.stepIndex) : undefined;
  const at = (time: number) => `${(time / end) * 100}%`;
  return (
    <>
      <PaneHeader
        meta={finding
          ? <>
            <span className="font-mono tabular-nums">{trace.length} events · {caseNumber(0)}</span>
            <button aria-label={`Open the replay of ${caseNumber(0)}, ${trace.length} events`} className="btn btn-ghost btn-sm -mr-2 h-7 px-2 text-accent" onClick={() => onOpen(finding)} type="button">
              <Play aria-hidden="true" size={16} strokeWidth={1.5} />Open the replay
            </button>
          </>
          : "no trace yet"}
        title="Timeline"
      />
      <div className="flex gap-3 px-4 py-2.5">
        {finding && (
          <ul aria-hidden="true" className="hidden shrink-0 flex-col sm:flex">
            {lanes.map((channel) => {
              const { Icon, label, text } = CHANNEL[channel];
              return <li className={`flex items-center gap-1.5 text-[11px] leading-none ${text}`} key={channel} style={{ height: LANE }}><Icon size={16} strokeWidth={1.5} />{label}</li>;
            })}
          </ul>
        )}
        <div className="min-w-0 flex-1">
          {finding
            ? (
              <div className="relative mx-1.5" data-testid="timeline-overview" style={{ height: lanes.length * LANE }}>
                {lanes.map((channel, lane) => (
                  <span aria-hidden="true" className="absolute left-0 right-0 h-px bg-border" key={channel} style={{ top: lane * LANE + LANE / 2 }} />
                ))}
                {violation && <span aria-hidden="true" className="absolute -bottom-1 -top-1 w-px bg-ghost/60" style={{ left: at(violation.time) }} />}
                {trace.map((step, position) => {
                  const violates = step.index === finding.violation.stepIndex;
                  const lane = Math.max(0, lanes.indexOf(step.channel));
                  return (
                    <button
                      aria-label={`Open the replay of ${caseNumber(0)} at step ${position + 1}, ${formatSeconds(step.time)}: ${eventLabel(step)}`}
                      className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface transition-transform duration-[120ms] hover:scale-125 hover:outline-2 hover:outline-accent ${violates ? "z-10 h-3.5 w-3.5 bg-ghost" : `h-2.5 w-2.5 ${CHANNEL[step.channel].dot}`}`}
                      key={step.index}
                      onClick={() => onOpen(finding, position)}
                      style={{ left: at(step.time), top: lane * LANE + LANE / 2 }}
                      tabIndex={-1}
                      title={`${formatSeconds(step.time)} · ${eventLabel(step)}`}
                      type="button"
                    />
                  );
                })}
              </div>
            )
            : <div aria-hidden="true" className="relative h-9"><span className="absolute left-0 right-0 top-1/2 border-t border-dashed border-border" /></div>}
          <div aria-hidden={finding ? true : undefined} className="relative mx-1.5 mt-1.5 h-4 font-mono text-[11px] tabular-nums text-text-2">
            {finding
              ? TICKS.map((tick) => (
                <span className={`absolute top-0 whitespace-nowrap ${tick === 0 ? "" : tick === 1 ? "-translate-x-full" : "-translate-x-1/2"}`} key={tick} style={{ left: `${tick * 100}%` }}>{shortSeconds(tick * end)}</span>
              ))
              : <span className="absolute left-0 top-0 font-sans text-[12px]">Events appear as ticks after a séance.</span>}
          </div>
        </div>
      </div>
    </>
  );
}

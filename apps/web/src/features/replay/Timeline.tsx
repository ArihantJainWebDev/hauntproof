import { useEffect, useRef } from "react";
import type { TraceStep } from "@hauntproof/engine";
import { ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, Crosshair, Pause, Play } from "lucide-react";
import { CHANNEL, CHANNEL_ORDER } from "./channels";
import type { TraceProjection } from "./traceProjection";
import { formatSeconds } from "./twinModel";

export interface TimelineControls {
  playing: boolean;
  reducedMotion: boolean;
  onPlay: () => void;
  onPause: () => void;
  onStep: (delta: 1 | -1) => void;
  onHome: () => void;
  onEnd: () => void;
  /** Selects the first violating step. */
  onViolation?: () => void;
}

interface TimelineProps {
  trace: readonly TraceStep[];
  projection: TraceProjection;
  onSelectStep: (index: number) => void;
  controls: TimelineControls;
}

const COLUMN = 22;

export function stepValueText(projection: TraceProjection, length: number): string {
  const step = projection.selected;
  if (!step) return "No step";
  return `Step ${projection.selectedIndex + 1} of ${length}, ${formatSeconds(step.time)}, ${projection.eventLabels[projection.selectedIndex].label}`;
}

/**
 * Event rail with one marker per trace step on a lane per channel, playback
 * controls, and the selected-step slider (the keyboard control). Markers are
 * pointer shortcuts; the slider and the causal list carry the same steps.
 */
/** Keeps `x..x+width` visible inside a horizontally scrolling element without moving any other scroller. */
export function keepInView(element: HTMLElement, x: number, width: number) {
  const { scrollLeft, clientWidth } = element;
  if (x < scrollLeft) element.scrollLeft = Math.max(0, x - width);
  else if (x + width > scrollLeft + clientWidth) element.scrollLeft = x + 2 * width - clientWidth;
}

export function Timeline({ trace, projection, onSelectStep, controls }: TimelineProps) {
  const index = projection.selectedIndex;
  const last = trace.length - 1;
  const lanes = CHANNEL_ORDER.filter((channel) => trace.some((step) => step.channel === channel));
  const violation = projection.violationStepIndex;
  const violationPosition = trace.findIndex((step) => step.index === violation);
  const rail = useRef<HTMLDivElement>(null);
  // Long traces (a 10-minute lux loop is over 1,000 steps) scroll the rail to the selected marker.
  useEffect(() => {
    if (rail.current) keepInView(rail.current, index * COLUMN, COLUMN);
  }, [index]);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-1.5">
        <button aria-label="First step" className="btn btn-ghost btn-sm btn-icon" disabled={index === 0} onClick={controls.onHome} type="button"><ChevronFirst aria-hidden="true" size={16} strokeWidth={1.5} /></button>
        <button aria-label="Previous step" className="btn btn-ghost btn-sm btn-icon" disabled={index === 0} onClick={() => controls.onStep(-1)} type="button"><ChevronLeft aria-hidden="true" size={16} strokeWidth={1.5} /></button>
        {controls.reducedMotion
          ? <p className="flex-1 text-center text-[12px] text-text-2">Reduced motion: step through with Next.</p>
          : (
            <button className="btn btn-secondary btn-sm flex-1" onClick={controls.playing ? controls.onPause : controls.onPlay} type="button">
              {controls.playing ? <Pause aria-hidden="true" size={16} strokeWidth={1.5} /> : <Play aria-hidden="true" fill="currentColor" size={16} strokeWidth={1.5} />}
              {controls.playing ? "Pause" : index >= last ? "Replay from start" : "Play"}
            </button>
          )}
        <button aria-label="Next step" className="btn btn-ghost btn-sm btn-icon" disabled={index >= last} onClick={() => controls.onStep(1)} type="button"><ChevronRight aria-hidden="true" size={16} strokeWidth={1.5} /></button>
        <button aria-label="Last step" className="btn btn-ghost btn-sm btn-icon" disabled={index >= last} onClick={controls.onEnd} type="button"><ChevronLast aria-hidden="true" size={16} strokeWidth={1.5} /></button>
        {controls.onViolation && violationPosition >= 0 && (
          <button
            aria-label={`Go to the first violation, step ${violationPosition + 1}`}
            className="btn btn-ghost btn-sm text-ghost"
            disabled={index === violationPosition}
            onClick={controls.onViolation}
            type="button"
          >
            <Crosshair aria-hidden="true" size={16} strokeWidth={1.5} /><span className="hidden sm:inline">Violation</span>
          </button>
        )}
      </div>

      <div className="flex gap-2 rounded-control border border-border bg-bg p-2" data-testid="timeline-rail">
        <ul aria-hidden="true" className="flex shrink-0 flex-col">
          {lanes.map((channel) => {
            const { Icon, label, text } = CHANNEL[channel];
            return <li className={`flex h-6 items-center gap-1.5 text-[11px] ${text}`} key={channel}><Icon size={16} strokeWidth={1.5} />{label}</li>;
          })}
        </ul>
        <div className="min-w-0 flex-1 overflow-x-auto" ref={rail}>
          <div className="relative" style={{ width: trace.length * COLUMN, height: lanes.length * 24 }}>
            {trace.map((step, position) => {
              const lane = lanes.indexOf(step.channel);
              const current = position === index;
              const violates = step.index === violation;
              return (
                <button
                  aria-current={current ? "step" : undefined}
                  aria-label={`Step ${position + 1}, ${formatSeconds(step.time)}, ${CHANNEL[step.channel].label}: ${projection.eventLabels[position].label}${violates ? ", first violation" : ""}`}
                  className={`absolute flex h-6 items-center justify-center ${current ? "rounded-[4px] bg-surface-2" : ""}`}
                  data-testid="timeline-marker"
                  key={step.index}
                  onClick={() => onSelectStep(position)}
                  style={{ left: position * COLUMN, top: lane * 24, width: COLUMN }}
                  tabIndex={-1}
                  type="button"
                >
                  <span className={`block h-2.5 w-2.5 rounded-full ${violates ? "bg-ghost" : CHANNEL[step.channel].dot} ${current ? "outline-2 outline-offset-1 outline-accent" : ""}`} />
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <input
        aria-label="Trace step"
        aria-valuetext={stepValueText(projection, trace.length)}
        className="w-full accent-[var(--accent)]"
        max={last}
        min={0}
        onChange={(event) => onSelectStep(Number(event.target.value))}
        type="range"
        value={index}
      />
      <div className="flex justify-between gap-3 font-mono text-[12px] tabular-nums text-text-2">
        <span>{formatSeconds(trace[0]?.time ?? 0)}</span>
        <span>step {index + 1} of {trace.length}</span>
        <span>{formatSeconds(trace[last]?.time ?? 0)}</span>
      </div>
    </div>
  );
}

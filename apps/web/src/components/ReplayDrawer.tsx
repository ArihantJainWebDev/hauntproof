import { useEffect, useMemo, useState } from "react";
import type { Finding, TraceStep } from "@hauntproof/engine";
import { ChevronLeft, ChevronRight, Info, Pause, Play } from "lucide-react";
import { Drawer } from "./Drawer";
import { GHOST_LABEL, GhostGlyph } from "./GhostGlyph";

const CHANNEL: Record<TraceStep["channel"], { label: string; dot: string; text: string }> = {
  env: { label: "Environment", dot: "bg-accent", text: "text-accent" },
  sensor: { label: "Sensor", dot: "bg-env-lux", text: "text-env-lux" },
  automation: { label: "Automation", dot: "bg-auto", text: "text-auto" },
  state: { label: "State", dot: "bg-text-2", text: "text-text-2" },
  timer: { label: "Timer", dot: "bg-time", text: "text-time" },
};

function eventText(step: TraceStep) {
  switch (step.event.kind) {
    case "EnvCommand": {
      const command = step.event.command;
      if (command.kind === "Motion") return `Motion ${command.on ? "detected" : "cleared"} in ${command.area}`;
      if (command.kind === "SetAmbient") return `Daylight in ${command.area} set to ${command.level}`;
      if (command.kind === "Door") return `${command.entityId} ${command.open ? "opened" : "closed"}`;
      return command.kind;
    }
    case "SensorReport": return `${step.event.entityId} reports ${step.event.value} lx`;
    case "StateChanged": return `${step.event.entityId}: ${step.event.old ?? "unknown"} → ${step.event.new}`;
    case "TimerFired": return `Timer ${step.event.id} fired`;
  }
}

function formatTime(ms: number) {
  return `${(ms / 1000).toFixed(3)} s`;
}

/** Room state at a trace index, folded from the trace prefix. Nothing is simulated here. */
function stateAt(trace: TraceStep[], index: number) {
  let light: string | null = null;
  let motion: string | null = null;
  let lux: number | null = null;
  for (const step of trace.slice(0, index + 1)) {
    if (step.effect?.entityId.startsWith("light.")) light = step.effect.new;
    if (step.effect?.entityId.startsWith("binary_sensor.")) motion = step.effect.new;
    if (step.lux) lux = step.lux.new;
  }
  return { light, motion, lux };
}

export function ReplayDrawer({ finding, onClose }: { finding: Finding; onClose: () => void }) {
  const trace = finding.counterexample.trace;
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const selected = trace[index];
  const room = useMemo(() => stateAt(trace, index), [trace, index]);
  const isMock = finding.counterexample.path.startsWith("mock:");

  useEffect(() => {
    if (!playing) return;
    if (index >= trace.length - 1) {
      setPlaying(false);
      return;
    }
    // Playback follows simulated time (1 simulated minute ≈ 1.5 s), with a floor so each step stays readable.
    const gap = trace[index + 1].time - trace[index].time;
    const timer = window.setTimeout(() => setIndex((current) => current + 1), Math.max(450, gap * 0.025));
    return () => window.clearTimeout(timer);
  }, [playing, index, trace]);

  const go = (next: number) => {
    setPlaying(false);
    setIndex(Math.min(trace.length - 1, Math.max(0, next)));
  };

  const lit = room.light === "on";

  return (
    <Drawer eyebrow="Replay" onClose={onClose} title="Causal chain" wide>
      <div className="flex flex-col gap-5">
        <div className="overflow-hidden rounded-[8px] border border-ghost/50 bg-bg">
          <div className="flex items-center justify-between gap-2 border-b border-ghost/25 bg-ghost/5 px-3 py-2">
            <span className="flex items-center gap-2 text-[12px] font-medium text-ghost"><GhostGlyph kind={finding.ghostClass} size={16} /> {GHOST_LABEL[finding.ghostClass]}</span>
            <span className="flex gap-1.5">
              {isMock && <span className="chip h-5 px-2 text-[11px] text-warn"><Info aria-hidden="true" size={11} strokeWidth={1.5} /> Mock data</span>}
              <span className="chip h-5 px-2 font-mono text-[11px]">seed {finding.counterexample.seed}</span>
            </span>
          </div>
          <div className="p-3.5">
            <h3 className="font-display text-[24px] leading-[1.15] text-text">{finding.title}</h3>
            <p className="mt-2 font-mono text-[11px] leading-[18px] text-text-2">{finding.violation.sentence}</p>
            {finding.counterexample.locallyMinimal === true && <p className="mt-3 text-[12px] text-ok">Minimal: removing any step makes this ghost disappear.</p>}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-px overflow-hidden rounded-[8px] border border-border bg-border">
          <div className="bg-bg p-3">
            <p className="text-[11px] text-text-3">Light</p>
            <p className={`mt-1 flex items-center gap-1.5 font-mono text-[14px] ${lit ? "text-env-lux" : "text-text"}`}><span aria-hidden="true" className={`h-2 w-2 rounded-full ${lit ? "bg-env-lux" : "border border-text-3"}`} />{room.light ?? "–"}</p>
          </div>
          <div className="bg-bg p-3">
            <p className="text-[11px] text-text-3">Room lux</p>
            <p className="mt-1 font-mono text-[14px] tabular-nums text-text">{room.lux ?? "–"}{room.lux !== null && <span className="text-text-3"> lx</span>}</p>
          </div>
          <div className="bg-bg p-3">
            <p className="text-[11px] text-text-3">Motion</p>
            <p className="mt-1 font-mono text-[14px] text-text">{room.motion ?? "–"}</p>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between gap-2">
            <button aria-label="Previous step" className="btn btn-ghost btn-sm btn-icon" disabled={index === 0} onClick={() => go(index - 1)} type="button"><ChevronLeft aria-hidden="true" size={16} strokeWidth={1.5} /></button>
            <button className="btn btn-secondary btn-sm flex-1" onClick={() => { if (index >= trace.length - 1) setIndex(0); setPlaying((current) => !current); }} type="button">
              {playing ? <Pause aria-hidden="true" size={13} strokeWidth={1.5} /> : <Play aria-hidden="true" fill="currentColor" size={13} strokeWidth={1.5} />}
              {playing ? "Pause" : index >= trace.length - 1 ? "Replay from start" : "Play"}
            </button>
            <button aria-label="Next step" className="btn btn-ghost btn-sm btn-icon" disabled={index >= trace.length - 1} onClick={() => go(index + 1)} type="button"><ChevronRight aria-hidden="true" size={16} strokeWidth={1.5} /></button>
          </div>
          <input aria-label="Trace step" aria-valuetext={selected ? `${formatTime(selected.time)}, ${eventText(selected)}` : "No step"} className="mt-3 w-full accent-[var(--accent)]" max={Math.max(0, trace.length - 1)} min="0" onChange={(event) => go(Number(event.target.value))} type="range" value={index} />
          <p className="mt-1 text-right font-mono text-[11px] tabular-nums text-text-3">step {index + 1} of {trace.length}</p>
        </div>

        <ol aria-label="Causal chain" className="relative">
          <span aria-hidden="true" className="absolute bottom-4 left-[7px] top-4 z-10 w-px bg-text-3/40" />
          {trace.map((step, position) => {
            const channel = CHANNEL[step.channel];
            const current = position === index;
            const violates = step.index === finding.violation.stepIndex;
            return (
              <li className="relative" key={step.index}>
                <button aria-current={current ? "step" : undefined} className={`flex w-full gap-3 rounded-control py-2.5 pl-0 pr-2 text-left transition-colors duration-[120ms] ${current ? "bg-surface-2" : "hover:bg-surface-2/60"}`} onClick={() => go(position)} type="button">
                  <span aria-hidden="true" className={`relative z-10 mt-1 h-[15px] w-[15px] shrink-0 rounded-full border-[3px] border-surface ${violates ? "bg-ghost" : channel.dot}`} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 text-[11px]">
                      <span className="font-mono tabular-nums text-text-3">{formatTime(step.time)}</span>
                      <span className={channel.text}>{channel.label}</span>
                      {violates && <span className="text-ghost">· rule broken here</span>}
                    </span>
                    <span className="mt-0.5 block text-[13px] leading-5 text-text">{eventText(step)}</span>
                    {step.lux && <span className="mt-0.5 block font-mono text-[11px] text-env-lux">{step.lux.area} lux {step.lux.old} → {step.lux.new}</span>}
                    {step.cause && (
                      <span className="mt-1.5 block rounded-[4px] border border-border bg-bg px-2.5 py-1.5 text-[12px] leading-[18px] text-text-2">
                        <span className="text-text-3">why </span>
                        <span className="font-mono text-auto">{step.cause.automationId}</span>
                        <span className="text-text-3"> · </span>{step.cause.triggerDescription}
                        {step.cause.conditions.map((condition) => (
                          <span className="block" key={condition.description}><span className={condition.passed ? "text-ok" : "text-ghost"}>{condition.passed ? "✓" : "✗"}</span> {condition.description}</span>
                        ))}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>

        <button className="btn btn-secondary w-full" disabled title="Available once fixes are connected." type="button">Suggest a fix (coming with the fix engine)</button>
      </div>
    </Drawer>
  );
}

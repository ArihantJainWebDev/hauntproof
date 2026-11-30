import { useId, useMemo, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import type { Budget, Finding, IR, Layout, TraceStep } from "@hauntproof/engine";
import { ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, Info, Pause, Play } from "lucide-react";
import { Drawer } from "../../components/Drawer";
import { GHOST_LABEL, GhostGlyph } from "../../components/GhostGlyph";
import type { FixService } from "../../services/types";
import { FixPanel } from "../fixes/FixPanel";
import { useReducedMotion } from "../workspace/useLayoutMode";
import { NOT_REPORTED, projectTrace, type TraceProjection } from "./traceProjection";
import { useReplay } from "./useReplay";

export type DetailTab = "replay" | "fix";

interface ReplayDrawerProps {
  finding: Finding;
  caseLabel: string;
  layout: Layout | null;
  isMock: boolean;
  initialTab: DetailTab;
  fix: { service: FixService; ir: IR; spec: string; budget: Budget };
  onClose: () => void;
}

const CHANNEL: Record<TraceStep["channel"], { label: string; dot: string; text: string }> = {
  env: { label: "Environment", dot: "bg-accent", text: "text-accent" },
  sensor: { label: "Sensor", dot: "bg-env-lux", text: "text-env-lux" },
  automation: { label: "Automation", dot: "bg-auto", text: "text-auto" },
  state: { label: "State", dot: "bg-text-2", text: "text-text-2" },
  timer: { label: "Timer", dot: "bg-time", text: "text-time" },
};

const OUTCOME: Record<NonNullable<TraceStep["cause"]>["runOutcome"], string> = {
  started: "run started",
  ignored_already_running: "ignored: already running (single)",
  restarted: "restarted (restart)",
  skipped_conditions_failed: "skipped: conditions failed",
};

const formatTime = (ms: number) => `${(ms / 1000).toFixed(3)} s`;

function monitorSource(finding: Finding): string {
  const monitor = finding.violation.monitor;
  if (monitor === "oscillation") return "built-in oscillation monitor";
  if (monitor === "runaway_loop") return "cascade bound (runaway loop)";
  return `${monitor.kind} rule from the house spec`;
}

/** Finding detail: the causal replay and the fix check, as two tabs of one drawer. */
export function ReplayDrawer({ finding, caseLabel, layout, isMock, initialTab, fix, onClose }: ReplayDrawerProps) {
  const [tab, setTab] = useState<DetailTab>(initialTab);
  const baseId = useId();
  const tabs: Array<{ id: DetailTab; label: string }> = [{ id: "replay", label: "Replay" }, { id: "fix", label: "Fix" }];
  const onTabKey = (event: ReactKeyboardEvent) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "Home" ? "replay" : event.key === "End" ? "fix" : tab === "replay" ? "fix" : "replay";
    setTab(next);
    document.getElementById(`${baseId}-tab-${next}`)?.focus();
  };

  return (
    <Drawer eyebrow={caseLabel} onClose={onClose} title={finding.title} wide>
      <div className="flex flex-col gap-5">
        <div className="rounded-[8px] border border-ghost/50 bg-bg p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-[12px] font-medium text-ghost"><GhostGlyph kind={finding.ghostClass} size={16} /> {GHOST_LABEL[finding.ghostClass]}</span>
            <span className="flex gap-1.5">
              {isMock && <span className="chip h-5 px-2 text-[11px] text-warn"><Info aria-hidden="true" size={16} strokeWidth={1.5} /> Mock data</span>}
              <span className="chip h-5 px-2 font-mono text-[11px]">seed {finding.counterexample.seed} · path {finding.counterexample.path}</span>
            </span>
          </div>
          <p className="mt-2 font-mono text-[12px] leading-[18px] text-text-2">{finding.violation.sentence}</p>
          <p className="mt-1 text-[12px] text-text-2">Source: {monitorSource(finding)}</p>
          {finding.counterexample.locallyMinimal === true && <p className="mt-2 text-[12px] text-ok" data-testid="minimal-badge">Minimal: removing any step makes this ghost disappear.</p>}
        </div>

        <div aria-label="Finding detail" className="flex rounded-control border border-border bg-surface p-0.5" onKeyDown={onTabKey} role="tablist">
          {tabs.map(({ id, label }) => (
            <button
              aria-controls={`${baseId}-panel-${id}`}
              aria-selected={tab === id}
              className={`h-8 flex-1 rounded-[4px] text-[13px] font-medium ${tab === id ? "bg-surface-2 text-text" : "text-text-2 hover:text-text"}`}
              id={`${baseId}-tab-${id}`}
              key={id}
              onClick={() => setTab(id)}
              role="tab"
              tabIndex={tab === id ? 0 : -1}
              type="button"
            >
              {label}
            </button>
          ))}
        </div>

        <div aria-labelledby={`${baseId}-tab-${tab}`} id={`${baseId}-panel-${tab}`} role="tabpanel">
          {tab === "replay"
            ? <ReplayPanel finding={finding} layout={layout} />
            : <FixPanel budget={fix.budget} finding={finding} ir={fix.ir} service={fix.service} spec={fix.spec} />}
        </div>
      </div>
    </Drawer>
  );
}

function ReplayPanel({ finding, layout }: { finding: Finding; layout: Layout | null }) {
  const trace = finding.counterexample.trace;
  const violation = finding.violation.stepIndex;
  const reducedMotion = useReducedMotion();
  const { state, dispatch } = useReplay(trace, violation, reducedMotion);
  const index = "index" in state ? state.index : 0;
  const projection = useMemo(() => projectTrace(trace, layout, index, violation), [trace, layout, index, violation]);

  if (state.status === "failed") {
    return <p className="rounded-[8px] border border-ghost/50 bg-bg p-3 text-[13px] text-text" role="alert">This replay cannot be shown: {state.reason} The finding itself is unchanged.</p>;
  }
  if (state.status === "idle") return null;

  const last = state.length - 1;
  const selected = projection.selected;
  const playing = state.status === "playing";

  return (
    <div className="flex flex-col gap-5">
      <RoomState layout={layout} projection={projection} />

      <div>
        <div className="flex items-center gap-1.5">
          <button aria-label="First step" className="btn btn-ghost btn-sm btn-icon" disabled={index === 0} onClick={() => dispatch({ type: "home" })} type="button"><ChevronFirst aria-hidden="true" size={16} strokeWidth={1.5} /></button>
          <button aria-label="Previous step" className="btn btn-ghost btn-sm btn-icon" disabled={index === 0} onClick={() => dispatch({ type: "step", delta: -1 })} type="button"><ChevronLeft aria-hidden="true" size={16} strokeWidth={1.5} /></button>
          {reducedMotion
            ? <p className="flex-1 text-center text-[12px] text-text-2">Reduced motion: step through with Next.</p>
            : (
              <button className="btn btn-secondary btn-sm flex-1" onClick={() => dispatch({ type: playing ? "pause" : "play" })} type="button">
                {playing ? <Pause aria-hidden="true" size={16} strokeWidth={1.5} /> : <Play aria-hidden="true" fill="currentColor" size={16} strokeWidth={1.5} />}
                {playing ? "Pause" : index >= last ? "Replay from start" : "Play"}
              </button>
            )}
          <button aria-label="Next step" className="btn btn-ghost btn-sm btn-icon" disabled={index >= last} onClick={() => dispatch({ type: "step", delta: 1 })} type="button"><ChevronRight aria-hidden="true" size={16} strokeWidth={1.5} /></button>
          <button aria-label="Last step" className="btn btn-ghost btn-sm btn-icon" disabled={index >= last} onClick={() => dispatch({ type: "end" })} type="button"><ChevronLast aria-hidden="true" size={16} strokeWidth={1.5} /></button>
        </div>
        <input
          aria-label="Trace step"
          aria-valuetext={selected ? `Step ${index + 1} of ${state.length}, ${formatTime(selected.time)}, ${projection.eventLabels[index].label}` : "No step"}
          className="mt-3 w-full accent-[var(--accent)]"
          max={last}
          min={0}
          onChange={(event) => dispatch({ type: "select", index: Number(event.target.value) })}
          type="range"
          value={index}
        />
        <p className="mt-1 text-right font-mono text-[12px] tabular-nums text-text-2">step {index + 1} of {state.length}</p>
      </div>

      <ol aria-label="Causal chain" className="flex flex-col gap-1">
        {trace.map((step, position) => {
          const channel = CHANNEL[step.channel];
          const current = position === index;
          const violates = step.index === violation;
          return (
            <li key={step.index}>
              <button aria-current={current ? "step" : undefined} className={`flex w-full gap-3 rounded-control border py-2.5 pl-2 pr-2 text-left transition-colors duration-[120ms] ${current ? "border-accent bg-surface-2" : "border-transparent hover:bg-surface-2"}`} data-testid="causal-row" onClick={() => dispatch({ type: "select", index: position })} type="button">
                <span aria-hidden="true" className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${violates ? "bg-ghost" : channel.dot}`} />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2 text-[12px]">
                    <span className="font-mono tabular-nums text-text-2">{formatTime(step.time)}</span>
                    <span className={channel.text}>{channel.label}</span>
                    {violates && <span className="font-medium text-ghost">First violation: {finding.violation.sentence}</span>}
                  </span>
                  <span className="mt-0.5 block text-[13px] leading-5 text-text">{projection.eventLabels[position].label}</span>
                  {step.effect && <span className="mt-0.5 block font-mono text-[12px] text-text-2">{step.effect.entityId}: {step.effect.old ?? "unknown"} → {step.effect.new}</span>}
                  {step.lux && <span className="mt-0.5 block font-mono text-[12px] text-env-lux">{step.lux.area} lux {step.lux.old} → {step.lux.new}</span>}
                  {step.cause && (
                    <span className="mt-1.5 block rounded-[4px] border border-border bg-bg px-2.5 py-1.5 text-[12px] leading-[18px] text-text-2">
                      <span className="block"><span className="font-medium text-text">Why: </span><span className="font-mono text-auto">{step.cause.automationId}</span> · trigger {step.cause.triggerIndex + 1}: {step.cause.triggerDescription}</span>
                      {step.cause.conditions.map((condition) => (
                        <span className="block" key={condition.description}><span className={condition.passed ? "text-ok" : "text-ghost"}>{condition.passed ? "✓ passed" : "✗ failed"}</span> {condition.description}</span>
                      ))}
                      <span className="block">Outcome: {OUTCOME[step.cause.runOutcome]}{step.cause.causedByStep !== undefined ? ` · caused by step ${step.cause.causedByStep + 1}` : ""}</span>
                    </span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function RoomState({ projection, layout }: { projection: TraceProjection; layout: Layout | null }) {
  if (!layout) {
    return (
      <div className="rounded-[8px] border border-dashed border-border bg-bg p-3">
        <p className="text-[12px] text-text-2">Layout unavailable. The causal chain below has every step.</p>
        {projection.entities.length > 0 && (
          <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 font-mono text-[12px]">
            {projection.entities.map(({ entityId, state }) => <div className="contents" key={entityId}><dt className="truncate text-text-2">{entityId}</dt><dd className="text-text">{state}</dd></div>)}
          </dl>
        )}
      </div>
    );
  }
  const rooms = projection.rooms.filter((room) => room.lux !== null || room.lights.some((l) => l.state) || room.motion.some((m) => m.state));
  return (
    <div aria-label="Room state at the selected step" className="grid gap-2" role="group">
      {(rooms.length ? rooms : projection.rooms.slice(0, 1)).map((room) => (
        <div className="rounded-[8px] border border-border bg-bg p-3" key={room.area.id}>
          <p className="text-[12px] font-medium text-text">{room.area.name}</p>
          <dl className="mt-1.5 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 font-mono text-[12px]">
            <dt className="text-text-2">lux</dt><dd className="text-text">{room.lux === null ? NOT_REPORTED : `${room.lux} lx`}</dd>
            {room.lights.map((l) => <div className="contents" key={l.entityId}><dt className="truncate text-text-2">{l.entityId}</dt><dd className={l.state === "on" ? "text-env-lux" : "text-text"}>{l.state ?? NOT_REPORTED}{l.active ? " (changed now)" : ""}</dd></div>)}
            {room.sensors.map((s) => <div className="contents" key={s.entityId}><dt className="truncate text-text-2">{s.entityId}</dt><dd className="text-text">{s.value ?? NOT_REPORTED}{s.reported ? " (reports now)" : ""}</dd></div>)}
            {room.motion.map((m) => <div className="contents" key={m.entityId}><dt className="truncate text-text-2">{m.entityId}</dt><dd className="text-text">{m.state ?? NOT_REPORTED}</dd></div>)}
            {room.doors.map((d) => <div className="contents" key={d.entityId}><dt className="truncate text-text-2">{d.entityId}</dt><dd className="text-text">{d.state ?? NOT_REPORTED}</dd></div>)}
          </dl>
        </div>
      ))}
    </div>
  );
}

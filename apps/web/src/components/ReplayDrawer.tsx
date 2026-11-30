import { useEffect, useState } from "react";
import type { Finding, TraceStep } from "@hauntproof/engine";
import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw, WandSparkles } from "lucide-react";
import { Drawer } from "./Drawer";

function eventText(step: TraceStep) {
  switch (step.event.kind) {
    case "EnvCommand": return `${step.event.command.kind} · ${"area" in step.event.command ? step.event.command.area : "house"}`;
    case "SensorReport": return `${step.event.entityId} reports ${step.event.value} lx`;
    case "StateChanged": return `${step.event.entityId} · ${step.event.old ?? "unknown"} → ${step.event.new}`;
    case "TimerFired": return `Timer ${step.event.id} fired`;
  }
}

function channelLabel(channel: TraceStep["channel"]) {
  return channel === "env" ? "ENVIRONMENT" : channel.toUpperCase();
}

export function ReplayDrawer({ finding, onClose }: { finding: Finding; onClose: () => void }) {
  const trace = finding.counterexample.trace;
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const selected = trace[selectedIndex];

  useEffect(() => {
    if (!playing) return;
    if (selectedIndex >= trace.length - 1) { setPlaying(false); return; }
    const timer = window.setTimeout(() => setSelectedIndex((current) => current + 1), 650);
    return () => window.clearTimeout(timer);
  }, [playing, selectedIndex, trace.length]);

  return <Drawer eyebrow="Ghost 01 / replay" onClose={onClose} title="The causal replay"><div className="space-y-6">
    <div className="flex items-start justify-between gap-4 border border-ghost/60 bg-bg p-3"><div><span className="font-mono text-[10px] uppercase tracking-wider text-ghost">{finding.ghostClass} · mock data</span><h3 className="mt-2 font-display text-2xl">{finding.title}</h3></div><span className="font-mono text-[10px] text-ok">MINIMAL</span></div>
    <div className="relative overflow-hidden border border-border bg-bg p-3"><div className="mb-3 flex items-center justify-between"><span className="eyebrow">Living room / selected step</span><span className="font-mono text-[11px] text-env-lux">{selected?.lux ? `${selected.lux.new} lx` : "—"}</span></div><svg aria-label="Replay of the living room light loop" className="h-[150px] w-full" role="img" viewBox="0 0 420 150"><title>Living room replay state</title><rect fill="none" height="106" stroke="var(--border)" width="300" x="30" y="25" /><path d="M30 82h300M210 25v125" fill="none" stroke="var(--border)" /><circle cx="122" cy="62" fill="var(--env-lux)" fillOpacity={selected?.effect?.new === "on" ? ".28" : ".06"} r="33" /><path d="M114 62h16M122 54v16" stroke="var(--env-lux)" strokeWidth="1.5" /><circle cx="276" cy="104" fill="var(--ghost)" fillOpacity=".14" r="8" stroke="var(--ghost)" /><path d="M264 104h24M276 92v24" stroke="var(--ghost)" strokeOpacity=".6" /><text fill="var(--text-2)" fontFamily="JetBrains Mono" fontSize="9" x="40" y="18">LIVING ROOM</text><text fill="var(--text-2)" fontFamily="JetBrains Mono" fontSize="9" x="224" y="18">LUX SENSOR</text></svg><div className="mt-2 flex items-center gap-2 text-[10px] text-text-2"><span className="h-1.5 w-1.5 rounded-full bg-ghost" /> {selected ? eventText(selected) : "No trace step"}</div></div>
    <div><div className="flex items-center justify-between"><p className="eyebrow">Trace timeline</p><span className="font-mono text-[10px] text-text-3">{selectedIndex + 1} / {trace.length}</span></div><input aria-label="Replay step" aria-valuetext={selected ? `${selected.time} milliseconds, ${eventText(selected)}` : "No step selected"} className="mt-4 w-full accent-[var(--accent)]" max={Math.max(0, trace.length - 1)} min="0" onChange={(event) => { setPlaying(false); setSelectedIndex(Number(event.target.value)); }} type="range" value={selectedIndex} /><div className="mt-3 flex items-center justify-between"><button aria-label="Previous trace step" className="button-quiet" disabled={selectedIndex === 0} onClick={() => { setPlaying(false); setSelectedIndex((current) => Math.max(0, current - 1)); }} type="button"><ChevronLeft size={16} /> Previous</button><button aria-label={playing ? "Pause replay" : "Play replay"} className="button-secondary" onClick={() => setPlaying((current) => !current)} type="button">{playing ? <Pause size={14} /> : <Play fill="currentColor" size={14} />} {playing ? "Pause" : "Play"}</button><button aria-label="Next trace step" className="button-quiet" disabled={selectedIndex >= trace.length - 1} onClick={() => { setPlaying(false); setSelectedIndex((current) => Math.min(trace.length - 1, current + 1)); }} type="button">Next <ChevronRight size={16} /></button></div></div>
    <ol className="space-y-2" aria-label="Causal chain">{trace.map((step, index) => <li key={step.index}><button aria-current={index === selectedIndex ? "step" : undefined} className={`flex w-full gap-3 border p-3 text-left transition-colors ${index === selectedIndex ? "border-accent bg-bg" : "border-border hover:border-text-3"}`} onClick={() => { setPlaying(false); setSelectedIndex(index); }} type="button"><span className="font-mono text-[10px] text-text-3">{String(step.time).padStart(5, "0")} ms</span><span className="min-w-0"><span className="block font-mono text-[10px] text-accent">{channelLabel(step.channel)}</span><span className="mt-1 block text-[11px] leading-4 text-text-2">{eventText(step)}</span>{step.cause && <span className="mt-2 block text-[10px] leading-4 text-text-3">why: <span className="font-mono text-text-2">{step.cause.automationId}</span> · {step.cause.triggerDescription}</span>}</span></button></li>)}</ol>
    <div className="border-t border-border pt-5"><p className="flex items-center gap-2 text-[11px] text-text-2"><RotateCcw className="text-ok" size={14} /> Minimal: removing any step makes this ghost disappear.</p><button className="button-secondary mt-4 w-full opacity-60" disabled type="button"><WandSparkles size={14} /> Fix drawer connects next</button></div>
  </div></Drawer>;
}

import { useEffect, useMemo, useState } from "react";
import type { Layout, TraceStep } from "@hauntproof/engine";
import { ArrowRight, Clock3, Cpu, Gauge, Pause, Play, Repeat, Waypoints } from "lucide-react";
import { GhostGlyph } from "../../components/GhostGlyph";
import { projectTrace } from "../replay/traceProjection";
import { cycleText, Twin } from "../replay/Twin";
import { activeEdge, cycleEvidence, isAutomationFlipOf, stepEntity } from "../replay/twinModel";
import { useReducedMotion } from "../workspace/useLayoutMode";
import { flippedEntity, flipsUpTo, heroFrameDelay, heroFrames, type HeroTrace } from "./heroTrace";

/** "45 s" under a minute, else "10 min" or "2.5 min". */
export function simulatedTime(ms: number): string {
  if (ms < 60_000) return `${Math.round(ms / 1000)} s`;
  const minutes = ms / 60_000;
  return `${Number.isInteger(minutes) ? minutes : minutes.toFixed(1)} min`;
}

interface HeroReplayProps {
  hero: HeroTrace;
  /** The sample's layout, used when the file does not store the layout it was recorded on. */
  layout: Layout;
  /** Workspace link for the same sample, where the whole trace can be stepped through. */
  investigateHref: string;
}

/**
 * The rooms the recorded trace touches. The hero is about one loop, so rooms
 * where nothing happens are left out instead of showing empty readouts. Falls
 * back to the whole layout when the trace touches none of its rooms.
 */
export function touchedLayout(hero: HeroTrace, layout: Layout): Layout {
  const touched = new Set(hero.trace.map(stepEntity).filter((id): id is string => id !== null));
  const areas = layout.areas.filter((area) =>
    area.lights.some((light) => touched.has(light.entityId)) || [...area.luxSensors, ...area.motionSensors, ...area.doors].some((id) => touched.has(id)));
  return areas.length > 0 ? { ...layout, areas } : layout;
}

/** Kind of mark a frame gets on the strip under the twin. */
export type FrameMark = "flip" | "report" | "command" | "other";

export function frameMark(step: TraceStep | undefined, flipped: string | null): FrameMark {
  if (!step) return "other";
  if (flipped && isAutomationFlipOf(step, flipped)) return "flip";
  if (step.event.kind === "SensorReport") return "report";
  if (step.event.kind === "EnvCommand") return "command";
  return "other";
}

const MARK_CLASS: Record<FrameMark, string> = {
  flip: "fill-ghost",
  report: "fill-env-lux",
  command: "fill-accent",
  other: "fill-text-2",
};

/**
 * Silent playback of the recorded lux-loop counterexample on the floorplan
 * (Req 1.9; 05 Landing: a 6-second loop of a real replay), laid out as a case
 * file. Each frame is a recorded trace step; nothing is simulated. It has a
 * visible Pause control (WCAG 2.2.2), and with reduced motion it does not play
 * on its own: it shows the violating step and plays only when asked, in
 * discrete steps. The frame strip is decoration; every fact on it is in the
 * caption and the text beside it.
 */
export function HeroReplay({ hero, layout: sampleLayout, investigateHref }: HeroReplayProps) {
  const recorded = hero.layout ?? sampleLayout;
  const layout = useMemo(() => touchedLayout(hero, recorded), [hero, recorded]);
  const reducedMotion = useReducedMotion();
  const frames = useMemo(() => heroFrames(hero, layout), [hero, layout]);
  const last = frames.length - 1;
  const [position, setPosition] = useState(last);
  const [playing, setPlaying] = useState(false);
  // Autoplay starts once motion preferences are known, and never under reduced motion.
  useEffect(() => {
    setPlaying(!reducedMotion);
    if (!reducedMotion) setPosition(0);
  }, [reducedMotion]);
  useEffect(() => {
    if (!playing || frames.length < 2) return;
    const timer = window.setTimeout(() => setPosition((current) => (current >= last ? 0 : current + 1)), heroFrameDelay(position, frames.length));
    return () => window.clearTimeout(timer);
  }, [playing, position, frames.length, last]);

  const current = Math.min(position, last);
  const index = frames[current] ?? 0;
  const violation = hero.violationStepIndex ?? hero.trace.length - 1;
  const projection = useMemo(() => projectTrace(hero.trace, layout, index, violation, hero.initialStates), [hero.trace, layout, index, violation, hero.initialStates]);
  const entity = flippedEntity(hero);
  const totalFlips = entity ? flipsUpTo(hero.trace, entity, hero.trace.length - 1) : 0;
  const flipsNow = entity ? flipsUpTo(hero.trace, entity, index) : 0;
  // With a recorded finding, the counter on the floorplan is measured against the rule; say so in text too.
  const cycle = cycleEvidence(hero.finding, hero.trace, index);
  const end = hero.trace[hero.trace.length - 1];
  const now = hero.trace[index]?.time ?? 0;
  const provenance = `${hero.label ?? "Hauntproof output, not a Home Assistant result"}${hero.seed !== null ? ` · seed ${hero.seed}` : ""}`;
  const stripWidth = 480;
  const pitch = frames.length > 1 ? stripWidth / frames.length : stripWidth;

  return (
    <section aria-labelledby="hero-replay-title" className="case-file panel overflow-hidden">
      <header className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
        <div className="min-w-0">
          <p className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.08em] text-ghost">
            <GhostGlyph kind="poltergeist" size={16} /> Case 01 · Poltergeist
          </p>
          <h2 className="mt-1.5 text-[14px] font-semibold leading-5 text-text" id="hero-replay-title">The Hollow House lux loop, replayed from a recorded counterexample</h2>
          <p className="mt-0.5 text-[12px] text-text-2">{provenance}</p>
        </div>
        <button
          aria-pressed={playing}
          className="btn btn-secondary btn-sm"
          disabled={frames.length < 2}
          onClick={() => setPlaying((value) => !value)}
          type="button"
        >
          {playing
            ? <><Pause aria-hidden="true" size={16} strokeWidth={1.5} /> Pause</>
            : <><Play aria-hidden="true" size={16} strokeWidth={1.5} /> Play</>}
        </button>
      </header>

      <div className="flex flex-col gap-4 p-5">
        <Twin
          assumptions={hero.finding?.counterexample.assumptions ?? null}
          caption={false}
          columns={layout.areas.length === 1 ? 1 : undefined}
          finding={hero.finding}
          label={`Recorded lux loop on the Hollow House floorplan, step ${index + 1} of ${hero.trace.length}`}
          layout={layout}
          projection={projection}
          trace={hero.trace}
        />
        <HeroCaption index={index} projection={projection} trace={hero.trace} />

        <div aria-hidden="true" className="flex items-center gap-3">
          <span className="w-12 shrink-0 font-mono text-[11px] tabular-nums text-text-2">{simulatedTime(now)}</span>
          <svg className="block h-5 min-w-0 flex-1" preserveAspectRatio="none" viewBox={`0 0 ${stripWidth} 20`}>
            {frames.map((frame, at) => {
              const mark = frameMark(hero.trace[frame], entity);
              const done = at <= current;
              return (
                <rect
                  className={`${MARK_CLASS[mark]} case-tick`}
                  fillOpacity={done ? (at === current ? 1 : 0.7) : 0.18}
                  height={mark === "flip" ? 20 : 12}
                  key={frame}
                  rx={1}
                  width={Math.max(2, pitch - 4)}
                  x={at * pitch + 2}
                  y={mark === "flip" ? 0 : 4}
                />
              );
            })}
          </svg>
          {end && <span className="w-12 shrink-0 text-right font-mono text-[11px] tabular-nums text-text-2">{simulatedTime(end.time)}</span>}
        </div>
      </div>

      <footer className="grid gap-4 border-t border-border bg-bg px-5 py-4 text-[13px] leading-5 text-text-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <div className="flex flex-col gap-2">
          {entity && (
            <p className="flex items-start gap-2 text-text" data-testid="hero-flips">
              <Repeat aria-hidden="true" className="mt-0.5 shrink-0 text-ghost" size={16} strokeWidth={1.5} />
              {cycle
                ? <span>{cycleText(cycle)}</span>
                : <span><span className="font-mono">{entity}</span>: <span className="tabular-nums">{flipsNow}</span> of {totalFlips} recorded flips at this step</span>}
            </p>
          )}
          <p>
            The light raises the room's lux, the bright-light rule turns it off, the room goes dark, and the dark-motion rule turns it on again.
            {end ? ` The recorded trace has ${hero.trace.length.toLocaleString("en-US")} steps${entity ? ` and ${totalFlips.toLocaleString("en-US")} flips of ${entity}` : ""} over ${simulatedTime(end.time)} of simulated time. This loop shows ${frames.length} of them${hero.violationStepIndex !== null ? ", up to the first violation" : ""}.` : ""}
          </p>
        </div>
        <a className="btn btn-secondary btn-sm self-start sm:self-end" href={investigateHref}>
          Step through it yourself <ArrowRight aria-hidden="true" size={16} strokeWidth={1.5} />
        </a>
      </footer>
    </section>
  );
}

/**
 * Text twin of the hero frame, two rows of fixed height so the card never
 * changes size while it plays: what happened at this step, then what changed
 * because of it (the automation edge, else the lux change, else the clock).
 * The flip count is in the text below the card. Every fact the floorplan draws for a frame is in one of the rows.
 */
function HeroCaption({ trace, index, projection }: { trace: readonly TraceStep[]; index: number; projection: ReturnType<typeof projectTrace> }) {
  const edge = activeEdge(trace, index);
  const step = trace[index];
  const second = edge
    ? { Icon: Cpu, tone: "text-auto", text: <><span className="font-mono">{edge.automationId}</span> ran{edge.fromEntityId ? `, caused by ${edge.fromEntityId},` : ""} and changed <span className="font-mono text-text">{edge.toEntityId}</span>.</> }
    : step?.lux
      ? { Icon: Gauge, tone: "text-env-lux", text: <>Lux in {step.lux.area}: {step.lux.old} → {step.lux.new} lx</> }
      : { Icon: Clock3, tone: "text-time", text: <>At {simulatedTime(step?.time ?? 0)} of simulated time. No automation ran at this step.</> };
  return (
    <div className="overflow-hidden rounded-[8px] border border-border bg-bg text-[12px] leading-[18px] text-text-2" data-testid="hero-caption">
      <p className="flex min-h-9 items-center gap-2.5 border-b border-border px-3 py-2 text-text sm:h-9 sm:py-0">
        <Waypoints aria-hidden="true" className="shrink-0 text-accent" size={16} strokeWidth={1.5} />
        <span className="sm:truncate">Step {index + 1} of {trace.length}: {projection.eventLabels[index]?.label}</span>
      </p>
      {/* Two lines tall at every width from sm up, so a long automation sentence wraps instead of being cut off. */}
      <p className="flex min-h-9 items-center gap-2.5 px-3 py-2 sm:h-[54px]">
        <second.Icon aria-hidden="true" className={`shrink-0 ${second.tone}`} size={16} strokeWidth={1.5} />
        <span className={`sm:line-clamp-2 ${second.tone === "text-time" ? "text-text-2" : second.tone}`}>{second.text}</span>
      </p>
    </div>
  );
}

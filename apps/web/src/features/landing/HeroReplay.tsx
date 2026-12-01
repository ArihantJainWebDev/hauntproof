import { useEffect, useMemo, useState } from "react";
import type { Layout } from "@hauntproof/engine";
import { ArrowRight, Pause, Play, Repeat } from "lucide-react";
import { projectTrace } from "../replay/traceProjection";
import { Twin } from "../replay/Twin";
import { stepEntity } from "../replay/twinModel";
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
 * Silent playback of the recorded lux-loop counterexample on the floorplan
 * (Req 1.9; 05 Landing: a 6-second loop of a real replay). Each frame is a
 * recorded trace step; nothing is simulated. It has a visible Pause control
 * (WCAG 2.2.2), and with reduced motion it does not play on its own: it shows
 * the violating step and plays only when asked, in discrete steps.
 */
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

  const index = frames[Math.min(position, last)] ?? 0;
  const violation = hero.violationStepIndex ?? hero.trace.length - 1;
  const projection = useMemo(() => projectTrace(hero.trace, layout, index, violation, hero.initialStates), [hero.trace, layout, index, violation, hero.initialStates]);
  const entity = flippedEntity(hero);
  const totalFlips = entity ? flipsUpTo(hero.trace, entity, hero.trace.length - 1) : 0;
  const flipsNow = entity ? flipsUpTo(hero.trace, entity, index) : 0;
  const end = hero.trace[hero.trace.length - 1];
  const provenance = `${hero.label ?? "Hauntproof output, not a Home Assistant result"}${hero.seed !== null ? ` · seed ${hero.seed}` : ""}`;

  return (
    <section aria-labelledby="hero-replay-title" className="panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border px-5 py-3">
        <div>
          <h2 className="text-[14px] font-semibold text-text" id="hero-replay-title">The Hollow House lux loop, replayed from a recorded counterexample</h2>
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
      </div>
      {/* The caption grows from one to two lines between frames; a floor keeps the page below from jumping while it plays. */}
      <div className="grid gap-5 p-5 lg:grid-cols-[minmax(0,1fr)_280px] [&_[data-testid=twin-caption]]:min-h-[68px]">
        <Twin
          assumptions={hero.finding?.counterexample.assumptions ?? null}
          finding={hero.finding}
          label={`Recorded lux loop on the Hollow House floorplan, step ${index + 1} of ${hero.trace.length}`}
          layout={layout}
          projection={projection}
          trace={hero.trace}
        />
        <div className="flex flex-col gap-4 text-[13px] leading-5 text-text-2">
          {/* With a recorded finding the twin's caption already counts flips against the rule. */}
          {entity && !hero.finding && (
            <p className="flex items-start gap-2 text-text" data-testid="hero-flips">
              <Repeat aria-hidden="true" className="mt-0.5 shrink-0 text-ghost" size={16} strokeWidth={1.5} />
              <span><span className="font-mono">{entity}</span>: <span className="tabular-nums">{flipsNow}</span> of {totalFlips} recorded flips at this step</span>
            </p>
          )}
          <p>
            The light raises the room's lux, the bright-light rule turns it off, the room goes dark, and the dark-motion rule turns it on again.
            {end ? ` The recorded trace has ${hero.trace.length.toLocaleString("en-US")} steps${entity ? ` and ${totalFlips.toLocaleString("en-US")} flips of ${entity}` : ""} over ${simulatedTime(end.time)} of simulated time. This loop shows ${frames.length} of them${hero.violationStepIndex !== null ? ", up to the first violation" : ""}.` : ""}
          </p>
          <a className="btn btn-secondary btn-sm self-start" href={investigateHref}>
            Step through it yourself <ArrowRight aria-hidden="true" size={16} strokeWidth={1.5} />
          </a>
        </div>
      </div>
    </section>
  );
}

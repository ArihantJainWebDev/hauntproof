import { useMemo } from "react";
import type { Assumptions, Finding, Layout, TraceStep } from "@hauntproof/engine";
import { EntityGlyph } from "./EntityGlyph";
import { Room } from "./Room";
import type { TraceProjection } from "./traceProjection";
import { activeEdge, auraOpacity, cycleEvidence, stepEntity } from "./twinModel";
import { twinGeometry } from "./twinGeometry";

interface TwinProps {
  layout: Layout;
  projection: TraceProjection;
  trace: readonly TraceStep[];
  finding: Finding | null;
  assumptions: Assumptions | null;
  /** Accessible name of the floorplan, e.g. "Haunted twin at step 4 of 22". */
  label: string;
  /** Glyphs of entities the trace touches become buttons that select their next change. */
  onSelectStep?: (index: number) => void;
}

/** Index of the next step after `from` about `entityId`, wrapping to its first; -1 when none. */
export function nextChangeOf(trace: readonly TraceStep[], entityId: string, from: number): number {
  const after = trace.findIndex((step, index) => index > from && stepEntity(step) === entityId);
  return after >= 0 ? after : trace.findIndex((step) => stepEntity(step) === entityId);
}

export function cycleText(cycle: NonNullable<ReturnType<typeof cycleEvidence>>): string {
  const limit = cycle.limit ? `, the rule allows ${cycle.limit.maxFlips} in ${cycle.limit.windowMs / 1000} s` : "";
  return `${cycle.entityId}: ${cycle.flips} ${cycle.flips === 1 ? "flip" : "flips"} so far${limit}`;
}

/**
 * SVG floorplan of the selected step. Application-owned geometry and text nodes
 * only. The caption under it repeats every drawn fact as text.
 */
export function Twin({ layout, projection, trace, finding, assumptions, label, onSelectStep }: TwinProps) {
  const geometry = useMemo(() => twinGeometry(layout), [layout]);
  const index = projection.selectedIndex;
  const selected = projection.selected;
  const edge = activeEdge(trace, index);
  const cycle = cycleEvidence(finding, trace, index);
  const glyphAt = new Map(geometry.rooms.flatMap((room) => room.glyphs.map((glyph) => [glyph.entityId, glyph] as const)));
  const from = edge?.fromEntityId ? glyphAt.get(edge.fromEntityId) : undefined;
  const to = edge ? glyphAt.get(edge.toEntityId) : undefined;
  const hauntedArea = finding ? trace.find((step) => step.lux)?.lux?.area ?? null : null;
  const touched = new Set(trace.map(stepEntity).filter((id): id is string => id !== null));

  return (
    <figure className="m-0 flex flex-col gap-2">
      <svg aria-label={label} className="block h-auto w-full" role="group" viewBox={`0 0 ${geometry.width} ${geometry.height}`}>
        {geometry.rooms.map((box, position) => {
          const room = projection.rooms[position];
          const change = selected?.lux && selected.lux.area === box.areaId ? { old: selected.lux.old, new: selected.lux.new } : null;
          const holdsCounter = cycle !== null && box.glyphs.some((glyph) => glyph.entityId === cycle.entityId);
          return (
            <Room
              aura={auraOpacity(room.lux, assumptions)}
              box={box}
              counter={holdsCounter && cycle ? `flips ${cycle.flips}${cycle.limit ? ` / max ${cycle.limit.maxFlips}` : ""}` : null}
              haunted={box.areaId === hauntedArea}
              key={`${box.areaId}-${position}`}
              lux={room.lux}
              luxChange={change}
              name={room.area.name}
            >
              {box.glyphs.map((glyph) => {
                const light = room.lights.find((item) => item.entityId === glyph.entityId);
                const sensor = room.sensors.find((item) => item.entityId === glyph.entityId);
                const other = [...room.motion, ...room.doors].find((item) => item.entityId === glyph.entityId);
                const value = light ? light.state : sensor ? (sensor.value === null ? null : String(sensor.value)) : other?.state ?? null;
                const jump = onSelectStep && touched.has(glyph.entityId) ? () => onSelectStep(nextChangeOf(trace, glyph.entityId, index)) : undefined;
                return (
                  <EntityGlyph
                    active={projection.selected?.effect?.entityId === glyph.entityId}
                    glyph={glyph}
                    key={glyph.entityId}
                    onSelect={jump}
                    reported={sensor?.reported ?? false}
                    value={value}
                  />
                );
              })}
            </Room>
          );
        })}
        {edge && to && (
          <g aria-hidden="true" data-testid="active-edge">
            {from && from !== to && <line className="stroke-auto" strokeDasharray="5 4" strokeWidth={2} x1={from.cx} x2={to.cx} y1={from.cy} y2={to.cy} />}
            <text className="fill-auto font-mono text-[11px]" textAnchor="middle" x={from ? (from.cx + to.cx) / 2 : to.cx} y={(from ? Math.min(from.cy, to.cy) : to.cy) - 26}>{edge.automationId}</text>
          </g>
        )}
      </svg>
      <figcaption className="flex flex-col gap-0.5 text-[12px] leading-[18px] text-text-2" data-testid="twin-caption">
        {selected && <span>Step {index + 1} of {trace.length}: {projection.eventLabels[index]?.label}</span>}
        {selected?.lux && <span className="text-env-lux">Lux in {selected.lux.area}: {selected.lux.old} → {selected.lux.new} lx</span>}
        {edge && <span><span className="font-mono text-auto">{edge.automationId}</span> ran{edge.fromEntityId ? `, caused by ${edge.fromEntityId},` : ""} and changed <span className="font-mono">{edge.toEntityId}</span>.</span>}
        {cycle && <span className="text-ghost">{cycleText(cycle)}</span>}
      </figcaption>
    </figure>
  );
}

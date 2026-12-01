import { useEffect, useId, useMemo, useRef, useState, type RefObject } from "react";
import type { Assumptions, Finding, Layout, TraceAnnotation, TraceStep } from "@hauntproof/engine";
import { Cpu, Gauge, Repeat, Waypoints } from "lucide-react";
import { EntityGlyph } from "./EntityGlyph";
import { Room } from "./Room";
import type { TraceProjection } from "./traceProjection";
import { activeEdge, auraOpacity, cycleEvidence, hauntedAreaOf, luxMeter, stepEntity } from "./twinModel";
import { GLYPH_RADIUS, ROOM_PAD, twinGeometry, type GlyphBox } from "./twinGeometry";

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
  /** Force one column (rooms stacked in the narrow viewBox), e.g. for a single focused room. */
  columns?: 1 | 2;
  /** Set false when the caller renders its own text equivalent of every drawn fact. */
  caption?: boolean;
  /** The engine's step explanations (M6). When present they drive the edge, the flip counter and the caption. */
  annotation?: TraceAnnotation;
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

/** The monitor's own flip count at a step (M6): counted inside the rule's window, automation flips only. */
export function annotatedCycleText(flips: NonNullable<TraceAnnotation["steps"][number]["flips"]>): string {
  const window = flips.windowMs !== null ? ` in the last ${flips.windowMs / 1000} s` : "";
  return `${flips.entityId}: ${flips.count} ${flips.count === 1 ? "flip" : "flips"}${window}, ${flips.limit} allowed`;
}

/**
 * Curved connector from the cause to the changed entity, ending at the target's
 * rim with an arrowhead. Geometry only; no user text is involved.
 */
export function edgePath(from: GlyphBox, to: GlyphBox) {
  const dx = to.cx - from.cx;
  const dy = to.cy - from.cy;
  const length = Math.hypot(dx, dy) || 1;
  // Bow the curve upward (or sideways for a vertical edge) by a bounded share of its length.
  let nx = dy / length;
  let ny = -dx / length;
  if (ny > 0) {
    nx = -nx;
    ny = -ny;
  }
  const bow = Math.min(44, length * 0.4);
  const qx = (from.cx + to.cx) / 2 + nx * bow;
  const qy = (from.cy + to.cy) / 2 + ny * bow;
  const rim = GLYPH_RADIUS + 4;
  const unit = (x: number, y: number) => {
    const l = Math.hypot(x, y) || 1;
    return { x: x / l, y: y / l };
  };
  // The curve leaves the source and meets the target at their rims, along its tangents.
  const out = unit(qx - from.cx, qy - from.cy);
  const inward = unit(to.cx - qx, to.cy - qy);
  const ux = inward.x;
  const uy = inward.y;
  const sx = from.cx + out.x * rim;
  const sy = from.cy + out.y * rim;
  const end = { x: to.cx - ux * rim, y: to.cy - uy * rim };
  const head = [
    `${end.x},${end.y}`,
    `${end.x - ux * 8 - uy * 4.5},${end.y - uy * 8 + ux * 4.5}`,
    `${end.x - ux * 8 + uy * 4.5},${end.y - uy * 8 - ux * 4.5}`,
  ].join(" ");
  return { d: `M ${sx} ${sy} Q ${qx} ${qy} ${end.x} ${end.y}`, head };
}

const monoWidth = (text: string) => text.length * 6.7;

/** Below this width a two-room plan would shrink its text under 9 px, so rooms stack. */
const NARROW_PX = 480;

/** True while the element is narrower than NARROW_PX. Without ResizeObserver (jsdom) it stays false. */
function useNarrow(ref: RefObject<HTMLElement | null>): boolean {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setNarrow(entry.contentRect.width < NARROW_PX));
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return narrow;
}

/**
 * SVG floorplan of the selected step. Application-owned geometry and text nodes
 * only. The caption under it repeats every drawn fact as text.
 */
export function Twin({ layout, projection, trace, finding, assumptions, label, onSelectStep, columns, caption = true, annotation }: TwinProps) {
  const clipBase = `twin-clip-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const figure = useRef<HTMLElement>(null);
  const narrow = useNarrow(figure);
  const geometry = useMemo(() => twinGeometry(layout, columns ?? (narrow ? 1 : 2)), [layout, narrow, columns]);
  const index = projection.selectedIndex;
  const selected = projection.selected;
  const note = annotation?.steps[index];
  const edge = note ? (note.edge ?? null) : activeEdge(trace, index);
  const cycle = note?.flips
    ? { entityId: note.flips.entityId, flips: note.flips.count, limit: note.flips.windowMs !== null ? { maxFlips: note.flips.limit, windowMs: note.flips.windowMs } : null }
    : note ? null : cycleEvidence(finding, trace, index);
  const glyphAt = new Map(geometry.rooms.flatMap((room) => room.glyphs.map((glyph) => [glyph.entityId, glyph] as const)));
  const from = edge?.fromEntityId ? glyphAt.get(edge.fromEntityId) : undefined;
  const to = edge ? glyphAt.get(edge.toEntityId) : undefined;
  const hauntedArea = hauntedAreaOf(finding, layout);
  const touched = new Set(trace.map(stepEntity).filter((id): id is string => id !== null));
  const curve = edge && from && to && from !== to ? edgePath(from, to) : null;
  const labelWidth = edge ? monoWidth(edge.automationId) + 14 : 0;
  // The automation tag sits in a fixed slot of the changed entity's room header (right side, second line),
  // so it never covers a glyph, a value or the curve.
  const targetRoom = to ? geometry.rooms.find((room) => room.glyphs.includes(to)) : undefined;
  const edgeLabel = targetRoom
    ? { x: Math.max(targetRoom.x + labelWidth / 2 + ROOM_PAD, targetRoom.x + targetRoom.width - ROOM_PAD - labelWidth / 2), y: targetRoom.y + 51 }
    : null;
  const { house } = geometry;
  return (
    <figure className="m-0 flex flex-col gap-3" ref={figure}>
      <svg aria-label={label} className="twin block h-auto w-full" role="group" viewBox={`0 0 ${geometry.width} ${geometry.height}`}>
        {geometry.rooms.map((box, position) => {
          const room = projection.rooms[position];
          const noted = note?.lux.find((item) => item.areaId === box.areaId && item.before !== null && item.after !== null && item.before !== item.after);
          const change = noted ? { old: noted.before as number, new: noted.after as number } : selected?.lux && selected.lux.area === box.areaId ? { old: selected.lux.old, new: selected.lux.new } : null;
          const holdsCounter = cycle !== null && box.glyphs.some((glyph) => glyph.entityId === cycle.entityId);
          const idle = trace.length > 0 && !box.glyphs.some((glyph) => touched.has(glyph.entityId)) && box.areaId !== hauntedArea;
          return (
            <Room
              aura={auraOpacity(room.lux, assumptions)}
              box={box}
              clipId={`${clipBase}-${position}`}
              counter={holdsCounter && cycle ? `flips ${cycle.flips}${cycle.limit ? ` / max ${cycle.limit.maxFlips}` : ""}` : null}
              haunted={box.areaId === hauntedArea}
              idle={idle}
              key={`${box.areaId}-${position}`}
              lux={room.lux}
              luxChange={change}
              luxSource={room.luxSource}
              meter={luxMeter(room.lux, assumptions)}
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
                    step={index}
                    value={value}
                  />
                );
              })}
            </Room>
          );
        })}
        {geometry.rooms.length > 0 && <rect aria-hidden="true" className="fill-none stroke-text-2" height={house.height} rx={4} strokeWidth={2} width={house.width} x={house.x} y={house.y} />}
        {edge && to && edgeLabel && (
          <g aria-hidden="true" data-testid="active-edge">
            {curve
              ? <>
                <path className="fill-none stroke-auto" d={curve.d} strokeLinecap="round" strokeOpacity={0.25} strokeWidth={7} />
                <path className="twin-edge fill-none stroke-auto" d={curve.d} strokeLinecap="round" strokeWidth={2} />
                <polygon className="fill-auto" points={curve.head} />
              </>
              : <circle className="fill-none stroke-auto" cx={to.cx} cy={to.cy} r={GLYPH_RADIUS + 9} strokeDasharray="4 3" strokeWidth={1.5} />}
            <rect className="fill-surface stroke-auto" height={20} rx={4} strokeWidth={1} width={labelWidth} x={edgeLabel.x - labelWidth / 2} y={edgeLabel.y - 14} />
            <text className="fill-auto font-mono text-[11px]" textAnchor="middle" x={edgeLabel.x} y={edgeLabel.y}>{edge.automationId}</text>
          </g>
        )}
      </svg>
      {caption && <figcaption className="overflow-hidden rounded-[8px] border border-border bg-bg text-[12px] leading-[18px] text-text-2" data-testid="twin-caption">
        {selected && (
          <span className="flex items-start gap-2.5 border-b border-border px-3 py-2 text-text">
            <Waypoints aria-hidden="true" className="mt-px shrink-0 text-accent" size={16} strokeWidth={1.5} />
            <span>Step {index + 1} of {trace.length}: {note?.line ?? projection.eventLabels[index]?.label}</span>
          </span>
        )}
        {(note
          ? note.lux.filter((item) => item.before !== item.after).map((item) => ({ area: item.areaId, old: item.before, new: item.after }))
          : selected?.lux ? [selected.lux] : []
        ).map((change) => (
          <span className="flex items-start gap-2.5 px-3 py-1.5" key={change.area}>
            <Gauge aria-hidden="true" className="mt-px shrink-0 text-env-lux" size={16} strokeWidth={1.5} />
            <span className="text-env-lux">Lux in {change.area}: {change.old ?? "not set"} → {change.new ?? "not set"} lx</span>
          </span>
        ))}
        {edge && (
          <span className="flex items-start gap-2.5 px-3 py-1.5">
            <Cpu aria-hidden="true" className="mt-px shrink-0 text-auto" size={16} strokeWidth={1.5} />
            <span><span className="font-mono text-auto">{edge.automationId}</span> ran{edge.fromEntityId ? `, caused by ${edge.fromEntityId},` : ""} and changed <span className="font-mono text-text">{edge.toEntityId}</span>.</span>
          </span>
        )}
        {cycle && (
          <span className="flex items-start gap-2.5 px-3 py-1.5">
            <Repeat aria-hidden="true" className="mt-px shrink-0 text-ghost" size={16} strokeWidth={1.5} />
            <span className="text-ghost">{note?.flips ? annotatedCycleText(note.flips) : cycleText(cycle)}</span>
          </span>
        )}
        {!selected && <span className="block px-3 py-2">Rooms, lights and sensors from layout.json. A séance plays its ghosts out here.</span>}
      </figcaption>}
    </figure>
  );
}

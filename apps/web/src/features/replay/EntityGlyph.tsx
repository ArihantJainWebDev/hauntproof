import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { DoorClosed, DoorOpen, Footprints, Gauge, Lightbulb } from "lucide-react";
import { NOT_REPORTED } from "./traceProjection";
import { GLYPH_RADIUS, type GlyphBox, type GlyphKind } from "./twinGeometry";

export const KIND_LABEL: Record<GlyphKind, string> = {
  light: "light",
  lux_sensor: "lux sensor",
  motion: "motion sensor",
  door: "door",
};

interface EntityGlyphProps {
  glyph: GlyphBox;
  /** Recorded state, or the latest sensor value, as text. Null when the trace has none yet. */
  value: string | null;
  /** The selected step changed this entity. */
  active: boolean;
  /** The selected step is a report from this sensor. */
  reported: boolean;
  /** Present when the trace changes this entity; selects its next change. */
  onSelect?: () => void;
}

/** Short visible label; the full entity ID is in the accessible name and title. */
function shortId(entityId: string): string {
  const name = entityId.includes(".") ? entityId.slice(entityId.indexOf(".") + 1) : entityId;
  return name.length > 12 ? `${name.slice(0, 11)}…` : name;
}

export function glyphName(glyph: GlyphBox, value: string | null, active: boolean, reported: boolean): string {
  const parts = [`${glyph.entityId}, ${KIND_LABEL[glyph.kind]}: ${value ?? NOT_REPORTED}`];
  if (active) parts.push("changed at this step");
  if (reported) parts.push("reports at this step");
  return parts.join(", ");
}

export function EntityGlyph({ glyph, value, active, reported, onSelect }: EntityGlyphProps) {
  const { cx, cy, kind } = glyph;
  const on = kind === "light" && value === "on";
  const Icon = kind === "light" ? Lightbulb : kind === "lux_sensor" ? Gauge : kind === "motion" ? Footprints : value === "on" || value === "open" ? DoorOpen : DoorClosed;
  const name = glyphName(glyph, value, active, reported);
  const interactive = onSelect !== undefined;
  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    onSelect?.();
  };
  return (
    <g data-entity={glyph.entityId}>
      <g
        aria-label={interactive ? `${name}. Jump to its next change.` : name}
        className={interactive ? "twin-glyph cursor-pointer" : "twin-glyph"}
        data-active={active || undefined}
        onClick={onSelect}
        onKeyDown={interactive ? onKeyDown : undefined}
        role={interactive ? "button" : "img"}
        tabIndex={interactive ? 0 : undefined}
      >
        <title>{name}</title>
        {reported && <circle className="fill-none stroke-env-lux" cx={cx} cy={cy} r={GLYPH_RADIUS + 6} strokeDasharray="3 3" strokeWidth={1.5} />}
        <circle
          className={`${on ? "fill-env-lux" : "fill-surface"} ${active ? "stroke-accent" : "stroke-border"}`}
          cx={cx}
          cy={cy}
          fillOpacity={on ? 0.22 : 1}
          r={GLYPH_RADIUS}
          strokeWidth={active ? 2 : 1}
        />
        <Icon aria-hidden="true" className={on || kind === "lux_sensor" ? "text-env-lux" : kind === "motion" ? "text-accent" : "text-text-2"} height={20} strokeWidth={1.5} width={20} x={cx - 10} y={cy - 10} />
      </g>
      {/* Shortened visible labels; the full facts are in the accessible name above. */}
      <g aria-hidden="true">
        <text className="fill-text font-mono text-[11px]" textAnchor="middle" x={cx} y={cy + GLYPH_RADIUS + 15}>{shortId(glyph.entityId)}</text>
        <text className={`${active ? "fill-accent" : "fill-text-2"} font-mono text-[11px]`} textAnchor="middle" x={cx} y={cy + GLYPH_RADIUS + 29}>{value ?? "–"}</text>
      </g>
    </g>
  );
}

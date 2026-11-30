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
  /** Changes the key of the report pulse, so it plays once per reporting step. */
  step: number;
  /** Present when the trace changes this entity; selects its next change. */
  onSelect?: () => void;
}

export function glyphName(glyph: GlyphBox, value: string | null, active: boolean, reported: boolean): string {
  const parts = [`${glyph.entityId}, ${KIND_LABEL[glyph.kind]}: ${value ?? NOT_REPORTED}`];
  if (active) parts.push("changed at this step");
  if (reported) parts.push("reports at this step");
  return parts.join(", ");
}

function iconClass(kind: GlyphKind, on: boolean, active: boolean): string {
  if (active) return "text-accent";
  if (on || kind === "lux_sensor") return "text-env-lux";
  if (kind === "motion") return "text-text";
  return "text-text-2";
}

export function EntityGlyph({ glyph, value, active, reported, step, onSelect }: EntityGlyphProps) {
  const { cx, cy, kind } = glyph;
  const on = kind === "light" && value === "on";
  const engaged = on || ((kind === "motion" || kind === "door") && (value === "on" || value === "open"));
  const Icon = kind === "light" ? Lightbulb : kind === "lux_sensor" ? Gauge : kind === "motion" ? Footprints : value === "on" || value === "open" ? DoorOpen : DoorClosed;
  const name = glyphName(glyph, value, active, reported);
  const interactive = onSelect !== undefined;
  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    onSelect?.();
  };
  const ring = active ? "stroke-accent" : on ? "stroke-env-lux" : engaged ? "stroke-text-2" : "stroke-border";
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
        {reported && (
          <>
            <circle className="fill-none stroke-env-lux" cx={cx} cy={cy} r={GLYPH_RADIUS + 6} strokeDasharray="3 3" strokeWidth={1.5} />
            {/* One pulse per report, keyed by step; reduced motion leaves only the dashed ring. */}
            <circle className="twin-pulse fill-none stroke-env-lux" cx={cx} cy={cy} key={step} r={GLYPH_RADIUS + 6} strokeWidth={1.5} />
          </>
        )}
        {active && <circle className="fill-none stroke-accent" cx={cx} cy={cy} r={GLYPH_RADIUS + 4} strokeOpacity={0.35} strokeWidth={4} />}
        <circle
          className={`twin-dot ${on ? "fill-env-lux" : "fill-bg"} ${ring}`}
          cx={cx}
          cy={cy}
          fillOpacity={on ? 0.24 : 1}
          r={GLYPH_RADIUS}
          strokeWidth={active ? 2 : 1.25}
        />
        <Icon aria-hidden="true" className={iconClass(kind, on, active)} height={18} strokeWidth={1.5} width={18} x={cx - 9} y={cy - 9} />
      </g>
      {/* Shortened visible labels; the full facts are in the accessible name above. */}
      <g aria-hidden="true">
        <text className="fill-text-2 font-mono text-[11px]" textAnchor="middle" x={cx} y={cy + GLYPH_RADIUS + 16}>{glyph.label}</text>
        <text className={`${active ? "fill-accent" : on ? "fill-env-lux" : "fill-text"} font-mono text-[12px] font-medium`} textAnchor="middle" x={cx} y={cy + GLYPH_RADIUS + 31}>{value ?? "–"}</text>
      </g>
    </g>
  );
}

import type { ReactNode } from "react";
import { GLYPH_RADIUS, ROOM_PAD, type RoomBox } from "./twinGeometry";

interface RoomProps {
  box: RoomBox;
  name: string;
  lux: number | null;
  /** "sensor" when `lux` is the latest sensor report rather than modelled lux. */
  luxSource: "model" | "sensor" | null;
  /** Lux change recorded by the selected step in this room. */
  luxChange: { old: number; new: number } | null;
  aura: number | null;
  /** Lux meter fill, 0 to 1, from modelled lux against daylight. Null when lux is not reported. */
  meter: number | null;
  haunted: boolean;
  /** No step of the trace touches this room; Séance dims it. */
  idle: boolean;
  /** Flip counter text for the room that holds the counted entity. */
  counter: string | null;
  /** Unique id for the clip path, so two twins on one page never share one. */
  clipId: string;
  children: ReactNode;
}

export function roomName(name: string, lux: number | null, luxChange: RoomProps["luxChange"], luxSource: RoomProps["luxSource"] = "model"): string {
  const luxText = luxChange ? `lux ${luxChange.old} → ${luxChange.new} at this step` : lux === null ? "lux not reported" : luxSource === "sensor" ? `sensor reports ${lux} lx` : `${lux} lx`;
  return `${name}, ${luxText}`;
}

/** Approximate width of 11 px JetBrains Mono text, for the counter tag. */
const monoWidth = (text: string) => text.length * 6.7;

export function Room({ box, name, lux, luxSource, luxChange, aura, meter, haunted, idle, counter, clipId, children }: RoomProps) {
  const { x, y, width, height } = box;
  // The aura spreads from the room's first light, the source of its own lux.
  const source = box.glyphs.find((glyph) => glyph.kind === "light");
  const meterY = y + height - 14;
  const meterStart = x + ROOM_PAD;
  const meterEnd = x + width - ROOM_PAD;
  const counterWidth = counter ? monoWidth(counter) + 16 : 0;
  // The halo grows with lux above the dark floor of the aura scale, so a dark room shows none.
  const glow = aura === null ? 0 : Math.max(0, aura - 0.04);
  return (
    <g aria-label={roomName(name, lux, luxChange, luxSource)} className={idle ? "twin-room twin-idle" : "twin-room"} data-area={box.areaId} role="group">
      <title>{roomName(name, lux, luxChange, luxSource)}</title>
      <clipPath id={clipId}>
        <rect height={height} width={width} x={x} y={y} />
      </clipPath>
      <rect className="fill-surface" height={height} width={width} x={x} y={y} />
      {aura !== null && (
        source
          ? (
            <g clipPath={`url(#${clipId})`}>
              {/* Two flat discs instead of a gradient: a wide halo and a brighter core. */}
              <circle className="twin-aura fill-env-lux" cx={source.cx} cy={source.cy} data-testid="lux-aura" fillOpacity={glow * 0.45} r={GLYPH_RADIUS * 3.6} />
              <circle className="twin-aura fill-env-lux" cx={source.cx} cy={source.cy} fillOpacity={glow * 0.7} r={GLYPH_RADIUS * 2.4} />
            </g>
          )
          : <rect className="twin-aura fill-env-lux" data-testid="lux-aura" fillOpacity={aura / 2} height={height} width={width} x={x} y={y} />
      )}
      {/* Interior walls are hairlines; the outer wall is drawn once by the house. */}
      <rect className="fill-none stroke-border" height={height} width={width} x={x} y={y} />
      {haunted && <rect className="fill-none stroke-ghost" data-testid="haunted-room" height={height - 4} strokeWidth={1.5} width={width - 4} x={x + 2} y={y + 2} />}
      <text className="fill-text text-[13px] font-semibold" x={x + ROOM_PAD} y={y + 26}>{name}</text>
      <text className={`${luxChange ? "fill-env-lux" : "fill-text-2"} font-mono text-[11px]`} x={x + ROOM_PAD} y={y + 43}>
        {luxChange ? `lux ${luxChange.old} → ${luxChange.new}` : lux === null ? "lux –" : luxSource === "sensor" ? `sensor ${lux} lx` : `lux ${lux}`}
      </text>
      {counter && (
        <g>
          <rect className="fill-surface stroke-ghost" height={20} rx={10} strokeWidth={1} width={counterWidth} x={x + width - ROOM_PAD - counterWidth} y={y + 12} />
          <text className="fill-ghost font-mono text-[11px]" data-testid="cycle-counter" textAnchor="middle" x={x + width - ROOM_PAD - counterWidth / 2} y={y + 26}>{counter}</text>
        </g>
      )}
      {meter !== null && (
        <g aria-hidden="true">
          <line className="stroke-border" strokeLinecap="round" strokeWidth={3} x1={meterStart} x2={meterEnd} y1={meterY} y2={meterY} />
          {meter > 0 && <line className="twin-meter stroke-env-lux" strokeLinecap="round" strokeWidth={3} x1={meterStart} x2={meterStart + Math.max(3, (meterEnd - meterStart) * meter)} y1={meterY} y2={meterY} />}
        </g>
      )}
      {children}
    </g>
  );
}

import type { ReactNode } from "react";
import type { RoomBox } from "./twinGeometry";

interface RoomProps {
  box: RoomBox;
  name: string;
  lux: number | null;
  /** Lux change recorded by the selected step in this room. */
  luxChange: { old: number; new: number } | null;
  aura: number | null;
  haunted: boolean;
  /** Flip counter text for the room that holds the counted entity. */
  counter: string | null;
  children: ReactNode;
}

export function roomName(name: string, lux: number | null, luxChange: RoomProps["luxChange"]): string {
  const luxText = luxChange ? `lux ${luxChange.old} → ${luxChange.new} at this step` : lux === null ? "lux not reported" : `${lux} lx`;
  return `${name}, ${luxText}`;
}

export function Room({ box, name, lux, luxChange, aura, haunted, counter, children }: RoomProps) {
  const { x, y, width, height } = box;
  return (
    <g aria-label={roomName(name, lux, luxChange)} data-area={box.areaId} role="group">
      <title>{roomName(name, lux, luxChange)}</title>
      <rect className="fill-bg" height={height} rx={10} width={width} x={x} y={y} />
      {aura !== null && <rect className="twin-aura fill-env-lux" data-testid="lux-aura" fillOpacity={aura} height={height} rx={10} width={width} x={x} y={y} />}
      <rect className={`fill-none ${haunted ? "stroke-ghost" : "stroke-border"}`} height={height} rx={10} strokeWidth={haunted ? 1.5 : 1} width={width} x={x} y={y} />
      <text className="fill-text text-[13px] font-semibold" x={x + 16} y={y + 24}>{name}</text>
      <text className={`${luxChange ? "fill-env-lux" : "fill-text-2"} font-mono text-[11px]`} x={x + 16} y={y + 40}>
        {luxChange ? `lux ${luxChange.old} → ${luxChange.new}` : lux === null ? "lux –" : `lux ${lux}`}
      </text>
      {counter && <text className="fill-ghost font-mono text-[11px]" data-testid="cycle-counter" textAnchor="end" x={x + width - 16} y={y + 24}>{counter}</text>}
      {children}
    </g>
  );
}

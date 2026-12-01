import { useState } from "react";

/**
 * The six load-bearing parts (architecture: "Frankenstein parts") and how data
 * moves between them. Our own SVG; every label is also in the list beside it.
 * Selecting a part highlights it and its wires; nothing animates on its own.
 */
export const PARTS = [
  { id: 1, name: "Automation language", short: "Parser", detail: "YAML → model", body: "Reads Home Assistant YAML in both legacy and modern spellings, and marks every line it cannot follow instead of dropping it.", without: "Without it there is nothing to check." },
  { id: 2, name: "Temporal simulator", short: "Simulator", detail: "virtual clock · modes", body: "Plays Home Assistant timing on an event-jump clock: single and restart modes, for: windows, fixed delays.", without: "Without it, single-mode and for: ghosts never happen." },
  { id: 3, name: "Room physics", short: "Environment", detail: "lux = ambient + lights", body: "Lights raise their room's lux and sensors report it two seconds later, so rules can meet through the room.", without: "Without it the lux loop is not found. The Room physics switch shows this." },
  { id: 4, name: "Property-based explorer", short: "Explorer", detail: "seeded · shrinking", body: "Tries seeded sequences of motion, daylight, doors and time, then shrinks a failing one until every step matters.", without: "Without it, a person has to guess the evening that breaks the house." },
  { id: 5, name: "EARS house rules", short: "Monitors", detail: "3 EARS patterns", body: "Turns short sentences about the house into monitors that check every step of every sequence.", without: "Without them only flapping can be noticed." },
  { id: 6, name: "Haunted twin replay", short: "Replay", detail: "floorplan · causes", body: "Replays the shortest counterexample on the floorplan, with the trigger and condition values behind each step.", without: "Without it a finding is a list of events nobody reads." },
] as const;

type PartId = (typeof PARTS)[number]["id"];

const NODE = { w: 200, h: 60 };
const AT: Record<PartId, { x: number; y: number }> = {
  1: { x: 16, y: 28 },
  2: { x: 280, y: 28 },
  3: { x: 544, y: 28 },
  4: { x: 280, y: 156 },
  5: { x: 544, y: 156 },
  6: { x: 808, y: 92 },
};

/** Wires between parts, with a label slot clear of every node and curve. */
const WIRES: Array<{ from: PartId; to: PartId; d: string; label: string; lx: number; ly: number; anchor?: "start" | "middle"; dashed?: boolean }> = [
  { from: 1, to: 2, d: "M216 58 H274", label: "IR", lx: 246, ly: 50 },
  { from: 2, to: 3, d: "M480 48 H538", label: "lights", lx: 510, ly: 40 },
  { from: 3, to: 2, d: "M544 70 H486", label: "lux", lx: 514, ly: 86, dashed: true },
  { from: 4, to: 2, d: "M330 156 V94", label: "commands", lx: 338, ly: 130, anchor: "start" },
  { from: 2, to: 5, d: "M480 78 C 520 100, 540 120, 590 152", label: "trace", lx: 520, ly: 124, anchor: "start" },
  { from: 5, to: 4, d: "M544 202 H486", label: "verdict", lx: 514, ly: 220, dashed: true },
  { from: 5, to: 6, d: "M744 186 C 784 186, 790 122, 802 122", label: "shortest story", lx: 908, ly: 176 },
];

export function PartsDiagram() {
  const [selected, setSelected] = useState<PartId | null>(null);
  const lit = (id: PartId) => selected === null || selected === id;
  const wireLit = (from: PartId, to: PartId) => selected === null || selected === from || selected === to;
  const part = selected === null ? null : PARTS.find((item) => item.id === selected) ?? null;
  return (
    <div className="flex flex-col gap-4">
      <div className="panel overflow-hidden">
        {/* Below 640 px the drawing would shrink past legibility; the list carries the same content. */}
        <svg aria-hidden="true" className="parts hidden h-auto w-full px-4 pt-4 sm:block" viewBox="0 0 1024 240">
          <defs>
            <marker id="parts-head" markerHeight="8" markerWidth="8" orient="auto-start-reverse" refX="6" refY="4" viewBox="0 0 8 8">
              <path className="fill-text-2" d="M0 0 L8 4 L0 8 z" />
            </marker>
          </defs>
          {WIRES.map((wire) => (
            <g className="parts-wire" data-lit={wireLit(wire.from, wire.to)} key={`${wire.from}-${wire.to}`}>
              <path className="fill-none stroke-text-2" d={wire.d} markerEnd="url(#parts-head)" strokeDasharray={wire.dashed ? "5 4" : undefined} strokeWidth={1.5} />
              <text className="fill-text-2 font-mono text-[12px]" textAnchor={wire.anchor ?? "middle"} x={wire.lx} y={wire.ly}>{wire.label}</text>
            </g>
          ))}
          {PARTS.map((item) => {
            const { x, y } = AT[item.id];
            const active = selected === item.id;
            return (
              <g className="parts-node" data-lit={lit(item.id)} key={item.id}>
                <rect className={active ? "fill-surface-2 stroke-accent" : "fill-surface stroke-border"} height={NODE.h} rx={8} strokeWidth={active ? 2 : 1} width={NODE.w} x={x} y={y} />
                <circle className={active ? "fill-accent" : "fill-bg stroke-border"} cx={x + 22} cy={y + NODE.h / 2} r={11} strokeWidth={1} />
                <text className={`${active ? "fill-on-accent" : "fill-accent"} font-mono text-[12px]`} textAnchor="middle" x={x + 22} y={y + NODE.h / 2 + 4}>{item.id}</text>
                <text className="fill-text text-[15px] font-semibold" x={x + 44} y={y + 26}>{item.short}</text>
                <text className="fill-text-2 font-mono text-[11px]" x={x + 44} y={y + 44}>{item.detail}</text>
              </g>
            );
          })}
        </svg>
        <p aria-live="polite" className="border-border px-5 py-3 text-[13px] leading-5 text-text-2 sm:border-t">
          {part ? <><span className="font-medium text-text">{part.name}.</span> {part.without}</> : "Select a part to see what breaks without it."}
        </p>
      </div>
      <ol aria-label="The six parts" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {PARTS.map((item) => (
          <li key={item.id}>
            <button
              aria-pressed={selected === item.id}
              className={`flex h-full w-full items-start gap-3 rounded-control border px-3 py-2.5 text-left transition-colors duration-[120ms] ${selected === item.id ? "border-accent bg-surface-2" : "border-border bg-surface hover:bg-surface-2"}`}
              onClick={() => setSelected((current) => (current === item.id ? null : item.id))}
              type="button"
            >
              <span className="mt-px flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-accent font-mono text-[12px] text-accent">{item.id}</span>
              <span className="min-w-0">
                <span className="block text-[14px] font-semibold text-text">{item.name}</span>
                <span className="mt-0.5 block text-[13px] leading-5 text-text-2">{item.body}</span>
              </span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

import { useState, type ReactNode } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from "lucide-react";

/**
 * The six load-bearing parts (architecture: "Frankenstein parts") and how data
 * moves between them. Built from HTML and CSS grid, not SVG text: SVG labels
 * scale with the drawing, fall under the browser's minimum font size on narrow
 * windows and overflow their boxes. Here every label wraps like normal text.
 */
export const PARTS = [
  { id: 1, name: "Automation language", short: "Parser", detail: "YAML → model", body: "Reads Home Assistant YAML in both legacy and modern spellings, and marks every line it cannot follow instead of dropping it.", without: "Without it there is nothing to check." },
  { id: 2, name: "Temporal simulator", short: "Simulator", detail: "virtual clock · modes · for:", body: "Plays Home Assistant timing on an event-jump clock: single and restart modes, for: windows, fixed delays.", without: "Without it, single-mode and for: ghosts never happen." },
  { id: 3, name: "Room physics", short: "Environment", detail: "lux = ambient + lights", body: "Lights raise their room's lux and sensors report it two seconds later, so rules can meet through the room.", without: "Without it the lux loop is not found. The Room physics switch in the workspace shows this." },
  { id: 4, name: "Property-based explorer", short: "Explorer", detail: "seeded · shrinking", body: "Tries seeded sequences of motion, daylight, doors and time, then shrinks a failing one until every step matters.", without: "Without it, a person has to guess the evening that breaks the house." },
  { id: 5, name: "EARS house rules", short: "Monitors", detail: "3 EARS patterns", body: "Turns short sentences about the house into monitors that check every step of every sequence.", without: "Without them only flapping can be noticed." },
  { id: 6, name: "Haunted twin replay", short: "Replay", detail: "floorplan · causes", body: "Replays the shortest counterexample on the floorplan, with the trigger and condition values behind each step.", without: "Without it a finding is a list of events nobody reads." },
] as const;

type PartId = (typeof PARTS)[number]["id"];

/**
 * Data flow as plain sentences: the screen-reader equivalent of the connectors,
 * and the source of which wires light up for a selected part.
 */
const FLOWS: Array<{ from: PartId; to: PartId; text: string }> = [
  { from: 1, to: 2, text: "The parser hands the automation model (IR) to the simulator." },
  { from: 2, to: 3, text: "The simulator tells the environment which lights are on." },
  { from: 3, to: 2, text: "The environment reports lux back to the simulator." },
  { from: 4, to: 3, text: "The explorer sends commands: motion, daylight, doors and time." },
  { from: 2, to: 5, text: "The simulator's trace goes to the monitors." },
  { from: 5, to: 4, text: "The monitors return a verdict, which guides shrinking." },
  { from: 5, to: 6, text: "The shortest failing story goes to the replay." },
];

/** How a wire is drawn: accent when it touches the selected part, neutral when nothing is selected, faint otherwise. Text never fades. */
type Tone = "accent" | "neutral" | "faint";
const toneOf = (selected: PartId | null, ...ids: PartId[]): Tone => (selected === null ? "neutral" : ids.includes(selected) ? "accent" : "faint");
const LINE: Record<Tone, string> = { accent: "bg-accent", neutral: "bg-text-2", faint: "bg-border" };
const BORDER: Record<Tone, string> = { accent: "border-accent", neutral: "border-text-2", faint: "border-border" };
const ICON: Record<Tone, string> = { accent: "text-accent", neutral: "text-text-2", faint: "text-border" };
const LABEL: Record<Tone, string> = { accent: "text-accent", neutral: "text-text-2", faint: "text-text-2" };

function Node({ id, selected, onSelect }: { id: PartId; selected: PartId | null; onSelect: (id: PartId) => void }) {
  const part = PARTS[id - 1];
  const active = selected === id;
  return (
    <button
      aria-pressed={active}
      className={`parts-node flex min-w-0 items-start gap-3 rounded-[8px] border px-4 py-3.5 text-left transition-colors duration-[120ms] ${active ? "border-accent bg-surface-2" : "border-border bg-surface hover:border-text-3 hover:bg-surface-2"}`}
      onClick={() => onSelect(id)}
      type="button"
    >
      <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border font-mono text-[12px] ${active ? "border-accent bg-accent text-on-accent" : "border-accent text-accent"}`}>{id}</span>{" "}
      <span className="min-w-0">
        {/* Spaces between the spans, so the accessible name reads "2 Simulator virtual clock …", not "2Simulatorvirtual…". */}
        <span className="block text-[15px] font-semibold leading-5 text-text">{part.short}</span>{" "}
        <span className="mt-1 block font-mono text-[12px] leading-[18px] text-text-2">{part.detail}</span>
      </span>
    </button>
  );
}

/** A straight horizontal wire with its label above; `back` adds the dashed return wire below (lights → / ← lux). */
function Across({ label, direction, tone, back }: { label: string; direction: "right" | "left"; tone: Tone; back?: { label: string; tone: Tone } }) {
  return (
    <div aria-hidden="true" className="flex flex-col justify-center gap-2 px-2">
      <Wire label={label} tone={tone}>
        {direction === "left" && <ArrowLeft className={`-mr-1.5 shrink-0 ${ICON[tone]}`} size={14} strokeWidth={1.75} />}
        <span className={`h-px flex-1 ${LINE[tone]}`} />
        {direction === "right" && <ArrowRight className={`-ml-1.5 shrink-0 ${ICON[tone]}`} size={14} strokeWidth={1.75} />}
      </Wire>
      {back && (
        <Wire below label={back.label} tone={back.tone}>
          <ArrowLeft className={`-mr-1.5 shrink-0 ${ICON[back.tone]}`} size={14} strokeWidth={1.75} />
          <span className={`h-0 flex-1 border-t border-dashed ${BORDER[back.tone]}`} />
        </Wire>
      )}
    </div>
  );
}

function Wire({ label, tone, below = false, children }: { label: string; tone: Tone; below?: boolean; children: ReactNode }) {
  return (
    <div className={`flex items-stretch gap-1 ${below ? "flex-col-reverse" : "flex-col"}`}>
      <span className={`text-center font-mono text-[11px] leading-4 transition-colors duration-[120ms] ${LABEL[tone]}`}>{label}</span>
      <span className="flex items-center">{children}</span>
    </div>
  );
}

/** A straight vertical wire with its label beside it. */
function Down({ label, direction, tone }: { label: string; direction: "up" | "down"; tone: Tone }) {
  const Arrow = direction === "down" ? ArrowDown : ArrowUp;
  return (
    <div aria-hidden="true" className="flex items-stretch justify-center gap-2 py-1.5">
      <span className="flex flex-col items-center">
        {direction === "up" && <Arrow className={`-mb-1.5 shrink-0 ${ICON[tone]}`} size={14} strokeWidth={1.75} />}
        <span className={`w-0 flex-1 border-l ${BORDER[tone]}`} />
        {direction === "down" && <Arrow className={`-mt-1.5 shrink-0 ${ICON[tone]}`} size={14} strokeWidth={1.75} />}
      </span>
      <span className={`self-center font-mono text-[11px] leading-4 ${LABEL[tone]}`}>{label}</span>
    </div>
  );
}

export function PartsDiagram() {
  const [selected, setSelected] = useState<PartId | null>(3);
  const select = (id: PartId) => setSelected((current) => (current === id ? null : id));
  const tone = (from: PartId, to: PartId) => toneOf(selected, from, to);
  const part = selected === null ? null : PARTS[selected - 1];
  const node = (id: PartId) => <Node id={id} onSelect={select} selected={selected} />;

  return (
    <div className="flex flex-col gap-4">
      <div className="panel overflow-hidden">
        <p className="sr-only">{FLOWS.map((flow) => flow.text).join(" ")}</p>
        {/* Two lanes from md up: the model on top, the search below. Every wire is straight. */}
        <div className="hidden grid-cols-[minmax(0,1fr)_96px_minmax(0,1fr)_96px_minmax(0,1fr)] grid-rows-[auto_64px_auto] p-5 md:grid lg:p-7">
          {node(1)}
          <Across direction="right" label="IR" tone={tone(1, 2)} />
          {node(2)}
          <Across back={{ label: "lux", tone: tone(3, 2) }} direction="right" label="lights" tone={tone(2, 3)} />
          {node(3)}

          <span />
          <span />
          <Down direction="down" label="trace" tone={tone(2, 5)} />
          <span />
          <Down direction="up" label="commands" tone={tone(4, 3)} />

          {node(6)}
          <Across direction="left" label="shortest story" tone={tone(5, 6)} />
          {node(5)}
          <Across direction="right" label="verdict" tone={tone(5, 4)} />
          {node(4)}
        </div>
        {/* Below md the lanes do not fit; the parts stay selectable and the flow is in the text. */}
        <div className="grid grid-cols-2 gap-2 p-4 md:hidden">
          {PARTS.map((item) => <div className="grid" key={item.id}>{node(item.id)}</div>)}
        </div>
        <div aria-live="polite" className="flex min-h-[68px] flex-col justify-center gap-1 border-t border-border bg-bg px-5 py-3.5 lg:px-7">
          {part
            ? <>
              <p className="text-[14px] font-semibold text-text"><span className="font-mono text-accent">{part.id}</span> · {part.name}</p>
              <p className="text-[13px] leading-5 text-text-2">{part.body} <span className="text-text">{part.without}</span></p>
            </>
            : <p className="text-[13px] leading-5 text-text-2">Select a part to see what it does and what breaks without it.</p>}
        </div>
      </div>
    </div>
  );
}

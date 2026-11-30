import { useState } from "react";
import { ChevronLeft, ChevronRight, RotateCcw } from "lucide-react";
import { GhostGlyph } from "../../components/GhostGlyph";

type Tone = "accent" | "auto" | "lux" | "ghost";

interface Step {
  id: number;
  time: string;
  title: string;
  detail: string;
  tone: Tone;
  wire: string;
  dashed?: boolean;
  badge: [number, number];
  lux: number;
  light: "on" | "off";
}

/**
 * The Hollow House lux loop, drawn from fixtures/samples/hollow-house and the
 * default environment assumptions (ambient dark 5 lx, light 350 lx, 2 s report).
 * This is an explanation of the mechanism, not an engine result.
 */
const STEPS: Step[] = [
  { id: 1, time: "0.0 s", title: "Someone walks in", detail: "binary_sensor.living_room_motion → on", tone: "accent", wire: "M96 312 V99", badge: [96, 123], lux: 5, light: "off" },
  { id: 2, time: "0.0 s", title: "Rule A turns the light on", detail: "dark-motion-light: state trigger, condition motion on ✓", tone: "auto", wire: "M220 99 V240 H279", badge: [220, 123], lux: 5, light: "on" },
  { id: 3, time: "0.0 s", title: "The light brightens the room", detail: "Room lux 5 → 355. The light contributes 350 lx.", tone: "lux", wire: "M322 240 H470 V330 H515", dashed: true, badge: [400, 240], lux: 355, light: "on" },
  { id: 4, time: "2.0 s", title: "The sensor reports 355 lx", detail: "bright-light-off: numeric_state crosses above 300", tone: "lux", wire: "M536 312 V99", badge: [536, 123], lux: 355, light: "on" },
  { id: 5, time: "2.0 s", title: "Rule B turns the light off", detail: "Room lux 355 → 5", tone: "auto", wire: "M420 99 V190 H300 V219", badge: [420, 123], lux: 5, light: "off" },
  { id: 6, time: "4.0 s", title: "The sensor reports 5 lx", detail: "dark-motion-light: numeric_state crosses below 50. Motion never cleared, so Rule A fires again.", tone: "ghost", wire: "M554 330 H594 V382 H60 V99", dashed: true, badge: [330, 382], lux: 5, light: "off" },
];

const STROKE: Record<Tone, string> = { accent: "stroke-accent", auto: "stroke-auto", lux: "stroke-env-lux", ghost: "stroke-ghost" };
const FILL: Record<Tone, string> = { accent: "fill-accent", auto: "fill-auto", lux: "fill-env-lux", ghost: "fill-ghost" };
const BADGE: Record<Tone, string> = { accent: "border-accent text-accent", auto: "border-auto text-auto", lux: "border-env-lux text-env-lux", ghost: "border-ghost text-ghost" };

const RULE_A_STEPS = [1, 2, 6];
const RULE_B_STEPS = [4, 5];

export function LoopDiagram({ sentence }: { sentence: string }) {
  const [selected, setSelected] = useState<number | null>(null);
  const [preview, setPreview] = useState<number | null>(null);
  const shown = preview ?? selected;
  const step = STEPS.find((item) => item.id === shown);

  const isLit = (id: number) => shown === null || shown === id;
  const advance = (delta: number) => {
    setPreview(null);
    setSelected((current) => {
      const next = (current ?? (delta > 0 ? 0 : STEPS.length + 1)) + delta;
      return next < 1 || next > STEPS.length ? null : next;
    });
  };

  const glow = step ? (step.light === "on" ? 0.26 : 0.05) : 0.14;
  const ruleA = shown !== null && RULE_A_STEPS.includes(shown);
  const ruleB = shown !== null && RULE_B_STEPS.includes(shown);

  return (
    <div className="grid lg:grid-cols-[minmax(0,1.5fr)_minmax(320px,1fr)]">
      <div className="relative border-b border-border p-4 sm:p-6 lg:border-b-0 lg:border-r">
        <svg aria-labelledby="loop-svg-title loop-svg-desc" className="h-auto w-full" role="img" viewBox="0 0 640 420">
          <title id="loop-svg-title">Wiring diagram of the Hollow House lux loop</title>
          <desc id="loop-svg-desc">Two automations connected through the living room light and lux sensor. Each numbered connector matches a step in the list.</desc>
          <defs>
            <pattern height="16" id="hp-loop-dots" patternUnits="userSpaceOnUse" width="16">
              <circle className="fill-border" cx="1" cy="1" r="1" />
            </pattern>
            {(Object.keys(STROKE) as Tone[]).map((tone) => (
              <marker id={`hp-arrow-${tone}`} key={tone} markerHeight="7" markerWidth="7" orient="auto-start-reverse" refX="6" refY="3.5" viewBox="0 0 7 7">
                <path className={FILL[tone]} d="M0 0 7 3.5 0 7z" />
              </marker>
            ))}
          </defs>

          {/* Automation cards */}
          <g className={`wire ${shown === null || ruleA ? "opacity-100" : "opacity-40"}`}>
            <rect className={`fill-surface ${ruleA ? "stroke-auto" : "stroke-border"}`} height="76" rx="8" width="268" x="24" y="20" />
            <text className="fill-text-2" fontSize="10" letterSpacing="0.8" x="42" y="44">RULE A</text>
            <text className="fill-text font-mono" fontSize="13" x="42" y="64">dark-motion-light</text>
            <text className="fill-text-2" fontSize="11" x="42" y="82">motion on, or lux below 50 → light on</text>
          </g>
          <g className={`wire ${shown === null || ruleB ? "opacity-100" : "opacity-40"}`}>
            <rect className={`fill-surface ${ruleB ? "stroke-auto" : "stroke-border"}`} height="76" rx="8" width="268" x="348" y="20" />
            <text className="fill-text-2" fontSize="10" letterSpacing="0.8" x="366" y="44">RULE B</text>
            <text className="fill-text font-mono" fontSize="13" x="366" y="64">bright-light-off</text>
            <text className="fill-text-2" fontSize="11" x="366" y="82">lux above 300 → light off</text>
          </g>

          {/* Room */}
          <rect className="stroke-border" fill="url(#hp-loop-dots)" height="248" rx="10" width="592" x="24" y="150" />
          <text className="fill-text-2" fontSize="10" letterSpacing="0.8" x="112" y="174">LIVING ROOM</text>


          {/* Light */}
          <circle className="wire fill-env-lux" cx="300" cy="240" opacity={glow} r="60" />
          <circle className="fill-surface stroke-env-lux" cx="300" cy="240" r="18" strokeWidth="1.5" />
          <path className="stroke-env-lux" d="M296 246h8M297 249h6M295 239a5 5 0 1 1 10 0c0 2-1.5 3-1.5 5h-7c0-2-1.5-3-1.5-5Z" fill="none" strokeLinecap="round" strokeWidth="1.3" />
          <text className="fill-text-2 font-mono" fontSize="11" textAnchor="middle" x="300" y="284">light.living_room</text>
          <text className="fill-text-2" fontSize="10" textAnchor="middle" x="300" y="300">
            {step ? step.light : "on / off"}
            <tspan className="fill-text-2"> · room </tspan>
            <tspan className="fill-env-lux font-mono">{step ? `${step.lux} lx` : "5 ↔ 355 lx"}</tspan>
          </text>

          {/* Motion sensor */}
          <circle className="fill-surface stroke-accent" cx="96" cy="330" r="16" strokeWidth="1.5" />
          <circle className="fill-accent" cx="96" cy="330" r="3" />
          <path className="stroke-accent" d="M89 323a10 10 0 0 0 0 14M103 323a10 10 0 0 1 0 14" fill="none" strokeLinecap="round" strokeWidth="1.3" />
          <text className="fill-text-2" fontSize="11" x="122" y="334">motion</text>

          {/* Lux sensor */}
          <rect className="fill-surface stroke-env-lux" height="36" rx="6" strokeWidth="1.5" width="36" x="518" y="312" />
          <text className="fill-env-lux font-mono" fontSize="11" textAnchor="middle" x="536" y="334">lx</text>
          <text className="fill-text-2" fontSize="11" textAnchor="middle" x="536" y="366">lux sensor</text>

          {/* Connectors */}
          {STEPS.map((item) => (
            <g className={`wire ${isLit(item.id) ? "opacity-100" : "opacity-15"}`} key={item.id}>
              <path className={STROKE[item.tone]} d={item.wire} fill="none" markerEnd={`url(#hp-arrow-${item.tone})`} strokeDasharray={item.dashed ? "5 5" : undefined} strokeLinejoin="round" strokeWidth={shown === item.id ? 2.25 : 1.5} />
              <circle className={`fill-bg ${STROKE[item.tone]}`} cx={item.badge[0]} cy={item.badge[1]} r="10" strokeWidth="1.25" />
              <text className={`${FILL[item.tone]} font-mono`} fontSize="10" textAnchor="middle" x={item.badge[0]} y={item.badge[1] + 3.5}>{item.id}</text>
            </g>
          ))}
        </svg>
        <p className="mt-3 text-[12px] text-text-2">Solid connectors are automation logic. Dashed connectors travel through the room itself.</p>
      </div>

      <div className="flex flex-col">
        <div className="flex h-12 items-center justify-between border-b border-border px-5">
          <p className="text-[13px] font-medium text-text">Walk the loop</p>
          <div className="flex items-center gap-1">
            <button aria-label="Previous step" className="btn btn-ghost btn-sm btn-icon" onClick={() => advance(-1)} type="button"><ChevronLeft size={16} strokeWidth={1.5} /></button>
            <span className="w-10 text-center font-mono text-[11px] tabular-nums text-text-2">{selected ?? "–"}/{STEPS.length}</span>
            <button aria-label="Next step" className="btn btn-ghost btn-sm btn-icon" onClick={() => advance(1)} type="button"><ChevronRight size={16} strokeWidth={1.5} /></button>
          </div>
        </div>
        <ol aria-label="Steps of the lux loop" className="flex-1 divide-y divide-border">
          {STEPS.map((item) => (
            <li key={item.id}>
              <button
                aria-pressed={selected === item.id}
                className={`flex w-full gap-3.5 px-5 py-3 text-left transition-colors duration-[120ms] hover:bg-surface-2 ${shown === item.id ? "bg-surface-2" : ""}`}
                onBlur={() => setPreview(null)}
                onClick={() => setSelected((current) => (current === item.id ? null : item.id))}
                onFocus={() => setPreview(item.id)}
                onMouseEnter={() => setPreview(item.id)}
                onMouseLeave={() => setPreview(null)}
                type="button"
              >
                <span className={`mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full border font-mono text-[10px] ${BADGE[item.tone]}`}>{item.id}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="text-[13px] font-medium text-text">{item.title}</span>
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-text-2">{item.time}</span>
                  </span>
                  <span className="mt-0.5 block text-[12px] leading-[18px] text-text-2">{item.detail}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
        <div className="flex gap-3 border-t border-border bg-bg px-5 py-4 lg:rounded-br-panel">
          <GhostGlyph className="mt-0.5 shrink-0 text-ghost" kind="poltergeist" />
          <div className="min-w-0">
            <p className="flex items-center gap-2 text-[13px] font-medium text-text">Poltergeist <span className="text-text-2">·</span> <span className="text-text-2">back to step 2, every 4 seconds</span> <RotateCcw aria-hidden="true" className="text-ghost" size={13} strokeWidth={1.5} /></p>
            <p className="mt-1 font-mono text-[11px] leading-[18px] text-text-2">violates: {sentence}</p>
          </div>
        </div>
      </div>
    </div>
  );
}

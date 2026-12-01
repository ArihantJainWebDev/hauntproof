import { useMemo, type ReactNode } from "react";
import type { GhostClass } from "@hauntproof/engine";
import { motion } from "motion/react";
import { ArrowRight, ArrowUpRight, BookOpen, FlaskConical, House, LockKeyhole, Moon, Play, ShieldQuestion, Sun, Upload } from "lucide-react";
import { Brand } from "../../components/Brand";
import { CommandPalette, type PaletteGroup } from "../../components/CommandPalette";
import { GHOST_LABEL, GhostGlyph } from "../../components/GhostGlyph";
import { ThemeToggle, type Theme } from "../../components/ThemeToggle";
import { useGoldenLuxLoop } from "../../goldenTrace";
import { parseLayout, samples as bundledSamples, type SampleFixture } from "../../samples";
import { EarsSentence, ghostClassFor } from "./EarsSentence";
import { HeroReplay } from "./HeroReplay";
import type { HeroTrace } from "./heroTrace";
import { LoopDiagram } from "./LoopDiagram";
import { PartsDiagram } from "./PartsDiagram";
import { YamlSnippet } from "./YamlSnippet";

const REPO_URL = "https://github.com/Dhruv-Mishra-dm/hauntproof";
const SHARED_ENTITIES = ["light.living_room", "sensor.living_room_lux"];
const FALLBACK_SENTENCE = "THE HOUSE SHALL NOT light.living_room FLIP MORE THAN 10 TIMES IN 1 minute";

/**
 * Numbers on the landing page. Each one is engine output for the bundled
 * samples at seed 42 and the default budget, checked against a real run in
 * test/landing.test.tsx, so the page cannot drift from the engine.
 */
export const LANDING_FACTS = {
  budget: { sequences: 300, maxCommands: 20, seed: 42 },
  luxLoopCommands: 3,
  phantomCommands: 2,
  quietHouseGhosts: 0,
} as const;

const STAGES = [
  { title: "Read", body: "Parses automations.yaml into a model and marks every line it can't follow.", detail: "state · numeric_state · for: · single · restart" },
  { title: "Simulate", body: "Plays Home Assistant timing on a virtual clock, with a model of how lights change each room's lux.", detail: "event-jump clock · lux = ambient + lights" },
  { title: "Explore", body: "Tries seeded sequences of motion, daylight and doors, checking your house rules after every event.", detail: "300 sequences · ≤20 events · seed 42" },
  { title: "Shrink", body: "Cuts a failing sequence down until removing any step makes the ghost disappear.", detail: "replayable from seed and path" },
  { title: "Re-check", body: "Replays the same story against a proposed fix, then tries fresh seeds within the same bound.", detail: "same seed + fresh seeds" },
];

const GHOSTS: Array<{ kind: GhostClass; what: string; pattern: string; example: string }> = [
  { kind: "poltergeist", what: "A device that flips too often.", pattern: "THE HOUSE SHALL NOT <entity> FLIP MORE THAN <n> TIMES IN <window>", example: "A light flapping in a lux loop" },
  { kind: "phantom", what: "A state the house must never hold while a guard is true.", pattern: "WHILE <guard> THE HOUSE SHALL NOT <entity> IS <state> FOR LONGER THAN <t>", example: "Hall light off while motion is on" },
  { kind: "unmet_response", what: "A required response that never arrives in time.", pattern: "WHEN <trigger> THE HOUSE SHALL <entity> IS <state> WITHIN <window>", example: "Front door still unlocked after everyone left" },
  { kind: "runaway", what: "A cascade that will not settle.", pattern: "Built in: more than 1,000 events at one simulated instant", example: "Two rules toggling each other forever" },
];

const READS: Array<[string, string[]]> = [
  ["Triggers", ["state", "numeric_state", "for:"]],
  ["Conditions", ["state", "numeric_state", "and", "or", "not"]],
  ["Actions", ["light.*", "switch.*", "input_boolean.*", "lock.lock", "lock.unlock", "delay"]],
  ["Modes", ["single", "restart"]],
];

const UNKNOWN: Array<[string, string]> = [
  ["Templates and Jinja", "treated as unknown: either outcome is explored"],
  ["choose, if, time conditions", "kept opaque until they are supported"],
  ["sun and time triggers", "not modelled yet"],
  ["queued and parallel modes", "approximated as single, and flagged"],
  ["!include, !secret, !input", "stubbed. Nothing is read from disk."],
];

function automationBlocks(yaml: string) {
  return yaml.trim().split(/\n(?=- id:)/);
}

function SectionHeading({ id, kicker, title, children }: { id: string; kicker: string; title: string; children: ReactNode }) {
  return (
    <div className="max-w-[680px]">
      <p className="eyebrow flex items-center gap-2"><span aria-hidden="true" className="h-px w-6 bg-accent" />{kicker}</p>
      <h2 className="mt-4 text-balance font-display text-[40px] leading-[1.05] tracking-[-0.01em] text-text sm:text-[52px]" id={id}>{title}</h2>
      <p className="mt-5 text-[16px] leading-7 text-text-2">{children}</p>
    </div>
  );
}

function Connector({ label }: { label: string }) {
  return (
    <span className="flex items-center">
      <span className="h-px w-3 bg-ghost/50 md:w-5" />
      <span className="chip border-ghost/40 bg-surface font-mono text-[11px] text-ghost">{label}</span>
      <span className="h-px w-3 bg-ghost/50 md:w-5" />
    </span>
  );
}

/** Static blueprint grid behind the hero: an SVG pattern, so no CSS gradient is involved. */
function BlueprintGrid() {
  return (
    <svg aria-hidden="true" className="blueprint pointer-events-none absolute inset-0 h-full w-full" preserveAspectRatio="none">
      <defs>
        <pattern height="24" id="bp-minor" patternUnits="userSpaceOnUse" width="24">
          <path d="M24 0H0V24" fill="none" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1" />
        </pattern>
        <pattern height="120" id="bp-major" patternUnits="userSpaceOnUse" width="120">
          <rect fill="url(#bp-minor)" height="120" width="120" />
          <path d="M120 0H0V120" fill="none" stroke="currentColor" strokeWidth="1" />
        </pattern>
      </defs>
      <rect fill="url(#bp-major)" height="100%" width="100%" />
    </svg>
  );
}

function Fact({ value, label, source }: { value: string; label: string; source: string }) {
  return (
    <div className="flex flex-col gap-1.5 border-border px-5 py-5 [&:not(:first-child)]:border-t sm:[&:not(:first-child)]:border-t-0 sm:[&:not(:first-child)]:border-l">
      <dt className="order-2 text-[13px] leading-5 text-text-2">{label}</dt>
      <dd className="order-1 font-display text-[40px] leading-none tracking-[-0.01em] text-text">{value}</dd>
      <dd className="order-3 font-mono text-[11px] text-text-2">{source}</dd>
    </div>
  );
}

const rise = { initial: { opacity: 0, y: 10 }, animate: { opacity: 1, y: 0 } };

interface LandingProps {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  /** Injected for tests; defaults to the fixtures bundled in this build. */
  samples?: SampleFixture[];
  /** Injected for tests: the recorded lux-loop counterexample (Req 1.9), or null for none. Defaults to the bundled golden file. */
  hero?: HeroTrace | null;
}

export function Landing({ theme, setTheme, samples = bundledSamples, hero: injectedHero }: LandingProps) {
  const bundledHero = useGoldenLuxLoop();
  const hero = injectedHero === undefined ? bundledHero : injectedHero;
  // Only the Hollow House enables this action (Req 1.4, 1.5); another sample is not a stand-in.
  const sample = samples.find((item) => item.id === "hollow-house");
  const blocks = sample ? automationBlocks(sample.yaml) : [];
  const sentences = sample ? sample.spec.split("\n").map((line) => line.trim()).filter(Boolean) : [];
  const loopSentence = sentences.find((line) => line.includes("FLIP MORE THAN")) ?? FALLBACK_SENTENCE;
  const layout = sample ? parseLayout(sample.layout) : null;
  const { budget } = LANDING_FACTS;

  const palette = useMemo<PaletteGroup[]>(() => [
    {
      heading: "Investigate",
      commands: [
        ...samples.map((item) => ({ id: `sample-${item.id}`, label: `Investigate the ${item.name}`, Icon: House, run: () => { window.location.hash = `#/investigate?sample=${item.id}`; } })),
        { id: "byo", label: "Bring your own automations", Icon: Upload, run: () => { window.location.hash = "#/investigate"; } },
      ],
    },
    {
      heading: "On this page",
      commands: [
        { id: "parts", label: "The six parts", Icon: FlaskConical, run: () => document.getElementById("parts")?.scrollIntoView() },
        { id: "how", label: "How a séance works", Icon: FlaskConical, run: () => document.getElementById("how")?.scrollIntoView() },
        { id: "ghosts", label: "The four ghosts", Icon: ShieldQuestion, run: () => document.getElementById("ghosts")?.scrollIntoView() },
        { id: "rules", label: "House rules", Icon: BookOpen, run: () => document.getElementById("rules")?.scrollIntoView() },
        { id: "limits", label: "Limits", Icon: BookOpen, run: () => document.getElementById("limits")?.scrollIntoView() },
      ],
    },
    {
      heading: "Theme",
      commands: [
        { id: "daylight", label: "Switch to Daylight", Icon: Sun, disabled: theme === "daylight", run: () => setTheme("daylight") },
        { id: "seance", label: "Switch to Séance", Icon: Moon, disabled: theme === "seance", run: () => setTheme("seance") },
      ],
    },
  ], [samples, theme, setTheme]);

  return (
    <div className="min-h-screen bg-bg text-text">
      <header className="sticky top-0 z-30 border-b border-border bg-bg">
        <div className="mx-auto flex h-16 max-w-[1280px] items-center justify-between gap-4 px-5 sm:px-8">
          <Brand />
          <nav aria-label="Main" className="hidden items-center gap-1 lg:flex">
            <a className="btn btn-ghost btn-sm" href="#how">How it works</a>
            <a className="btn btn-ghost btn-sm" href="#ghosts">Ghosts</a>
            <a className="btn btn-ghost btn-sm" href="#rules">House rules</a>
            <a className="btn btn-ghost btn-sm" href="#limits">Limits</a>
            <a className="btn btn-ghost btn-sm" href={REPO_URL} rel="noreferrer" target="_blank">GitHub <ArrowUpRight aria-hidden="true" size={16} strokeWidth={1.5} /></a>
          </nav>
          <div className="flex items-center gap-2">
            <span className="hidden sm:block"><CommandPalette groups={palette} /></span>
            <ThemeToggle setTheme={setTheme} theme={theme} />
          </div>
        </div>
      </header>

      <main>
        {/* Hero: the claim on the left, the evidence on the right. */}
        <section className="relative overflow-hidden border-b border-border">
          <BlueprintGrid />
          <div className="relative mx-auto grid max-w-[1280px] grid-cols-1 gap-12 px-5 pb-16 pt-14 sm:px-8 lg:grid-cols-12 lg:items-center lg:gap-10 lg:pb-24 lg:pt-20">
            <motion.div className="min-w-0 lg:col-span-6" transition={{ duration: 0.16, ease: "easeOut" }} {...rise}>
              <p className="mb-7 flex flex-wrap items-center gap-3 text-[13px] text-text-2">
                <span className="chip bg-surface"><span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-ghost" />For Home Assistant</span>
                Automation interaction checker
              </p>
              {/* Instrument Serif needs air at display sizes: leading near 1, light negative tracking, balanced lines. */}
              <h1 className="max-w-[13ch] text-balance font-display text-[clamp(2.9rem,5.4vw,5.25rem)] leading-[1.02] tracking-[-0.015em] text-text">
                Find the ghosts that live <em className="text-ghost">between</em> your automations.
              </h1>
              <p className="mt-7 max-w-[34rem] text-[17px] leading-8 text-text-2">
                Each rule looks fine alone. Hauntproof plays out the evenings they share, finds the shortest story where they fight, and replays it step by step.
              </p>
              <div className="mt-9 flex flex-col gap-3 sm:flex-row">
                {sample
                  ? <a className="btn btn-primary btn-lg" href={`#/investigate?sample=${sample.id}`}><Play aria-hidden="true" fill="currentColor" size={16} strokeWidth={1.5} /> Investigate the {sample.name}</a>
                  : <button className="btn btn-secondary btn-lg" disabled title="The Hollow House sample is not in this build yet." type="button"><Play aria-hidden="true" size={16} strokeWidth={1.5} /> Investigate the Hollow House</button>}
                <a className="btn btn-secondary btn-lg" href="#/investigate"><Upload aria-hidden="true" size={16} strokeWidth={1.5} /> Bring your own automations</a>
              </div>
              {!sample && <p className="mt-3 text-[12px] text-text-2">The Hollow House sample is not in this build yet.</p>}
              <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3 text-[13px] leading-5 text-text-2">
                <p className="flex items-center gap-2">
                  <LockKeyhole aria-hidden="true" className="shrink-0 text-accent" size={16} strokeWidth={1.5} />
                  <span><span>Runs entirely in your browser.</span> <span>Nothing is uploaded.</span></span>
                </p>
                <p className="font-mono text-[12px]">{budget.sequences} sequences · ≤{budget.maxCommands} events · seed {budget.seed}</p>
              </div>
            </motion.div>

            <motion.div className="min-w-0 lg:col-span-6" transition={{ duration: 0.16, ease: "easeOut", delay: 0.06 }} {...rise}>
              {hero && layout && sample
                ? <HeroReplay hero={hero} investigateHref={`#/investigate?sample=${sample.id}`} layout={layout} />
                : <HeroPlaceholder />}
            </motion.div>
          </div>
        </section>

        <div className="mx-auto max-w-[1280px] px-5 sm:px-8">
          {/* Facts: every number is engine output, checked by a test. */}
          <section aria-labelledby="facts-title" className="pt-16">
            <h2 className="sr-only" id="facts-title">What the engine finds in the sample houses</h2>
            <dl className="panel grid overflow-hidden sm:grid-cols-2 lg:grid-cols-4">
              <Fact label="commands in the shortest lux-loop story, after shrinking" source="Hollow House · seed 42" value={String(LANDING_FACTS.luxLoopCommands)} />
              <Fact label="commands to leave the hall dark while someone stands in it" source="Hollow House · single mode" value={String(LANDING_FACTS.phantomCommands)} />
              <Fact label={`ghosts in the Quiet House across ${budget.sequences} sequences`} source="a bound, not a blessing" value={String(LANDING_FACTS.quietHouseGhosts)} />
              <Fact label="language models asked for a verdict" source="deterministic engine" value="0" />
            </dl>
          </section>

          {/* Evidence board */}
          <section aria-labelledby="loop-title" className="panel mt-6 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border px-5 py-3">
              <h2 className="flex items-center gap-2.5 text-[14px] font-semibold text-text" id="loop-title">
                <GhostGlyph className="text-ghost" kind="poltergeist" size={18} />
                How a lux loop forms in the Hollow House
              </h2>
              <p className="text-[12px] text-text-2">An explanation built from the sample's automations, not a live result.</p>
            </div>
            <LoopDiagram sentence={loopSentence} />
          </section>

          {/* The problem */}
          {blocks.length >= 2 && (
            <section aria-labelledby="problem-title" className="pt-32">
              <SectionHeading id="problem-title" kicker="Why linters miss it" title="Each rule reads fine on its own.">
                "If it's dark, turn the light on" and "if it's bright, turn it off" never mention each other. They meet through the room. Reading the YAML won't show that. Playing out the evening will.
              </SectionHeading>
              <div className="mt-12 grid items-stretch gap-3 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
                <YamlSnippet caption="turns the light on" shared={SHARED_ENTITIES} title="Rule A" yaml={blocks[0]} />
                <div className="flex flex-row flex-wrap items-center justify-center gap-2 py-2 md:flex-col md:gap-3">
                  <span aria-hidden="true" className="hidden h-12 w-px bg-ghost/40 md:block" />
                  <Connector label="light.living_room" />
                  <span className="text-[12px] text-text-2">both touch</span>
                  <Connector label="sensor.living_room_lux" />
                  <span aria-hidden="true" className="hidden h-12 w-px bg-ghost/40 md:block" />
                </div>
                <YamlSnippet caption="turns the light off" shared={SHARED_ENTITIES} title="Rule B" yaml={blocks[1]} />
              </div>
            </section>
          )}

          {/* The six parts */}
          <section aria-labelledby="parts-title" className="scroll-mt-24 pt-32" id="parts">
            <SectionHeading id="parts-title" kicker="The Frankenstein build" title="Six parts that were never meant to meet.">
              Each part is ordinary on its own. Stitched together, they find a bug that lives in none of them: in the room, between two rules, a few seconds apart.
            </SectionHeading>
            <div className="mt-12"><PartsDiagram /></div>
          </section>

          {/* Pipeline */}
          <section aria-labelledby="how-title" className="scroll-mt-24 pt-32" id="how">
            <SectionHeading id="how-title" kicker="How a séance works" title="A deterministic engine, not a guess.">
              Nothing here asks a language model for a verdict. The same automations, house rules and seed always produce the same trace, so every ghost can be replayed and checked.
            </SectionHeading>
            <ol className="mt-14 grid gap-px overflow-hidden rounded-panel border border-border bg-border md:grid-cols-2 lg:grid-cols-5">
              {STAGES.map((stage, position) => (
                <li className="group flex flex-col bg-surface p-5 transition-colors duration-[120ms] hover:bg-surface-2" key={stage.title}>
                  <span className="font-mono text-[12px] text-accent">{String(position + 1).padStart(2, "0")}</span>
                  <h3 className="mt-6 text-[16px] font-semibold text-text">{stage.title}</h3>
                  <p className="mt-2 flex-1 text-[13px] leading-[22px] text-text-2">{stage.body}</p>
                  <p className="mt-5 border-t border-border pt-3 font-mono text-[11px] leading-[18px] text-text-2">{stage.detail}</p>
                </li>
              ))}
            </ol>
          </section>

          {/* Ghost classes */}
          <section aria-labelledby="ghosts-title" className="scroll-mt-24 pt-32" id="ghosts">
            <SectionHeading id="ghosts-title" kicker="What it catches" title="Four kinds of ghost.">
              Every finding belongs to one of four classes, named after the monitor that caught it. Three come from your house rules; the fourth is always on.
            </SectionHeading>
            <ul className="mt-14 grid gap-3 md:grid-cols-2">
              {GHOSTS.map((ghost) => (
                <li className="panel group flex flex-col gap-4 p-6 transition-colors duration-[120ms] hover:border-text-3" key={ghost.kind}>
                  <div className="flex items-center justify-between gap-3">
                    <span className="flex items-center gap-3">
                      <span className="flex h-10 w-10 items-center justify-center rounded-control border border-ghost/40 text-ghost"><GhostGlyph kind={ghost.kind} size={20} /></span>
                      <h3 className="font-display text-[28px] leading-8 text-text">{GHOST_LABEL[ghost.kind]}</h3>
                    </span>
                  </div>
                  <p className="text-[14px] leading-6 text-text">{ghost.what} <span className="text-text-2">For example: {ghost.example.toLowerCase()}.</span></p>
                  <p className="mt-auto rounded-control border border-border bg-bg px-3 py-2 font-mono text-[12px] leading-5 text-text-2">{ghost.pattern}</p>
                </li>
              ))}
            </ul>
          </section>

          {/* House rules */}
          <section aria-labelledby="rules-title" className="grid scroll-mt-24 gap-10 pt-32 lg:grid-cols-12" id="rules">
            <div className="lg:col-span-5">
              <SectionHeading id="rules-title" kicker="House rules" title="Write what the house must never do.">
                A short house spec in EARS, the requirements notation Kiro uses for software. Each sentence becomes a monitor, and each monitor names the kind of ghost it catches.
              </SectionHeading>
            </div>
            <div className="lg:col-span-7">
              <div className="panel overflow-hidden">
                <div className="flex h-11 items-center justify-between border-b border-border px-4">
                  <span className="font-mono text-[13px] text-text">house.ears</span>
                  <span className="text-[12px] text-text-2">Hollow House sample</span>
                </div>
                <ul className="divide-y divide-border">
                  {sentences.map((sentence) => {
                    const kind = ghostClassFor(sentence);
                    return (
                      <li className="grid gap-3 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_170px] sm:items-center" key={sentence}>
                        <EarsSentence sentence={sentence} />
                        <span className="flex items-center gap-2 text-[13px] text-text-2 sm:justify-end"><GhostGlyph className="text-ghost" kind={kind} size={18} /> {GHOST_LABEL[kind]}</span>
                      </li>
                    );
                  })}
                  <li className="grid gap-3 bg-bg px-4 py-4 sm:grid-cols-[minmax(0,1fr)_170px] sm:items-center">
                    <span className="text-[12px] leading-6 text-text-2">Built in: more than 1,000 events at one instant</span>
                    <span className="flex items-center gap-2 text-[13px] text-text-2 sm:justify-end"><GhostGlyph className="text-ghost" kind="runaway" size={18} /> {GHOST_LABEL.runaway}</span>
                  </li>
                </ul>
              </div>
            </div>
          </section>

          {/* Limits */}
          <section aria-labelledby="limits-title" className="scroll-mt-24 pt-32" id="limits">
            <SectionHeading id="limits-title" kicker="Honest about its limits" title="It says what it read, and what it didn't.">
              Unsupported constructs are never dropped silently. They show up in the coverage panel with their line number. And when no ghost turns up, that's a bound, not a blessing.
            </SectionHeading>
            <div className="mt-12 grid gap-3 lg:grid-cols-2">
              <div className="panel">
                <div className="flex h-11 items-center gap-2 border-b border-border px-4"><span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-ok" /><span className="text-[13px] font-semibold text-text">Modelled</span></div>
                <dl className="divide-y divide-border">
                  {READS.map(([label, items]) => (
                    <div className="grid gap-2 px-4 py-3 sm:grid-cols-[120px_minmax(0,1fr)]" key={label}>
                      <dt className="text-[13px] text-text-2">{label}</dt>
                      <dd className="flex flex-wrap gap-1.5">{items.map((item) => <code className="rounded-[4px] border border-border bg-bg px-1.5 py-0.5 font-mono text-[11px] text-text" key={item}>{item}</code>)}</dd>
                    </div>
                  ))}
                </dl>
              </div>
              <div className="panel">
                <div className="flex h-11 items-center gap-2 border-b border-border px-4"><span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-warn" /><span className="text-[13px] font-semibold text-text">Kept as unknown</span></div>
                <dl className="divide-y divide-border">
                  {UNKNOWN.map(([label, note]) => (
                    <div className="grid gap-1 px-4 py-3 sm:grid-cols-[200px_minmax(0,1fr)] sm:gap-3" key={label}>
                      <dt className="font-mono text-[12px] text-text">{label}</dt>
                      <dd className="text-[13px] text-text-2">{note}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </div>
          </section>

          {/* Closing call to action */}
          <section className="py-32">
            <div className="panel relative overflow-hidden">
              <BlueprintGrid />
              <div className="relative flex flex-col items-start justify-between gap-8 p-8 md:flex-row md:items-center md:p-12">
                <div>
                  <h2 className="font-display text-[44px] leading-[1.05] tracking-[-0.01em] text-text">Bring a suspicious house.</h2>
                  <p className="mt-3 text-[16px] text-text-2">Paste your automations.yaml. It stays on this device.</p>
                </div>
                <div className="flex flex-col gap-3 sm:flex-row">
                  <a className="btn btn-primary btn-lg" href="#/investigate">Open the workspace <ArrowRight aria-hidden="true" size={16} strokeWidth={1.5} /></a>
                  {sample && <a className="btn btn-secondary btn-lg" href={`#/investigate?sample=${sample.id}`}>Load the sample</a>}
                </div>
              </div>
            </div>
          </section>
        </div>
      </main>

      <footer className="border-t border-border">
        <div className="mx-auto grid max-w-[1280px] gap-8 px-5 py-10 text-[13px] text-text-2 sm:px-8 md:grid-cols-[minmax(0,1fr)_auto]">
          <div className="flex flex-col gap-3">
            <Brand />
            <p>Find the ghosts that live between your automations.</p>
          </div>
          <div className="flex flex-wrap items-start gap-x-8 gap-y-3">
            <span>MIT licensed</span>
            <span>No backend, no accounts, no network after load</span>
            <a className="flex items-center gap-1 text-text-2 transition-colors duration-[120ms] hover:text-text" href={REPO_URL} rel="noreferrer" target="_blank">Source <ArrowUpRight aria-hidden="true" size={16} strokeWidth={1.5} /></a>
          </div>
        </div>
      </footer>
    </div>
  );
}

/** Same footprint as the case file while the golden trace loads (or when the build has none), so nothing jumps. */
function HeroPlaceholder() {
  return (
    <div aria-hidden="true" className="panel flex min-h-[440px] items-center justify-center">
      <GhostGlyph className="text-border" kind="poltergeist" size={40} />
    </div>
  );
}

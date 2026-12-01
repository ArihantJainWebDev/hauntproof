import type { ReactNode } from "react";
import { ArrowRight, ArrowUpRight, LockKeyhole, Play, Upload } from "lucide-react";
import { Brand } from "../../components/Brand";
import { GHOST_LABEL, GhostGlyph } from "../../components/GhostGlyph";
import { ThemeToggle, type Theme } from "../../components/ThemeToggle";
import { useGoldenLuxLoop } from "../../goldenTrace";
import { parseLayout, samples as bundledSamples, type SampleFixture } from "../../samples";
import { EarsSentence, ghostClassFor } from "./EarsSentence";
import { HeroReplay } from "./HeroReplay";
import type { HeroTrace } from "./heroTrace";
import { LoopDiagram } from "./LoopDiagram";
import { YamlSnippet } from "./YamlSnippet";

const REPO_URL = "https://github.com/Dhruv-Mishra-dm/hauntproof";
const SHARED_ENTITIES = ["light.living_room", "sensor.living_room_lux"];
const FALLBACK_SENTENCE = "THE HOUSE SHALL NOT light.living_room FLIP MORE THAN 10 TIMES IN 1 minute";

const STAGES = [
  { title: "Read", body: "Parses automations.yaml into a model and marks every line it can't follow.", detail: "state · numeric_state · for: · single · restart" },
  { title: "Simulate", body: "Plays Home Assistant timing on a virtual clock, with a model of how lights change each room's lux.", detail: "event-jump clock · lux = ambient + lights" },
  { title: "Explore", body: "Tries seeded sequences of motion, daylight and doors, checking your house rules after every event.", detail: "300 sequences · ≤20 events · seed 42" },
  { title: "Shrink", body: "Cuts a failing sequence down until removing any step makes the ghost disappear.", detail: "replayable from seed and path" },
  { title: "Re-check", body: "Replays the same story against a proposed fix, then tries fresh seeds within the same bound.", detail: "same seed + fresh seeds" },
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
    <div className="max-w-[640px]">
      <p className="eyebrow">{kicker}</p>
      <h2 className="mt-3 font-display text-[40px] leading-[1.02] tracking-[-0.02em] text-text sm:text-[48px]" id={id}>{title}</h2>
      <p className="mt-4 text-[15px] leading-7 text-text-2">{children}</p>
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

  return (
    <div className="min-h-screen bg-bg text-text">
      <header className="sticky top-0 z-30 border-b border-border bg-bg">
        <div className="mx-auto flex h-16 max-w-[1280px] items-center justify-between gap-4 px-5 sm:px-8">
          <Brand />
          <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
            <a className="btn btn-ghost btn-sm" href="#how">How it works</a>
            <a className="btn btn-ghost btn-sm" href="#rules">House rules</a>
            <a className="btn btn-ghost btn-sm" href="#limits">Limits</a>
            <a className="btn btn-ghost btn-sm" href={REPO_URL} rel="noreferrer" target="_blank">GitHub <ArrowUpRight aria-hidden="true" size={16} strokeWidth={1.5} /></a>
          </nav>
          <ThemeToggle setTheme={setTheme} theme={theme} />
        </div>
      </header>

      <main className="mx-auto max-w-[1280px] px-5 sm:px-8">
        {/* Hero */}
        <section className="grid gap-10 pb-12 pt-14 lg:grid-cols-12 lg:items-end lg:gap-10 lg:pb-14 lg:pt-24">
          <div className="lg:col-span-8">
            <p className="mb-7 flex flex-wrap items-center gap-3 text-[13px] text-text-2">
              <span className="chip"><span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-ghost" />For Home Assistant</span>
              Automation interaction checker
            </p>
            {/* Instrument Serif needs air at display sizes: leading near 1 and light negative tracking, balanced lines. */}
            <h1 className="max-w-[13ch] text-balance font-display text-[clamp(2.9rem,6vw,5.75rem)] leading-[1.02] tracking-[-0.015em] text-text">
              Find the ghosts that live <em className="text-ghost">between</em> your automations.
            </h1>
          </div>
          <div className="lg:col-span-4 lg:pb-3">
            <p className="text-[16px] leading-7 text-text-2">
              Each rule looks fine alone. Hauntproof plays out the evenings they share, finds the shortest story where they fight, and replays it step by step.
            </p>
            <div className="mt-7 flex flex-col gap-3 sm:flex-row lg:flex-col">
              {sample
                ? <a className="btn btn-primary btn-lg" href={`#/investigate?sample=${sample.id}`}><Play aria-hidden="true" fill="currentColor" size={16} strokeWidth={1.5} /> Investigate the {sample.name}</a>
                : <button className="btn btn-secondary btn-lg" disabled title="The Hollow House sample is not in this build yet." type="button"><Play aria-hidden="true" size={16} strokeWidth={1.5} /> Investigate the Hollow House</button>}
              <a className="btn btn-secondary btn-lg" href="#/investigate"><Upload aria-hidden="true" size={16} strokeWidth={1.5} /> Bring your own automations</a>
            </div>
            {!sample && <p className="mt-3 text-[12px] text-text-2">The Hollow House sample is not in this build yet.</p>}
            <p className="mt-5 flex items-start gap-2 text-[13px] leading-5 text-text-2">
              <LockKeyhole aria-hidden="true" className="mt-[3px] shrink-0 text-accent" size={16} strokeWidth={1.5} />
              <span><span>Runs entirely in your browser.</span> <span>Nothing is uploaded.</span></span>
            </p>
          </div>
        </section>

        {/* Recorded replay (Req 1.9): shown only when the golden trace and the sample layout are in this build. */}
        {hero && layout && sample && <div className="mb-6"><HeroReplay hero={hero} investigateHref={`#/investigate?sample=${sample.id}`} layout={layout} /></div>}

        {/* Evidence board */}
        <section aria-labelledby="loop-title" className="panel overflow-hidden">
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
          <section aria-labelledby="problem-title" className="pt-28">
            <SectionHeading id="problem-title" kicker="Why linters miss it" title="Each rule reads fine on its own.">
              "If it's dark, turn the light on" and "if it's bright, turn it off" never mention each other. They meet through the room. Reading the YAML won't show that. Playing out the evening will.
            </SectionHeading>
            <div className="mt-10 grid items-stretch gap-3 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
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

        {/* Pipeline */}
        <section aria-labelledby="how-title" className="scroll-mt-24 pt-28" id="how">
          <SectionHeading id="how-title" kicker="How a séance works" title="A deterministic engine, not a guess.">
            Nothing here asks a language model for a verdict. The same automations, house rules and seed always produce the same trace, so every ghost can be replayed and checked.
          </SectionHeading>
          <ol className="relative mt-12 grid gap-9 lg:grid-cols-5 lg:gap-6">
            <span aria-hidden="true" className="absolute bottom-2 left-[7px] top-2 w-px bg-border lg:bottom-auto lg:left-2 lg:right-2 lg:top-[7px] lg:h-px lg:w-auto" />
            {STAGES.map((stage) => (
              <li className="relative pl-9 lg:pl-0 lg:pt-9" key={stage.title}>
                <span aria-hidden="true" className="absolute left-0 top-0.5 flex h-[15px] w-[15px] items-center justify-center rounded-full border border-accent bg-bg lg:top-0">
                  <span className="h-[5px] w-[5px] rounded-full bg-accent" />
                </span>
                <h3 className="text-[15px] font-semibold text-text">{stage.title}</h3>
                <p className="mt-2 text-[13px] leading-[22px] text-text-2">{stage.body}</p>
                <p className="mt-3 font-mono text-[11px] leading-[18px] text-text-2">{stage.detail}</p>
              </li>
            ))}
          </ol>
        </section>

        {/* House rules */}
        <section aria-labelledby="rules-title" className="grid scroll-mt-24 gap-10 pt-28 lg:grid-cols-12" id="rules">
          <div className="lg:col-span-5">
            <SectionHeading id="rules-title" kicker="House rules" title="Write what the house must never do.">
              A short house spec in EARS, the requirements notation Kiro uses for software. Each sentence becomes a monitor, and each monitor names the kind of ghost it catches.
            </SectionHeading>
          </div>
          <div className="lg:col-span-7">
            <div className="panel overflow-hidden">
              <div className="flex h-11 items-center justify-between border-b border-border px-4">
                <span className="text-[13px] font-semibold text-text">house.ears</span>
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
        <section aria-labelledby="limits-title" className="scroll-mt-24 pt-28" id="limits">
          <SectionHeading id="limits-title" kicker="Honest about its limits" title="It says what it read, and what it didn't.">
            Unsupported constructs are never dropped silently. They show up in the coverage panel with their line number. And when no ghost turns up, that's a bound, not a blessing.
          </SectionHeading>
          <div className="mt-10 grid gap-3 lg:grid-cols-2">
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
        <section className="py-28">
          <div className="panel flex flex-col items-start justify-between gap-6 p-8 md:flex-row md:items-center md:p-10">
            <div>
              <h2 className="font-display text-[36px] leading-[1.05] tracking-[-0.02em] text-text">Bring a suspicious house.</h2>
              <p className="mt-2 text-[15px] text-text-2">Paste your automations.yaml. It stays on this device.</p>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row">
              <a className="btn btn-primary btn-lg" href="#/investigate">Open the workspace <ArrowRight aria-hidden="true" size={16} strokeWidth={1.5} /></a>
              {sample && <a className="btn btn-secondary btn-lg" href={`#/investigate?sample=${sample.id}`}>Load the sample</a>}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-[1280px] flex-col gap-4 px-5 py-8 text-[13px] text-text-2 sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <div className="flex items-center gap-4"><Brand /><span className="hidden sm:inline">Find the ghosts that live between your automations.</span></div>
          <div className="flex items-center gap-5">
            <span>MIT licensed</span>
            <a className="flex items-center gap-1 text-text-2 transition-colors duration-[120ms] hover:text-text" href={REPO_URL} rel="noreferrer" target="_blank">Source <ArrowUpRight aria-hidden="true" size={16} strokeWidth={1.5} /></a>
          </div>
        </div>
      </footer>
    </div>
  );
}

import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  CircleHelp,
  GitFork,
  LockKeyhole,
  Moon,
  Play,
  ScanLine,
  ShieldCheck,
  Sparkles,
  Sun,
  Terminal,
  Upload,
  X,
} from "lucide-react";
import type { Budget, Finding, IR, InvestigationResult } from "@hauntproof/engine";
import { CodeEditor, type CodeEditorHandle } from "./components/CodeEditor";
import { CoveragePanel } from "./components/CoveragePanel";
import { DiagnosticsList } from "./components/DiagnosticsList";
import { FileImporter } from "./components/FileImporter";
import { AssumptionsPanel } from "./components/AssumptionsPanel";
import { Drawer } from "./components/Drawer";
import { SampleSelector } from "./components/SampleSelector";
import { ReplayDrawer } from "./components/ReplayDrawer";
import { FILE_SIZE_CAP, readFileAsText } from "./import/fileGate";
import { sampleById, samples } from "./samples";
import { parserService } from "./services/parser";

type Theme = "seance" | "daylight";
type Route = "landing" | "investigate";

const traceRows = [
  { time: "21:00:00.000", channel: "ENV", label: "motion.living_room → on", color: "text-env-lux" },
  { time: "21:00:00.004", channel: "AUTO", label: "Dark & motion → light on", color: "text-auto" },
  { time: "21:00:02.004", channel: "SENSOR", label: "lux.living_room reports 362 lx", color: "text-env-lux" },
  { time: "21:00:02.006", channel: "AUTO", label: "Too bright → light off", color: "text-ghost" },
];

function readRoute(): Route {
  return window.location.hash.startsWith("#/investigate") ? "investigate" : "landing";
}

function readSampleId() {
  const query = window.location.hash.split("?")[1] ?? "";
  return new URLSearchParams(query).get("sample");
}

function useHashRoute() {
  const [route, setRoute] = useState<Route>(readRoute);

  useEffect(() => {
    const onHashChange = () => setRoute(readRoute());
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  return route;
}

function useTheme(): [Theme, (theme: Theme) => void] {
  const [theme, setThemeState] = useState<Theme>(() => {
    const current = document.documentElement.dataset.theme;
    return current === "daylight" ? "daylight" : "seance";
  });

  const setTheme = (next: Theme) => {
    document.documentElement.dataset.theme = next;
    try {
      window.localStorage.setItem("hauntproof.theme.v1", next);
    } catch {
      // Local persistence is optional. The UI still changes immediately.
    }
    setThemeState(next);
  };

  return [theme, setTheme];
}

function ThemeToggle({ theme, setTheme }: { theme: Theme; setTheme: (theme: Theme) => void }) {
  return (
    <div aria-label="Theme" className="flex items-center gap-1 rounded-control border border-border bg-surface p-1" role="group">
      <button
        aria-pressed={theme === "daylight"}
        className={`flex h-7 items-center gap-1.5 rounded-[4px] px-2 text-[11px] font-medium transition-colors ${theme === "daylight" ? "bg-surface-2 text-text" : "text-text-3 hover:text-text"}`}
        onClick={() => setTheme("daylight")}
        type="button"
      >
        <Sun size={13} strokeWidth={1.7} /> Daylight
      </button>
      <button
        aria-pressed={theme === "seance"}
        className={`flex h-7 items-center gap-1.5 rounded-[4px] px-2 text-[11px] font-medium transition-colors ${theme === "seance" ? "bg-surface-2 text-text" : "text-text-3 hover:text-text"}`}
        onClick={() => setTheme("seance")}
        type="button"
      >
        <Moon size={13} strokeWidth={1.7} /> Séance
      </button>
    </div>
  );
}

function Brand() {
  return (
    <a className="group flex items-center gap-3" href="#/" aria-label="Hauntproof home">
      <span className="relative flex h-8 w-8 items-center justify-center border border-accent text-accent">
        <span className="absolute h-3 w-3 border border-accent transition-transform duration-150 group-hover:rotate-45" />
        <span className="h-1.5 w-1.5 bg-accent" />
      </span>
      <span className="font-mono text-[12px] font-medium tracking-[0.2em] text-text">HAUNTPROOF</span>
    </a>
  );
}

function TracePreview() {
  return (
    <div className="relative overflow-hidden border border-border bg-surface">
      <div className="scan-line" />
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="h-1.5 w-1.5 bg-ghost" />
          <span className="eyebrow">Replay feed / preview</span>
        </div>
        <span className="font-mono text-[10px] text-text-3">STATIC SAMPLE</span>
      </div>
      <div className="grid grid-cols-[1fr_auto] gap-5 p-5">
        <div className="relative min-h-[220px] border border-border bg-bg p-4">
          <span className="corner-mark tl" /><span className="corner-mark tr" /><span className="corner-mark bl" /><span className="corner-mark br" />
          <div className="mb-5 flex items-center justify-between">
            <span className="eyebrow">Living room / lux channel</span>
            <span className="font-mono text-[11px] text-env-lux">12 → 362 lx</span>
          </div>
          <svg aria-label="Static preview of the living room light loop" className="h-[135px] w-full" role="img" viewBox="0 0 460 140">
            <title>Static preview of a light and lux sensor loop</title>
            <path d="M36 106V30h174v76H36Z M210 58h82v48h-82 M292 80h118" fill="none" stroke="var(--border)" strokeWidth="1" />
            <path d="M85 106V66h94v40 M260 58V30h84v76" fill="none" stroke="var(--border)" strokeWidth="1" strokeDasharray="3 4" />
            <circle cx="132" cy="50" fill="var(--env-lux)" fillOpacity=".18" r="26" />
            <circle cx="132" cy="50" fill="none" r="7" stroke="var(--env-lux)" strokeWidth="1.5" />
            <path d="M128 50h8 M132 46v8" stroke="var(--env-lux)" strokeWidth="1.5" />
            <circle cx="260" cy="80" fill="var(--ghost)" fillOpacity=".12" r="7" stroke="var(--ghost)" />
            <path d="M250 80h20 M260 70v20" stroke="var(--ghost)" strokeOpacity=".6" />
            <path d="M179 50c30-30 70-20 81 8" fill="none" stroke="var(--ghost)" strokeDasharray="3 5" strokeWidth="1.2" />
            <path d="m254 55 8 3-5 6" fill="none" stroke="var(--ghost)" strokeWidth="1.2" />
            <text fill="var(--text-2)" fontFamily="JetBrains Mono" fontSize="9" x="42" y="22">LIVING ROOM</text>
            <text fill="var(--text-2)" fontFamily="JetBrains Mono" fontSize="9" x="302" y="22">SENSOR REPORT</text>
          </svg>
          <div className="mt-2 flex items-center gap-2 text-[11px] text-text-2">
            <span className="h-1.5 w-1.5 rounded-full bg-env-lux" /> light contribution · <span className="font-mono text-text">350 lx</span>
          </div>
        </div>
        <div className="hidden w-[210px] border-l border-border pl-5 sm:block">
          <p className="eyebrow mb-4">Causal chain</p>
          <div className="space-y-4">
            {traceRows.slice(0, 3).map((row, index) => (
              <div className="relative pl-4" key={row.time}>
                {index < 2 && <span className="absolute bottom-[-14px] left-[3px] top-4 w-px bg-border" />}
                <span className={`absolute left-0 top-1 h-1.5 w-1.5 rounded-full ${index === 2 ? "bg-ghost" : "bg-accent"}`} />
                <p className="font-mono text-[9px] text-text-3">{row.time.slice(0, 8)} · {row.channel}</p>
                <p className="mt-1 text-[11px] leading-4 text-text-2">{row.label}</p>
              </div>
            ))}
          </div>
          <div className="mt-6 border-t border-border pt-4">
            <p className="font-mono text-[10px] uppercase tracking-wider text-ghost">Evidence preview</p>
            <p className="mt-2 text-[11px] leading-4 text-text-2">A real trace will appear here after a séance. This preview is illustrative.</p>
          </div>
        </div>
      </div>
    </div>
  );
}

function Landing({ theme, setTheme }: { theme: Theme; setTheme: (theme: Theme) => void }) {
  return (
    <div className="min-h-screen overflow-hidden bg-bg text-text">
      <div className="grain fixed inset-0 z-0" />
      <header className="relative z-10 mx-auto flex max-w-[1440px] items-center justify-between border-b border-border px-5 py-4 sm:px-8 lg:px-12">
        <Brand />
        <nav className="hidden items-center gap-8 md:flex" aria-label="Main navigation">
          <a className="text-[12px] text-text-2 transition-colors hover:text-text" href="#how-it-works">How it works</a>
          <a className="text-[12px] text-text-2 transition-colors hover:text-text" href="#limits">Supported subset</a>
          <a className="flex items-center gap-2 text-[12px] text-text-2 transition-colors hover:text-text" href="https://github.com/arnavsx3/hauntproof" rel="noreferrer" target="_blank"><GitFork size={14} /> GitHub</a>
        </nav>
        <ThemeToggle setTheme={setTheme} theme={theme} />
      </header>

      <main className="relative z-10 mx-auto max-w-[1440px] px-5 sm:px-8 lg:px-12">
        <section className="grid gap-14 pb-20 pt-16 lg:grid-cols-[minmax(0,1fr)_minmax(440px,0.85fr)] lg:items-center lg:gap-20 lg:pb-28 lg:pt-24">
          <div>
            <div className="mb-9 flex items-center gap-3">
              <span className="flex h-7 items-center gap-2 border border-ghost/40 bg-ghost/5 px-2.5 font-mono text-[10px] tracking-[0.14em] text-ghost"><span className="h-1.5 w-1.5 rounded-full bg-ghost" /> CASE FILE / 001</span>
              <span className="h-px w-12 bg-border" />
              <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-text-3">Pre-flight investigation tool</span>
            </div>
            <h1 className="max-w-[720px] font-display text-[clamp(3.8rem,7vw,7.5rem)] leading-[0.88] tracking-[-0.04em] text-text">
              Find the ghosts that live <span className="text-ghost">between</span> your automations.
            </h1>
            <p className="mt-8 max-w-[580px] text-[16px] leading-7 text-text-2 sm:text-[18px] sm:leading-8">
              Hauntproof explores the moments your Home Assistant rules create together, then hands you the shortest replayable story of what went wrong.
            </p>
            <div className="mt-10 flex flex-col items-stretch gap-3 sm:flex-row sm:items-center">
              {samples.length > 0 ? <a className="button-primary" href={`#/investigate?sample=${samples[0].id}`}><Play size={16} fill="currentColor" strokeWidth={1.5} /> Investigate the {samples[0].name} <ArrowRight size={15} /></a> : <button className="button-secondary cursor-not-allowed opacity-55" disabled title="The Hollow House sample is not in this build yet" type="button"><Play size={16} strokeWidth={1.5} /> Investigate the Hollow House</button>}
              <a className={samples.length > 0 ? "button-secondary" : "button-primary"} href="#/investigate"><Upload size={16} strokeWidth={1.5} /> Bring your own automations <ArrowRight size={15} /></a>
            </div>
            {samples.length === 0 && <p className="mt-3 text-[11px] text-text-3">The Hollow House sample is not in this build yet. Bring your own automations to start.</p>}
            <div className="mt-12 flex flex-wrap items-center gap-x-7 gap-y-3 border-t border-border pt-5 text-[11px] text-text-2">
              <span className="flex items-center gap-2"><LockKeyhole className="text-accent" size={14} strokeWidth={1.5} /> Runs entirely in your browser.</span>
              <span className="flex items-center gap-2"><ShieldCheck className="text-accent" size={14} strokeWidth={1.5} /> Nothing is uploaded.</span>
            </div>
          </div>
          <div className="relative lg:pt-8">
            <div className="absolute -left-8 top-0 hidden h-px w-24 bg-accent/60 lg:block" />
            <TracePreview />
            <div className="mt-4 flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.12em] text-text-3">
              <span>Illustrative interface / no live result</span>
              <span>v0.1 / local only</span>
            </div>
          </div>
        </section>

        <section className="grid border-y border-border py-8 sm:grid-cols-3 sm:divide-x sm:divide-border" id="how-it-works">
          {[
            ["01", "Import", "Paste automations.yaml or load a sample house."],
            ["02", "Explore", "Search bounded event sequences with a seeded engine."],
            ["03", "Explain", "Replay the shortest causal chain, then test a fix."],
          ].map(([number, title, body]) => (
            <div className="flex gap-4 px-0 py-2 sm:px-7 sm:first:pl-0" key={number}>
              <span className="font-mono text-[11px] text-accent">{number}</span>
              <div><p className="font-medium text-text">{title}</p><p className="mt-1 max-w-[250px] text-[12px] leading-5 text-text-2">{body}</p></div>
            </div>
          ))}
        </section>

        <section className="grid gap-8 py-20 lg:grid-cols-[0.8fr_1.2fr] lg:py-28" id="limits">
          <div>
            <p className="eyebrow">A calm instrument for suspicious houses</p>
            <h2 className="mt-4 max-w-[440px] font-display text-4xl leading-none tracking-[-0.025em] text-text sm:text-5xl">Every finding comes with receipts.</h2>
            <p className="mt-6 max-w-[430px] text-[14px] leading-6 text-text-2">Coverage, explored bounds, assumptions, and the causal path stay one click away. Hauntproof reports what it searched, not a promise it cannot make.</p>
          </div>
          <div className="grid gap-px border border-border bg-border sm:grid-cols-2">
            {[
              [ScanLine, "Coverage", "See which HA constructs were modelled and which were kept opaque."],
              [Terminal, "Replayable", "Every ghost keeps its seed, path, commands, and trace."],
              [CircleHelp, "Assumptions", "Know the lux model, ordering assumption, and explored bound."],
              [Sparkles, "No black box", "Deterministic engine, local execution, no AI deciding the verdict."],
            ].map(([Icon, title, body]) => {
              const IconComponent = Icon as typeof ScanLine;
              return <div className="bg-surface p-6" key={title as string}><IconComponent className="text-accent" size={18} strokeWidth={1.5} /><p className="mt-6 font-medium text-text">{title as string}</p><p className="mt-2 text-[12px] leading-5 text-text-2">{body as string}</p></div>;
            })}
          </div>
        </section>
      </main>

      <footer className="relative z-10 border-t border-border">
        <div className="mx-auto flex max-w-[1440px] flex-col gap-5 px-5 py-7 text-[11px] text-text-3 sm:flex-row sm:items-center sm:justify-between sm:px-8 lg:px-12">
          <p><span className="font-mono text-text-2">HAUNTPROOF</span> · Find the ghosts between your automations.</p>
          <div className="flex items-center gap-5"><span>Supports state · numeric_state · conditions · delays · single · restart</span><a className="text-text-2 hover:text-text" href="https://github.com/arnavsx3/hauntproof" rel="noreferrer" target="_blank">Source on GitHub <ArrowUpRight /></a></div>
        </div>
      </footer>
    </div>
  );
}

function Workspace({ theme, setTheme }: { theme: Theme; setTheme: (theme: Theme) => void }) {
  const initialSample = sampleById(readSampleId());
  const [yaml, setYaml] = useState(initialSample?.yaml ?? "");
  const [spec, setSpec] = useState(initialSample?.spec ?? "");
  const [selectedSample, setSelectedSample] = useState<string | null>(initialSample?.id ?? null);
  const [importAlert, setImportAlert] = useState<string | null>(null);
  const [mobileTab, setMobileTab] = useState<"twin" | "findings" | "sources">("twin");
  const [drawer, setDrawer] = useState<"coverage" | "assumptions" | null>(null);
  const [runState, setRunState] = useState<"idle" | "running" | "done">("idle");
  const [progress, setProgress] = useState({ sequences: 0, elapsedMs: 0 });
  const [investigation, setInvestigation] = useState<InvestigationResult | null>(null);
  const [selectedFinding, setSelectedFinding] = useState<Finding | null>(null);
  const cancelRun = useRef<(() => void) | null>(null);
  const [yamlIr, setYamlIr] = useState<IR>(() => parserService.parse(""));
  const yamlEditorRef = useRef<CodeEditorHandle>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setYamlIr(parserService.parse(yaml)), 300);
    return () => window.clearTimeout(timer);
  }, [yaml]);

  const coverage = yamlIr.coverage;
  const hasAutomations = yamlIr.automations.length > 0;
  const canRun = yaml.trim().length > 0 && hasAutomations;
  const budget: Budget = { numRuns: 300, maxCommands: 20, timeoutMs: 8000, seed: 42 };
  const startInvestigation = async () => {
    if (!canRun || runState === "running" || import.meta.env.MODE === "production") return;
    setRunState("running");
    setInvestigation(null);
    setProgress({ sequences: 0, elapsedMs: 0 });
    const mock = await import("./services/mockInvestigation");
    cancelRun.current = mock.startMockInvestigation(yamlIr, budget, (event) => {
      if (event.kind === "progress") setProgress({ sequences: event.sequences, elapsedMs: event.elapsedMs });
      if (event.kind === "done") { setInvestigation(event.result); setRunState("done"); cancelRun.current = null; }
    }).cancel;
  };
  const cancelInvestigation = () => { cancelRun.current?.(); cancelRun.current = null; setRunState("idle"); setProgress({ sequences: 0, elapsedMs: 0 }); };
  const selectDiagnostic = (line: number, column: number) => yamlEditorRef.current?.focusRange(line, column);
  const loadSample = (id: string) => {
    const sample = sampleById(id);
    if (!sample) return;
    setSelectedSample(sample.id);
    setYaml(sample.yaml);
    setSpec(sample.spec);
    setImportAlert(null);
  };
  const importDroppedFile = (file: File) => {
    const result = readFileAsText(file, (text) => { setYaml(text); setImportAlert(null); }, (message) => setImportAlert(message));
    if (!result.ok) setImportAlert(result.reason === "extension" ? `${file.name} is not supported. Choose .yaml, .yml or .txt.` : `${file.name} is ${file.size.toLocaleString()} bytes. The limit is ${FILE_SIZE_CAP.toLocaleString()} bytes.`);
  };

  return <div className="min-h-screen bg-bg text-text">
    <header className="flex items-center justify-between border-b border-border px-5 py-3 sm:px-8"><div className="flex items-center gap-4"><Brand /><span className="hidden h-5 w-px bg-border sm:block" /><SampleSelector samples={samples} value={selectedSample} onChange={loadSample} /><span className="hidden font-mono text-[11px] text-text-2 sm:block">INVESTIGATION</span></div><div className="flex items-center gap-3"><button aria-label={coverage.total > 0 ? `Coverage ${coverage.supported} of ${coverage.total}` : "Coverage unavailable"} className="hidden items-center gap-2 border border-border bg-surface px-3 py-2 font-mono text-[10px] text-text-2 transition-colors hover:border-text-3 sm:flex" onClick={() => setDrawer("coverage")} type="button"><span className={`h-1.5 w-1.5 rounded-full ${coverage.unsupported.length ? "bg-warn" : "bg-text-3"}`} /> Coverage {coverage.total > 0 ? `${coverage.supported}/${coverage.total}` : "—"}</button><button aria-label="Open assumptions" className="button-quiet" onClick={() => setDrawer("assumptions")} type="button"><CircleHelp size={16} /></button><ThemeToggle setTheme={setTheme} theme={theme} /><a aria-label="Return home" className="button-quiet" href="#/"><X size={16} /> Exit</a></div></header>
    <main className="mx-auto max-w-[1600px] p-4 sm:p-6 lg:p-8">
      <div className="mb-5 flex items-center justify-between"><div><p className="eyebrow">Workspace / unfiled house</p><h1 className="mt-2 font-display text-4xl">Prepare the séance.</h1></div><div className="flex items-center gap-2 lg:hidden"><button className="button-secondary" onClick={() => setMobileTab("twin")} type="button">Twin</button><button className="button-secondary" onClick={() => setMobileTab("findings")} type="button">Findings</button><button className="button-secondary" onClick={() => setMobileTab("sources")} type="button"><Terminal size={15} /> Sources</button></div></div>
      <div className="grid gap-3 lg:grid-cols-[minmax(280px,0.8fr)_minmax(400px,1.2fr)_minmax(280px,0.8fr)]">
        <section className={`${mobileTab === "sources" ? "block" : "hidden"} border border-border bg-surface p-4 lg:block`}><div className="mb-4 flex items-center justify-between"><p className="eyebrow">Sources</p><span className="font-mono text-[10px] text-text-3">01</span></div><CodeEditor id="automations-yaml" label="Automations YAML" onChange={setYaml} onFileDrop={importDroppedFile} placeholder="Paste your automations.yaml here…" ref={yamlEditorRef} value={yaml} /><div className="mt-2"><FileImporter onText={(text) => { setYaml(text); setImportAlert(null); }} /></div>{importAlert && <p aria-live="polite" className="mt-2 text-[11px] text-ghost" role="alert">{importAlert}</p>}<div className="mt-5"><CodeEditor id="house-spec" label="House spec (EARS)" onChange={setSpec} placeholder="WHEN motion.living_room IS on…" value={spec} /></div><div className="mt-5"><DiagnosticsList diagnostics={yamlIr.diagnostics} onSelect={selectDiagnostic} source={yaml} /></div></section>
        <section className={`${mobileTab === "twin" ? "block" : "hidden"} relative min-h-[450px] border border-border bg-surface p-5 lg:block`}><div className="flex items-center justify-between"><p className="eyebrow">Haunted twin</p><span className="flex items-center gap-2 font-mono text-[10px] text-text-3"><span className="h-1.5 w-1.5 bg-text-3" /> waiting for a séance</span></div><div className="mt-6 flex min-h-[345px] items-center justify-center border border-dashed border-border bg-bg"><div className="max-w-[280px] text-center"><div className="mx-auto flex h-16 w-16 items-center justify-center border border-border text-text-3"><Sparkles size={24} strokeWidth={1.2} /></div><h2 className="mt-5 font-display text-2xl">The house is quiet.</h2><p className="mt-2 text-[12px] leading-5 text-text-2">The haunted twin appears here once a séance has a ghost to replay.</p></div></div></section>
        <section className={`${mobileTab === "findings" ? "block" : "hidden"} border border-border bg-surface p-5 lg:block`}><div className="flex items-center justify-between"><p className="eyebrow">Investigation</p><span className={`font-mono text-[10px] ${coverage.unsupported.length > 0 ? "text-warn" : "text-text-3"}`}>{coverage.total > 0 ? `COVERAGE ${coverage.supported}/${coverage.total}` : "COVERAGE —"}</span></div><div className="mt-7 border border-border bg-bg p-4"><div className="flex items-center justify-between"><span className="text-[12px] text-text-2">Bound</span><span className="font-mono text-[12px] text-text">300 sequences · seed 42</span></div>{runState === "running" && <div className="mt-4 grid grid-cols-2 gap-2 border-y border-border py-3"><div><p className="eyebrow">Sequences</p><p className="mt-1 font-mono text-[14px] text-accent">{progress.sequences}</p></div><div><p className="eyebrow">Elapsed</p><p className="mt-1 font-mono text-[14px] text-accent">{progress.elapsedMs} ms</p></div></div>}<button className={`mt-4 w-full justify-center ${runState === "running" ? "button-secondary" : "button-primary"}`} disabled={runState !== "running" && (!canRun || import.meta.env.MODE === "production")} onClick={runState === "running" ? cancelInvestigation : startInvestigation} type="button">{runState === "running" ? <><X size={15} /> Cancel</> : <><Play size={15} fill="currentColor" /> Hold a séance</>}</button><p className="mt-3 text-center text-[11px] text-text-3">{import.meta.env.MODE === "production" ? "The investigation engine is not connected in this build yet." : !yaml.trim() ? "Paste YAML to begin." : !hasAutomations ? "No automations parsed." : runState === "running" ? "The engine is exploring bounded futures." : runState === "done" ? "Investigation complete. Select a ghost to replay." : "Development preview uses labelled mock data."}</p></div><div className="mt-5 border-t border-border pt-5"><div className="flex items-center justify-between"><p className="eyebrow">Findings</p>{runState === "done" && <span className="font-mono text-[10px] text-ghost">{investigation?.findings.length ?? 0} GHOSTS</span>}</div>{runState === "done" && investigation?.findings.map((finding, index) => <article aria-label={`${finding.ghostClass} finding`} className="mt-3 border border-ghost/60 bg-bg p-3" key={finding.id}><div className="flex items-center justify-between"><span className="font-mono text-[10px] text-ghost">GHOST {String(index + 1).padStart(2, "0")} · {finding.ghostClass.toUpperCase()}</span><span className="font-mono text-[10px] text-text-3">MINIMAL</span></div><h2 className="mt-3 font-display text-xl text-text">{finding.title}</h2><p className="mt-2 text-[11px] leading-4 text-text-2">{finding.violation.sentence}</p><div className="mt-3 flex flex-wrap gap-1.5">{finding.involvedAutomationIds.map((id) => <code className="border border-border px-1.5 py-1 font-mono text-[10px] text-auto" key={id}>{id}</code>)}</div><button className="button-secondary mt-4 w-full text-[11px]" onClick={() => setSelectedFinding(finding)} type="button"><Play size={13} /> Replay evidence</button></article>)}{runState !== "done" && <p className="mt-3 text-[12px] leading-5 text-text-2">No ghosts yet. Run a séance to inspect the house.</p>}{runState === "done" && investigation?.findings.length === 0 && <p className="mt-3 text-[12px] leading-5 text-text-2">No ghosts found in {investigation.bound.sequences} sequences of ≤{investigation.bound.maxCommands} events. That's a bound, not a blessing. See assumptions.</p>}</div></section>
      </div>
      <div className="mt-3 border border-border bg-surface px-5 py-4"><div className="flex items-center justify-between"><p className="eyebrow">Timeline</p><span className="font-mono text-[10px] text-text-3">static placeholder / M8b replay</span></div><div className="mt-4 h-2 border border-border bg-bg" /></div>
    </main>
    {drawer === "coverage" && <Drawer eyebrow="Parser / model coverage" onClose={() => setDrawer(null)} title="What we could read"><CoveragePanel coverage={coverage} onSelectLine={(line) => { setDrawer(null); yamlEditorRef.current?.focusRange(line); }} /></Drawer>}
    {drawer === "assumptions" && <Drawer eyebrow="Investigation / transparency" onClose={() => setDrawer(null)} title="Assumptions"><AssumptionsPanel /></Drawer>}
    {selectedFinding && <ReplayDrawer finding={selectedFinding} onClose={() => setSelectedFinding(null)} />}
  </div>;
}

export default function App() {
  const route = useHashRoute();
  const [theme, setTheme] = useTheme();
  return route === "investigate" ? <Workspace setTheme={setTheme} theme={theme} /> : <Landing setTheme={setTheme} theme={theme} />;
}

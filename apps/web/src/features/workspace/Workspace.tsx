import { useEffect, useMemo, useRef, useState } from "react";
import type { Budget, Finding, IR, InvestigationResult } from "@hauntproof/engine";
import { Check, CircleHelp, Info, Minus, Play, Square, TriangleAlert, X } from "lucide-react";
import { AssumptionsPanel } from "../../components/AssumptionsPanel";
import { Brand } from "../../components/Brand";
import { CodeEditor, type CodeEditorHandle } from "../../components/CodeEditor";
import { CoveragePanel } from "../../components/CoveragePanel";
import { DiagnosticsList } from "../../components/DiagnosticsList";
import { Drawer } from "../../components/Drawer";
import { FileImporter } from "../../components/FileImporter";
import { GHOST_LABEL } from "../../components/GhostGlyph";
import { PaneHeader } from "../../components/PaneHeader";
import { ReplayDrawer } from "../../components/ReplayDrawer";
import { SampleSelector } from "../../components/SampleSelector";
import { ThemeToggle, type Theme } from "../../components/ThemeToggle";
import { readFileAsText, rejectionMessage } from "../../import/fileGate";
import { parseLayout, sampleById, samples } from "../../samples";
import { useServices } from "../../services/ServicesContext";
import { FindingCard, caseNumber } from "./FindingCard";
import { Floorplan } from "./Floorplan";

type Tab = "twin" | "findings" | "sources";
type RunState = "idle" | "running" | "done";

const BUDGET: Budget = { numRuns: 300, maxCommands: 20, timeoutMs: 8000, seed: 42 };

function readSampleId() {
  const query = window.location.hash.split("?")[1] ?? "";
  return new URLSearchParams(query).get("sample");
}

function CoverageChip({ ir, onOpen }: { ir: IR; onOpen: () => void }) {
  const { supported, total, unsupported } = ir.coverage;
  const state = total === 0 ? "none" : unsupported.length > 0 ? "warn" : "ok";
  const label = total === 0
    ? "Coverage unavailable"
    : unsupported.length > 0
      ? `Coverage ${supported} of ${total}, ${unsupported.length} constructs not modelled`
      : `Coverage ${supported} of ${total}`;
  return (
    <button aria-label={label} className={`chip h-8 cursor-pointer px-3 transition-colors duration-[120ms] hover:border-text-3 ${state === "warn" ? "border-warn/50 text-warn" : state === "ok" ? "text-text-2" : "text-text-3"}`} onClick={onOpen} type="button">
      {state === "ok" && <Check aria-hidden="true" className="text-ok" size={13} strokeWidth={1.75} />}
      {state === "warn" && <TriangleAlert aria-hidden="true" size={13} strokeWidth={1.75} />}
      {state === "none" && <Minus aria-hidden="true" size={13} strokeWidth={1.75} />}
      <span className="font-mono text-[11px] tabular-nums">Coverage {total > 0 ? `${supported}/${total}` : "–"}</span>
    </button>
  );
}

function Readout({ label, value, live = false }: { label: string; value: string; live?: boolean }) {
  return (
    <div className="bg-bg p-3">
      <dt className="text-[11px] text-text-3">{label}</dt>
      <dd className={`mt-1 font-mono text-[15px] tabular-nums ${live ? "text-accent" : "text-text"}`}>{value}</dd>
    </div>
  );
}

export function Workspace({ theme, setTheme }: { theme: Theme; setTheme: (theme: Theme) => void }) {
  const { parser: parserService, investigation: investigationService } = useServices();
  const initialSample = sampleById(readSampleId());
  const [yaml, setYaml] = useState(initialSample?.yaml ?? "");
  const [spec, setSpec] = useState(initialSample?.spec ?? "");
  const [selectedSample, setSelectedSample] = useState<string | null>(initialSample?.id ?? null);
  const [importAlert, setImportAlert] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("twin");
  const [drawer, setDrawer] = useState<"coverage" | "assumptions" | null>(null);
  const [runState, setRunState] = useState<RunState>("idle");
  const [progress, setProgress] = useState({ sequences: 0, elapsedMs: 0 });
  const [investigation, setInvestigation] = useState<InvestigationResult | null>(null);
  const [replaying, setReplaying] = useState<Finding | null>(null);
  const [yamlIr, setYamlIr] = useState<IR>(() => parserService.parse(initialSample?.yaml ?? ""));
  const cancelRun = useRef<(() => void) | null>(null);
  const yamlEditorRef = useRef<CodeEditorHandle>(null);
  const specEditorRef = useRef<CodeEditorHandle>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setYamlIr(parserService.parse(yaml)), 300);
    return () => window.clearTimeout(timer);
  }, [yaml]);

  useEffect(() => () => cancelRun.current?.(), []);

  const sample = sampleById(selectedSample);
  const layout = useMemo(() => parseLayout(sample?.layout), [sample]);
  const ruleCount = spec.split("\n").filter((line) => line.trim()).length;
  const hasAutomations = yamlIr.automations.length > 0;
  const canRun = yaml.trim().length > 0 && hasAutomations && investigationService.available;
  const isMock = investigationService.isMock;
  const findings = runState === "done" ? investigation?.findings ?? [] : [];
  const firstFinding = findings[0] ?? null;
  const hauntedArea = firstFinding?.counterexample.trace.find((step) => step.lux)?.lux?.area ?? null;

  const startInvestigation = () => {
    if (!canRun || runState === "running") return;
    setRunState("running");
    setInvestigation(null);
    setProgress({ sequences: 0, elapsedMs: 0 });
    cancelRun.current = investigationService.start(yamlIr, spec, BUDGET, (event) => {
      if (event.kind === "progress") setProgress({ sequences: event.sequences, elapsedMs: event.elapsedMs });
      if (event.kind === "done") {
        setInvestigation(event.result);
        setRunState("done");
        cancelRun.current = null;
      }
    }).cancel;
  };

  const cancelInvestigation = () => {
    cancelRun.current?.();
    cancelRun.current = null;
    setRunState("idle");
    setProgress({ sequences: 0, elapsedMs: 0 });
  };

  const loadSample = (id: string) => {
    const next = sampleById(id);
    if (!next) {
      setSelectedSample(null);
      return;
    }
    setSelectedSample(next.id);
    setYaml(next.yaml);
    setSpec(next.spec);
    setImportAlert(null);
    setRunState("idle");
    setInvestigation(null);
  };

  const importText = (text: string) => {
    setYaml(text);
    setImportAlert(null);
  };

  const importDroppedFile = (file: File) => {
    const result = readFileAsText(file, importText, setImportAlert);
    if (!result.ok) setImportAlert(rejectionMessage(file, result.reason));
  };

  const statusLine = !investigationService.available
    ? investigationService.unavailableReason ?? "The investigation engine is not available."
    : !yaml.trim()
      ? "Paste or import automations to begin."
      : !hasAutomations
        ? "No automations parsed."
        : runState === "running"
          ? "Exploring seeded event sequences."
          : runState === "done"
            ? `Search complete within ${BUDGET.numRuns} sequences of ≤${BUDGET.maxCommands} events.`
            : "Development build: results use labelled mock data.";

  const paneVisibility = (pane: Tab) => (tab === pane ? "flex" : "hidden lg:flex");

  return (
    <div className="flex min-h-screen flex-col bg-bg text-text">
      <header className="sticky top-0 z-30 border-b border-border bg-bg">
        <div className="flex h-14 items-center justify-between gap-3 px-4 lg:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <Brand compact />
            <span aria-hidden="true" className="h-5 w-px bg-border" />
            <SampleSelector onChange={loadSample} samples={samples} value={selectedSample} />
            {isMock && <span className="chip hidden border-warn/40 text-warn md:inline-flex"><Info aria-hidden="true" size={12} strokeWidth={1.5} /> Mock data</span>}
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2">
            <span className="hidden sm:block"><CoverageChip ir={yamlIr} onOpen={() => setDrawer("coverage")} /></span>
            <button aria-label="Open assumptions" className="btn btn-ghost btn-sm" onClick={() => setDrawer("assumptions")} type="button"><CircleHelp aria-hidden="true" size={15} strokeWidth={1.5} /><span className="hidden xl:inline">Assumptions</span></button>
            <ThemeToggle setTheme={setTheme} theme={theme} />
            <a aria-label="Exit to the landing page" className="btn btn-ghost btn-sm btn-icon" href="#/"><X aria-hidden="true" size={16} strokeWidth={1.5} /></a>
          </div>
        </div>
      </header>

      <div className="flex flex-wrap items-end justify-between gap-4 px-4 pb-1 pt-5 lg:px-6">
        <div className="min-w-0">
          <p className="text-[12px] text-text-3">Investigation</p>
          <h1 className="mt-1 truncate font-display text-[34px] leading-none tracking-[-0.015em] text-text">{sample?.name ?? "Untitled house"}</h1>
          <p className="mt-2 text-[13px] text-text-2">
            {yamlIr.automations.length} automation{yamlIr.automations.length === 1 ? "" : "s"}
            <span className="px-1.5 text-text-3">·</span>{layout ? `${layout.areas.length} rooms` : "no layout"}
            <span className="px-1.5 text-text-3">·</span>{ruleCount} house rule{ruleCount === 1 ? "" : "s"}
          </p>
        </div>
        <div aria-label="Workspace panes" className="flex rounded-control border border-border bg-surface p-0.5 lg:hidden" role="tablist">
          {(["twin", "findings", "sources"] as Tab[]).map((value) => (
            <button aria-selected={tab === value} className={`h-8 rounded-[4px] px-3 text-[13px] font-medium capitalize transition-colors duration-[120ms] ${tab === value ? "bg-surface-2 text-text" : "text-text-3 hover:text-text"}`} key={value} onClick={() => setTab(value)} role="tab" type="button">{value}</button>
          ))}
        </div>
      </div>

      <main className="grid flex-1 gap-4 p-4 lg:grid-cols-[minmax(340px,420px)_minmax(0,1fr)_minmax(300px,360px)] lg:p-6">
        {/* Sources */}
        <section aria-label="Sources" className={`panel min-w-0 flex-col ${paneVisibility("sources")}`}>
          <PaneHeader meta="automations · house spec" title="Sources" />
          <div className="flex flex-col gap-4 p-4">
            <div>
              <CodeEditor diagnostics={yamlIr.diagnostics} id="automations-yaml" label="automations.yaml" onChange={setYaml} onFileDrop={importDroppedFile} placeholder="Paste your automations.yaml here…" ref={yamlEditorRef} value={yaml} />
              <div className="mt-2"><FileImporter onText={importText} /></div>
              {importAlert && <p aria-live="polite" className="mt-2 text-[12px] text-ghost" role="alert">{importAlert}</p>}
            </div>
            <div>
              <CodeEditor heightClass="h-[132px]" id="house-spec" label="house.ears" onChange={setSpec} placeholder="THE HOUSE SHALL NOT light.living_room FLIP MORE THAN 3 TIMES IN 10 minutes." ref={specEditorRef} value={spec} />
              {!spec.trim() && (
                <p className="mt-2 text-[12px] leading-5 text-text-2">No house rules yet. Without them we can only listen for poltergeists (flapping devices). <button className="text-accent underline-offset-2 hover:underline" onClick={() => specEditorRef.current?.focusRange(1)} type="button">Add a rule →</button></p>
              )}
            </div>
            <DiagnosticsList diagnostics={yamlIr.diagnostics} onSelect={(line, column) => yamlEditorRef.current?.focusRange(line, column)} source={yaml} />
          </div>
        </section>

        {/* Haunted twin */}
        <section aria-label="Haunted twin" className={`panel min-h-[480px] min-w-0 flex-col ${paneVisibility("twin")}`}>
          <PaneHeader meta={layout ? `layout.json · ${layout.areas.length} rooms` : "no layout loaded"} title="Haunted twin" />
          <div className="flex flex-1 flex-col gap-4 p-4">
            {layout
              ? <>
                <Floorplan hauntedArea={hauntedArea} hauntedLabel={firstFinding ? `${caseNumber(0)} · ${GHOST_LABEL[firstFinding.ghostClass]}` : null} layout={layout} />
                {firstFinding && (
                  <div className="rounded-[8px] border border-border bg-bg p-3.5">
                    <p className="text-[12px] text-text-3">How {caseNumber(0)} travels</p>
                    <div className="mt-2.5 flex flex-wrap items-center gap-y-2">
                      {firstFinding.involvedAutomationIds.map((id, position) => (
                        <span className="flex items-center" key={id}>
                          {position > 0 && <span aria-hidden="true" className="flex items-center px-1.5"><span className="h-px w-4 border-t border-dashed border-env-lux" /><span className="mx-1.5 font-mono text-[11px] text-env-lux">{firstFinding.counterexample.trace.find((step) => step.lux)?.lux?.area ?? "room"}</span><span className="h-px w-4 border-t border-dashed border-env-lux" /></span>}
                          <code className="rounded-[4px] border border-auto/30 bg-auto/5 px-1.5 py-0.5 font-mono text-[11px] text-auto">{id}</code>
                        </span>
                      ))}
                      <span aria-hidden="true" className="flex items-center pl-1.5"><span className="h-px w-4 bg-ghost/60" /><span className="ml-1.5 text-[11px] text-ghost">and back again</span></span>
                    </div>
                    <p className="mt-2.5 text-[12px] leading-5 text-text-2">Two automations that never mention each other, connected by the light and the lux sensor in the same room.</p>
                  </div>
                )}
              </>
              : (
                <div className="flex h-full min-h-[360px] items-center justify-center rounded-[8px] border border-dashed border-border bg-bg p-6 text-center">
                  <div className="max-w-[300px]">
                    <h2 className="font-display text-[26px] leading-tight text-text">This house is suspiciously quiet.</h2>
                    <p className="mt-2 text-[13px] leading-5 text-text-2">Load the Hollow House or paste your automations. Rooms appear here when a layout is loaded.</p>
                    {samples[0] && !selectedSample && <button className="btn btn-secondary btn-sm mt-4" onClick={() => loadSample(samples[0].id)} type="button">Load the {samples[0].name}</button>}
                  </div>
                </div>
              )}
          </div>
          <p className="border-t border-border px-4 py-3 text-[12px] text-text-3">
            {firstFinding ? "Select Replay on a finding to step through its causal chain." : "Replays play here once a séance finds a ghost."}
          </p>
        </section>

        {/* Investigation */}
        <section aria-label="Investigation" className={`panel min-w-0 flex-col ${paneVisibility("findings")}`}>
          <PaneHeader meta={<span className="font-mono">seed {BUDGET.seed}</span>} title="Investigation" />
          <div className="p-4">
            <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-control border border-border bg-border">
              {runState === "running"
                ? <>
                  <Readout label="Sequences" live value={String(progress.sequences)} />
                  <Readout label="Elapsed" live value={`${progress.elapsedMs} ms`} />
                </>
                : <>
                  <Readout label="Budget" value={`${BUDGET.numRuns} seq`} />
                  <Readout label="Max events" value={String(BUDGET.maxCommands)} />
                </>}
              <Readout label="Timeout" value={`${BUDGET.timeoutMs / 1000} s`} />
              <Readout label="Seed" value={String(BUDGET.seed)} />
            </dl>
            {runState === "running"
              ? <button className="btn btn-secondary btn-lg mt-3 w-full" onClick={cancelInvestigation} type="button"><Square aria-hidden="true" size={13} strokeWidth={1.5} /> Cancel</button>
              : <button className="btn btn-primary btn-lg mt-3 w-full" disabled={!canRun} onClick={startInvestigation} type="button"><Play aria-hidden="true" fill="currentColor" size={14} strokeWidth={1.5} /> Hold a séance</button>}
            <p aria-live="polite" className="mt-2.5 text-center text-[12px] leading-5 text-text-3">{statusLine}</p>
          </div>

          <div className="flex flex-1 flex-col border-t border-border">
            <div className="flex h-11 items-center justify-between px-4">
              <h2 className="text-[13px] font-semibold text-text">Findings</h2>
              {runState === "done" && <span className={`chip h-6 ${findings.length ? "border-ghost/40 text-ghost" : "text-ok"}`}>{findings.length} ghost{findings.length === 1 ? "" : "s"}</span>}
            </div>
            <div aria-live="polite" className="flex flex-col gap-3 px-4 pb-4">
              {findings.map((finding, index) => <FindingCard finding={finding} index={index} isMock={investigationService.isMock} key={finding.id} onReplay={() => setReplaying(finding)} />)}
              {runState !== "done" && <p className="rounded-[8px] border border-dashed border-border px-3 py-6 text-center text-[13px] text-text-3">No ghosts yet. Hold a séance to look for them.</p>}
              {runState === "done" && investigation && findings.length === 0 && (
                <p className="text-[13px] leading-5 text-text-2">No ghosts found in {investigation.bound.sequences} sequences of ≤{investigation.bound.maxCommands} events. That's a bound, not a blessing. <button className="text-accent underline-offset-2 hover:underline" onClick={() => setDrawer("assumptions")} type="button">See assumptions</button></p>
              )}
            </div>
          </div>
        </section>
      </main>

      {/* Timeline */}
      <section aria-label="Timeline" className="panel mx-4 mb-4 lg:mx-6 lg:mb-6">
        <PaneHeader meta={firstFinding ? `${firstFinding.counterexample.trace.length} events · ${caseNumber(0)}` : "no trace yet"} title="Timeline" />
        <div className="px-4 py-4">
          {firstFinding
            ? (
              <button aria-label={`Open the replay for ${caseNumber(0)}`} className="group relative block h-9 w-full text-left" onClick={() => setReplaying(firstFinding)} type="button">
                <span aria-hidden="true" className="absolute left-0 right-0 top-1/2 h-px bg-border transition-colors duration-[120ms] group-hover:bg-text-3" />
                {(() => {
                  const trace = firstFinding.counterexample.trace;
                  const end = Math.max(1, trace[trace.length - 1]?.time ?? 1);
                  return trace.map((step) => (
                    <span aria-hidden="true" className={`absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface ${step.index === firstFinding.violation.stepIndex ? "bg-ghost" : step.channel === "automation" ? "bg-auto" : step.channel === "sensor" ? "bg-env-lux" : "bg-accent"}`} key={step.index} style={{ left: `${(step.time / end) * 100}%` }} />
                  ));
                })()}
              </button>
            )
            : <div aria-hidden="true" className="relative h-9"><span className="absolute left-0 right-0 top-1/2 border-t border-dashed border-border" /></div>}
          <div className="mt-1 flex justify-between font-mono text-[11px] tabular-nums text-text-3">
            <span>0.0 s</span>
            <span>{firstFinding ? "env · automation · sensor · violation" : "events appear as ticks after a séance"}</span>
            <span>{firstFinding ? `${((firstFinding.counterexample.trace.at(-1)?.time ?? 0) / 1000).toFixed(1)} s` : "–"}</span>
          </div>
        </div>
      </section>

      {drawer === "coverage" && <Drawer eyebrow="Parser coverage" onClose={() => setDrawer(null)} title="What we could read"><CoveragePanel coverage={yamlIr.coverage} onSelectLine={(line) => { setDrawer(null); setTab("sources"); yamlEditorRef.current?.focusRange(line); }} /></Drawer>}
      {drawer === "assumptions" && <Drawer eyebrow="Transparency" onClose={() => setDrawer(null)} title="Assumptions"><AssumptionsPanel /></Drawer>}
      {replaying && <ReplayDrawer finding={replaying} onClose={() => setReplaying(null)} />}
    </div>
  );
}

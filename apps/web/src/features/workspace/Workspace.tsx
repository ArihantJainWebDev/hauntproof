import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import type { Budget, Diagnostic, Finding, FixResult, FixTemplateId, IR } from "@hauntproof/engine";
import { AssumptionsPanel } from "../../components/AssumptionsPanel";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { CoverageChip } from "../../components/CoverageChip";
import { CoveragePanel } from "../../components/CoveragePanel";
import { Drawer } from "../../components/Drawer";
import { PaneHeader } from "../../components/PaneHeader";
import type { Theme } from "../../components/ThemeToggle";
import type { CodeEditorHandle } from "../../editor/CodeEditor";
import { diagnosticMarkers, gutterMarkers } from "../../editor/markers";
import { readFileAsText, rejectionMessage } from "../../import/fileGate";
import type { Route } from "../../route";
import { parseLayout, samples as bundledSamples, type SampleFixture } from "../../samples";
import { BUILD_MODE } from "../../services/buildMode";
import { useServices } from "../../services/ServicesContext";
import { DEFAULT_BUDGET, raiseBudget } from "../../state/investigationReducer";
import { browserStore, type WorkspaceStore } from "../../store/workspaceStore";
import { diagnosticsBlob } from "../investigation/diagnosticsBlob";
import { ExportPanel } from "../export/ExportPanel";
import { TEMPLATE_NAME } from "../fixes/fixCopy";
import { decodeShare, type SharedWorkspace } from "../export/sharePayload";
import { caseNumber } from "../investigation/FindingCard";
import { FindingsList } from "../investigation/FindingsList";
import { ReplayDrawer } from "../replay/ReplayDrawer";
import { RunControls } from "../investigation/RunControls";
import { useInvestigation } from "../investigation/useInvestigation";
import { Header } from "./Header";
import { SourcesPane } from "./SourcesPane";
import { TimelinePane } from "./TimelinePane";
import { TwinPane } from "./TwinPane";
import { useLayoutMode } from "./useLayoutMode";

type Tab = "twin" | "findings" | "sources";
const TABS: Array<{ id: Tab; label: string }> = [
  { id: "twin", label: "Twin" },
  { id: "findings", label: "Findings" },
  { id: "sources", label: "Sources" },
];

export const SAVE_FAILED_NOTICE = "This workspace was not saved locally. It stays open until you close the tab.";
export const SAVED_NOTICE = "Saved in this browser only.";
export const RESTORED_NOTICE = "Restored your last workspace from this browser.";

type Confirm =
  | { kind: "sample"; sample: SampleFixture }
  | { kind: "share"; workspace: SharedWorkspace; bytes: number }
  | { kind: "clear" };

/** Shown instead of starting a séance on partly unreadable YAML (haunted-twin-ui 2.2). */
export function yamlErrorReason(count: number): string {
  return `automations.yaml has ${count} ${count === 1 ? "error" : "errors"}. Fix the marked ${count === 1 ? "line" : "lines"}, then hold the séance.`;
}

export const SHARE_INVALID = "This share link could not be opened. It is damaged or not a Hauntproof link. Your workspace was not changed.";
export const SHARE_TOO_LARGE = "This share link is larger than the limit, so it was not opened. Your workspace was not changed.";

interface WorkspaceProps {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  route: Extract<Route, { screen: "investigate" }>;
  store?: WorkspaceStore;
  samples?: SampleFixture[];
}

interface Initial {
  yaml: string;
  spec: string;
  sample: string | null;
  restored: boolean;
}

function initialWorkspace(route: WorkspaceProps["route"], store: WorkspaceStore, samples: SampleFixture[]): Initial {
  const requested = route.sample ? samples.find((s) => s.id === route.sample) : undefined;
  if (requested) return { yaml: requested.yaml, spec: requested.spec, sample: requested.id, restored: false };
  const saved = store.load();
  if (saved) return { yaml: saved.yaml, spec: saved.spec, sample: saved.sample, restored: true };
  return { yaml: "", spec: "", sample: null, restored: false };
}

export function Workspace({ theme, setTheme, route, store = browserStore, samples = bundledSamples }: WorkspaceProps) {
  const services = useServices();
  const { parser, specCheck, investigation: investigationService, fix: fixService } = services;
  const layoutMode = useLayoutMode();

  const [initial] = useState(() => initialWorkspace(route, store, samples));
  const [yaml, setYaml] = useState(initial.yaml);
  const [spec, setSpec] = useState(initial.spec);
  const [selectedSample, setSelectedSample] = useState<string | null>(initial.sample);
  const [baseline, setBaseline] = useState({ yaml: initial.yaml, spec: initial.spec });
  const [yamlIr, setYamlIr] = useState<IR>(() => parser.parse(initial.yaml));
  const [specDiagnostics, setSpecDiagnostics] = useState<Diagnostic[]>([]);
  const [importAlert, setImportAlert] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState(initial.restored ? RESTORED_NOTICE : "");
  const [tab, setTab] = useState<Tab>("twin");
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [drawer, setDrawer] = useState<"coverage" | "assumptions" | null>(null);
  const [detail, setDetail] = useState<{ finding: Finding; tab: "replay" | "fix"; index?: number } | null>(null);
  // Last selected replay step per finding, so closing and reopening keeps the step (Req 4.7).
  const replaySteps = useRef(new WeakMap<Finding, number>());
  const [shareDecoded] = useState(() => (route.share !== null ? decodeShare(route.share) : null));
  const [confirm, setConfirm] = useState<Confirm | null>(() => (shareDecoded?.ok ? { kind: "share", workspace: shareDecoded.workspace, bytes: shareDecoded.bytes } : null));
  const [applied, setApplied] = useState<{ template: FixTemplateId; previous: string } | null>(null);
  const [shareError] = useState(() => (shareDecoded && !shareDecoded.ok ? (shareDecoded.reason === "too_large" ? SHARE_TOO_LARGE : SHARE_INVALID) : null));
  const [budget, setBudget] = useState<Budget>(DEFAULT_BUDGET);
  const [pendingJump, setPendingJump] = useState<{ target: "yaml" | "spec"; line: number; col: number } | null>(null);
  const editedSinceSave = useRef(false);
  const yamlEditorRef = useRef<CodeEditorHandle>(null);
  const specEditorRef = useRef<CodeEditorHandle>(null);
  const run = useInvestigation(investigationService);

  const sample = samples.find((s) => s.id === selectedSample);
  const layout = useMemo(() => parseLayout(sample?.layout), [sample]);
  // Parse_Debounce: the parser and the spec check run 300 ms after the last edit.
  useEffect(() => {
    const timer = window.setTimeout(() => setYamlIr(parser.parse(yaml)), 300);
    return () => window.clearTimeout(timer);
  }, [yaml, parser]);

  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(() => {
      specCheck.check(spec, { ir: yamlIr, layout }).then((diagnostics) => {
        if (current) setSpecDiagnostics(diagnostics);
      });
    }, 300);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [spec, specCheck, yamlIr, layout]);

  // Debounced local save, only after the user changed something (Req 17.1).
  useEffect(() => {
    if (!editedSinceSave.current) return;
    const timer = window.setTimeout(() => {
      const result = store.save({ yaml, spec, sample: selectedSample });
      setSaveNotice(result.saved ? SAVED_NOTICE : SAVE_FAILED_NOTICE);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [yaml, spec, selectedSample, store]);

  // Applied after the Sources pane is visible (drawer or tab), so focus lands in the editor.
  useEffect(() => {
    if (!pendingJump) return;
    const ref = pendingJump.target === "yaml" ? yamlEditorRef : specEditorRef;
    if (!ref.current) return;
    ref.current.focusRange(pendingJump.line, pendingJump.col);
    setPendingJump(null);
  }, [pendingJump, sourcesOpen, tab, layoutMode]);

  useEffect(() => {
    if (layoutMode !== "two") setSourcesOpen(false);
  }, [layoutMode]);

  // The payload is read once; drop it from the address bar so a reload does not ask again.
  useEffect(() => {
    if (route.share !== null) window.history.replaceState(null, "", "#/investigate");
  }, [route.share]);

  // "Bring your own automations" opens with focus in the YAML editor (Req 1.3).
  useEffect(() => {
    if (!route.sample && !route.share) yamlEditorRef.current?.focusRange(1);
    // Runs once when the workspace opens; later route changes remount it.
  }, []);

  const edit = (next: { yaml?: string; spec?: string }) => {
    editedSinceSave.current = true;
    if (next.yaml !== undefined) setYaml(next.yaml);
    if (next.spec !== undefined) setSpec(next.spec);
  };

  const jumpTo = (target: "yaml" | "spec", line: number, col = 1) => {
    setDrawer(null);
    if (layoutMode === "two") setSourcesOpen(true);
    if (layoutMode === "tabs") setTab("sources");
    setPendingJump({ target, line, col });
  };

  const ruleCount = spec.split("\n").filter((line) => line.trim()).length;
  const hasAutomations = yamlIr.automations.length > 0;
  const dirty = yaml !== baseline.yaml || spec !== baseline.spec;
  const result = run.state.status === "done" ? run.state.result : null;
  const firstFinding = result?.findings[0] ?? null;
  const isMock = investigationService.isMock || specCheck.isMock;

  const applySample = (next: SampleFixture) => {
    editedSinceSave.current = true;
    setSelectedSample(next.id);
    setYaml(next.yaml);
    setSpec(next.spec);
    setBaseline({ yaml: next.yaml, spec: next.spec });
    setImportAlert(null);
    setDetail(null);
    setApplied(null);
    run.reset();
  };

  const requestSample = (id: string) => {
    const next = samples.find((s) => s.id === id);
    if (!next) {
      editedSinceSave.current = true;
      setSelectedSample(null);
      return;
    }
    if (dirty) setConfirm({ kind: "sample", sample: next });
    else applySample(next);
  };

  const applyShare = (shared: SharedWorkspace) => {
    editedSinceSave.current = true;
    const known = samples.some((s) => s.id === shared.sample);
    setSelectedSample(known ? shared.sample : null);
    setYaml(shared.yaml);
    setSpec(shared.spec);
    setBaseline({ yaml: shared.yaml, spec: shared.spec });
    setDetail(null);
    setApplied(null);
    run.reset();
  };

  const clearLocalData = () => {
    store.clear();
    editedSinceSave.current = false;
    setYaml("");
    setSpec("");
    setSelectedSample(null);
    setBaseline({ yaml: "", spec: "" });
    setSaveNotice("");
    setDetail(null);
    setApplied(null);
    run.reset();
  };

  const importText = (text: string) => {
    edit({ yaml: text });
    setImportAlert(null);
  };

  const importDroppedFile = (file: File) => {
    const gate = readFileAsText(file, importText, setImportAlert);
    if (!gate.ok) setImportAlert(rejectionMessage(file, gate.reason));
  };

  const yamlErrors = yamlIr.diagnostics.filter((diagnostic) => diagnostic.severity === "error").length;
  const disabledReason = !investigationService.available
    ? investigationService.unavailableReason ?? "The investigation engine is not available."
    : !yaml.trim()
      ? "Paste or import automations to begin."
      : !hasAutomations
        ? "No automations parsed."
        : yamlErrors > 0
          ? yamlErrorReason(yamlErrors)
          : null;

  const idleHint = result
    ? `Search complete within ${result.bound.sequences} sequences of ≤${result.bound.maxCommands} events.`
    : investigationService.isMock ? "Development build: results use labelled mock data." : "";

  // Exorcise: the patched text replaces the editor content. The previous text is kept for Undo.
  const applyFix = (patched: string, fix: FixResult) => {
    editedSinceSave.current = true;
    setApplied({ template: fix.template, previous: yaml });
    setYaml(patched);
    setDetail(null);
  };
  const undoFix = () => {
    if (!applied) return;
    editedSinceSave.current = true;
    setYaml(applied.previous);
    setApplied(null);
  };

  const diagnostics = run.state.status === "failed"
    ? diagnosticsBlob({ engineVersion: investigationService.engineVersion, budget: run.lastBudget() ?? budget, message: run.state.message, buildMode: BUILD_MODE, ir: yamlIr, yaml, spec })
    : null;

  const startRun = (nextBudget = budget) => {
    if (disabledReason !== null) return;
    setDetail(null);
    setApplied(null);
    run.start(yamlIr, spec, layout, nextBudget);
  };

  const sourcesPane = (
    <SourcesPane
      importAlert={importAlert}
      ir={yamlIr}
      layoutText={sample?.layout ?? null}
      onClearLocalData={() => setConfirm({ kind: "clear" })}
      onImportAlert={setImportAlert}
      onImportFile={importDroppedFile}
      onImportText={importText}
      onSpecChange={(text) => edit({ spec: text })}
      onYamlChange={(text) => edit({ yaml: text })}
      saveNotice={saveNotice}
      spec={spec}
      specDiagnostics={specDiagnostics}
      specEditorRef={specEditorRef}
      specIsMock={specCheck.isMock}
      specMarkers={diagnosticMarkers(specDiagnostics, "spec", specCheck.isMock)}
      yaml={yaml}
      yamlEditorRef={yamlEditorRef}
      yamlMarkers={gutterMarkers(yamlIr)}
    />
  );

  const twinPane = (
    <TwinPane
      emptyAction={samples[0] && !selectedSample ? { label: `Load the ${samples[0].name}`, onClick: () => requestSample(samples[0].id) } : null}
      finding={firstFinding}
      layout={layout}
      onReplay={(finding) => setDetail({ finding, tab: "replay" })}
      quiet={!yaml.trim()}
    />
  );

  const investigationPane = (
    <>
      <PaneHeader meta={<span className="font-mono tabular-nums">{`Budget ${budget.numRuns} · seed ${budget.seed}`}</span>} title="Investigation" />
      <RunControls
        budget={budget}
        diagnostics={diagnostics}
        disabledReason={disabledReason}
        idleHint={idleHint}
        nextBudget={raiseBudget(budget)}
        onCancel={run.cancel}
        onRaiseBudget={() => {
          const next = raiseBudget(budget);
          setBudget(next);
          startRun(next);
        }}
        onRetry={run.retry}
        onStart={() => startRun()}
        state={run.state}
      />
      <FindingsList
        fixUnavailable={fixService.available ? null : "Available once fixes are connected."}
        isMock={investigationService.isMock}
        onFix={(finding) => setDetail({ finding, tab: "fix" })}
        onReplay={(finding) => setDetail({ finding, tab: "replay" })}
        onSeeAssumptions={() => setDrawer("assumptions")}
        result={result}
      />
      <ExportPanel isMock={investigationService.isMock} result={result} workspace={{ yaml, spec, sample: selectedSample }} />
    </>
  );

  const assumptions = run.state.status === "done" ? run.state.result.assumptions : run.state.status === "timeout" ? run.state.assumptions : null;
  const bound = run.state.status === "done" ? run.state.result.bound : run.state.status === "timeout" ? run.state.bound : null;

  return (
    // At 900 px and wider the workspace is an instrument that fits the window: panes scroll, the timeline stays docked.
    <div className={`flex flex-col bg-bg text-text ${layoutMode === "tabs" ? "min-h-screen" : "h-screen overflow-hidden"}`}>
      <Header
        coverage={yamlIr.coverage}
        isMock={isMock}
        mockControls={services.mockControls}
        onOpenAssumptions={() => setDrawer("assumptions")}
        onOpenCoverage={() => setDrawer("coverage")}
        onOpenSources={layoutMode === "two" ? () => setSourcesOpen(true) : undefined}
        onSelectSample={requestSample}
        samples={samples}
        selectedSample={selectedSample}
        setTheme={setTheme}
        theme={theme}
      />

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 pt-4 threepane:px-6">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1">
          <h1 className="truncate font-display text-[28px] leading-[32px] tracking-[-0.01em] text-text">{sample?.name ?? "Untitled house"}</h1>
          <p className="flex flex-wrap items-center gap-x-1.5 text-[13px] text-text-2">
            <span className="sr-only">Investigation: </span>
            <span><span className="font-mono tabular-nums text-text">{yamlIr.automations.length}</span> automation{yamlIr.automations.length === 1 ? "" : "s"}</span>
            <span aria-hidden="true">·</span>
            <span>{layout ? <><span className="font-mono tabular-nums text-text">{layout.areas.length}</span> rooms</> : "no layout"}</span>
            <span aria-hidden="true">·</span>
            <span><span className="font-mono tabular-nums text-text">{ruleCount}</span> house rule{ruleCount === 1 ? "" : "s"}</span>
          </p>
        </div>
        <span className="sm:hidden"><CoverageChip coverage={yamlIr.coverage} onOpen={() => setDrawer("coverage")} /></span>
        {layoutMode === "tabs" && <Tabs onChange={setTab} value={tab} />}
      </div>
      {applied && (
        <div className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-control border border-accent/50 bg-surface px-3 py-2 threepane:mx-6" role="status">
          <p className="text-[13px] text-text">Applied the {TEMPLATE_NAME[applied.template]} fix to automations.yaml. The findings below are from before the change; hold a new séance to check it.</p>
          <span className="flex gap-2">
            <button className="btn btn-ghost btn-sm" onClick={undoFix} type="button">Undo</button>
            <button aria-label="Dismiss the applied-fix notice" className="btn btn-ghost btn-sm" onClick={() => setApplied(null)} type="button">Dismiss</button>
          </span>
        </div>
      )}
      {shareError && <p className="mx-4 mt-3 rounded-control border border-warn/50 bg-surface px-3 py-2 text-[13px] text-text threepane:mx-6" role="alert">{shareError}</p>}

      <main
        className={`grid flex-1 gap-4 p-4 threepane:px-6 ${layoutMode === "tabs" ? "" : "min-h-0"} ${layoutMode === "three" ? "grid-cols-[minmax(340px,420px)_minmax(0,1fr)_minmax(300px,360px)]" : layoutMode === "two" ? "grid-cols-[minmax(0,1fr)_minmax(300px,360px)]" : "grid-cols-1"}`}
        data-layout={layoutMode}
      >
        {layoutMode === "three" && <Pane label="Sources">{sourcesPane}</Pane>}
        {(layoutMode !== "tabs" || tab === "twin") && <Pane className={layoutMode === "tabs" ? "min-h-[420px]" : ""} label="Haunted twin" tab={layoutMode === "tabs" ? "twin" : undefined}>{twinPane}</Pane>}
        {(layoutMode !== "tabs" || tab === "findings") && <Pane label="Investigation" tab={layoutMode === "tabs" ? "findings" : undefined}>{investigationPane}</Pane>}
        {layoutMode === "tabs" && tab === "sources" && <Pane label="Sources" tab="sources">{sourcesPane}</Pane>}
      </main>

      <section aria-label="Timeline" className={`panel mx-4 mb-4 shrink-0 threepane:mx-6 ${layoutMode === "tabs" ? "sticky bottom-2 z-20" : ""}`}>
        <TimelinePane finding={firstFinding} onOpen={(finding, index) => setDetail({ finding, tab: "replay", index })} />
      </section>

      {sourcesOpen && layoutMode === "two" && (
        <Drawer eyebrow="Workspace" onClose={() => setSourcesOpen(false)} side="left" title="Sources" wide>
          <div className="-mx-5 -my-5 sm:-mx-6">{sourcesPane}</div>
        </Drawer>
      )}
      {drawer === "coverage" && (
        <Drawer eyebrow="Parser coverage" onClose={() => setDrawer(null)} title="What we could read">
          <CoveragePanel coverage={yamlIr.coverage} onSelectLine={(line) => jumpTo("yaml", line)} />
        </Drawer>
      )}
      {drawer === "assumptions" && (
        <Drawer eyebrow="Transparency" onClose={() => setDrawer(null)} title="Assumptions">
          <AssumptionsPanel assumptions={assumptions} bound={bound} />
        </Drawer>
      )}
      {detail && (
        <ReplayDrawer
          caseLabel={caseNumber(Math.max(0, result?.findings.indexOf(detail.finding) ?? 0))}
          finding={detail.finding}
          fix={{ service: fixService, ir: yamlIr, spec, budget, yaml, onApply: applyFix }}
          initialIndex={detail.index ?? replaySteps.current.get(detail.finding) ?? 0}
          initialTab={detail.tab}
          isMock={investigationService.isMock}
          key={`${detail.finding.id}-${detail.tab}-${detail.index ?? "last"}`}
          layout={result?.layout ?? layout}
          onClose={() => setDetail(null)}
          onIndexChange={(index) => replaySteps.current.set(detail.finding, index)}
        />
      )}
      {confirm?.kind === "sample" && (
        <ConfirmDialog
          confirmLabel={`Load the ${confirm.sample.name}`}
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            applySample(confirm.sample);
            setConfirm(null);
          }}
          title="Replace your edited text?"
        >
          Loading the {confirm.sample.name} replaces the automations and house spec you have edited. This cannot be undone.
        </ConfirmDialog>
      )}
      {confirm?.kind === "share" && (
        <ConfirmDialog
          confirmLabel="Open shared workspace"
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            applyShare(confirm.workspace);
            setConfirm(null);
          }}
          title="Open the shared workspace?"
        >
          This local link carries {confirm.bytes.toLocaleString("en")} bytes of automations and house rules. Opening it replaces the text in both editors. Nothing is downloaded or uploaded.
        </ConfirmDialog>
      )}
      {confirm?.kind === "clear" && (
        <ConfirmDialog
          confirmLabel="Clear local data"
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            clearLocalData();
            setConfirm(null);
          }}
          title="Clear local data?"
        >
          This removes the saved workspace and theme from this browser and empties both editors.
        </ConfirmDialog>
      )}
    </div>
  );
}

function Pane({ label, tab, className = "", children }: { label: string; tab?: Tab; className?: string; children: ReactNode }) {
  const tabProps = tab ? { role: "tabpanel", id: `panel-${tab}`, "aria-labelledby": `tab-${tab}` } : { "aria-label": label };
  // A pane that scrolls on its own is focusable, so keyboard users can scroll it even when it holds no control.
  const scrolls = !tab;
  return <section className={`panel flex min-w-0 flex-col ${scrolls ? "min-h-0 overflow-y-auto overscroll-contain" : ""} ${className}`} tabIndex={scrolls ? 0 : undefined} {...tabProps}>{children}</section>;
}

function Tabs({ value, onChange }: { value: Tab; onChange: (tab: Tab) => void }) {
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const index = TABS.findIndex((t) => t.id === value);
    const next = event.key === "ArrowRight" ? (index + 1) % TABS.length
      : event.key === "ArrowLeft" ? (index + TABS.length - 1) % TABS.length
        : event.key === "Home" ? 0
          : event.key === "End" ? TABS.length - 1
            : -1;
    if (next < 0) return;
    event.preventDefault();
    onChange(TABS[next].id);
    document.getElementById(`tab-${TABS[next].id}`)?.focus();
  };
  return (
    <div aria-label="Workspace panes" className="flex w-full rounded-control border border-border bg-surface p-0.5" onKeyDown={onKeyDown} role="tablist">
      {TABS.map(({ id, label }) => (
        <button
          aria-controls={`panel-${id}`}
          aria-selected={value === id}
          className={`h-9 flex-1 rounded-[4px] px-3 text-[13px] font-medium transition-colors duration-[120ms] ${value === id ? "bg-surface-2 text-text" : "text-text-2 hover:text-text"}`}
          id={`tab-${id}`}
          key={id}
          onClick={() => onChange(id)}
          role="tab"
          tabIndex={value === id ? 0 : -1}
          type="button"
        >
          {label}
        </button>
      ))}
    </div>
  );
}

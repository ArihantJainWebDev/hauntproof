import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Finding, Layout, TemplateName, TraceAnnotation } from "@hauntproof/engine";
import { ArrowLeft, Info } from "lucide-react";
import { Drawer } from "../../components/Drawer";
import { GHOST_LABEL, GhostGlyph } from "../../components/GhostGlyph";
import { SegmentedTabs, Tabs } from "../../components/SegmentedTabs";
import type { AnnotationMap, FixRequest, FixService } from "../../services/types";
import { FixPanel } from "../fixes/FixPanel";
import { useReducedMotion } from "../workspace/useLayoutMode";
import { annotateProjection, NOT_REPORTED, projectTrace, type TraceProjection } from "./traceProjection";
import { CausalList } from "./CausalList";
import { Timeline } from "./Timeline";
import { Twin } from "./Twin";
import { useReplay } from "./useReplay";

export type DetailTab = "replay" | "fix";

interface ReplayDrawerProps {
  finding: Finding;
  caseLabel: string;
  layout: Layout | null;
  isMock: boolean;
  initialTab: DetailTab;
  /** Step to select on open, e.g. the one selected before the drawer last closed. */
  initialIndex?: number;
  onIndexChange?: (index: number) => void;
  fix: {
    service: FixService;
    /** The séance this finding came from; null when there is none. */
    request: FixRequest | null;
    /** The current automations.yaml text, which Apply patches. */
    yaml: string;
    onApply?: (patchedYaml: string, templateName: TemplateName) => void;
  };
  onClose: () => void;
  /** The engine's step explanations for this finding (M6), or why there are none. */
  annotation?: AnnotationMap[string];
}

function monitorSource(finding: Finding): string {
  const monitor = finding.violation.monitor;
  if (monitor === "oscillation") return "built-in oscillation monitor";
  if (monitor === "runaway_loop") return "cascade bound (runaway loop)";
  return `${monitor.kind} rule from the house spec`;
}

/** Finding detail: the causal replay and the fix check, as two tabs of one drawer. */
export function ReplayDrawer({ finding, caseLabel, layout, isMock, initialTab, initialIndex = 0, onIndexChange, fix, onClose, annotation }: ReplayDrawerProps) {
  const [tab, setTab] = useState<DetailTab>(initialTab);
  // A counterexample returned by re-verification can be replayed in place of the original.
  const [evidence, setEvidence] = useState<Finding | null>(null);
  const shown = evidence ?? finding;
  // The fix check starts on the first visit to the Fix tab and then stays mounted, so
  // replaying its evidence and coming back does not stop or repeat the check.
  const [fixOpened, setFixOpened] = useState(initialTab === "fix");
  if (tab === "fix" && !fixOpened) setFixOpened(true);
  const baseId = useId();
  const tabs: Array<{ id: DetailTab; label: string }> = [{ id: "replay", label: "Replay" }, { id: "fix", label: "Fix" }];

  return (
    <Drawer eyebrow={caseLabel} onClose={onClose} title={finding.title} wide>
      <div className="flex flex-col gap-5">
        <div className="rounded-[8px] border border-ghost/50 bg-bg p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-[12px] font-medium text-ghost"><GhostGlyph kind={finding.ghostClass} size={16} /> {GHOST_LABEL[finding.ghostClass]}</span>
            <span className="flex gap-1.5">
              {isMock && <span className="chip h-5 px-2 text-[11px] text-warn"><Info aria-hidden="true" size={16} strokeWidth={1.5} /> Mock data</span>}
              <span className="chip h-5 px-2 font-mono text-[11px]">seed {finding.counterexample.seed} · path {finding.counterexample.path}</span>
            </span>
          </div>
          <p className="mt-2 font-mono text-[12px] leading-[18px] text-text-2">{finding.violation.sentence}</p>
          <p className="mt-1 text-[12px] text-text-2">Source: {monitorSource(finding)}</p>
          {finding.counterexample.locallyMinimal === true && <p className="mt-2 text-[12px] text-ok" data-testid="minimal-badge">Minimal: removing any step makes this ghost disappear.</p>}
        </div>

        <Tabs.Root className="flex flex-col gap-5" onValueChange={(value) => setTab(value as DetailTab)} value={tab}>
        <SegmentedTabs label="Finding detail" size="sm" tabId={(id) => `${baseId}-tab-${id}`} tabs={tabs} />
        <Tabs.Panel value={tab}>
          {tab === "replay" && (
              <>
                {evidence && (
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-ghost/50 bg-bg p-3" role="status">
                    <p className="text-[12px] leading-5 text-text">
                      Replaying evidence from the fix check: <span className="font-medium">{evidence.title}</span>. It breaks “{evidence.violation.sentence}” at step {evidence.violation.stepIndex + 1}.
                    </p>
                    <button className="btn btn-ghost btn-sm" onClick={() => setEvidence(null)} type="button"><ArrowLeft aria-hidden="true" size={16} strokeWidth={1.5} /> Back to the original ghost</button>
                  </div>
                )}
                {!evidence && annotation && !annotation.ok && <p className="mb-4 rounded-[8px] border border-warn/50 bg-bg p-3 text-[12px] leading-5 text-text-2" role="note">{annotation.reason} The raw trace is shown instead.</p>}
                {!evidence && annotation?.ok && annotation.annotation.notes.length > 0 && (
                  <ul aria-label="Explanation notes" className="mb-4 rounded-[8px] border border-warn/50 bg-bg p-3 text-[12px] leading-5 text-text-2">
                    {annotation.annotation.notes.map((text) => <li key={text}>{text}</li>)}
                  </ul>
                )}
                <ReplayPanel
                  annotation={!evidence && annotation?.ok ? annotation.annotation : undefined}
                  finding={shown}
                  initialIndex={evidence ? 0 : initialIndex}
                  key={shown.id}
                  layout={layout}
                  onIndexChange={evidence ? undefined : onIndexChange}
                />
              </>
          )}
          {fixOpened && (
            <div hidden={tab !== "fix"}>
              <FixPanel
                onApply={fix.onApply}
                onReplay={(next) => {
                  setEvidence(next);
                  setTab("replay");
                  document.getElementById(`${baseId}-tab-replay`)?.focus();
                }}
                request={fix.request}
                service={fix.service}
                yaml={fix.yaml}
              />
            </div>
          )}
        </Tabs.Panel>
        </Tabs.Root>
      </div>
    </Drawer>
  );
}

function ReplayPanel({ finding, layout, initialIndex, onIndexChange, annotation }: { finding: Finding; layout: Layout | null; initialIndex: number; onIndexChange?: (index: number) => void; annotation?: TraceAnnotation }) {
  const trace = finding.counterexample.trace;
  const violation = finding.violation.stepIndex;
  const reducedMotion = useReducedMotion();
  const { state, dispatch } = useReplay(trace, violation, reducedMotion, initialIndex);
  const index = "index" in state ? state.index : 0;
  const projection = useMemo(() => annotateProjection(projectTrace(trace, layout, index, violation, annotation?.initialStates), annotation?.steps[index]), [trace, layout, index, violation, annotation]);
  const onIndexChangeRef = useRef(onIndexChange);
  onIndexChangeRef.current = onIndexChange;
  useEffect(() => {
    if ("index" in state) onIndexChangeRef.current?.(state.index);
  }, [state]);
  // Stable, so memoised causal rows do not all re-render on every step.
  const select = useCallback((next: number) => dispatch({ type: "select", index: next }), [dispatch]);
  if (state.status === "failed") {
    return <p className="rounded-[8px] border border-ghost/50 bg-bg p-3 text-[13px] text-text" role="alert">This replay cannot be shown: {state.reason} The finding itself is unchanged.</p>;
  }
  if (state.status === "idle") return null;
  return (
    <div className="flex flex-col gap-5">
      {layout && (
        <Twin
          annotation={annotation}
          assumptions={finding.counterexample.assumptions}
          finding={finding}
          label={`Haunted twin at step ${index + 1} of ${state.length}`}
          layout={layout}
          onSelectStep={select}
          projection={projection}
          trace={trace}
        />
      )}
      <RoomState layout={layout} projection={projection} />
      <Timeline
        controls={{
          playing: state.status === "playing",
          reducedMotion,
          onPlay: () => dispatch({ type: "play" }),
          onPause: () => dispatch({ type: "pause" }),
          onStep: (delta) => dispatch({ type: "step", delta }),
          onHome: () => dispatch({ type: "home" }),
          onEnd: () => dispatch({ type: "end" }),
          onViolation: () => select(trace.findIndex((step) => step.index === violation)),
        }}
        onSelectStep={select}
        projection={projection}
        trace={trace}
      />
      <CausalList annotation={annotation} finding={finding} onSelectStep={select} projection={projection} trace={trace} />
    </div>
  );
}

function RoomState({ projection, layout }: { projection: TraceProjection; layout: Layout | null }) {
  if (!layout) {
    return (
      <div className="rounded-[8px] border border-dashed border-border bg-bg p-3">
        <p className="text-[12px] text-text-2">Layout unavailable. The causal chain below has every step.</p>
        {projection.entities.length > 0 && (
          <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 font-mono text-[12px]">
            {projection.entities.map(({ entityId, state }) => <div className="contents" key={entityId}><dt className="truncate text-text-2">{entityId}</dt><dd className="text-text">{state}</dd></div>)}
          </dl>
        )}
      </div>
    );
  }
  const rooms = projection.rooms.filter((room) => room.lux !== null || room.lights.some((l) => l.state) || room.motion.some((m) => m.state));
  return (
    <div aria-label="Room state at the selected step" className="grid gap-2" role="group">
      {(rooms.length ? rooms : projection.rooms.slice(0, 1)).map((room) => (
        <div className="rounded-[8px] border border-border bg-bg p-3" key={room.area.id}>
          <p className="text-[12px] font-medium text-text">{room.area.name}</p>
          <dl className="mt-1.5 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 font-mono text-[12px]">
            <dt className="text-text-2">lux</dt><dd className="text-text">{room.lux === null ? NOT_REPORTED : room.luxSource === "sensor" ? `${room.lux} lx (sensor report)` : `${room.lux} lx (modelled)`}</dd>
            {room.lights.map((l) => <div className="contents" key={l.entityId}><dt className="truncate text-text-2">{l.entityId}</dt><dd className={l.state === "on" ? "text-env-lux" : "text-text"}>{l.state ?? NOT_REPORTED}{l.active ? " (changed now)" : ""}</dd></div>)}
            {room.sensors.map((s) => <div className="contents" key={s.entityId}><dt className="truncate text-text-2">{s.entityId}</dt><dd className="text-text">{s.value ?? NOT_REPORTED}{s.reported ? " (reports now)" : ""}</dd></div>)}
            {room.motion.map((m) => <div className="contents" key={m.entityId}><dt className="truncate text-text-2">{m.entityId}</dt><dd className="text-text">{m.state ?? NOT_REPORTED}</dd></div>)}
            {room.doors.map((d) => <div className="contents" key={d.entityId}><dt className="truncate text-text-2">{d.entityId}</dt><dd className="text-text">{d.state ?? NOT_REPORTED}</dd></div>)}
          </dl>
        </div>
      ))}
    </div>
  );
}

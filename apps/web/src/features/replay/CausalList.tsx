import { memo, useEffect, useRef, useState } from "react";
import type { Finding, StepAnnotation, TraceAnnotation, TraceStep } from "@hauntproof/engine";
import { CHANNEL } from "./channels";
import type { TraceProjection } from "./traceProjection";
import { formatSeconds } from "./twinModel";

export const OUTCOME: Record<NonNullable<TraceStep["cause"]>["runOutcome"], string> = {
  started: "run started",
  ignored_already_running: "ignored: already running (single)",
  restarted: "restarted (restart)",
  skipped_conditions_failed: "skipped: conditions failed",
};

interface CausalRowProps {
  step: TraceStep;
  position: number;
  label: string;
  current: boolean;
  violationSentence: string | null;
  onSelect: (position: number) => void;
  /** The engine's explanation of this step (M6). Without it the row falls back to the raw trace. */
  note?: StepAnnotation;
}

/** Memoised: on a step change only the old and new current rows re-render, which matters for 1,000-step traces. */
export const CausalRow = memo(function CausalRow({ step, position, label, current, violationSentence, onSelect, note }: CausalRowProps) {
  const channel = CHANNEL[step.channel];
  const Icon = channel.Icon;
  return (
    <button aria-current={current ? "step" : undefined} className={`flex w-full gap-3 rounded-control border py-2.5 pl-2 pr-2 text-left transition-colors duration-[120ms] ${current ? "border-accent bg-surface-2" : "border-transparent hover:bg-surface-2"}`} data-position={position} data-testid="causal-row" onClick={() => onSelect(position)} type="button">
      <span aria-hidden="true" className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${violationSentence ? "bg-ghost" : channel.dot}`} />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2 text-[12px]">
          <span className="font-mono tabular-nums text-text-2">{formatSeconds(step.time)}</span>
          <span className={`flex items-center gap-1 ${channel.text}`}><Icon aria-hidden="true" size={16} strokeWidth={1.5} />{channel.label}</span>
          {violationSentence && <span className="font-medium text-ghost">First violation: {violationSentence}</span>}
        </span>
        <span className="mt-0.5 block text-[13px] leading-5 text-text">{note?.line ?? label}</span>
        {step.effect && <span className="mt-0.5 block font-mono text-[12px] text-text-2">{step.effect.entityId}: {step.effect.old ?? "unknown"} → {step.effect.new}</span>}
        {note
          ? note.lux.filter((change) => change.before !== change.after).map((change) => (
            <span className="mt-0.5 block font-mono text-[12px] text-env-lux" key={change.areaId}>{change.areaId} modelled lux {change.before ?? "not set"} → {change.after ?? "not set"}</span>
          ))
          : step.lux && <span className="mt-0.5 block font-mono text-[12px] text-env-lux">{step.lux.area} lux {step.lux.old} → {step.lux.new}</span>}
        {note?.report && (
          <span className="mt-0.5 block font-mono text-[12px] text-text-2">
            {note.report.modelledLux !== null ? `model ${note.report.modelledLux} lx` : "model not set"}
            {note.report.reflectsSteps.length > 0 ? ` · reflects step ${note.report.reflectsSteps.map((at) => at + 1).join(", ")}` : ""}
            {note.report.delayMs !== null ? ` · ${note.report.delayMs / 1000} s later` : ""}
          </span>
        )}
        {note?.flips && step.effect?.entityId === note.flips.entityId && step.effect.old !== null && step.effect.old !== step.effect.new && step.cause && (
          <span className="mt-0.5 block font-mono text-[12px] text-ghost">{note.flips.entityId}: flip {note.flips.count} of {note.flips.limit} allowed{note.flips.windowMs !== null ? ` in ${note.flips.windowMs / 1000} s` : ""}</span>
        )}
        {note?.automation
          ? (
            <span className="mt-1.5 block rounded-[4px] border border-border bg-bg px-2.5 py-1.5 text-[12px] leading-[18px] text-text-2">
              <span className="block"><span className="font-medium text-text">Why: </span><span className="font-mono text-auto">{note.automation.automationId}</span>{note.automation.alias ? ` (“${note.automation.alias}”)` : ""} · trigger {note.automation.triggerIndex + 1}: {note.automation.triggerText}</span>
              {note.automation.conditions.map((condition) => (
                <span className="block" key={condition.path}>
                  <span className={!condition.evaluated ? "text-text-2" : condition.passed ? "text-ok" : "text-ghost"}>{!condition.evaluated ? "· not checked" : condition.passed ? "✓ passed" : "✗ failed"}</span> {condition.text}
                  {condition.observed !== null && <span className="font-mono"> (was {condition.observed})</span>}
                </span>
              ))}
              <span className="block">Outcome: {note.automation.outcomeText}{note.automation.causedByStep !== null ? ` · caused by step ${note.automation.causedByStep + 1}` : ""}{note.automation.modeApproximated ? ` · mode ${note.automation.mode} approximated` : ""}</span>
            </span>
          )
          : step.cause && (
          <span className="mt-1.5 block rounded-[4px] border border-border bg-bg px-2.5 py-1.5 text-[12px] leading-[18px] text-text-2">
            <span className="block"><span className="font-medium text-text">Why: </span><span className="font-mono text-auto">{step.cause.automationId}</span> · trigger {step.cause.triggerIndex + 1}: {step.cause.triggerDescription}</span>
            {step.cause.conditions.map((condition, position) => (
              <span className="block" key={`${position}-${condition.description}`}><span className={condition.passed ? "text-ok" : "text-ghost"}>{condition.passed ? "✓ passed" : "✗ failed"}</span> {condition.description}</span>
            ))}
            <span className="block">Outcome: {OUTCOME[step.cause.runOutcome]}{step.cause.causedByStep !== undefined ? ` · caused by step ${step.cause.causedByStep + 1}` : ""}</span>
          </span>
        )}
      </span>
    </button>
  );
});

interface CausalListProps {
  trace: readonly TraceStep[];
  projection: TraceProjection;
  finding: Finding;
  onSelectStep: (index: number) => void;
  annotation?: TraceAnnotation;
}

/** Rows rendered at first and per "Show more"; a 10-minute lux loop has over 1,000 steps. */
export const CAUSAL_CHUNK = 150;
/** Rows kept rendered past the selected step, so Next never lands on an unrendered row. */
const LOOKAHEAD = 20;

/** How many leading rows to render: at least one chunk, and always past the selected step and the violation. */
export function renderedRows(length: number, selected: number, violation: number, current: number): number {
  const needed = Math.max(selected, violation) + LOOKAHEAD + 1;
  return Math.min(length, Math.max(current, CAUSAL_CHUNK, needed));
}

/**
 * One list item per trace step, with full text. The twin and timeline only supplement this.
 * The list scrolls on its own and keeps the selected step in view. Long traces render in
 * chunks; the rest stays one button press away, and selecting any step renders up to it.
 */
export function CausalList({ trace, projection, finding, onSelectStep, annotation }: CausalListProps) {
  const box = useRef<HTMLDivElement>(null);
  const index = projection.selectedIndex;
  const violation = trace.findIndex((step) => step.index === finding.violation.stepIndex);
  const [shown, setShown] = useState(0);
  const limit = renderedRows(trace.length, index, violation, shown);
  const rest = trace.length - limit;
  useEffect(() => {
    const container = box.current;
    const row = container?.querySelector<HTMLElement>(`[data-position="${index}"]`);
    if (!container || !row) return;
    // Scroll only this container, so the replay controls above stay where they are.
    const top = row.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
    if (top < container.scrollTop) container.scrollTop = top - 8;
    else if (top + row.offsetHeight > container.scrollTop + container.clientHeight) container.scrollTop = top + row.offsetHeight - container.clientHeight + 8;
  }, [index]);
  return (
    <div aria-label={`Causal chain, ${trace.length} steps`} className="max-h-[32rem] overflow-y-auto overscroll-contain rounded-[8px] border border-border bg-bg p-1.5" ref={box} role="region" tabIndex={0}>
      <ol aria-label="Causal chain" className="relative flex flex-col gap-1">
        {trace.slice(0, limit).map((step, position) => (
          <li key={step.index}>
            <CausalRow
              current={position === index}
              label={projection.eventLabels[position].label}
              note={annotation?.steps[position]}
              onSelect={onSelectStep}
              position={position}
              step={step}
              violationSentence={step.index === finding.violation.stepIndex ? finding.violation.sentence : null}
            />
          </li>
        ))}
      </ol>
      {rest > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-2.5">
          <p className="text-[12px] text-text-2">
            Showing steps 1 to {limit} of {trace.length}. The trace continues to {formatSeconds(trace[trace.length - 1].time)}.
          </p>
          <button className="btn btn-secondary btn-sm" onClick={() => setShown(limit + CAUSAL_CHUNK)} type="button">
            Show {Math.min(CAUSAL_CHUNK, rest)} more {Math.min(CAUSAL_CHUNK, rest) === 1 ? "step" : "steps"}
          </button>
        </div>
      )}
    </div>
  );
}

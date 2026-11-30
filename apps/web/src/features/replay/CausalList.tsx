import type { Finding, TraceStep } from "@hauntproof/engine";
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
  label: string;
  current: boolean;
  violationSentence: string | null;
  onSelect: () => void;
}

export function CausalRow({ step, label, current, violationSentence, onSelect }: CausalRowProps) {
  const channel = CHANNEL[step.channel];
  const Icon = channel.Icon;
  return (
    <button aria-current={current ? "step" : undefined} className={`flex w-full gap-3 rounded-control border py-2.5 pl-2 pr-2 text-left transition-colors duration-[120ms] ${current ? "border-accent bg-surface-2" : "border-transparent hover:bg-surface-2"}`} data-testid="causal-row" onClick={onSelect} type="button">
      <span aria-hidden="true" className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${violationSentence ? "bg-ghost" : channel.dot}`} />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2 text-[12px]">
          <span className="font-mono tabular-nums text-text-2">{formatSeconds(step.time)}</span>
          <span className={`flex items-center gap-1 ${channel.text}`}><Icon aria-hidden="true" size={16} strokeWidth={1.5} />{channel.label}</span>
          {violationSentence && <span className="font-medium text-ghost">First violation: {violationSentence}</span>}
        </span>
        <span className="mt-0.5 block text-[13px] leading-5 text-text">{label}</span>
        {step.effect && <span className="mt-0.5 block font-mono text-[12px] text-text-2">{step.effect.entityId}: {step.effect.old ?? "unknown"} → {step.effect.new}</span>}
        {step.lux && <span className="mt-0.5 block font-mono text-[12px] text-env-lux">{step.lux.area} lux {step.lux.old} → {step.lux.new}</span>}
        {step.cause && (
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
}

interface CausalListProps {
  trace: readonly TraceStep[];
  projection: TraceProjection;
  finding: Finding;
  onSelectStep: (index: number) => void;
}

/** One list item per trace step, with full text. The twin and timeline only supplement this. */
export function CausalList({ trace, projection, finding, onSelectStep }: CausalListProps) {
  return (
    <ol aria-label="Causal chain" className="flex flex-col gap-1">
      {trace.map((step, position) => (
        <li key={step.index}>
          <CausalRow
            current={position === projection.selectedIndex}
            label={projection.eventLabels[position].label}
            onSelect={() => onSelectStep(position)}
            step={step}
            violationSentence={step.index === finding.violation.stepIndex ? finding.violation.sentence : null}
          />
        </li>
      ))}
    </ol>
  );
}

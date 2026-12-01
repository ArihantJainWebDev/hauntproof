import { useId, useState } from "react";
import { Switch } from "@base-ui/react/switch";
import type { Budget } from "@hauntproof/engine";
import { Copy, Lightbulb, Play, RotateCcw, Square, TriangleAlert, TrendingUp } from "lucide-react";
import type { RunState } from "../../state/investigationReducer";

interface RunControlsProps {
  state: RunState;
  budget: Budget;
  /** Visible reason the séance cannot start, or null when it can. */
  disabledReason: string | null;
  idleHint: string;
  diagnostics: string | null;
  nextBudget: Budget;
  onStart: () => void;
  onCancel: () => void;
  onRaiseBudget: () => void;
  onRetry: () => void;
  /** Room physics: the environment model (lights change each room's lux). Absent hides the switch. */
  environment?: { on: boolean; onChange: (on: boolean) => void };
}

function Readout({ label, value, live = false }: { label: string; value: string; live?: boolean }) {
  return (
    <div className="bg-bg p-3">
      <dt className="text-[11px] font-medium uppercase tracking-[0.06em] text-text-2">{label}</dt>
      <dd className={`mt-1 font-mono text-[15px] tabular-nums ${live ? "text-accent" : "text-text"}`}>{value}</dd>
    </div>
  );
}

const seconds = (ms: number) => `${(ms / 1000).toLocaleString("en", { maximumFractionDigits: 1 })} s`;

/** "Hold a séance", the instrument readout, Cancel, and the timeout and failure states. */
export function RunControls({ state, budget, disabledReason, idleHint, diagnostics, nextBudget, onStart, onCancel, onRaiseBudget, onRetry, environment }: RunControlsProps) {
  const physicsId = useId();
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const running = state.status === "running";

  const copyDiagnostics = () => {
    if (!diagnostics) return;
    const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
    if (!clipboard) {
      setCopy("failed");
      return;
    }
    clipboard.writeText(diagnostics).then(() => setCopy("copied"), () => setCopy("failed"));
  };

  return (
    <div className="p-4">
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-control border border-border bg-border">
        {running
          ? <>
            <Readout label="Sequences" live value={String(state.sequences)} />
            <Readout label="Elapsed" live value={`${state.elapsedMs} ms`} />
          </>
          : <>
            <Readout label="Budget" value={`${budget.numRuns} seq`} />
            <Readout label="Max events" value={String(budget.maxCommands)} />
          </>}
        <Readout label="Timeout" value={seconds(budget.timeoutMs)} />
        <Readout label="Seed" value={String(budget.seed)} />
      </dl>

      {environment && (
        <div className={`mt-3 flex items-start justify-between gap-3 rounded-control border px-3 py-2.5 transition-colors duration-[120ms] ${environment.on ? "border-border bg-bg" : "border-warn/50 bg-bg"}`}>
          <div className="min-w-0">
            <label className="flex items-center gap-2 text-[13px] font-medium text-text" htmlFor={physicsId}>
              <Lightbulb aria-hidden="true" className={environment.on ? "text-env-lux" : "text-warn"} size={16} strokeWidth={1.5} /> Room physics
            </label>
            <p className="mt-0.5 text-[12px] leading-[18px] text-text-2" id={`${physicsId}-help`}>
              {environment.on ? "Lights change each room's lux, as modelled in the assumptions." : "Off: lights no longer change lux. Ghosts that travel through the room cannot appear."}
            </p>
          </div>
          <Switch.Root
            aria-describedby={`${physicsId}-help`}
            checked={environment.on}
            className="switch relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-border bg-surface-2 p-0.5 transition-colors duration-[120ms] data-[checked]:border-accent data-[checked]:bg-accent data-[disabled]:opacity-45"
            disabled={running}
            id={physicsId}
            onCheckedChange={environment.onChange}
          >
            <Switch.Thumb className="switch-thumb block h-3.5 w-3.5 rounded-full bg-text-2 data-[checked]:bg-on-accent" />
          </Switch.Root>
        </div>
      )}

      {/* One element for both states, so keyboard focus stays on it when a run starts or stops. */}
      <button
        aria-describedby="run-status"
        className={`btn btn-lg mt-3 w-full ${running ? "btn-secondary" : "btn-primary"}`}
        disabled={!running && disabledReason !== null}
        onClick={running ? onCancel : onStart}
        type="button"
      >
        {running
          ? <><Square aria-hidden="true" size={16} strokeWidth={1.5} /> Cancel</>
          : <><Play aria-hidden="true" fill="currentColor" size={16} strokeWidth={1.5} /> Hold a séance</>}
      </button>
      <p className="mt-2.5 text-center text-[12px] leading-5 text-text-2" id="run-status">
        {disabledReason ?? (running ? "Exploring seeded event sequences." : idleHint)}
      </p>

      {state.status === "timeout" && (
        <div className="mt-3 rounded-[8px] border border-warn/50 bg-bg p-3" role="status">
          <p className="flex items-center gap-2 text-[13px] font-semibold text-text"><TriangleAlert aria-hidden="true" className="text-warn" size={16} strokeWidth={1.5} /> Time limit reached</p>
          <p className="mt-1.5 text-[12px] leading-5 text-text-2">
            Explored <span className="font-mono tabular-nums text-text">{state.bound.sequences}</span> sequences of ≤<span className="font-mono tabular-nums text-text">{state.bound.maxCommands}</span> events before the {seconds(budget.timeoutMs)} limit. Nothing beyond that bound was searched.
          </p>
          <button className="btn btn-secondary btn-sm mt-3" onClick={onRaiseBudget} type="button"><TrendingUp aria-hidden="true" size={16} strokeWidth={1.5} /> Raise budget to {nextBudget.numRuns} sequences, {seconds(nextBudget.timeoutMs)}</button>
        </div>
      )}

      {state.status === "failed" && (
        <div className="mt-3 rounded-[8px] border border-ghost/50 bg-bg p-3" role="alert">
          <h3 className="text-[13px] font-semibold text-text">The séance was interrupted</h3>
          <p className="mt-1.5 text-[12px] leading-5 text-text-2">Retry the séance. If it stops again, copy the diagnostics and attach them to a bug report. They contain no YAML, house rules or entity IDs.</p>
          {diagnostics && <pre aria-label="Diagnostics text" className="mt-2 overflow-x-auto rounded-[4px] bg-surface-2 p-2 font-mono text-[12px] leading-4 text-text-2" tabIndex={0}>{diagnostics}</pre>}
          <div className="mt-3 flex flex-wrap gap-2">
            <button className="btn btn-primary btn-sm" onClick={onRetry} type="button"><RotateCcw aria-hidden="true" size={16} strokeWidth={1.5} /> Retry</button>
            <button className="btn btn-secondary btn-sm" onClick={copyDiagnostics} type="button"><Copy aria-hidden="true" size={16} strokeWidth={1.5} /> Copy diagnostics</button>
          </div>
          <p aria-live="polite" className="mt-2 text-[12px] text-text-2">
            {copy === "copied" ? "Diagnostics copied." : copy === "failed" ? "Copy failed. Select the text above and copy it." : ""}
          </p>
        </div>
      )}
    </div>
  );
}

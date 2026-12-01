import type { ExploredBound, ReverifyOutcome, TemplateName } from "@hauntproof/engine";
import { GHOST_LABEL } from "../../components/GhostGlyph";
/**
 * Display names, keyed by the engine's `templateName`. `motion_clear_off` reports the
 * frozen id `for_stabilisation` in `FixResult.template`, so the UI never names a template
 * from that field.
 */
export const TEMPLATE_NAME: Record<TemplateName, string> = {
  restart_mode: "Restart mode",
  hysteresis: "Hysteresis band",
  for_stabilisation: "for: stabilisation",
  motion_clear_off: "Turn off when motion clears",
};
/** The engine's combined verdict (`FixReport.fixResult.outcome.kind`). */
export type Verdict = ReverifyOutcome["kind"];
export const VERDICT_LABEL: Record<Verdict, string> = {
  no_violation_in_bound: "No violation in bound",
  ghost_persists: "Ghost persists",
  new_ghost_introduced: "New ghost introduced",
};
const seconds = (ms: number) => `${(ms / 1000).toLocaleString("en", { maximumFractionDigits: 1 })} s`;
const count = (n: number) => n.toLocaleString("en");
function persistsText(outcome: Extract<ReverifyOutcome, { kind: "ghost_persists" }>): string {
  const v = outcome.counterexample.violation;
  return `Ghost persists. The returned counterexample still breaks “${v.sentence}” at step ${v.stepIndex + 1}, ${seconds(v.time)} into the run.`;
}
function newGhostText(outcome: Extract<ReverifyOutcome, { kind: "new_ghost_introduced" }>): string {
  return `New ghost introduced: ${GHOST_LABEL[outcome.finding.ghostClass]}, “${outcome.finding.title}”.`;
}
/** The stored counterexample replayed on the patch. Never says fixed, safe or proved. */
export function replayOutcomeText(outcome: ReverifyOutcome): string {
  switch (outcome.kind) {
    case "no_violation_in_bound":
      return "No violation when the stored counterexample is replayed on the patch.";
    case "ghost_persists":
      return persistsText(outcome);
    case "new_ghost_introduced":
      return newGhostText(outcome);
  }
}
/** The fresh explorations on the patch, with their bound and seeds. Never says fixed, safe or proved. */
export function freshOutcomeText(outcome: ReverifyOutcome, bound: ExploredBound, seeds: readonly number[]): string {
  switch (outcome.kind) {
    case "no_violation_in_bound": {
      const seedText = seeds.length === 1 ? `seed ${seeds[0]}` : `seeds ${seeds.join(", ")}`;
      return `No violation in ${count(bound.sequences)} sequences of ≤${bound.maxCommands} events (${seedText})${bound.timedOut ? ", stopped by the time limit" : ""}, under the stated assumptions.`;
    }
    case "ghost_persists":
      return persistsText(outcome);
    case "new_ghost_introduced":
      return newGhostText(outcome);
  }
}
/** Progress of one template's re-verification, from the engine's counters only. */
export function progressText(sequences: number, totalRuns: number, seedIndex: number, seedCount: number): string {
  return `${count(sequences)} of ${count(totalRuns)} sequences, seed ${seedIndex + 1} of ${seedCount}`;
}

import type { ExploredBound, FixResult, FixTemplateId, ReverifyOutcome } from "@hauntproof/engine";
import { GHOST_LABEL } from "../../components/GhostGlyph";

export const TEMPLATE_NAME: Record<FixTemplateId, string> = {
  restart_mode: "Restart mode",
  hysteresis: "Hysteresis band",
  for_stabilisation: "for: stabilisation",
};

export type Verdict = "no_violation_in_bound" | "ghost_persists" | "new_ghost_introduced";

/**
 * The card's headline: the worse of the stored-counterexample replay and the
 * fresh search. A fix is only "no violation" when both say so.
 */
export function verdict(fix: FixResult): Verdict {
  const kinds = [fix.replayedOriginal.kind, fix.outcome.kind];
  if (kinds.includes("ghost_persists")) return "ghost_persists";
  if (kinds.includes("new_ghost_introduced")) return "new_ghost_introduced";
  return "no_violation_in_bound";
}

export const VERDICT_LABEL: Record<Verdict, string> = {
  no_violation_in_bound: "No violation in bound",
  ghost_persists: "Ghost persists",
  new_ghost_introduced: "New ghost introduced",
};

export function boundText(bound: ExploredBound): string {
  const seeds = bound.seeds.length === 1 ? `seed ${bound.seeds[0]}` : `seeds ${bound.seeds.join(", ")}`;
  return `${bound.sequences} sequences of ≤${bound.maxCommands} events (${seeds})${bound.timedOut ? ", stopped by the time limit" : ""}`;
}

const seconds = (ms: number) => `${(ms / 1000).toLocaleString("en", { maximumFractionDigits: 1 })} s`;

/** Plain-text result for one re-verification outcome. Never says fixed, safe or proved. */
export function outcomeText(outcome: ReverifyOutcome, bound: ExploredBound): string {
  switch (outcome.kind) {
    case "no_violation_in_bound":
      return `No violation in ${boundText(bound)}, under the stated assumptions.`;
    case "ghost_persists": {
      const v = outcome.counterexample.violation;
      return `Ghost persists. The returned counterexample still breaks “${v.sentence}” at step ${v.stepIndex + 1}, ${seconds(v.time)} into the run.`;
    }
    case "new_ghost_introduced":
      return `New ghost introduced: ${GHOST_LABEL[outcome.finding.ghostClass]}, “${outcome.finding.title}”.`;
  }
}

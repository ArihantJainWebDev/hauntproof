/**
 * Findings (Requirement 8; X-03, X-13).
 *
 * One finding per violation key. The ghost class comes from `ghostClassOf`; the id and
 * title are deterministic; `involvedAutomationIds` come from the causal chain. A
 * loop-check finding is dropped when another finding exists for the same entity
 * (Requirement 8.6, 10.6). Findings keep discovery order.
 */

import { ghostClassOf } from "../spec";
import type { Counterexample, Finding, GhostClass } from "../types";
import { involvedAutomations } from "./causal";
import type { ViolationSource } from "./keys";
import type { ViolationKey } from "./types";

export const GHOST_LABEL: Readonly<Record<GhostClass, string>> = Object.freeze({
  poltergeist: "Poltergeist",
  phantom: "Phantom",
  unmet_response: "Unmet response",
  runaway: "Runaway loop",
});

/** A counterexample stored during exploration, with the key it was shrunk toward. */
export interface StoredFinding {
  key: ViolationKey;
  keyString: string;
  source: ViolationSource;
  counterexample: Counterexample;
}

export function buildFinding(s: StoredFinding): Finding {
  const violation = s.counterexample.violation;
  const ghostClass = ghostClassOf(violation);
  const title =
    s.source === "runaway" || ghostClass === "runaway"
      ? `${GHOST_LABEL.runaway}: ${s.key.entity.split(",").join(", ")}`
      : `${GHOST_LABEL[ghostClass]} on ${s.key.entity}`;
  return {
    id: `${ghostClass}:${s.keyString}`,
    ghostClass,
    title,
    violation,
    involvedAutomationIds: involvedAutomations(s.counterexample.trace, violation, s.key, s.source),
    counterexample: s.counterexample,
  };
}

/** Discovery order; a loop-check finding is dropped when another finding shares its entity. */
export function mergeFindings(stored: readonly StoredFinding[]): Finding[] {
  const reportedByOthers = new Set(stored.filter((s) => s.source !== "loop").map((s) => s.key.entity));
  return stored.filter((s) => s.source !== "loop" || !reportedByOthers.has(s.key.entity)).map(buildFinding);
}

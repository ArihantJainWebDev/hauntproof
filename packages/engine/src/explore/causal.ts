/**
 * Automations involved in a violation (X-13; Requirement 8.3, 8.7).
 *
 * 1. Anchor step, per monitor kind:
 *    - Stability, oscillation, loop check, runaway: the violation's step.
 *    - Invariant: the latest step at or before the violation's step that put the
 *      forbidden entity into the forbidden state (the monitors set stepIndex to the last
 *      step before a deadline, which can be unrelated to the ghost).
 *    - Response: the latest step at or before the violation's step that wrote the
 *      required entity, or no anchor.
 * 2. Causal chain: from the anchor, follow `cause.causedByStep` back, collecting each
 *    `cause.automationId`, until a step has no cause. A state step written by a run
 *    points to the run's automation step; that step points to what triggered it.
 *    Environment writes, sensor reports, env commands and timer steps have no cause.
 * 3. For flip findings (Stability, oscillation, loop check), also every automation that
 *    wrote the flipping entity in the trace up to the violation's step. The light -> lux
 *    link goes through the environment, which records no cause, so without this the lux
 *    loop's other automation would be missing.
 *
 * An automation that only wrote other entities is never included. The list is ordered by
 * the smallest step index at which each automation was added. Pure.
 */

import type { Monitor, TraceStep, Violation } from "../types";
import type { ViolationSource } from "./keys";
import type { ViolationKey } from "./types";

type AnchorKind = "flip" | "invariant" | "response" | "runaway";

function anchorKind(v: Violation, source: ViolationSource): AnchorKind {
  if (source === "loop") return "flip";
  if (source === "runaway") return "runaway";
  const m: Violation["monitor"] = v.monitor;
  if (m === "oscillation") return "flip";
  if (m === "runaway_loop") return "runaway";
  switch ((m as Monitor).kind) {
    case "Stability":
      return "flip";
    case "Invariant":
      return "invariant";
    case "Response":
      return "response";
  }
}

function lastIndexAtOrBefore(trace: readonly TraceStep[], from: number, match: (s: TraceStep) => boolean): number | undefined {
  for (let j = Math.min(from, trace.length - 1); j >= 0; j -= 1) {
    if (match(trace[j]!)) return j;
  }
  return undefined;
}

export function involvedAutomations(
  trace: readonly TraceStep[],
  v: Violation,
  key: ViolationKey,
  source: ViolationSource,
): string[] {
  const kind = anchorKind(v, source);
  const firstSeen = new Map<string, number>();
  const note = (id: string, at: number): void => {
    const prev = firstSeen.get(id);
    if (prev === undefined || at < prev) firstSeen.set(id, at);
  };

  let anchor: number | undefined;
  const last = Math.min(v.stepIndex, trace.length - 1);
  if (kind === "invariant") {
    const m = v.monitor as Extract<Monitor, { kind: "Invariant" }>;
    anchor = lastIndexAtOrBefore(
      trace,
      last,
      (s) => s.effect !== undefined && s.effect.entityId === m.forbidden.entityId && s.effect.new === m.forbidden.state,
    );
  } else if (kind === "response") {
    const m = v.monitor as Extract<Monitor, { kind: "Response" }>;
    anchor = lastIndexAtOrBefore(trace, last, (s) => s.effect !== undefined && s.effect.entityId === m.required.entityId);
  } else if (last >= 0) {
    anchor = last;
  }

  // Causal chain, never revisiting a step.
  const visited = new Set<number>();
  let j = anchor;
  while (j !== undefined && j >= 0 && j < trace.length && !visited.has(j)) {
    visited.add(j);
    const cause = trace[j]!.cause;
    if (cause === undefined) break;
    note(cause.automationId, j);
    j = cause.causedByStep;
  }

  // Writers of the flipping entity, for flip findings.
  if (kind === "flip") {
    for (let i = 0; i <= last; i += 1) {
      const s = trace[i]!;
      if (s.effect !== undefined && s.effect.entityId === key.entity && s.cause !== undefined) note(s.cause.automationId, i);
    }
  }

  return [...firstSeen.entries()].sort((a, b) => a[1] - b[1]).map(([id]) => id);
}

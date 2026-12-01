/**
 * Why the rule is violated (Requirement 9; design "Violation").
 *
 * Source detection: "runaway_loop" is a runaway; "oscillation" is the loop check when
 * `isLoopCheckViolation` says so, else the windowed oscillation monitor; otherwise the
 * monitor kind. Counts come from the flip counter at the violation step, so the text
 * and the twin's counter agree.
 */

import { isLoopCheckViolation } from "../explore/loopCheck";
import { isStimulusStep } from "../spec/timeline";
import type { TraceStep, Violation } from "../types";
import { genericWhy, invariantWhy, loopCheckWhy, noteInvariantAnchor, oscillationWhy, runawayWhy, specConditionText, stabilityWhy } from "./text";
import type { FlipAnnotation, ViolationExplanation } from "./types";

export type ViolationSource = ViolationExplanation["source"];

export function violationSource(v: Violation): ViolationSource {
  const m = v.monitor;
  if (m === "runaway_loop") return "runaway";
  if (m === "oscillation") return isLoopCheckViolation(v) ? "loop_check" : "oscillation";
  switch (m.kind) {
    case "Stability":
      return "stability";
    case "Invariant":
      return "invariant";
    case "Response":
      return "response";
  }
}

export interface ViolationInputs {
  trace: readonly TraceStep[];
  violation: Violation;
  /** The flip count at the violation step, for flip sources. */
  flipsAtViolation: FlipAnnotation | undefined;
  /** assumptions.cascadeBound, for the runaway text. */
  cascadeBound: number;
}

export interface ViolationResult {
  explanation: ViolationExplanation;
  notes: string[];
}

/** Last step at or before `from` that wrote `state` to `entityId`. */
export function lastWriteOf(trace: readonly TraceStep[], from: number, entityId: string, state: string): number | undefined {
  for (let j = Math.min(from, trace.length - 1); j >= 0; j -= 1) {
    const e = trace[j]!.effect;
    if (e !== undefined && e.entityId === entityId && e.new === state) return j;
  }
  return undefined;
}

/**
 * Automations whose run was started or restarted at `time`, in order of first start
 * (the simulator's startedThisInstant, rebuilt from the trace; D-10).
 */
export function startedAt(trace: readonly TraceStep[], time: number): string[] {
  const ids: string[] = [];
  for (const s of trace) {
    if (s.time !== time || s.channel !== "automation" || s.cause === undefined) continue;
    if (s.cause.runOutcome !== "started" && s.cause.runOutcome !== "restarted") continue;
    if (!ids.includes(s.cause.automationId)) ids.push(s.cause.automationId);
  }
  return ids;
}

/** Last Stimulus_Step at or before `from`. */
export function lastStimulus(trace: readonly TraceStep[], from: number): number | undefined {
  for (let j = Math.min(from, trace.length - 1); j >= 0; j -= 1) if (isStimulusStep(trace[j]!)) return j;
  return undefined;
}

export function explainViolation({ trace, violation: v, flipsAtViolation, cascadeBound }: ViolationInputs): ViolationResult {
  const source = violationSource(v);
  const base = { source, sentence: v.sentence, stepIndex: v.stepIndex, time: v.time };
  const m = v.monitor;
  if (m !== "oscillation" && m !== "runaway_loop" && m.kind === "Stability" && flipsAtViolation !== undefined) {
    return {
      explanation: { ...base, entityId: m.entityId, anchorStep: v.stepIndex, why: stabilityWhy(flipsAtViolation) },
      notes: [],
    };
  }
  if (m !== "oscillation" && m !== "runaway_loop" && m.kind === "Invariant") {
    const anchor = lastWriteOf(trace, v.stepIndex, m.forbidden.entityId, m.forbidden.state);
    const why = invariantWhy(
      specConditionText(m.guard),
      m.forbidden.entityId,
      m.forbidden.state,
      anchor === undefined ? null : { step: anchor, time: trace[anchor]!.time },
      m.toleranceMs,
      v.time,
    );
    return {
      explanation: { ...base, entityId: m.forbidden.entityId, anchorStep: anchor ?? null, why },
      notes: anchor === undefined ? [noteInvariantAnchor()] : [],
    };
  }
  if (source === "runaway") {
    return {
      explanation: { ...base, entityId: null, anchorStep: v.stepIndex, why: runawayWhy(cascadeBound, v.time, startedAt(trace, v.time)) },
      notes: [],
    };
  }
  if ((source === "oscillation" || source === "loop_check") && flipsAtViolation !== undefined) {
    const stimulus = lastStimulus(trace, v.stepIndex);
    const why = source === "oscillation" ? oscillationWhy(flipsAtViolation, stimulus) : loopCheckWhy(flipsAtViolation, stimulus);
    return { explanation: { ...base, entityId: flipsAtViolation.entityId, anchorStep: stimulus ?? null, why }, notes: [] };
  }
  const entityId = m === "oscillation" ? trace[v.stepIndex]?.effect?.entityId ?? null : null;
  return { explanation: { ...base, entityId, anchorStep: null, why: genericWhy(v.time) }, notes: [] };
}

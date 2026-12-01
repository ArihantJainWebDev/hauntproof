/**
 * Flip counts per step (Requirement 8; design "Flip counters").
 *
 * Each source counts the way its monitor counts, so the twin's counter matches the
 * finding. A flip is an Automation_Flip of the counted entity (`isAutomationFlip` and
 * `flipOf` from src/spec/timeline.ts); a Stimulus_Step is an env step whose command is
 * not Advance (`isStimulusStep`).
 * - Stability: flips with time in (t_i - windowMs, t_i].
 * - Oscillation: flips since the last Stimulus_Step with time in (t_i - 60 s, t_i]
 *   (createOscillationEvaluator).
 * - Loop check: flips since the last Stimulus_Step, no time window, and the number of
 *   distinct runs among them, keyed as createLoopCheck keys them (amended A-12).
 */

import { LOOP_CHECK_MIN_FLIPS } from "../explore/loopCheck";
import { OSCILLATION_MAX_FLIPS, OSCILLATION_WINDOW_MS } from "../spec";
import { flipOf, isAutomationFlip, isStimulusStep } from "../spec/timeline";
import type { Monitor, TraceStep, Violation } from "../types";
import { violationSource } from "./violation";
import type { FlipAnnotation } from "./types";

export interface FlipCounter {
  /** Feed steps in trace order; returns the count after this step. */
  onStep(step: TraceStep): FlipAnnotation;
}

/** Flip times in a sliding window; `reset` clears them (used at a Stimulus_Step). */
function windowCounter(windowMs: number) {
  let times: number[] = [];
  let head = 0;
  return {
    reset() {
      times = [];
      head = 0;
    },
    count(step: TraceStep, isFlip: boolean): number {
      if (isFlip) times.push(step.time);
      const lower = step.time - windowMs;
      while (head < times.length && times[head]! <= lower) head += 1;
      return times.length - head;
    },
  };
}

function stabilityCounter(m: Extract<Monitor, { kind: "Stability" }>): FlipCounter {
  const w = windowCounter(m.windowMs);
  return {
    onStep(step) {
      const count = w.count(step, isAutomationFlip(step) && flipOf(step, m.entityId));
      return { source: "stability", entityId: m.entityId, count, limit: m.maxFlips, windowMs: m.windowMs };
    },
  };
}

function oscillationCounter(entityId: string): FlipCounter {
  const w = windowCounter(OSCILLATION_WINDOW_MS);
  return {
    onStep(step) {
      if (isStimulusStep(step)) w.reset();
      const count = w.count(step, isAutomationFlip(step) && flipOf(step, entityId));
      return { source: "oscillation", entityId, count, limit: OSCILLATION_MAX_FLIPS, windowMs: OSCILLATION_WINDOW_MS };
    },
  };
}

function loopCounter(entityId: string): FlipCounter {
  let count = 0;
  let runs = new Set<number>();
  return {
    onStep(step) {
      if (isStimulusStep(step)) {
        count = 0;
        runs = new Set();
      } else if (isAutomationFlip(step) && flipOf(step, entityId)) {
        count += 1;
        runs.add(step.cause!.causedByStep ?? -1 - step.index);
      }
      return { source: "loop_check", entityId, count, limit: LOOP_CHECK_MIN_FLIPS - 1, windowMs: null, runs: runs.size };
    },
  };
}

/** The counter for the violation's source, or undefined for sources that count no flips. */
export function createFlipCounter(v: Violation, trace: readonly TraceStep[]): FlipCounter | undefined {
  const m = v.monitor;
  const source = violationSource(v);
  if (source === "stability" && m !== "oscillation" && m !== "runaway_loop" && m.kind === "Stability") return stabilityCounter(m);
  if (source !== "oscillation" && source !== "loop_check") return undefined;
  const entityId = trace[v.stepIndex]?.effect?.entityId;
  if (entityId === undefined) return undefined;
  return source === "oscillation" ? oscillationCounter(entityId) : loopCounter(entityId);
}

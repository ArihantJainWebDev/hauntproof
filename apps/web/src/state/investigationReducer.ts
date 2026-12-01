import type { Assumptions, Budget, ExploredBound, InvestigationResult } from "@hauntproof/engine";
import type { AnnotationMap, InvestigationEvent } from "../services/types";

export type RunState =
  | { status: "idle" }
  | { status: "running"; runId: number; sequences: number; elapsedMs: number }
  | { status: "done"; runId: number; result: InvestigationResult; annotations: AnnotationMap }
  | { status: "timeout"; runId: number; bound: ExploredBound; assumptions: Assumptions }
  | { status: "failed"; runId: number; message: string };

export type RunAction =
  | { type: "start"; runId: number }
  | { type: "event"; runId: number; event: InvestigationEvent }
  | { type: "cancel" }
  | { type: "reset" };

export const IDLE: RunState = { status: "idle" };

/**
 * Pure run-state machine. Events are accepted only while the matching run is
 * running, so anything that arrives after a cancel or a newer start is dropped.
 */
export function investigationReducer(state: RunState, action: RunAction): RunState {
  switch (action.type) {
    case "start":
      return { status: "running", runId: action.runId, sequences: 0, elapsedMs: 0 };
    case "cancel":
    case "reset":
      return IDLE;
    case "event": {
      if (state.status !== "running" || state.runId !== action.runId) return state;
      const { event, runId } = action;
      switch (event.kind) {
        case "progress":
          return { status: "running", runId, sequences: event.sequences, elapsedMs: event.elapsedMs };
        case "done":
          return { status: "done", runId, result: event.result, annotations: event.annotations ?? {} };
        case "timeout":
          return { status: "timeout", runId, bound: event.bound, assumptions: event.assumptions };
        case "failed":
          return { status: "failed", runId, message: event.message };
      }
    }
  }
}

export const DEFAULT_BUDGET: Budget = { numRuns: 300, maxCommands: 20, timeoutMs: 8000, seed: 42 };

/**
 * "Raise budget" after a timeout: doubles the sequence count and the time limit.
 * Doubling only numRuns would hit the same time limit again.
 */
export function raiseBudget(budget: Budget): Budget {
  return { ...budget, numRuns: budget.numRuns * 2, timeoutMs: budget.timeoutMs * 2 };
}

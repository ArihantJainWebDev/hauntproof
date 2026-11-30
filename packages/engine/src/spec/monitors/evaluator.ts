import type { TraceStep, Violation } from "../../types";

/**
 * Internal evaluator contract (design.md "Internal evaluator contract").
 * Not exported from `types.ts`; the runner holds one per spec Monitor plus
 * the optional Oscillation evaluator.
 */
export interface Evaluator {
  /** Called once per TraceStep, after the State_Timeline has been updated by this step. */
  onStep(step: TraceStep, states: Readonly<Record<string, string>>): void;
  /** Called with the new Observation_Time after each feed (and once per batch). */
  onObservation(now: number): void;
  /** The single Violation this evaluator has decided on, if any (Req 13.3/14.8/15.7/16.6). */
  violation(): Violation | undefined;
}

/**
 * Tracks, incrementally, the index of the last TraceStep with `time <= t`
 * (or −1 when there is none). Used to fill `stepIndex` of Deadline
 * violations (Req 14.4, 15.5).
 *
 * Steps must be recorded in index order with non-decreasing time. Only the
 * last step index per distinct time is kept, so storage grows with the number
 * of distinct times and each query is a binary search. A query `t` may be
 * earlier than the latest recorded step.
 */
export interface StepIndexTracker {
  /** Record a step (call once per TraceStep, in order). */
  record(step: TraceStep): void;
  /** Index of the last recorded TraceStep with `time <= t`, or −1. */
  lastAtOrBefore(t: number): number;
}

export function createStepIndexTracker(): StepIndexTracker {
  const times: number[] = [];
  const indices: number[] = [];

  return {
    record(step: TraceStep): void {
      const n = times.length;
      if (n > 0 && times[n - 1] === step.time) {
        indices[n - 1] = step.index;
        return;
      }
      times.push(step.time);
      indices.push(step.index);
    },
    lastAtOrBefore(t: number): number {
      // Largest position p with times[p] <= t.
      let lo = 0;
      let hi = times.length - 1;
      let found = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if ((times[mid] as number) <= t) {
          found = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      return found === -1 ? -1 : (indices[found] as number);
    },
  };
}

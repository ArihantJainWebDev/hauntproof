import type { Monitor, TraceStep, Violation } from "../../types";
import { evalCondition, stateMatches } from "../evalCondition";
import { createStepIndexTracker, type Evaluator } from "./evaluator";

/** The `Response` member of `Monitor`. */
export type ResponseMonitor = Extract<Monitor, { kind: "Response" }>;

/**
 * Incremental `Response` evaluator (Req 15).
 *
 * The `trigger` truth starts from the Initial_States, so an initial truth opens
 * no window (Req 15.2). Each false→true change after a step at time `t` opens a
 * window with Deadline `t + withinMs` (Req 15.1); a later true→false change
 * leaves it open (Req 15.4). When `required` holds after the opening step, or
 * after any later step with time at or before the Deadline, the window closes
 * as satisfied (Req 15.3). An unsatisfied window whose Deadline is less than a
 * later step's time or the Observation_Time is reported with `time` = Deadline
 * and `stepIndex` = the last step at or before the Deadline (Req 15.5); a
 * Deadline equal to or after the Observation_Time reports nothing (Req 15.6).
 *
 * Several windows may be open at once. Steps arrive with non-decreasing time
 * and `withinMs` is fixed, so open windows have non-decreasing Deadlines, and a
 * step where `required` holds satisfies every window still open (all of them
 * have Deadline >= that step's time, since earlier Deadlines were already
 * checked). The open set is therefore fully described by its earliest
 * Deadline: it is the first to expire, and it is satisfied exactly when every
 * later window is. The first expiry is the earliest-Deadline Violation, and
 * the evaluator keeps it and stops (Req 15.7, 18.1).
 */
export function createResponseEvaluator(
  m: ResponseMonitor,
  initialStates: Readonly<Record<string, string>>,
): Evaluator {
  const tracker = createStepIndexTracker();
  let triggerTrue = evalCondition(m.trigger, initialStates);
  /** Earliest Deadline among open, unsatisfied windows. */
  let openDeadline: number | undefined;
  let found: Violation | undefined;

  function expireBefore(now: number): void {
    if (found !== undefined || openDeadline === undefined) return;
    if (openDeadline < now) {
      found = {
        sentence: m.sentence,
        monitor: m,
        stepIndex: tracker.lastAtOrBefore(openDeadline),
        time: openDeadline,
      };
      openDeadline = undefined;
    }
  }

  return {
    onStep(step: TraceStep, states: Readonly<Record<string, string>>): void {
      tracker.record(step);
      if (found !== undefined) return;

      // A step later than the Deadline proves the window unmet (Req 15.5).
      expireBefore(step.time);
      if (found !== undefined) return;

      const nowTrue = evalCondition(m.trigger, states);
      if (nowTrue && !triggerTrue && openDeadline === undefined) {
        openDeadline = step.time + m.withinMs;
      }
      triggerTrue = nowTrue;

      // Satisfies every open window, including one opened at this step (Req 15.3).
      if (openDeadline !== undefined && stateMatches(m.required, states)) {
        openDeadline = undefined;
      }
    },
    onObservation(now: number): void {
      expireBefore(now);
    },
    violation(): Violation | undefined {
      return found;
    },
  };
}

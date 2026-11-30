import type { Monitor, TraceStep, Violation } from "../../types";
import { evalCondition, stateMatches } from "../evalCondition";
import { createStepIndexTracker, type Evaluator } from "./evaluator";

/** The `Invariant` member of `Monitor`. */
export type InvariantMonitor = Extract<Monitor, { kind: "Invariant" }>;

/** Bad means the guard holds and the forbidden entity is in the forbidden state (Req 14.1). */
function isBad(m: InvariantMonitor, states: Readonly<Record<string, string>>): boolean {
  return evalCondition(m.guard, states) && stateMatches(m.forbidden, states);
}

/**
 * Incremental `Invariant` evaluator (Req 14).
 *
 * Tracks the start time `s` of the open bad interval, if any. The Initial_States
 * open it at 0 (Req 14.2); a step that makes the Invariant bad opens it at the
 * step's time and a step that makes it good closes it at the step's time
 * (Req 14.3). Every step is checked, so a bad state that exists only between
 * two same-instant steps still opens an interval (Req 12.3).
 *
 * The Deadline is `s + toleranceMs`. It is exceeded only by a time strictly
 * greater than it: a later step time (checked before that step's own effect
 * can close the interval, since the bad state lasted until then) or an
 * Observation_Time (Req 14.4, 14.7). The Violation is then
 * `{ sentence, monitor, time: deadline, stepIndex }` with `stepIndex` the last
 * step at or before the Deadline, or −1 (Req 14.4, 18.1). Closing at or before
 * the Deadline, or an Observation_Time at or before it, reports nothing
 * (Req 14.5, 14.6). Intervals arrive in time order, so the first Violation
 * found has the earliest Deadline and is kept (Req 14.8).
 */
export function createInvariantEvaluator(
  m: InvariantMonitor,
  initialStates: Readonly<Record<string, string>>,
): Evaluator {
  const tracker = createStepIndexTracker();
  let start: number | undefined = isBad(m, initialStates) ? 0 : undefined;
  let found: Violation | undefined;

  function checkDeadline(t: number): void {
    if (found !== undefined || start === undefined) return;
    const deadline = start + m.toleranceMs;
    if (t > deadline) {
      found = {
        sentence: m.sentence,
        monitor: m,
        stepIndex: tracker.lastAtOrBefore(deadline),
        time: deadline,
      };
    }
  }

  return {
    onStep(step: TraceStep, states: Readonly<Record<string, string>>): void {
      tracker.record(step);
      if (found !== undefined) return;
      // The interval was bad up to this step's time, whatever this step does.
      checkDeadline(step.time);
      if (found !== undefined) return;
      const bad = isBad(m, states);
      if (bad && start === undefined) {
        start = step.time;
      } else if (!bad && start !== undefined) {
        start = undefined;
      }
    },
    onObservation(now: number): void {
      checkDeadline(now);
    },
    violation(): Violation | undefined {
      return found;
    },
  };
}

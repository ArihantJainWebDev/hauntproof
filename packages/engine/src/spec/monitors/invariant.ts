import type { Monitor, TraceStep, Violation } from "../../types";
import { evalCondition, stateMatches } from "../evalCondition";
import { createStepIndexTracker, type Evaluator } from "./evaluator";

/** The `Invariant` member of `Monitor`. */
export type InvariantMonitor = Extract<Monitor, { kind: "Invariant" }>;

/** The open Bad_Interval: its start time and whether it is a Counted_Bad_Interval. */
interface OpenInterval {
  readonly s: number;
  readonly counted: boolean;
}

/**
 * Incremental `Invariant` evaluator (Req 14).
 *
 * "Bad" means the guard holds and the forbidden entity is in the forbidden
 * state (Req 14.1). Only Counted_Bad_Intervals report (Req 14.9): the
 * interval's Entry_Step must exist and have a `cause`.
 *
 * Accumulator:
 * - `inForbidden`: the forbidden entity is in `forbidden.state` at the last
 *   Trace_Position, initialised from the Initial_States (absent is not in it).
 * - `entryHasCause`: the most recent Forbidden_Entry_Step had a `cause`,
 *   initialised to `false` because Initial_States count as no cause
 *   (Req 14.2, 14.10). It changes only when the State_Timeline value changes
 *   into `forbidden.state`; a re-write of `forbidden.state` is not an entry.
 * - `open`: the current Bad_Interval `{ s, counted }`. Bad Initial_States open
 *   `{ s: 0, counted: false }` (Req 14.2); a step that makes the Invariant bad
 *   opens `{ s: step.time, counted: entryHasCause }` and a step that makes it
 *   good closes it (Req 14.3, 14.11). No Forbidden_Entry_Step occurs inside a
 *   Bad_Interval, so `counted` read at opening holds for the whole interval.
 *
 * For a counted interval the Deadline is `s + toleranceMs`. It is exceeded only
 * by a time strictly greater than it: a later step time (checked before that
 * step's own effect can close the interval) or an Observation_Time
 * (Req 14.4, 14.7). The Violation is `{ sentence, monitor, time: deadline,
 * stepIndex }` with `stepIndex` the last step at or before the Deadline, or −1
 * (Req 14.4, 18.1). Closing at or before the Deadline, or an Observation_Time
 * at or before it, reports nothing (Req 14.5, 14.6). An uncounted interval
 * never reports (Req 14.10, 14.12). Intervals arrive in time order, so the
 * first Violation found has the earliest Deadline and is kept (Req 14.8).
 */
export function createInvariantEvaluator(
  m: InvariantMonitor,
  initialStates: Readonly<Record<string, string>>,
): Evaluator {
  const tracker = createStepIndexTracker();
  let inForbidden = stateMatches(m.forbidden, initialStates);
  let entryHasCause = false;
  let open: OpenInterval | undefined =
    inForbidden && evalCondition(m.guard, initialStates) ? { s: 0, counted: false } : undefined;
  let found: Violation | undefined;

  function checkDeadline(t: number): void {
    if (found !== undefined || open === undefined || !open.counted) return;
    const deadline = open.s + m.toleranceMs;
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
      const nowIn = stateMatches(m.forbidden, states);
      if (!inForbidden && nowIn) {
        // Forbidden_Entry_Step: the State_Timeline value changed into forbidden.state.
        entryHasCause = step.cause !== undefined;
      }
      inForbidden = nowIn;
      const bad = nowIn && evalCondition(m.guard, states);
      if (bad && open === undefined) {
        open = { s: step.time, counted: entryHasCause };
      } else if (!bad && open !== undefined) {
        open = undefined;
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

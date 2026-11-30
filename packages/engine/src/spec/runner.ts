import type { Monitor, TraceStep, Violation } from "../types";
import type { Evaluator } from "./monitors/evaluator";
import { createInvariantEvaluator } from "./monitors/invariant";
import { createOscillationEvaluator, type OscillationEvaluator } from "./monitors/oscillation";
import { createResponseEvaluator } from "./monitors/response";
import { createStabilityEvaluator } from "./monitors/stability";

/**
 * Monitor runner (Req 12.1–12.3, 16.4, 16.7, 17, 18.1; design.md "runner.ts").
 * Batch and online share one code path: `runMonitors` builds a runner, feeds
 * the whole Trace once and reads `current()` (Req 17.3).
 */

export interface MonitorOptions {
  /** Oscillation monitor on by default (Req 16.4). The skip of entities that have a
   *  Stability monitor (Req 16.7) is always applied and has no option. */
  oscillation?: boolean;
}

export interface MonitorResult {
  /** Sorted (Req 17.5); at most one per Monitor, one per entity for oscillation. */
  violations: Violation[];
  /** Head of `violations`, or `undefined` (Req 17.6). */
  first: Violation | undefined;
}

/** Rejected input is returned, never thrown (Req 17.7). */
export type FeedResult =
  | { kind: "ok"; result: MonitorResult }
  | { kind: "error"; message: string; result: MonitorResult };

export interface MonitorRunner {
  /** Feed the next contiguous TraceStep[] and the new Observation_Time. */
  feed(steps: TraceStep[], observationTime: number): FeedResult;
  /** Current violations, sorted (Req 17.5). Pure read, no state change. */
  current(): MonitorResult;
}

function evaluatorFor(m: Monitor, initialStates: Readonly<Record<string, string>>): Evaluator {
  switch (m.kind) {
    case "Stability":
      return createStabilityEvaluator(m);
    case "Invariant":
      return createInvariantEvaluator(m, initialStates);
    case "Response":
      return createResponseEvaluator(m, initialStates);
  }
}

/** Violation tagged with its monitor-order rank for sorting (Req 17.5). */
interface Ranked {
  v: Violation;
  rank: number;
}

/** Validates a feed before any mutation (Req 17.7). Returns a message or `undefined`. */
function validateFeed(
  steps: readonly TraceStep[],
  now: number,
  lastIndex: number,
  lastStepTime: number | undefined,
  observationTime: number | undefined,
): string | undefined {
  let prevIndex = lastIndex;
  let prevTime = lastStepTime;
  for (const step of steps) {
    if (step.index !== prevIndex + 1) {
      return `TraceStep index ${step.index} is out of order: expected ${prevIndex + 1}`;
    }
    if (prevTime !== undefined && step.time < prevTime) {
      return `TraceStep ${step.index} has time ${step.time}, earlier than the previous step's time ${prevTime}`;
    }
    if (observationTime !== undefined && step.time < observationTime) {
      return `TraceStep ${step.index} has time ${step.time}, earlier than the current Observation_Time ${observationTime}`;
    }
    prevIndex = step.index;
    prevTime = step.time;
  }
  if (observationTime !== undefined && now < observationTime) {
    return `Observation_Time ${now} is earlier than the previous Observation_Time ${observationTime}`;
  }
  if (prevTime !== undefined && now < prevTime) {
    return `Observation_Time ${now} is earlier than the last TraceStep's time ${prevTime}`;
  }
  return undefined;
}

export function createMonitorRunner(
  monitors: Monitor[],
  initialStates: Record<string, string>,
  options?: MonitorOptions,
): MonitorRunner {
  // Fixed at construction: the caller may mutate its arrays/objects afterwards.
  const monitorList: readonly Monitor[] = [...monitors];
  const initial: Readonly<Record<string, string>> = { ...initialStates };
  /** Working State_Timeline; never the caller's object (Req 12.2). */
  const states: Record<string, string> = { ...initial };

  const evaluators: Evaluator[] = monitorList.map((m) => evaluatorFor(m, initial));
  const stabilityEntities: ReadonlySet<string> = new Set(
    monitorList.flatMap((m) => (m.kind === "Stability" ? [m.entityId] : [])),
  );
  const oscillation: OscillationEvaluator | undefined =
    options?.oscillation === false ? undefined : createOscillationEvaluator(stabilityEntities);

  let lastIndex = -1;
  let lastStepTime: number | undefined;
  let observationTime: number | undefined;

  function current(): MonitorResult {
    const ranked: Ranked[] = [];
    evaluators.forEach((e, i) => {
      const v = e.violation();
      if (v !== undefined) ranked.push({ v, rank: i });
    });
    if (oscillation !== undefined) {
      // violations() is sorted by entity ID, which is the oscillation monitor order.
      oscillation.violations().forEach((v, j) => {
        ranked.push({ v, rank: evaluators.length + j });
      });
    }
    ranked.sort((a, b) => a.v.time - b.v.time || a.v.stepIndex - b.v.stepIndex || a.rank - b.rank);
    const violations = ranked.map((r) => r.v);
    return { violations, first: violations[0] };
  }

  function feed(steps: TraceStep[], now: number): FeedResult {
    const message = validateFeed(steps, now, lastIndex, lastStepTime, observationTime);
    if (message !== undefined) {
      return { kind: "error", message, result: current() };
    }

    for (const step of steps) {
      const effect = step.effect;
      if (effect !== undefined) {
        states[effect.entityId] = effect.new;
      }
      for (const e of evaluators) e.onStep(step, states);
      oscillation?.onStep(step, states);
      lastIndex = step.index;
      lastStepTime = step.time;
    }

    observationTime = now;
    for (const e of evaluators) e.onObservation(now);
    oscillation?.onObservation(now);

    return { kind: "ok", result: current() };
  }

  return { feed, current };
}

/**
 * Batch evaluation (Req 17.3, 17.4): feeds the whole Trace once with the given
 * Observation_Time, or the last step's time, or 0 for an empty Trace. Ordering
 * errors leave the runner empty-handed; the result read is whatever was
 * found, which for a rejected first feed is no Violations.
 */
export function runMonitors(
  monitors: Monitor[],
  trace: TraceStep[],
  initialStates: Record<string, string>,
  options?: MonitorOptions,
  observationTime?: number,
): MonitorResult {
  const runner = createMonitorRunner(monitors, initialStates, options);
  const last = trace[trace.length - 1];
  const now = observationTime ?? (last !== undefined ? last.time : 0);
  return runner.feed(trace, now).result;
}

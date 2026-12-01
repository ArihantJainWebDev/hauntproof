/**
 * Trace checks before annotation (Requirement 1.3). Messages use 1-based step
 * numbers, as the UI numbers its rows (D-8). Pure.
 */

import type { TraceStep, Violation } from "../types";

/** The first problem with the trace, or undefined when it can be annotated. */
export function checkTrace(trace: readonly TraceStep[], violation: Violation): string | undefined {
  if (trace.length === 0) return "The counterexample has no steps.";
  for (let i = 0; i < trace.length; i += 1) {
    const step = trace[i]!;
    if (step.index !== i) return `Step ${i + 1} has index ${step.index}; steps must be numbered in order.`;
    if (!Number.isFinite(step.time)) return `Step ${i + 1} has a time that is not a finite number.`;
    if (i > 0 && step.time < trace[i - 1]!.time) return `Time goes backwards at step ${i + 1}.`;
  }
  const v = violation.stepIndex;
  if (!Number.isInteger(v) || v < 0 || v >= trace.length) {
    return `The violation points at step ${v + 1}, outside the ${trace.length}-step trace.`;
  }
  return undefined;
}

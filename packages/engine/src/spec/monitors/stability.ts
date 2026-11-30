import type { Monitor, TraceStep, Violation } from "../../types";
import { flipOf, isAutomationFlip } from "../timeline";
import type { Evaluator } from "./evaluator";

/** The `Stability` member of `Monitor`. */
export type StabilityMonitor = Extract<Monitor, { kind: "Stability" }>;

/**
 * Incremental `Stability` evaluator (Req 13).
 *
 * Counts only Automation_Flips of `entityId` (Req 13.1, 13.4). On each one at
 * step `k`, time `t`, the count is the number of such flips with time in the
 * half-open window `(t − windowMs, t]`, this one included. The first time the
 * count exceeds `maxFlips` the violation `{ sentence, monitor, stepIndex: k,
 * time: t }` is kept; later ones are ignored (Req 13.2, 13.3, 18.1).
 *
 * Steps arrive in index order with non-decreasing time (the runner validates
 * this, Req 17.7), so flip times older than the window can be dropped from
 * the front and never count again.
 */
export function createStabilityEvaluator(m: StabilityMonitor): Evaluator {
  const times: number[] = [];
  let head = 0;
  let found: Violation | undefined;

  return {
    onStep(step: TraceStep): void {
      if (found !== undefined) return;
      if (!isAutomationFlip(step) || !flipOf(step, m.entityId)) return;

      const t = step.time;
      times.push(t);
      const lower = t - m.windowMs;
      while (head < times.length && (times[head] as number) <= lower) {
        head += 1;
      }
      // Compact occasionally so dropped entries do not accumulate.
      if (head > 1024 && head * 2 > times.length) {
        times.splice(0, head);
        head = 0;
      }

      const count = times.length - head;
      if (count > m.maxFlips) {
        found = { sentence: m.sentence, monitor: m, stepIndex: step.index, time: t };
      }
    },
    onObservation(): void {
      // Stability is decided only at flip steps; time passing alone never fires it.
    },
    violation(): Violation | undefined {
      return found;
    },
  };
}

import type { TraceStep, Violation } from "../../types";
import { isAutomationFlip, isStimulusStep } from "../timeline";
import type { Evaluator } from "./evaluator";

/** Built-in oscillation flip limit (Req 16.3). */
export const OSCILLATION_MAX_FLIPS = 4;
/** Built-in oscillation window in milliseconds (Req 16.3). */
export const OSCILLATION_WINDOW_MS = 60_000;

/**
 * Oscillation evaluator (Req 16, design.md "Oscillation").
 *
 * Interface extension: this evaluator can report one Violation per entity
 * (Req 16.6), so on top of the single-Violation `Evaluator` contract it
 * exposes `violations()`, every decided Violation sorted by entity ID (the
 * runner's monitor order for oscillation, Req 17.5). `violation()` returns
 * the earliest of them (smallest `stepIndex`), or `undefined`.
 */
export interface OscillationEvaluator extends Evaluator {
  /** One Violation per reported entity, sorted by entity ID. */
  violations(): Violation[];
}

/** Fixed sentence naming the entity and both constants (Req 16.5). */
function oscillationSentence(entityId: string): string {
  return (
    `Built-in oscillation monitor: ${entityId} flipped more than ` +
    `${OSCILLATION_MAX_FLIPS} times in ${OSCILLATION_WINDOW_MS / 1000} seconds ` +
    `with no outside event`
  );
}

/**
 * Creates the Oscillation evaluator. Entities in `skip` (the `entityId` of
 * every `Stability` Monitor) get no accumulator and never report (Req 16.7).
 *
 * For every other entity it keeps the times of its Automation_Flips since the
 * last Stimulus_Step (a Stimulus_Step resets every entity's run, so no
 * Stimulus_Step lies between the first and last flip of a run). On each
 * Automation_Flip at time `t`, flips at or before `t − OSCILLATION_WINDOW_MS`
 * are dropped; when more than `OSCILLATION_MAX_FLIPS` remain in
 * `(t − OSCILLATION_WINDOW_MS, t]`, the entity reports at this step and its
 * accumulator is released (one per entity, smallest step index, Req 16.2,
 * 16.6).
 */
export function createOscillationEvaluator(skip: ReadonlySet<string>): OscillationEvaluator {
  /** Flip times since the last Stimulus_Step, per entity still being watched. */
  const runs = new Map<string, number[]>();
  /** Decided Violations, keyed by entity ID. */
  const reported = new Map<string, Violation>();

  return {
    onStep(step: TraceStep): void {
      if (isStimulusStep(step)) {
        runs.clear();
      }
      if (!isAutomationFlip(step)) {
        return;
      }
      const entityId = (step.effect as NonNullable<TraceStep["effect"]>).entityId;
      if (skip.has(entityId) || reported.has(entityId)) {
        return;
      }
      const t = step.time;
      const lowerExclusive = t - OSCILLATION_WINDOW_MS;
      const previous = runs.get(entityId) ?? [];
      const times = previous.filter((time) => time > lowerExclusive);
      times.push(t);
      if (times.length > OSCILLATION_MAX_FLIPS) {
        runs.delete(entityId);
        reported.set(entityId, {
          monitor: "oscillation",
          sentence: oscillationSentence(entityId),
          stepIndex: step.index,
          time: t,
        });
        return;
      }
      runs.set(entityId, times);
    },

    onObservation(): void {
      // Oscillation reports only at Automation_Flips; Observation_Time adds nothing.
    },

    violation(): Violation | undefined {
      let earliest: Violation | undefined;
      for (const v of reported.values()) {
        if (earliest === undefined || v.stepIndex < earliest.stepIndex) {
          earliest = v;
        }
      }
      return earliest;
    },

    violations(): Violation[] {
      return [...reported.keys()]
        .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
        .map((id) => reported.get(id) as Violation);
    },
  };
}

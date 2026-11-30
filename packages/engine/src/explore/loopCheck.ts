/**
 * Window-independent loop check (Requirement 10; X-07, X-08).
 *
 * An entity is in a self-sustaining loop when it keeps flipping from automation writes
 * with no outside command in between, at any speed. Concretely: at least
 * LOOP_CHECK_MIN_FLIPS Automation_Flips since the last Stimulus_Step (an `env` step
 * whose command is not Advance), from at least two distinct automation runs. There is
 * no time window, so a loop that a `for:` fix only slows down is still reported
 * (MWP-10c). The two-run condition keeps one run that blinks a light (on, delay, off,
 * delay, ...) from counting: that sequence is finite and was started by one event.
 *
 * The check reads no house spec, so it also runs for entities that have a FLIP rule and
 * for entities the windowed oscillation monitor skips. It is standalone so that
 * re-verification (M7) can feed it a trace without the explorer.
 *
 * Encoding (X-08): `Violation.monitor` is a frozen union, so a loop-check violation uses
 * `monitor: "oscillation"` (ghost class poltergeist) with a sentence starting with
 * LOOP_CHECK_SENTENCE_PREFIX. `isLoopCheckViolation` tells it apart.
 */

import { OSCILLATION_MAX_FLIPS } from "../spec";
import { isAutomationFlip, isStimulusStep } from "../spec/timeline";
import type { TraceStep, Violation } from "../types";

export const LOOP_CHECK_MIN_FLIPS = OSCILLATION_MAX_FLIPS + 1;
export const LOOP_CHECK_SENTENCE_PREFIX = "Built-in loop check:";

export interface LoopCheck {
  /** Feed steps in trace order (index order, non-decreasing time). */
  onStep(step: TraceStep): void;
  /** Reported violations, in the order they were reported. */
  violations(): Violation[];
  /** The entity of each reported violation, in the same order. */
  entities(): string[];
}

interface EntityRun {
  flips: number;
  /** cause.causedByStep of each counted flip (the run's automation step). */
  runs: Set<number>;
}

export function createLoopCheck(): LoopCheck {
  const counts = new Map<string, EntityRun>();
  const reported = new Set<string>();
  const found: Violation[] = [];
  const foundEntities: string[] = [];

  function onStep(step: TraceStep): void {
    if (isStimulusStep(step)) {
      counts.clear();
      return;
    }
    if (!isAutomationFlip(step)) return;
    const entityId = step.effect!.entityId;
    if (reported.has(entityId)) return;
    let entry = counts.get(entityId);
    if (entry === undefined) {
      entry = { flips: 0, runs: new Set() };
      counts.set(entityId, entry);
    }
    entry.flips += 1;
    // A flip whose link names no run counts as its own run, keyed by a value no
    // automation step index can have.
    entry.runs.add(step.cause!.causedByStep ?? -1 - step.index);
    if (entry.flips >= LOOP_CHECK_MIN_FLIPS && entry.runs.size >= 2) {
      reported.add(entityId);
      foundEntities.push(entityId);
      found.push({
        sentence:
          `${LOOP_CHECK_SENTENCE_PREFIX} ${entityId} flipped ${entry.flips} times from automation writes ` +
          `with no outside command in between (no time window)`,
        monitor: "oscillation",
        stepIndex: step.index,
        time: step.time,
      });
    }
  }

  return {
    onStep,
    violations: () => found.slice(),
    entities: () => foundEntities.slice(),
  };
}

/** True for violations produced by the loop check (X-08). */
export function isLoopCheckViolation(v: Violation): boolean {
  return v.monitor === "oscillation" && v.sentence.startsWith(LOOP_CHECK_SENTENCE_PREFIX);
}

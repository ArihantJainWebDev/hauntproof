/**
 * Brute-force reference for the loop check (Property 4).
 *
 * At every step that is an Automation_Flip of an entity not yet reported, it recounts
 * from scratch: the flips of that entity since the last Stimulus_Step, and the distinct
 * runs (cause.causedByStep, or a per-step value when absent) among them. It reports the
 * entity at the first step where the flips reach LOOP_CHECK_MIN_FLIPS from at least two
 * runs. No incremental state, so it is easy to check by reading.
 */
import { LOOP_CHECK_MIN_FLIPS } from "../../../src/explore/loopCheck";
import type { TraceStep } from "../../../src/types";

function isFlip(s: TraceStep): boolean {
  return s.effect !== undefined && s.cause !== undefined && s.effect.old !== null && s.effect.old !== s.effect.new;
}

function isStimulus(s: TraceStep): boolean {
  return s.channel === "env" && s.event.kind === "EnvCommand" && s.event.command.kind !== "Advance";
}

/** (entity, stepIndex) of each report, in report order. */
export function loopReference(steps: readonly TraceStep[]): Array<[string, number]> {
  const reported = new Set<string>();
  const out: Array<[string, number]> = [];
  for (let i = 0; i < steps.length; i += 1) {
    const s = steps[i]!;
    if (!isFlip(s)) continue;
    const entity = s.effect!.entityId;
    if (reported.has(entity)) continue;
    let lastStimulus = -1;
    for (let j = 0; j < i; j += 1) if (isStimulus(steps[j]!)) lastStimulus = j;
    let count = 0;
    const runs = new Set<number>();
    for (let j = lastStimulus + 1; j <= i; j += 1) {
      const p = steps[j]!;
      if (isFlip(p) && p.effect!.entityId === entity) {
        count += 1;
        runs.add(p.cause!.causedByStep ?? -1 - j);
      }
    }
    if (count >= LOOP_CHECK_MIN_FLIPS && runs.size >= 2) {
      reported.add(entity);
      out.push([entity, s.index]);
    }
  }
  return out;
}

import type { TraceStep } from "../types";

/**
 * State_Timeline helpers and the Flip, Automation_Flip and Stimulus_Step
 * predicates from the Glossary (Req 12.2, 13.1, 16.1, 16.2).
 */

/**
 * Returns the state record after `step`: a fresh copy of `states` with
 * `step.effect` applied when present. The input is never mutated.
 */
export function applyEffect(
  states: Readonly<Record<string, string>>,
  step: TraceStep,
): Record<string, string> {
  const next: Record<string, string> = { ...states };
  const effect = step.effect;
  if (effect !== undefined) {
    next[effect.entityId] = effect.new;
  }
  return next;
}

/**
 * True when `step` is a Flip of `entityId`: `effect` present for that entity,
 * `effect.old` not null and `effect.new` different from `effect.old`.
 */
export function flipOf(step: TraceStep, entityId: string): boolean {
  const effect = step.effect;
  return (
    effect !== undefined &&
    effect.entityId === entityId &&
    effect.old !== null &&
    effect.new !== effect.old
  );
}

/** True when `step` is a Flip (of its effect's entity) and carries a `cause`. */
export function isAutomationFlip(step: TraceStep): boolean {
  const effect = step.effect;
  return effect !== undefined && step.cause !== undefined && flipOf(step, effect.entityId);
}

/** True when `step` is on channel `env` with an EnvCommand whose kind is not `Advance`. */
export function isStimulusStep(step: TraceStep): boolean {
  return (
    step.channel === "env" &&
    step.event.kind === "EnvCommand" &&
    step.event.command.kind !== "Advance"
  );
}

/**
 * Effect causes and timer classes (Requirements 3.5, 5.1 to 5.3; design "Effect
 * causes, edges and timers").
 *
 * A state step written by a run names its automation step. A state step without a
 * cause was written by the environment: its cause is the nearest earlier step at the
 * same time on channel `env` or `sensor` (the one inferred link agreed in the
 * temporal-simulator design). A timer is a `for:` wait expiry when an automation step
 * names it as its cause, the end of a `delay` when the next step at the same time is a
 * write by a run that started earlier, and unclassified otherwise.
 */

import type { TraceStep } from "../types";
import type { Indexes } from "./indexes";
import type { EffectCause, TimerAnnotation } from "./types";

export function causeOf(trace: readonly TraceStep[], i: number): EffectCause {
  const step = trace[i]!;
  const cause = step.cause;
  if (cause !== undefined && cause.causedByStep !== undefined) {
    return { kind: "automation", automationId: cause.automationId, automationStep: cause.causedByStep };
  }
  for (let j = i - 1; j >= 0; j -= 1) {
    const s = trace[j]!;
    if (s.time !== step.time) break;
    if (s.channel === "env" || s.channel === "sensor") return { kind: "environment", step: j };
  }
  return { kind: "none" };
}

export function classifyTimer(trace: readonly TraceStep[], i: number, idx: Indexes): TimerAnnotation {
  const waiting = idx.automationStepsCausedBy.get(i);
  if (waiting !== undefined && waiting.length > 0) {
    const j = waiting[0]!;
    return { kind: "wait_expiry", automationId: trace[j]!.cause!.automationId, automationStep: j };
  }
  const next = trace[i + 1];
  const by = next?.cause?.causedByStep;
  if (next !== undefined && next.time === trace[i]!.time && next.channel === "state" && by !== undefined && by < i) {
    return { kind: "delay_end", automationId: next.cause!.automationId, runStartStep: by, resumedStep: i + 1 };
  }
  return { kind: "unclassified" };
}

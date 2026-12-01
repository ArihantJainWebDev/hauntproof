/**
 * Unmet response (Requirement 10; amended A-13, minimal version; design "Unmet
 * response").
 *
 * For the window whose deadline is the violation time: the step that opened it (the
 * first step at deadline - withinMs after which the trigger condition turned true), the
 * required entity's state at the deadline, and every automation that could set the
 * required state, with one of three verdicts over the window: ran, condition failed, or
 * never triggered. Whether a run wrote the state in time, or a write was undone, is not
 * analysed (Requirement 10.6).
 */

import { serviceTargetState } from "../sim/actions";
import { evalCondition } from "../spec/evalCondition";
import type { IR, Monitor, TraceStep, Violation } from "../types";
import { noteNoWindowStep, responderCondition, responderNever, responderRan, responseWhy, unmetText } from "./text";
import type { ResponderAnnotation, UnmetResponseExplanation } from "./types";

export interface RunInfo {
  outcomeText: string;
  /** Texts of the evaluated leaves under the failing top-level condition. */
  failedLeaves: string[];
}

export interface UnmetInputs {
  ir: IR;
  trace: readonly TraceStep[];
  violation: Violation;
  monitor: Extract<Monitor, { kind: "Response" }>;
  initialStates: Readonly<Record<string, string>>;
  nameById: (automationId: string) => string;
  runInfo: (stepIndex: number) => RunInfo | undefined;
}

export interface UnmetResult {
  explanation: UnmetResponseExplanation;
  why: string;
  notes: string[];
}

const hasOwn = Object.prototype.hasOwnProperty;

/** True when one of the automation's service actions can write `state` to `entityId`. */
function canSet(automation: IR["automations"][number], entityId: string, state: string): boolean {
  return automation.actions.some(
    (a) =>
      a.kind === "service" &&
      a.entityIds.includes(entityId) &&
      (serviceTargetState(a.service, "on") === state || serviceTargetState(a.service, "off") === state),
  );
}

export function explainUnmet({ ir, trace, violation: v, monitor: m, initialStates, nameById, runInfo }: UnmetInputs): UnmetResult {
  const deadline = v.time;
  const openedAt = deadline - m.withinMs;
  const states = Object.create(null) as Record<string, string>;
  for (const k of Object.keys(initialStates)) states[k] = initialStates[k]!;
  const required = (): string | null => (hasOwn.call(states, m.required.entityId) ? states[m.required.entityId]! : null);

  let truth = evalCondition(m.trigger, states);
  let openedAtStep: number | null = null;
  let stateAtDeadline = required();
  for (const s of trace) {
    if (s.effect !== undefined) states[s.effect.entityId] = s.effect.new;
    const now = evalCondition(m.trigger, states);
    if (openedAtStep === null && s.time === openedAt && now && !truth) openedAtStep = s.index;
    truth = now;
    if (s.time <= deadline) stateAtDeadline = required();
  }

  const from = openedAtStep ?? -1;
  const responders: ResponderAnnotation[] = ir.automations
    .filter((a) => canSet(a, m.required.entityId, m.required.state))
    .map((a) => {
      const runs = trace.filter((s) => s.index > from && s.time <= deadline && s.channel === "automation" && s.cause?.automationId === a.id);
      const name = nameById(a.id);
      const ran = runs.find((s) => s.cause!.runOutcome !== "skipped_conditions_failed");
      const base = { automationId: a.id, alias: a.alias ?? null };
      if (ran !== undefined) {
        return { ...base, verdict: "ran" as const, step: ran.index, text: responderRan(name, ran.index, runInfo(ran.index)?.outcomeText ?? "") };
      }
      const failed = runs[0];
      if (failed !== undefined) {
        const info = runInfo(failed.index);
        return {
          ...base,
          verdict: "condition_failed" as const,
          step: failed.index,
          text: responderCondition(name, failed.index, info?.outcomeText ?? "", info?.failedLeaves ?? []),
        };
      }
      return { ...base, verdict: "never_triggered" as const, step: null, text: responderNever(name, openedAtStep) };
    });

  const opened = { step: openedAtStep, time: openedAt };
  const why = responseWhy(m.required.entityId, m.required.state, m.withinMs, opened, deadline, stateAtDeadline);
  return {
    explanation: {
      openedAtStep,
      openedAt,
      deadline,
      required: { entityId: m.required.entityId, state: m.required.state },
      stateAtDeadline,
      responders,
      text: unmetText(m.required.entityId, m.required.state, m.withinMs, opened, responders.map((r) => r.text)),
    },
    why,
    notes: openedAtStep === null ? [noteNoWindowStep()] : [],
  };
}

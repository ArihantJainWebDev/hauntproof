/**
 * Condition evaluation for the temporal simulator (M2).
 * Source: .kiro/specs/temporal-simulator/design.md, "Evaluating conditions (R-12, R-24)".
 *
 * - R-12: the caller (`handleFire`) evaluates conditions once per trigger match.
 *   This module does not know when it is called; it evaluates the tree once per call.
 * - R-38 (inferred, not an HA fact; the HA source was not checked): left to right
 *   with short-circuit. The top-level list is an implicit AND and stops at the first
 *   failing child, `and` stops at the first failing child, `or` stops at the first
 *   passing child, and `not` is true when no child is true.
 * - R-39a: a `numeric_state` leaf passes only when `inRange` holds, so `unknown`,
 *   `unavailable`, a non-numeric value and a missing entity all fail the leaf. How
 *   that failure propagates through `and`, `or`, `not` and the top-level list is an
 *   assumption: it is treated as any other false leaf.
 * - R-39b (assumption): a `state` leaf on an absent entity compares against `""`.
 * - R-24 (design decision, no HA counterpart): an opaque condition is resolved by
 *   `seededChoice(seed, "<automationId>#<conditionPath>", occurrence)`. The occurrence
 *   counter is owned by the simulator and is drawn only for opaque nodes that are
 *   actually evaluated.
 *
 * Every evaluated leaf (state, numeric_state, opaque) appends exactly one
 * `{ description, passed }` entry. Combinators record nothing themselves.
 *
 * Reads state only; writes nothing. No DOM, no network, no clock, no randomness,
 * no exception handling.
 */

import type { Automation, CausalLink, Condition, NumericStateCondition, StateCondition } from "../types";
import { inRange } from "./numeric";
import { seededChoice } from "./seededChoice";

/** One recorded leaf result, as stored in `CausalLink.conditions`. */
export type ConditionResult = CausalLink["conditions"][number];

/** What condition evaluation reads from the simulator. */
export interface ConditionContext {
  /** Current state of an entity, or `undefined` when the entity is absent. */
  getState(entityId: string): string | undefined;
  /** Simulator seed for opaque conditions (R-24). */
  seed: number;
  /** Id of the automation being evaluated; first part of the opaque key. */
  automationId: string;
  /**
   * Returns the occurrence number for `key` and advances the simulator-owned counter.
   * Called once per evaluated opaque condition, never for one that is short-circuited.
   */
  nextOccurrence(key: string): number;
}

export interface ConditionsOutcome {
  passed: boolean;
  /** One entry per evaluated leaf, in evaluation order. */
  results: ConditionResult[];
}

/** Description used for every opaque condition result (R-24). */
export const OPAQUE_CONDITION_DESCRIPTION = "opaque condition (seeded choice)";

/** Opaque key `"<automationId>#<conditionPath>"` (R-24). */
export function opaqueConditionKey(automationId: string, conditionPath: string): string {
  return `${automationId}#${conditionPath}`;
}

function describeState(c: StateCondition): string {
  return `state ${c.entityId} is ${c.state.join(" or ")}`;
}

function describeNumeric(c: NumericStateCondition): string {
  const parts: string[] = [];
  if (c.above !== undefined) parts.push(`above ${c.above}`);
  if (c.below !== undefined) parts.push(`below ${c.below}`);
  return parts.length === 0
    ? `numeric_state ${c.entityId}`
    : `numeric_state ${c.entityId} ${parts.join(" and ")}`;
}

function record(out: ConditionResult[], description: string, passed: boolean): boolean {
  out.push({ description, passed });
  return passed;
}

/** Evaluates `children` with paths `<path>.<i>` until one returns `stopOn`. */
function anyChildIs(
  children: readonly Condition[],
  path: string,
  stopOn: boolean,
  ctx: ConditionContext,
  out: ConditionResult[],
): boolean {
  for (let i = 0; i < children.length; i += 1) {
    if (evaluateCondition(children[i]!, `${path}.${i}`, ctx, out) === stopOn) return true;
  }
  return false;
}

function evaluateCondition(
  c: Condition,
  path: string,
  ctx: ConditionContext,
  out: ConditionResult[],
): boolean {
  switch (c.kind) {
    case "state":
      // Assumption R-39b: an absent entity reads as "" and the leaf fails.
      return record(out, describeState(c), c.state.includes(ctx.getState(c.entityId) ?? ""));
    case "numeric_state":
      // R-39a: only a "match" classification passes; absent reads as null.
      return record(out, describeNumeric(c), inRange(ctx.getState(c.entityId) ?? null, c.above, c.below));
    case "and":
      // Assumption R-38: stop at the first failing child.
      return !anyChildIs(c.conditions, path, false, ctx, out);
    case "or":
      // Assumption R-38: stop at the first passing child.
      return anyChildIs(c.conditions, path, true, ctx, out);
    case "not":
      // Assumption R-38: true when no child is true; stops at the first true child.
      return !anyChildIs(c.conditions, path, true, ctx, out);
    case "opaque": {
      // R-24 (design decision): keyed seeded choice, drawn only when evaluated.
      const key = opaqueConditionKey(ctx.automationId, path);
      const occurrence = ctx.nextOccurrence(key);
      return record(out, OPAQUE_CONDITION_DESCRIPTION, seededChoice(ctx.seed, key, occurrence));
    }
  }
}

/**
 * Evaluates `automation.conditions` once. The top-level list is an implicit AND,
 * evaluated left to right and stopping at the first failure (assumption R-38).
 * Top-level paths are `"0"`, `"1"`, …; children append `.<i>` (e.g. `2.0`).
 */
export function evaluateConditions(automation: Automation, ctx: ConditionContext): ConditionsOutcome {
  const results: ConditionResult[] = [];
  const conditions = automation.conditions;
  for (let i = 0; i < conditions.length; i += 1) {
    if (!evaluateCondition(conditions[i]!, String(i), ctx, results)) {
      return { passed: false, results };
    }
  }
  return { passed: true, results };
}

/**
 * Condition results with observed values (Requirement 4.6 to 4.8; design D-4,
 * "Condition walker").
 *
 * `CausalLink.conditions` holds one entry per evaluated leaf, in evaluation order;
 * combinators record nothing and evaluation short-circuits (temporal-simulator R-38:
 * the top-level list and `and` stop at the first false child, `or` and `not` at the
 * first true child). The walk follows the IR tree in that order and takes every
 * decision from the stored `passed` values, so it visits exactly the leaves the
 * simulator evaluated. It recomputes `state` and `numeric_state` leaves on the states
 * before the automation step only to check them, with the simulator's own rules
 * (`inRange`; membership with an absent entity read as ""). Opaque leaves keep their
 * stored seeded result. Any disagreement switches to the stored descriptions.
 */

import { inRange } from "../sim/numeric";
import type { CausalLink, Condition } from "../types";
import { numericLeafText, opaqueLeafText, recordedLeafText, skippedLeafText, stateLeafText } from "./text";
import type { ConditionAnnotation } from "./types";

export interface ConditionWalk {
  conditions: ConditionAnnotation[];
  exact: boolean;
  /** Index of the top-level condition where evaluation stopped on false; null when all passed or not exact. */
  failingTop: number | null;
}

type Entry = CausalLink["conditions"][number];

export function fallbackConditions(entries: readonly Entry[]): ConditionWalk {
  return {
    conditions: entries.map((e, k) => ({
      path: String(k),
      text: recordedLeafText(e.description, e.passed),
      evaluated: true,
      passed: e.passed,
      observed: null,
      recordedDescription: e.description,
    })),
    exact: false,
    failingTop: null,
  };
}

export function walkConditions(
  conditions: readonly Condition[],
  entries: readonly Entry[],
  outcome: CausalLink["runOutcome"],
  get: (entityId: string) => string | undefined,
): ConditionWalk {
  const out: ConditionAnnotation[] = [];
  let cursor = 0;
  let broken = false;

  function leaf(c: Extract<Condition, { kind: "state" | "numeric_state" | "opaque" }>, path: string, active: boolean): boolean | null {
    if (!active) {
      out.push({ path, text: skippedLeafText(c), evaluated: false, passed: null, observed: null, recordedDescription: null });
      return null;
    }
    const e = entries[cursor];
    if (e === undefined) {
      broken = true;
      return null;
    }
    cursor += 1;
    if (c.kind === "opaque") {
      out.push({ path, text: opaqueLeafText(e.passed), evaluated: true, passed: e.passed, observed: null, recordedDescription: e.description });
      return e.passed;
    }
    const observed = get(c.entityId) ?? null;
    const recomputed = c.kind === "state" ? c.state.includes(observed ?? "") : inRange(observed, c.above, c.below);
    if (recomputed !== e.passed) broken = true;
    const text =
      c.kind === "state"
        ? stateLeafText(c.entityId, c.state, observed, e.passed)
        : numericLeafText(c.entityId, c.above, c.below, observed, e.passed);
    out.push({ path, text, evaluated: true, passed: e.passed, observed, recordedDescription: e.description });
    return e.passed;
  }

  /** Children until one returns `stopOn` while active; returns whether that happened. */
  function children(list: readonly Condition[], path: string, active: boolean, stopOn: boolean): boolean {
    let on = active;
    let stopped = false;
    for (let i = 0; i < list.length; i += 1) {
      const r = node(list[i]!, `${path}.${i}`, on);
      if (on && r === stopOn) {
        stopped = true;
        on = false;
      }
    }
    return stopped;
  }

  function node(c: Condition, path: string, active: boolean): boolean | null {
    switch (c.kind) {
      case "state":
      case "numeric_state":
      case "opaque":
        return leaf(c, path, active);
      case "and": {
        const stopped = children(c.conditions, path, active, false);
        return active ? !stopped : null;
      }
      case "or": {
        const stopped = children(c.conditions, path, active, true);
        return active ? stopped : null;
      }
      case "not": {
        const stopped = children(c.conditions, path, active, true);
        return active ? !stopped : null;
      }
    }
  }

  let on = true;
  let failingTop: number | null = null;
  for (let k = 0; k < conditions.length; k += 1) {
    const r = node(conditions[k]!, String(k), on);
    if (on && r === false) {
      failingTop = k;
      on = false;
    }
  }
  if (cursor !== entries.length) broken = true;
  if ((failingTop !== null) !== (outcome === "skipped_conditions_failed")) broken = true;
  if (broken) return fallbackConditions(entries);
  return { conditions: out, exact: true, failingTop };
}

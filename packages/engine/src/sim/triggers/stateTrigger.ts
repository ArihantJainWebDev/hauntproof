/**
 * `state` trigger matching and the hold predicate for a new `for:` wait.
 * Source: .kiro/specs/temporal-simulator/design.md, "State trigger matching".
 *
 * Register rows modelled here (simulator assumptions, see the design's register):
 * R-01 (from/to matching), R-04 (waits start on each matching transition and
 * cancel only through their own hold), R-05 (leave and return restarts), R-06
 * (neither from nor to), R-33 (absent old state never matches `from`), R-34
 * (only `from` set: hold until the entity returns to the state it left).
 *
 * Verified from HA source: R-42 (`for: 0` behaves exactly as no `for:`;
 * homeassistant/components/homeassistant/triggers/state.py lines 231-233 at
 * commit e8ded26, `if not time_delta: call_action(); return`). The zero rule
 * itself lives in sim/duration.ts (`effectiveWaitMs`).
 *
 * Pure and total: never throws, no clock, no randomness.
 */

import type { StateTrigger } from "../../types";
import { effectiveWaitMs } from "../duration";
import type { TransitionContext, TriggerAction, WaitHold } from "../types";

/**
 * What a `state` trigger does for one transition of one of its entities.
 * - No match: `none`. A non-match never cancels anything; pending waits
 *   cancel themselves through their hold predicate (R-04).
 * - Match without `for`, or with `for: 0` (R-42): `fire` with a
 *   human-readable description. Both cases give the same description.
 * - Match with `for` greater than 0: `start_wait` with the hold from
 *   `holdForStateTrigger`. Starting a wait cancels nothing (R-04).
 */
export function matchStateTrigger(t: StateTrigger, c: TransitionContext): TriggerAction {
  // R-33: with `from` set, an absent old state (null) never matches.
  const fromOk = t.from === undefined || (c.old !== null && t.from.includes(c.old));
  const toOk = t.to === undefined || t.to.includes(c.new);
  if (!(fromOk && toOk)) return { kind: "none" };
  const forMs = effectiveWaitMs(t.for); // R-42: for: 0 behaves as no for:
  if (forMs === undefined) return { kind: "fire", description: describeState(c) };
  return { kind: "start_wait", forMs, hold: holdForStateTrigger(t, c) };
}

/**
 * Hold predicate for a wait started by a matching transition.
 * - Only `from` set: `not_returned` with the old state (R-34).
 * - `to` set (with or without `from`), or neither set: `stays` with the new state (R-04, R-05, R-06).
 *
 * Called by `matchStateTrigger` only after a match, so with only `from` set
 * `c.old` is non-null (R-33). If called directly with `old === null`, the
 * held value is `""`, which no committed state equals, so the wait holds.
 */
export function holdForStateTrigger(t: StateTrigger, c: TransitionContext): WaitHold {
  if (t.from !== undefined && t.to === undefined) {
    return { holdKind: "not_returned", heldValue: c.old ?? "" };
  }
  return { holdKind: "stays", heldValue: c.new };
}

/** Trigger description for the trace, e.g. `state light.hall off -> on`. */
function describeState(c: TransitionContext): string {
  return `state ${c.entityId} ${c.old ?? "(absent)"} -> ${c.new}`;
}

/**
 * Per-wait hold predicates for pending `for:` waits (R-04, R-34, R-11).
 * Source: .kiro/specs/temporal-simulator/design.md, "State trigger matching".
 *
 * Pure and total: never throws, no clock, no randomness.
 */

import { classifyNumeric } from "../numeric";
import type { WaitHold } from "../types";

export type { WaitHold } from "../types";

/**
 * True while a pending wait should continue for the entity's current state.
 * - `stays`: holds while the entity keeps the state that started the wait (R-04, R-05, R-06).
 * - `not_returned`: holds until the entity returns to the state it left (R-34).
 * - `in_range`: holds only while the value classifies as `match`; `no_match` and `error` cancel (R-11).
 */
export function waitHolds(hold: WaitHold, current: string): boolean {
  switch (hold.holdKind) {
    case "stays":
      return current === hold.heldValue;
    case "not_returned":
      return current !== hold.heldValue;
    case "in_range":
      return classifyNumeric(current, hold.above, hold.below) === "match";
  }
}

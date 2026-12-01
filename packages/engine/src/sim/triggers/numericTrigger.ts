/**
 * `numeric_state` trigger matching by an armed flag (R-08, R-09, R-11).
 * Source: .kiro/specs/temporal-simulator/design.md, "Numeric trigger matching".
 *
 * Crossing is decided from the classification of the new state and the current
 * armed flag for (automation, trigger, entity). The old state is never read.
 * The simulator stores the returned flag in its armed table and applies the action.
 * This function never cancels a wait: a pending `in_range` wait is cancelled by its
 * hold failing, before matching (R-11, assumption R-36).
 *
 * Verified from HA source: R-42 (`for: 0` behaves exactly as no `for:`, after the
 * armed check; homeassistant/components/homeassistant/triggers/numeric_state.py
 * lines 229-255 at commit e8ded26: arm and disarm first (229-232), then
 * `if time_delta:` (line 234) starts the wait, `else: call_action()` (lines
 * 254-255)). The zero rule itself lives in sim/duration.ts (`effectiveWaitMs`).
 *
 * Pure and total: never throws, no clock, no randomness.
 */

import type { NumericStateTrigger } from "../../types";
import { effectiveWaitMs } from "../duration";
import { classifyNumeric } from "../numeric";
import type { NumericStep, TransitionContext } from "../types";

/** Trace description of a numeric crossing. Reads `c.new` only (R-08). */
function describeCrossing(t: NumericStateTrigger, c: TransitionContext): string {
  const bounds: string[] = [];
  if (t.above !== undefined) bounds.push(`above ${t.above}`);
  if (t.below !== undefined) bounds.push(`below ${t.below}`);
  const range = bounds.length > 0 ? ` ${bounds.join(" and ")}` : "";
  return `numeric_state ${c.entityId}${range} (value ${c.new})`;
}

/**
 * One `numeric_state` evaluation for the entity in `c`.
 * - `error` (a value `parseHaFloat` rejects, such as `"abc"`): flag unchanged, no action (R-09).
 * - `no_match` (out of range, `unknown`, `unavailable`): arm, no action (R-08).
 * - `match` while disarmed: nothing, so staying in range never fires (R-08, R-11).
 * - `match` while armed: disarm and fire, or start an `in_range` wait when `for`
 *   is greater than 0 (R-08, R-11, R-42). The armed check comes before the
 *   duration check, so a `for: 0` trigger fires exactly as one without `for`.
 */
export function matchNumericTrigger(
  t: NumericStateTrigger,
  c: TransitionContext,
  armed: boolean,
): NumericStep {
  switch (classifyNumeric(c.new, t.above, t.below)) { // c.old is never read (R-08)
    case "error":
      return { armed, action: { kind: "none" } };
    case "no_match":
      return { armed: true, action: { kind: "none" } };
    case "match": {
      if (!armed) return { armed: false, action: { kind: "none" } };
      const forMs = effectiveWaitMs(t.for); // R-42: for: 0 behaves as no for:
      if (forMs === undefined) {
        return { armed: false, action: { kind: "fire", description: describeCrossing(t, c) } };
      }
      return {
        armed: false,
        action: {
          kind: "start_wait",
          forMs,
          hold: { holdKind: "in_range", above: t.above, below: t.below },
        },
      };
    }
  }
}

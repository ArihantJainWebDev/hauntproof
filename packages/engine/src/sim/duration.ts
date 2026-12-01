/**
 * Zero-duration rule for the temporal simulator: the one place that decides whether
 * a trigger `for:` or a `delay` actually waits.
 * Source: .kiro/specs/zero-durations/design.md, "Fix Implementation" change 1, and the
 * register rows R-18 and R-42 in .kiro/specs/temporal-simulator/design.md.
 *
 * - R-18 (verified, HA source): a `delay` of 0 neither waits nor yields.
 * - R-42 (verified, HA source): a `state` or `numeric_state` trigger with `for: 0`
 *   behaves exactly as the same trigger without `for:`.
 *
 * Shared by sim/actions.ts (`stepAction`) and sim/triggers/* (`matchStateTrigger`,
 * `matchNumericTrigger`).
 *
 * Pure: no DOM, no network, no clock, no randomness.
 */

import type { TimeMs } from "../types";

/**
 * The wait a trigger `for:` or a `delay` actually performs: `ms` when it is greater
 * than 0, otherwise `undefined` (no wait). Mirrors Home Assistant's truthiness test on
 * a non-negative timedelta at commit e8ded26: script.py `_async_step_delay`
 * (`if not delay`, lines 1454-1457), triggers/state.py (`if not time_delta`, lines
 * 231-233) and triggers/numeric_state.py (`if time_delta`, line 234). Register rows
 * R-18 and R-42. `createSimulator` rejects negative and non-finite durations first.
 */
export function effectiveWaitMs(ms: TimeMs | undefined): TimeMs | undefined {
  return ms !== undefined && ms > 0 ? ms : undefined;
}

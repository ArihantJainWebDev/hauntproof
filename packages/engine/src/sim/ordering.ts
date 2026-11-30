/**
 * Ordering policy for the temporal simulator (M2).
 * Source: .kiro/specs/temporal-simulator/design.md, Part 1 and "Component: OrderingPolicy".
 *
 * Home Assistant documents no ordering for cascades. Everything in this module is a
 * Hauntproof assumption, not Home Assistant behaviour:
 * - `keyFor` implements assumption A-ORD (b), FIFO enqueue: an event produced at
 *   virtual time `now` gets the queue key `[now, seq]`, so same-instant events are
 *   processed in the order they were produced. A same-instant timer and state change
 *   are ordered by `seq` only, not by kind (R-22).
 * - `orderMatches` implements assumption A-ORD-3, IR-order tie-break: when one event
 *   matches several triggers, runs start in IR order, automation index ascending, then
 *   trigger index ascending (R-20, R-35).
 *
 * Assumption A-ORD-2 (a run executes inline up to its first `delay`) is not part of
 * this policy. It lives in `advanceRun` in sim/simulator.ts. A-ORD (a) (immediate state
 * application) lives in `commitWrite` in sim/simulator.ts.
 *
 * This is the only module that makes ordering decisions: the simulator never compares
 * `seq` values or sorts trigger matches anywhere else. Tests may inject a different
 * `OrderingPolicy` (for example LIFO) to show which findings depend on these assumptions.
 *
 * Pure: no DOM, no network, no clock, no randomness.
 */

import type { TimeMs } from "../types";
import type { OrderingPolicy } from "./types";

export type { OrderingPolicy } from "./types";

/**
 * Default policy, named by the frozen `Assumptions.ordering` value "A-ORD-fifo".
 * Using it also implies assumptions A-ORD-2 and A-ORD-3, so reports must list all three.
 */
export const AOrdFifo: OrderingPolicy = {
  id: "A-ORD-fifo",

  /** Assumption A-ORD (b): key is `[now, seq]`; `seq` is the simulator's monotone counter. */
  keyFor(now: TimeMs, seq: number): readonly [time: TimeMs, order: number] {
    return [now, seq] as const;
  },

  /**
   * Assumption A-ORD-3: the input is already in IR order (automation index, then trigger
   * index), so the matches are returned unchanged, as a new array.
   */
  orderMatches<T extends { automationIndex: number; triggerIndex: number }>(matches: readonly T[]): T[] {
    return matches.slice();
  },
};

// ---------------------------------------------------------------------------
// Entity id order for state-store initialisation (sim/store.ts)
// ---------------------------------------------------------------------------

/**
 * Sorted copy of `ids` by UTF-16 code unit, independent of locale and of input
 * order. Used by sim/store.ts so the state map is initialised in sorted order.
 * This is not an A-ORD decision and is not part of `OrderingPolicy`; it lives here
 * because this module is the only place under src/sim/ that sorts.
 */
export function sortEntityIds(ids: readonly string[]): string[] {
  return ids.slice().sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

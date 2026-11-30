/**
 * Event queue for the temporal simulator (M2).
 * Source: .kiro/specs/temporal-simulator/design.md, "Component: EventQueue".
 *
 * A binary min-heap keyed by the key the OrderingPolicy produces (sim/ordering.ts).
 * The queue does not decide order: it only pops the smallest key, compared
 * lexicographically as (time, order). With the default AOrdFifo policy the key is
 * (time, seq), which gives FIFO order at one instant. That FIFO order is
 * assumption A-ORD (b), not a documented Home Assistant behaviour.
 *
 * Cancellation uses tombstones: `cancel` marks the entry dead and `peekTime` and
 * `popLive` discard dead entries from the head. A cancelled entry is never returned
 * and its time is never reported, so a cancelled `delay` or `for:` timer never
 * moves the clock (event-jump time skips it).
 *
 * Pure: no DOM, no network, no clock, no randomness, no try/catch.
 */

import type { TimeMs } from "../types";
import type { QueueEvent, QueueToken } from "./types";

export interface EventQueue {
  /** Adds an event under the policy key `[time, order]`. Returns a token for `cancel`. */
  push(key: readonly [TimeMs, number], event: QueueEvent): QueueToken;
  /** Removes the entry. Cancelled entries never advance the clock. Unknown or spent tokens are ignored. */
  cancel(token: QueueToken): void;
  /** Time of the earliest live entry, skipping cancelled ones. */
  peekTime(): TimeMs | undefined;
  /** Removes and returns the earliest live entry, skipping cancelled ones. */
  popLive(): { time: TimeMs; event: QueueEvent } | undefined;
}

interface Entry {
  time: TimeMs;
  order: number;
  token: QueueToken;
  event: QueueEvent;
  cancelled: boolean;
}

/** True when `a` comes before `b` under the policy key (time first, then order). */
function before(a: Entry, b: Entry): boolean {
  if (a.time !== b.time) return a.time < b.time;
  return a.order < b.order;
}

export function createEventQueue(): EventQueue {
  const heap: Entry[] = [];
  /** Entries still in the heap and not cancelled, by token. */
  const pending = new Map<QueueToken, Entry>();
  let nextToken: QueueToken = 1;

  function swap(i: number, j: number): void {
    const tmp = heap[i]!;
    heap[i] = heap[j]!;
    heap[j] = tmp;
  }

  function siftUp(index: number): void {
    let i = index;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!before(heap[i]!, heap[parent]!)) return;
      swap(i, parent);
      i = parent;
    }
  }

  function siftDown(index: number): void {
    let i = index;
    const n = heap.length;
    for (;;) {
      const left = 2 * i + 1;
      const right = left + 1;
      let smallest = i;
      if (left < n && before(heap[left]!, heap[smallest]!)) smallest = left;
      if (right < n && before(heap[right]!, heap[smallest]!)) smallest = right;
      if (smallest === i) return;
      swap(i, smallest);
      i = smallest;
    }
  }

  function removeHead(): Entry | undefined {
    const head = heap[0];
    if (head === undefined) return undefined;
    const last = heap.pop()!;
    if (heap.length > 0) {
      heap[0] = last;
      siftDown(0);
    }
    return head;
  }

  /** Discards tombstones from the head. Returns the live head, if any. */
  function liveHead(): Entry | undefined {
    let head = heap[0];
    while (head !== undefined && head.cancelled) {
      removeHead();
      head = heap[0];
    }
    return head;
  }

  return {
    push(key, event) {
      const token = nextToken++;
      const entry: Entry = { time: key[0], order: key[1], token, event, cancelled: false };
      heap.push(entry);
      siftUp(heap.length - 1);
      pending.set(token, entry);
      return token;
    },

    cancel(token) {
      const entry = pending.get(token);
      if (entry === undefined) return;
      entry.cancelled = true;
      pending.delete(token);
    },

    peekTime() {
      return liveHead()?.time;
    },

    popLive() {
      const head = liveHead();
      if (head === undefined) return undefined;
      removeHead();
      pending.delete(head.token);
      return { time: head.time, event: head.event };
    },
  };
}

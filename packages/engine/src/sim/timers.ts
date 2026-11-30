/**
 * Timer registry for the temporal simulator (M2): `for:` waits and `delay` timers.
 * Source: .kiro/specs/temporal-simulator/design.md, "Component: Timers".
 *
 * Every timer is one entry in the shared event queue (sim/queue.ts) carrying a
 * `TimerFired{id}` event. Its queue key comes from the ordering policy's `keyFor`
 * with the simulator's shared `seq` counter, so a timer and a state event at the
 * same instant are ordered by `seq` only (assumption R-22, which follows from
 * assumption A-ORD (b)). This module makes no ordering decision of its own.
 *
 * Timer ids are `t1`, `t2`, ... from one counter per registry (one registry per
 * simulator), shared by waits and delays, so ids in traces are reproducible.
 *
 * Waits (R-04, R-07, R-34):
 * - `startWait` adds a new wait and never cancels or replaces another wait. Several
 *   waits may be pending for one (automation, trigger, entity); with the hold
 *   predicates in sim/triggers/waitHold.ts this happens only for a from-only `state`
 *   trigger (R-34).
 * - Waits are indexed by `WaitIndexKey` (`automationIndex:triggerIndex:entityId`) and
 *   by entity, both in start order. A wait belongs to exactly one entity, so a change
 *   of one entity only ever reaches the waits listed under that entity (R-07).
 * - `cancelWait` removes the queue entry and both index entries, so a cancelled
 *   wait never moves the clock (Requirement 2.6).
 *
 * Delays (R-16): one pending delay per run, cancelled by run id on a restart.
 *
 * `take(id)` consumes a timer when its `TimerFired` event is processed. It returns
 * `undefined` for an unknown or already consumed id; the caller turns that into
 * an `internal_invariant` SimError.
 *
 * Pure: no DOM, no network, no clock, no randomness, no try/catch, no sorting.
 */

import type { TimeMs } from "../types";
import type { EventQueue } from "./queue";
import type { OrderingPolicy, TimerRecord, WaitIndexKey, WaitRecord } from "./types";

export interface TimerRegistry {
  /** Adds a new wait expiring at `at`. Never cancels or replaces another wait. Returns timer id "t<n>". */
  startWait(rec: Omit<WaitRecord, "kind" | "token">, at: TimeMs): string;
  /** Adds the delay timer of run `runId`, expiring at `at`. Returns timer id "t<n>". */
  startDelay(runId: number, at: TimeMs): string;
  /** Pending wait ids for one (automation, trigger, entity), in start order. Returns a copy. */
  waitsFor(key: WaitIndexKey): readonly string[];
  /** Pending wait ids on one entity across all automations and triggers, in start order. Returns a copy. */
  waitsOnEntity(entityId: string): readonly string[];
  getWait(id: string): WaitRecord | undefined;
  /** Cancels one wait: removes its queue entry and its index entries. False if `id` is not a pending wait. */
  cancelWait(id: string): boolean;
  /** Cancels the pending delay of run `runId` and removes its queue entry. False if the run has none. */
  cancelDelay(runId: number): boolean;
  /** Consumes on fire. For a wait, also removes its index entries. `undefined` for an unknown id. */
  take(id: string): TimerRecord | undefined;
  /** Pending timers in start order. */
  list(): Array<{ id: string; at: TimeMs; rec: TimerRecord }>;
}

export interface TimerRegistryDeps {
  /** The simulator's event queue. */
  queue: EventQueue;
  /** Supplies the queue key (A-ORD (b) under the default policy). */
  ordering: OrderingPolicy;
  /** The simulator's shared monotone `seq` counter, also used for state events. */
  nextSeq: () => number;
}

interface Entry {
  at: TimeMs;
  rec: TimerRecord;
}

function keyOf(rec: Pick<WaitRecord, "automationIndex" | "triggerIndex" | "entityId">): WaitIndexKey {
  return `${rec.automationIndex}:${rec.triggerIndex}:${rec.entityId}`;
}

/** Appends `id` to the list under `key`, creating the list if needed. */
function addToIndex<K>(index: Map<K, string[]>, key: K, id: string): void {
  const ids = index.get(key);
  if (ids === undefined) index.set(key, [id]);
  else ids.push(id);
}

/** Removes `id` from the list under `key`, dropping the list when it becomes empty. */
function removeFromIndex<K>(index: Map<K, string[]>, key: K, id: string): void {
  const ids = index.get(key);
  if (ids === undefined) return;
  const at = ids.indexOf(id);
  if (at >= 0) ids.splice(at, 1);
  if (ids.length === 0) index.delete(key);
}

export function createTimerRegistry(deps: TimerRegistryDeps): TimerRegistry {
  const { queue, ordering, nextSeq } = deps;

  /** Pending timers by id. Map iteration order is insertion order, which is start order. */
  const timers = new Map<string, Entry>();
  const waitsByKey = new Map<WaitIndexKey, string[]>();
  const waitsByEntity = new Map<string, string[]>();
  const delayByRun = new Map<number, string>();
  let nextId = 1;

  /** Allocates the next id and pushes its TimerFired event at `at`. */
  function schedule(at: TimeMs): { id: string; token: number } {
    const id = `t${nextId++}`;
    const token = queue.push(ordering.keyFor(at, nextSeq()), { kind: "TimerFired", id });
    return { id, token };
  }

  function unindexWait(id: string, rec: WaitRecord): void {
    removeFromIndex(waitsByKey, keyOf(rec), id);
    removeFromIndex(waitsByEntity, rec.entityId, id);
  }

  return {
    startWait(rec, at) {
      const { id, token } = schedule(at);
      const wait: WaitRecord = { ...rec, kind: "wait", token };
      timers.set(id, { at, rec: wait });
      addToIndex(waitsByKey, keyOf(wait), id);
      addToIndex(waitsByEntity, wait.entityId, id);
      return id;
    },

    startDelay(runId, at) {
      const { id, token } = schedule(at);
      timers.set(id, { at, rec: { kind: "delay", runId, token } });
      // A run has at most one pending delay: it yields at its delay until that timer fires.
      delayByRun.set(runId, id);
      return id;
    },

    waitsFor(key) {
      return (waitsByKey.get(key) ?? []).slice();
    },

    waitsOnEntity(entityId) {
      return (waitsByEntity.get(entityId) ?? []).slice();
    },

    getWait(id) {
      const rec = timers.get(id)?.rec;
      return rec?.kind === "wait" ? rec : undefined;
    },

    cancelWait(id) {
      const rec = timers.get(id)?.rec;
      if (rec?.kind !== "wait") return false;
      queue.cancel(rec.token);
      timers.delete(id);
      unindexWait(id, rec);
      return true;
    },

    cancelDelay(runId) {
      const id = delayByRun.get(runId);
      if (id === undefined) return false;
      delayByRun.delete(runId);
      const entry = timers.get(id);
      if (entry === undefined) return false;
      queue.cancel(entry.rec.token);
      timers.delete(id);
      return true;
    },

    take(id) {
      const entry = timers.get(id);
      if (entry === undefined) return undefined;
      timers.delete(id);
      // The entry has normally been popped already; cancelling a spent token is a no-op,
      // and this keeps "no queue entry after take" true if take ever runs earlier.
      queue.cancel(entry.rec.token);
      const rec = entry.rec;
      if (rec.kind === "wait") {
        unindexWait(id, rec);
      } else if (delayByRun.get(rec.runId) === id) {
        delayByRun.delete(rec.runId);
      }
      return rec;
    },

    list() {
      const out: Array<{ id: string; at: TimeMs; rec: TimerRecord }> = [];
      for (const [id, entry] of timers) out.push({ id, at: entry.at, rec: entry.rec });
      return out;
    },
  };
}

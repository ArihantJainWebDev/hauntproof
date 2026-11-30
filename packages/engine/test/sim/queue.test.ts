import { describe, expect, it } from "vitest";
import { createEventQueue } from "../../src/sim/queue";
import { AOrdFifo } from "../../src/sim/ordering";
import type { QueueEvent } from "../../src/sim/types";

function timer(id: string): QueueEvent {
  return { kind: "TimerFired", id };
}

function stateChanged(entityId: string, next: string): QueueEvent {
  return { kind: "StateChanged", entityId, old: null, new: next, originStep: 0 };
}

/** Pops every live entry and returns them in pop order. */
function drain(q: ReturnType<typeof createEventQueue>): { time: number; event: QueueEvent }[] {
  const out: { time: number; event: QueueEvent }[] = [];
  for (let e = q.popLive(); e !== undefined; e = q.popLive()) out.push(e);
  return out;
}

function timerIds(entries: { event: QueueEvent }[]): string[] {
  return entries.map((e) => (e.event.kind === "TimerFired" ? e.event.id : `${e.event.kind}`));
}

describe("EventQueue", () => {
  it("is empty when created: peekTime and popLive return undefined", () => {
    const q = createEventQueue();
    expect(q.peekTime()).toBeUndefined();
    expect(q.popLive()).toBeUndefined();
  });

  it("pops entries in ascending time order regardless of push order", () => {
    const q = createEventQueue();
    q.push([3_000, 1], timer("c"));
    q.push([1_000, 2], timer("a"));
    q.push([5_000, 3], timer("e"));
    q.push([2_000, 4], timer("b"));
    q.push([4_000, 5], timer("d"));

    expect(q.peekTime()).toBe(1_000);
    const out = drain(q);
    expect(out.map((e) => e.time)).toEqual([1_000, 2_000, 3_000, 4_000, 5_000]);
    expect(timerIds(out)).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("orders by (time, seq): time first, then seq", () => {
    const q = createEventQueue();
    q.push([2_000, 1], timer("t2-s1"));
    q.push([1_000, 9], timer("t1-s9"));
    q.push([1_000, 3], timer("t1-s3"));
    q.push([2_000, 0], timer("t2-s0"));

    expect(timerIds(drain(q))).toEqual(["t1-s3", "t1-s9", "t2-s0", "t2-s1"]);
  });

  it("A-ORD (b) assumption: keys from AOrdFifo.keyFor give FIFO order among events at one instant", () => {
    const q = createEventQueue();
    const now = 7_000;
    const ids = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth"];
    ids.forEach((id, seq) => q.push(AOrdFifo.keyFor(now, seq), timer(id)));

    const out = drain(q);
    expect(out.every((e) => e.time === now)).toBe(true);
    expect(timerIds(out)).toEqual(ids);
  });

  it("A-ORD (b) assumption: FIFO at one instant holds when pushes interleave with pops", () => {
    const q = createEventQueue();
    let seq = 0;
    q.push(AOrdFifo.keyFor(0, seq++), timer("a"));
    q.push(AOrdFifo.keyFor(0, seq++), timer("b"));
    expect(timerIds([q.popLive()!])).toEqual(["a"]);
    q.push(AOrdFifo.keyFor(0, seq++), timer("c"));
    q.push(AOrdFifo.keyFor(0, seq++), timer("d"));
    expect(timerIds(drain(q))).toEqual(["b", "c", "d"]);
  });

  it("R-22 assumption (follows A-ORD (b)): a timer and a state event at one instant are ordered by seq only, not by kind", () => {
    const q = createEventQueue();
    q.push(AOrdFifo.keyFor(1_000, 1), stateChanged("light.hall", "on"));
    q.push(AOrdFifo.keyFor(1_000, 2), timer("t1"));
    q.push(AOrdFifo.keyFor(1_000, 3), stateChanged("light.hall", "off"));

    const first = drain(q).map((e) => e.event.kind);
    expect(first).toEqual(["StateChanged", "TimerFired", "StateChanged"]);

    const q2 = createEventQueue();
    q2.push(AOrdFifo.keyFor(1_000, 1), timer("t1"));
    q2.push(AOrdFifo.keyFor(1_000, 2), stateChanged("light.hall", "on"));
    expect(drain(q2).map((e) => e.event.kind)).toEqual(["TimerFired", "StateChanged"]);
  });

  it("returns the pushed event object unchanged", () => {
    const q = createEventQueue();
    const ev = stateChanged("binary_sensor.motion", "on");
    q.push([0, 0], ev);
    const popped = q.popLive();
    expect(popped).toEqual({ time: 0, event: ev });
    expect(popped!.event).toBe(ev);
  });

  it("peekTime does not remove the entry", () => {
    const q = createEventQueue();
    q.push([500, 0], timer("a"));
    expect(q.peekTime()).toBe(500);
    expect(q.peekTime()).toBe(500);
    expect(timerIds(drain(q))).toEqual(["a"]);
  });

  it("peekTime skips a cancelled head and reports the next live time", () => {
    const q = createEventQueue();
    const head = q.push([1_000, 0], timer("cancelled"));
    q.push([3_000, 1], timer("live"));
    q.cancel(head);

    expect(q.peekTime()).toBe(3_000);
    expect(timerIds(drain(q))).toEqual(["live"]);
  });

  it("peekTime skips several consecutive cancelled entries at the head", () => {
    const q = createEventQueue();
    const a = q.push([1_000, 0], timer("a"));
    const b = q.push([1_000, 1], timer("b"));
    const c = q.push([2_000, 2], timer("c"));
    q.push([9_000, 3], timer("d"));
    q.cancel(b);
    q.cancel(a);
    q.cancel(c);

    expect(q.peekTime()).toBe(9_000);
  });

  it("a cancelled entry is never returned and its time is never reported by peekTime", () => {
    const q = createEventQueue();
    q.push([1_000, 0], timer("a"));
    const mid = q.push([2_000, 1], timer("cancelled"));
    q.push([3_000, 2], timer("c"));
    q.cancel(mid);

    const seenTimes: number[] = [];
    const popped: { time: number; event: QueueEvent }[] = [];
    for (let t = q.peekTime(); t !== undefined; t = q.peekTime()) {
      seenTimes.push(t);
      popped.push(q.popLive()!);
    }

    expect(seenTimes).toEqual([1_000, 3_000]);
    expect(seenTimes).not.toContain(2_000);
    expect(timerIds(popped)).toEqual(["a", "c"]);
  });

  it("peekTime returns undefined when every entry is cancelled", () => {
    const q = createEventQueue();
    const a = q.push([1_000, 0], timer("a"));
    const b = q.push([2_000, 1], timer("b"));
    q.cancel(a);
    q.cancel(b);

    expect(q.peekTime()).toBeUndefined();
    expect(q.popLive()).toBeUndefined();
  });

  it("cancelling one of several same-instant entries keeps FIFO order of the rest (A-ORD (b) assumption)", () => {
    const q = createEventQueue();
    const tokens = ["a", "b", "c", "d"].map((id, seq) => q.push(AOrdFifo.keyFor(0, seq), timer(id)));
    q.cancel(tokens[1]!);

    expect(timerIds(drain(q))).toEqual(["a", "c", "d"]);
  });

  it("ignores unknown tokens and tokens that were already popped or cancelled", () => {
    const q = createEventQueue();
    const a = q.push([1_000, 0], timer("a"));
    const b = q.push([2_000, 1], timer("b"));
    q.push([3_000, 2], timer("c"));

    q.cancel(9_999);
    expect(timerIds([q.popLive()!])).toEqual(["a"]);
    q.cancel(a); // already popped: no effect
    q.cancel(b);
    q.cancel(b); // already cancelled: no effect

    expect(q.peekTime()).toBe(3_000);
    expect(timerIds(drain(q))).toEqual(["c"]);
  });

  it("returns a distinct token for every push", () => {
    const q = createEventQueue();
    const tokens = [0, 1, 2, 3, 4].map((seq) => q.push([0, seq], timer(`t${seq}`)));
    expect(new Set(tokens).size).toBe(tokens.length);
  });
});

import { describe, expect, it } from "vitest";
import { createEventQueue } from "../../src/sim/queue";
import { AOrdFifo } from "../../src/sim/ordering";
import { createTimerRegistry } from "../../src/sim/timers";
import type { WaitRecord } from "../../src/sim/types";

type WaitInput = Omit<WaitRecord, "kind" | "token">;

/** A fresh registry over a fresh queue, with a local monotone seq counter. */
function setup() {
  const queue = createEventQueue();
  let seq = 0;
  const timers = createTimerRegistry({ queue, ordering: AOrdFifo, nextSeq: () => seq++ });
  return { queue, timers };
}

function wait(overrides: Partial<WaitInput> = {}): WaitInput {
  return {
    automationIndex: 0,
    triggerIndex: 0,
    entityId: "binary_sensor.door",
    startedAt: 0,
    originStep: 0,
    hold: { holdKind: "stays", heldValue: "on" },
    ...overrides,
  };
}

describe("TimerRegistry", () => {
  it("allocates sequential ids t1, t2, ... shared by waits and delays", () => {
    const { timers } = setup();
    expect(timers.startWait(wait(), 5_000)).toBe("t1");
    expect(timers.startDelay(1, 10_000)).toBe("t2");
    expect(timers.startWait(wait({ entityId: "binary_sensor.window" }), 3_000)).toBe("t3");
    expect(timers.startDelay(2, 1_000)).toBe("t4");

    expect(timers.list().map((t) => t.id)).toEqual(["t1", "t2", "t3", "t4"]);
  });

  it("schedules a TimerFired event for each timer at its expiry time", () => {
    const { queue, timers } = setup();
    const w = timers.startWait(wait(), 5_000);
    const d = timers.startDelay(1, 2_000);

    expect(queue.peekTime()).toBe(2_000);
    expect(queue.popLive()).toEqual({ time: 2_000, event: { kind: "TimerFired", id: d } });
    expect(queue.popLive()).toEqual({ time: 5_000, event: { kind: "TimerFired", id: w } });
    expect(queue.popLive()).toBeUndefined();
  });

  it("R-04: starting a second wait for the same key keeps the first", () => {
    const { queue, timers } = setup();
    const first = timers.startWait(wait({ startedAt: 0 }), 5_000);
    const second = timers.startWait(wait({ startedAt: 2_000 }), 7_000);

    expect(timers.waitsFor("0:0:binary_sensor.door")).toEqual([first, second]);
    expect(timers.getWait(first)).toMatchObject({ kind: "wait", startedAt: 0 });
    expect(timers.getWait(second)).toMatchObject({ kind: "wait", startedAt: 2_000 });
    expect(queue.peekTime()).toBe(5_000);
  });

  it("R-34: a from-only wait (not_returned hold) stays pending next to a later wait on the same key", () => {
    const { timers } = setup();
    const hold = { holdKind: "not_returned", heldValue: "on" } as const;
    const first = timers.startWait(wait({ hold }), 5_000);
    const second = timers.startWait(wait({ hold, startedAt: 1_000 }), 6_000);

    expect(timers.waitsFor("0:0:binary_sensor.door")).toEqual([first, second]);
    expect(timers.getWait(first)?.hold).toEqual(hold);
  });

  it("cancelWait removes the queue entry, so peekTime no longer reports it (Requirement 2.6)", () => {
    const { queue, timers } = setup();
    const early = timers.startWait(wait(), 1_000);
    timers.startWait(wait({ entityId: "binary_sensor.window" }), 4_000);
    expect(queue.peekTime()).toBe(1_000);

    expect(timers.cancelWait(early)).toBe(true);
    expect(queue.peekTime()).toBe(4_000);
    expect(timers.getWait(early)).toBeUndefined();
    expect(timers.waitsFor("0:0:binary_sensor.door")).toEqual([]);
    expect(timers.waitsOnEntity("binary_sensor.door")).toEqual([]);
    expect(timers.list().map((t) => t.id)).not.toContain(early);
  });

  it("cancelWait returns false for an unknown id, an already cancelled wait and a delay id", () => {
    const { queue, timers } = setup();
    const w = timers.startWait(wait(), 1_000);
    const d = timers.startDelay(1, 2_000);

    expect(timers.cancelWait("t99")).toBe(false);
    expect(timers.cancelWait(w)).toBe(true);
    expect(timers.cancelWait(w)).toBe(false);
    expect(timers.cancelWait(d)).toBe(false);
    expect(queue.peekTime()).toBe(2_000);
  });

  it("R-16: cancelDelay removes the run's delay from the queue, so peekTime no longer reports it", () => {
    const { queue, timers } = setup();
    const d1 = timers.startDelay(1, 1_000);
    timers.startDelay(2, 3_000);
    expect(queue.peekTime()).toBe(1_000);

    expect(timers.cancelDelay(1)).toBe(true);
    expect(queue.peekTime()).toBe(3_000);
    expect(timers.take(d1)).toBeUndefined();
    expect(timers.cancelDelay(1)).toBe(false);
  });

  it("cancelDelay returns false for a run with no pending delay", () => {
    const { queue, timers } = setup();
    timers.startDelay(1, 1_000);
    expect(timers.cancelDelay(7)).toBe(false);
    expect(queue.peekTime()).toBe(1_000);
  });

  it("R-07: waitsOnEntity only lists waits on that entity, across automations and triggers, in start order", () => {
    const { timers } = setup();
    const a = timers.startWait(wait({ automationIndex: 0, triggerIndex: 0, entityId: "binary_sensor.door" }), 5_000);
    const b = timers.startWait(wait({ automationIndex: 0, triggerIndex: 0, entityId: "binary_sensor.window" }), 5_000);
    const c = timers.startWait(wait({ automationIndex: 1, triggerIndex: 2, entityId: "binary_sensor.door" }), 5_000);
    timers.startDelay(1, 5_000);

    expect(timers.waitsOnEntity("binary_sensor.door")).toEqual([a, c]);
    expect(timers.waitsOnEntity("binary_sensor.window")).toEqual([b]);
    expect(timers.waitsOnEntity("binary_sensor.motion")).toEqual([]);
    expect(timers.waitsFor("0:0:binary_sensor.door")).toEqual([a]);
    expect(timers.waitsFor("1:2:binary_sensor.door")).toEqual([c]);
  });

  it("waitsFor and waitsOnEntity return copies", () => {
    const { timers } = setup();
    const a = timers.startWait(wait(), 5_000);
    const byKey = timers.waitsFor("0:0:binary_sensor.door") as string[];
    const byEntity = timers.waitsOnEntity("binary_sensor.door") as string[];
    byKey.push("t99");
    byEntity.length = 0;

    expect(timers.waitsFor("0:0:binary_sensor.door")).toEqual([a]);
    expect(timers.waitsOnEntity("binary_sensor.door")).toEqual([a]);
  });

  it("take consumes a fired wait: returns its record once and removes its index entries", () => {
    const { queue, timers } = setup();
    const first = timers.startWait(wait(), 5_000);
    const second = timers.startWait(wait({ startedAt: 1_000 }), 6_000);

    const fired = queue.popLive();
    expect(fired?.event).toEqual({ kind: "TimerFired", id: first });

    const rec = timers.take(first);
    expect(rec).toMatchObject({ kind: "wait", automationIndex: 0, triggerIndex: 0, entityId: "binary_sensor.door" });
    expect(timers.take(first)).toBeUndefined();
    expect(timers.getWait(first)).toBeUndefined();
    expect(timers.waitsFor("0:0:binary_sensor.door")).toEqual([second]);
    expect(timers.waitsOnEntity("binary_sensor.door")).toEqual([second]);
    expect(timers.list().map((t) => t.id)).toEqual([second]);
  });

  it("take consumes a fired delay: returns its record once and cancelDelay then finds nothing", () => {
    const { queue, timers } = setup();
    const d = timers.startDelay(3, 2_000);
    queue.popLive();

    expect(timers.take(d)).toMatchObject({ kind: "delay", runId: 3 });
    expect(timers.take(d)).toBeUndefined();
    expect(timers.cancelDelay(3)).toBe(false);
    expect(timers.list()).toEqual([]);
  });

  it("take before the timer fires also removes its queue entry", () => {
    const { queue, timers } = setup();
    const w = timers.startWait(wait(), 1_000);
    timers.startDelay(1, 3_000);

    expect(timers.take(w)?.kind).toBe("wait");
    expect(queue.peekTime()).toBe(3_000);
  });

  it("take returns undefined for an unknown id", () => {
    const { timers } = setup();
    expect(timers.take("t1")).toBeUndefined();
    timers.startDelay(1, 1_000);
    expect(timers.take("t42")).toBeUndefined();
    expect(timers.take("not-a-timer")).toBeUndefined();
  });

  it("list reports pending timers in start order with their expiry times", () => {
    const { timers } = setup();
    const w = timers.startWait(wait(), 9_000);
    const d = timers.startDelay(4, 1_000);

    expect(timers.list().map(({ id, at, rec }) => ({ id, at, kind: rec.kind }))).toEqual([
      { id: w, at: 9_000, kind: "wait" },
      { id: d, at: 1_000, kind: "delay" },
    ]);
  });

  it("R-22 assumption (follows A-ORD (b)): a timer takes its queue order from the shared seq counter", () => {
    const queue = createEventQueue();
    let seq = 0;
    const nextSeq = () => seq++;
    const timers = createTimerRegistry({ queue, ordering: AOrdFifo, nextSeq });

    queue.push(AOrdFifo.keyFor(1_000, nextSeq()), {
      kind: "StateChanged",
      entityId: "light.hall",
      old: "off",
      new: "on",
      originStep: 0,
    });
    const t = timers.startDelay(1, 1_000);
    queue.push(AOrdFifo.keyFor(1_000, nextSeq()), {
      kind: "StateChanged",
      entityId: "light.hall",
      old: "on",
      new: "off",
      originStep: 1,
    });

    const kinds = [queue.popLive(), queue.popLive(), queue.popLive()].map((e) =>
      e?.event.kind === "TimerFired" ? e.event.id : e?.event.kind,
    );
    expect(kinds).toEqual(["StateChanged", t, "StateChanged"]);
  });
});

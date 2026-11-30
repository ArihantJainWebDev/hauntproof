import { describe, expect, it } from "vitest";
import { AOrdFifo, sortEntityIds } from "../../src/sim/ordering";
import { createEventQueue } from "../../src/sim/queue";
import type { QueueEvent } from "../../src/sim/types";

// Every ordering rule tested here is a Hauntproof assumption (A-ORD (b), A-ORD-3,
// R-20, R-22). Home Assistant documents no ordering for cascades, so these tests
// check the simulator's policy, not Home Assistant behaviour.

interface Match {
  automationIndex: number;
  triggerIndex: number;
  label: string;
}

function match(automationIndex: number, triggerIndex: number): Match {
  return { automationIndex, triggerIndex, label: `a${automationIndex}t${triggerIndex}` };
}

function timer(id: string): QueueEvent {
  return { kind: "TimerFired", id };
}

function stateChanged(entityId: string, next: string): QueueEvent {
  return { kind: "StateChanged", entityId, old: null, new: next, originStep: 0 };
}

function drain(q: ReturnType<typeof createEventQueue>): { time: number; event: QueueEvent }[] {
  const out: { time: number; event: QueueEvent }[] = [];
  for (let e = q.popLive(); e !== undefined; e = q.popLive()) out.push(e);
  return out;
}

function label(event: QueueEvent): string {
  if (event.kind === "TimerFired") return `timer:${event.id}`;
  if (event.kind === "StateChanged") return `state:${event.entityId}=${event.new}`;
  return event.kind;
}

describe("AOrdFifo ordering policy (assumptions, not Home Assistant facts)", () => {
  it('is named by the frozen Assumptions.ordering value "A-ORD-fifo"', () => {
    expect(AOrdFifo.id).toBe("A-ORD-fifo");
  });

  describe("keyFor", () => {
    it("A-ORD (b) assumption: keyFor returns [now, seq] unchanged", () => {
      expect(AOrdFifo.keyFor(0, 0)).toEqual([0, 0]);
      expect(AOrdFifo.keyFor(12_345, 67)).toEqual([12_345, 67]);
    });

    it("A-ORD (b) assumption: keyFor gives FIFO keys at one instant", () => {
      const now = 4_000;
      const keys = [0, 1, 2, 3, 4].map((seq) => AOrdFifo.keyFor(now, seq));

      // Same time component, order component strictly increasing with seq.
      expect(keys.every(([t]) => t === now)).toBe(true);
      for (let i = 1; i < keys.length; i++) {
        expect(keys[i]![1]).toBeGreaterThan(keys[i - 1]![1]);
      }

      // Pushed in reverse, the queue still pops them in seq (production) order.
      const q = createEventQueue();
      for (let seq = 4; seq >= 0; seq--) q.push(AOrdFifo.keyFor(now, seq), timer(`s${seq}`));
      expect(drain(q).map((e) => label(e.event))).toEqual([
        "timer:s0",
        "timer:s1",
        "timer:s2",
        "timer:s3",
        "timer:s4",
      ]);
    });

    it("A-ORD (b) assumption: an event at a later instant comes after every event at an earlier instant, whatever its seq", () => {
      const q = createEventQueue();
      q.push(AOrdFifo.keyFor(2_000, 0), timer("later-low-seq"));
      q.push(AOrdFifo.keyFor(1_000, 5), timer("earlier-high-seq"));
      expect(drain(q).map((e) => label(e.event))).toEqual(["timer:earlier-high-seq", "timer:later-low-seq"]);
    });
  });

  describe("orderMatches", () => {
    it("A-ORD-3 assumption: orderMatches keeps IR order (automation index, then trigger index)", () => {
      const inIrOrder = [match(0, 0), match(0, 2), match(1, 0), match(1, 1), match(3, 0)];
      const ordered = AOrdFifo.orderMatches(inIrOrder);
      expect(ordered.map((m) => m.label)).toEqual(["a0t0", "a0t2", "a1t0", "a1t1", "a3t0"]);
    });

    it("A-ORD-3 assumption: orderMatches returns a new array and does not mutate its input", () => {
      const input = [match(0, 0), match(2, 1)];
      const snapshot = input.map((m) => ({ ...m }));
      const ordered = AOrdFifo.orderMatches(input);

      expect(ordered).not.toBe(input);
      expect(ordered).toEqual(input);
      expect(input).toEqual(snapshot);

      ordered.pop();
      expect(input).toHaveLength(2);
    });

    it("A-ORD-3 assumption: orderMatches keeps the match objects and their extra fields", () => {
      const input = [match(1, 0), match(4, 3)];
      const ordered = AOrdFifo.orderMatches(input);
      expect(ordered[0]).toBe(input[0]);
      expect(ordered[1]).toBe(input[1]);
      expect(ordered[1]!.label).toBe("a4t3");
    });

    it("A-ORD-3 assumption: orderMatches handles zero and one match", () => {
      expect(AOrdFifo.orderMatches([])).toEqual([]);
      const single = [match(7, 2)];
      expect(AOrdFifo.orderMatches(single)).toEqual(single);
    });

    it("R-20 assumption (A-ORD-3): triggers matched by one event across automations start in automation index order", () => {
      // One event matches one trigger in each of automations 0, 2 and 5.
      const acrossAutomations = [match(0, 1), match(2, 0), match(5, 3)];
      const ordered = AOrdFifo.orderMatches(acrossAutomations);
      expect(ordered.map((m) => m.automationIndex)).toEqual([0, 2, 5]);
    });

    it("R-20 assumption (A-ORD-3): within one automation, matched triggers start in trigger index order", () => {
      const withinAutomations = [match(1, 0), match(1, 2), match(3, 0), match(3, 1)];
      const ordered = AOrdFifo.orderMatches(withinAutomations);
      expect(ordered.map((m) => [m.automationIndex, m.triggerIndex])).toEqual([
        [1, 0],
        [1, 2],
        [3, 0],
        [3, 1],
      ]);
    });
  });

  describe("R-22", () => {
    it("R-22 assumption (follows A-ORD (b)): a timer and a state event at one instant are ordered by seq only", () => {
      const now = 10_000;

      const q1 = createEventQueue();
      q1.push(AOrdFifo.keyFor(now, 1), timer("delay"));
      q1.push(AOrdFifo.keyFor(now, 2), stateChanged("light.hall", "on"));
      expect(drain(q1).map((e) => label(e.event))).toEqual(["timer:delay", "state:light.hall=on"]);

      const q2 = createEventQueue();
      q2.push(AOrdFifo.keyFor(now, 2), timer("delay"));
      q2.push(AOrdFifo.keyFor(now, 1), stateChanged("light.hall", "on"));
      expect(drain(q2).map((e) => label(e.event))).toEqual(["state:light.hall=on", "timer:delay"]);
    });

    it("R-22 assumption (follows A-ORD (b)): interleaved timers and state events at one instant come out in seq order, not grouped by kind", () => {
      const now = 3_000;
      const events: QueueEvent[] = [
        stateChanged("binary_sensor.motion", "on"),
        timer("for-wait"),
        stateChanged("light.hall", "on"),
        timer("delay"),
        stateChanged("light.hall", "off"),
      ];
      const q = createEventQueue();
      // Push in reverse so heap insertion order cannot explain the result.
      for (let seq = events.length - 1; seq >= 0; seq--) q.push(AOrdFifo.keyFor(now, seq), events[seq]!);

      const out = drain(q);
      expect(out.every((e) => e.time === now)).toBe(true);
      expect(out.map((e) => label(e.event))).toEqual(events.map(label));
    });
  });
});

describe("sortEntityIds (store initialisation order, not an A-ORD decision)", () => {
  it("sorts by UTF-16 code unit, independent of input order", () => {
    const ids = ["light.b", "Light.a", "binary_sensor.motion", "light.a", "lock.front"];
    const expected = ["Light.a", "binary_sensor.motion", "light.a", "light.b", "lock.front"];
    expect(sortEntityIds(ids)).toEqual(expected);
    expect(sortEntityIds(ids.slice().reverse())).toEqual(expected);
  });

  it("returns a new array and leaves the input unchanged", () => {
    const ids = ["switch.z", "input_boolean.a"];
    const sorted = sortEntityIds(ids);
    expect(sorted).not.toBe(ids);
    expect(ids).toEqual(["switch.z", "input_boolean.a"]);
    expect(sorted).toEqual(["input_boolean.a", "switch.z"]);
  });
});

import { describe, expect, it } from "vitest";
import { holdForStateTrigger, matchStateTrigger } from "../../src/sim/triggers/stateTrigger";
import { waitHolds } from "../../src/sim/triggers/waitHold";
import type { TransitionContext, TriggerAction, WaitHold } from "../../src/sim/types";
import type { StateTrigger } from "../../src/types";

// Register rows R-01, R-04, R-05, R-06, R-33 and R-34 are simulator assumptions
// taken from the design's register. These tests check the simulator's model of
// them at the pure layer; they do not test Home Assistant.

const ENTITY = "light.hall";

function trig(fields: Partial<Omit<StateTrigger, "kind" | "entityIds">> = {}): StateTrigger {
  return { kind: "state", entityIds: [ENTITY], ...fields };
}

function tr(old: string | null, next: string): TransitionContext {
  return { entityId: ENTITY, old, new: next };
}

/** Narrow a TriggerAction to start_wait, failing the test otherwise. */
function expectStartWait(a: TriggerAction): { forMs: number; hold: WaitHold } {
  expect(a.kind).toBe("start_wait");
  if (a.kind !== "start_wait") throw new Error("unreachable");
  return { forMs: a.forMs, hold: a.hold };
}

interface PendingWait {
  id: string;
  startedAt: number;
  due: number;
  hold: WaitHold;
}

/**
 * Minimal pure-layer driver for one trigger on one entity. For each change it
 * follows the R-36 step order (an assumption): first cancel every pending wait
 * whose `waitHolds` fails for the new state, then call `matchStateTrigger` and
 * add a wait for `start_wait`. A wait whose due time comes before the next
 * change (or at or before `untilMs`) fires. Times are virtual milliseconds.
 */
function play(t: StateTrigger, initial: string | null, changes: Array<[at: number, next: string]>, untilMs: number) {
  let current = initial;
  let pending: PendingWait[] = [];
  let n = 0;
  const fires: Array<{ id: string; at: number }> = [];
  const cancelled: string[] = [];
  const started: PendingWait[] = [];

  const expire = (isDue: (w: PendingWait) => boolean) => {
    const due = pending.filter(isDue).sort((a, b) => a.due - b.due);
    for (const w of due) fires.push({ id: w.id, at: w.due });
    pending = pending.filter((w) => !isDue(w));
  };

  for (const [at, next] of changes) {
    expire((w) => w.due < at);
    pending = pending.filter((w) => {
      const keep = waitHolds(w.hold, next);
      if (!keep) cancelled.push(w.id);
      return keep;
    });
    const act = matchStateTrigger(t, tr(current, next));
    if (act.kind === "start_wait") {
      const w: PendingWait = { id: `W${++n}`, startedAt: at, due: at + act.forMs, hold: act.hold };
      pending.push(w);
      started.push(w);
    }
    current = next;
  }
  expire((w) => w.due <= untilMs);
  return { fires, cancelled, started, pending };
}

describe("state trigger matching (simulator assumptions from the register)", () => {
  it("R-01: with only to set, a transition matches when the new state is listed", () => {
    const t = trig({ to: ["on"] });
    expect(matchStateTrigger(t, tr("off", "on")).kind).toBe("fire");
    expect(matchStateTrigger(t, tr("unavailable", "on")).kind).toBe("fire");
    expect(matchStateTrigger(t, tr("on", "off"))).toEqual({ kind: "none" });
  });

  it("R-01: with only from set, a transition matches when the old state is listed", () => {
    const t = trig({ from: ["on"] });
    expect(matchStateTrigger(t, tr("on", "off")).kind).toBe("fire");
    expect(matchStateTrigger(t, tr("on", "unavailable")).kind).toBe("fire");
    expect(matchStateTrigger(t, tr("off", "on"))).toEqual({ kind: "none" });
  });

  it("R-01: with from and to set, both must match", () => {
    const t = trig({ from: ["off"], to: ["on"] });
    expect(matchStateTrigger(t, tr("off", "on")).kind).toBe("fire");
    expect(matchStateTrigger(t, tr("unavailable", "on"))).toEqual({ kind: "none" });
    expect(matchStateTrigger(t, tr("off", "unavailable"))).toEqual({ kind: "none" });
  });

  it("R-01: a match without for fires with a description naming the entity and states", () => {
    const a = matchStateTrigger(trig({ to: ["on"] }), tr("off", "on"));
    expect(a.kind).toBe("fire");
    if (a.kind !== "fire") throw new Error("unreachable");
    expect(a.description).toContain(ENTITY);
    expect(a.description).toContain("off");
    expect(a.description).toContain("on");
  });

  it("R-01: a match with for starts a wait of the for duration and does not fire", () => {
    const w = expectStartWait(matchStateTrigger(trig({ to: ["on"], for: 5_000 }), tr("off", "on")));
    expect(w.forMs).toBe(5_000);
    expect(w.hold).toEqual({ holdKind: "stays", heldValue: "on" });
  });

  it("R-33: absent old state never matches a trigger with from", () => {
    expect(matchStateTrigger(trig({ from: ["on"] }), tr(null, "off"))).toEqual({ kind: "none" });
    expect(matchStateTrigger(trig({ from: ["off"], to: ["on"] }), tr(null, "on"))).toEqual({ kind: "none" });
    expect(matchStateTrigger(trig({ from: ["on"], for: 5_000 }), tr(null, "off"))).toEqual({ kind: "none" });
    // Without from, an absent old state does not block a match.
    expect(matchStateTrigger(trig({ to: ["on"] }), tr(null, "on")).kind).toBe("fire");
  });

  it("R-04: to [a, b] without from, a → b restarts the wait", () => {
    const t = trig({ to: ["a", "b"], for: 5_000 });
    const first = expectStartWait(matchStateTrigger(t, tr("x", "a")));
    expect(first.hold).toEqual({ holdKind: "stays", heldValue: "a" });

    // a → b: the old wait's hold fails, and the transition starts a new wait.
    expect(waitHolds(first.hold, "b")).toBe(false);
    const second = expectStartWait(matchStateTrigger(t, tr("a", "b")));
    expect(second).toEqual({ forMs: 5_000, hold: { holdKind: "stays", heldValue: "b" } });
  });

  it("R-04: from x, to [a, b], a → b cancels the wait and starts none", () => {
    const t = trig({ from: ["x"], to: ["a", "b"], for: 5_000 });
    const first = expectStartWait(matchStateTrigger(t, tr("x", "a")));
    expect(first.hold).toEqual({ holdKind: "stays", heldValue: "a" });

    // a → b: the old wait's hold fails, and old state a is not in from, so no new wait.
    expect(waitHolds(first.hold, "b")).toBe(false);
    expect(matchStateTrigger(t, tr("a", "b"))).toEqual({ kind: "none" });
  });

  it("R-05: with a single to state, leaving cancels the wait and returning gives a fresh stays wait", () => {
    const t = trig({ to: ["on"], for: 5_000 });
    const first = expectStartWait(matchStateTrigger(t, tr("off", "on")));
    expect(waitHolds(first.hold, "on")).toBe(true);

    // Leave: the hold fails and the transition does not match.
    expect(waitHolds(first.hold, "off")).toBe(false);
    expect(matchStateTrigger(t, tr("on", "off"))).toEqual({ kind: "none" });

    // Return: a new wait of the full for duration.
    const fresh = expectStartWait(matchStateTrigger(t, tr("off", "on")));
    expect(fresh).toEqual({ forMs: 5_000, hold: { holdKind: "stays", heldValue: "on" } });

    // S3 shape (open t0, close t3, open t4, for 5 s) through the driver: fires at t9, not t5.
    const run = play(t, "off", [[0, "on"], [3_000, "off"], [4_000, "on"]], 20_000);
    expect(run.cancelled).toEqual(["W1"]);
    expect(run.fires).toEqual([{ id: "W2", at: 9_000 }]);
  });

  it("R-06: with neither from nor to, every change matches and restarts the wait", () => {
    const fireT = trig();
    for (const [old, next] of [["off", "on"], ["on", "off"], ["on", "unavailable"], [null, "on"]] as const) {
      expect(matchStateTrigger(fireT, tr(old, next)).kind).toBe("fire");
    }

    const t = trig({ for: 5_000 });
    const first = expectStartWait(matchStateTrigger(t, tr("off", "on")));
    expect(first.hold).toEqual({ holdKind: "stays", heldValue: "on" });
    expect(waitHolds(first.hold, "unavailable")).toBe(false);
    const second = expectStartWait(matchStateTrigger(t, tr("on", "unavailable")));
    expect(second.hold).toEqual({ holdKind: "stays", heldValue: "unavailable" });

    const run = play(t, "off", [[0, "on"], [2_000, "unavailable"], [3_000, "off"]], 20_000);
    expect(run.cancelled).toEqual(["W1", "W2"]);
    expect(run.fires).toEqual([{ id: "W3", at: 8_000 }]);
  });

  it("R-34: from-only wait survives on → off → unavailable and fires at start + for", () => {
    const t = trig({ from: ["on"], for: 5_000 });
    const w = expectStartWait(matchStateTrigger(t, tr("on", "off")));
    expect(w.hold).toEqual({ holdKind: "not_returned", heldValue: "on" });
    expect(holdForStateTrigger(t, tr("on", "off"))).toEqual(w.hold);

    // off → unavailable: no match (old off is not in from) and the hold still holds.
    expect(matchStateTrigger(t, tr("off", "unavailable"))).toEqual({ kind: "none" });
    expect(waitHolds(w.hold, "unavailable")).toBe(true);

    const run = play(t, "on", [[0, "off"], [2_000, "unavailable"]], 20_000);
    expect(run.cancelled).toEqual([]);
    expect(run.started.map((s) => s.id)).toEqual(["W1"]);
    expect(run.fires).toEqual([{ id: "W1", at: 5_000 }]);
  });

  it("R-34: from-only wait is cancelled when the entity returns to the state it left", () => {
    const t = trig({ from: ["on"], for: 5_000 });
    const w = expectStartWait(matchStateTrigger(t, tr("on", "off")));

    // off → on: the hold fails, and old off is not in from, so no new wait.
    expect(waitHolds(w.hold, "on")).toBe(false);
    expect(matchStateTrigger(t, tr("off", "on"))).toEqual({ kind: "none" });

    const run = play(t, "on", [[0, "off"], [2_000, "on"]], 20_000);
    expect(run.cancelled).toEqual(["W1"]);
    expect(run.fires).toEqual([]);
    expect(run.pending).toEqual([]);
  });

  it("R-34: overlapping waits for from [on, dim] both fire", () => {
    const t = trig({ from: ["on", "dim"], for: 5_000 });

    // on → off starts W1 (not_returned on).
    const w1 = expectStartWait(matchStateTrigger(t, tr("on", "off")));
    expect(w1.hold).toEqual({ holdKind: "not_returned", heldValue: "on" });
    // off → dim keeps W1 and does not match.
    expect(waitHolds(w1.hold, "dim")).toBe(true);
    expect(matchStateTrigger(t, tr("off", "dim"))).toEqual({ kind: "none" });
    // dim → off keeps W1 and starts W2 (not_returned dim).
    expect(waitHolds(w1.hold, "off")).toBe(true);
    const w2 = expectStartWait(matchStateTrigger(t, tr("dim", "off")));
    expect(w2.hold).toEqual({ holdKind: "not_returned", heldValue: "dim" });

    const run = play(t, "on", [[0, "off"], [1_000, "dim"], [2_000, "off"]], 20_000);
    expect(run.cancelled).toEqual([]);
    expect(run.fires).toEqual([
      { id: "W1", at: 5_000 },
      { id: "W2", at: 7_000 },
    ]);
  });
});

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { classifyNumeric } from "../../src/sim/numeric";
import { matchNumericTrigger } from "../../src/sim/triggers/numericTrigger";
import { waitHolds } from "../../src/sim/triggers/waitHold";
import type { NumericStep, TriggerAction, WaitHold } from "../../src/sim/types";
import type { NumericStateTrigger } from "../../src/types";
import { fcConfig } from "../helpers/fc";

// Register rows R-08, R-09, R-10 and R-11 are marked Verified (HA source) in design.md.
// R-40's classification rules are Verified (HA source); that parseHaFloat reproduces
// CPython float() is an assumption. Tests here cover the pure layer only.

const ENTITY = "sensor.living_room_lux";
const above300: NumericStateTrigger = { kind: "numeric_state", entityIds: [ENTITY], above: 300 };
const above300for5s: NumericStateTrigger = { ...above300, for: 5_000 };

/** Initial armed flag as design.md R-09 specifies for createSimulator: armed iff the initial state is no_match. */
function initialArmed(t: NumericStateTrigger, initial: string): boolean {
  return classifyNumeric(initial, t.above, t.below) === "no_match";
}

interface PendingWait {
  startedAt: number;
  expiresAt: number;
  hold: WaitHold;
}

/** State of one (automation, trigger, entity) key: the armed flag and at most one pending wait. */
interface KeyState {
  armed: boolean;
  last: string;
  wait?: PendingWait;
}

interface Observation {
  state: KeyState;
  action: TriggerAction;
  cancelled: boolean;
}

/**
 * Applies one state change to one key with the pure functions, in the order of
 * design.md's onStateChanged (R-36): first the pending wait's hold is checked against
 * the new value (step 2), then matchNumericTrigger runs (step 3). A wait started in
 * step 3 is not checked against the event that started it.
 */
function observe(t: NumericStateTrigger, s: KeyState, at: number, value: string): Observation {
  let wait = s.wait;
  let cancelled = false;
  if (wait !== undefined && !waitHolds(wait.hold, value)) {
    wait = undefined;
    cancelled = true;
  }
  const step = matchNumericTrigger(t, { entityId: ENTITY, old: s.last, new: value }, s.armed);
  if (step.action.kind === "start_wait") {
    wait = { startedAt: at, expiresAt: at + step.action.forMs, hold: step.action.hold };
  }
  return { state: { armed: step.armed, last: value, wait }, action: step.action, cancelled };
}

function start(t: NumericStateTrigger, initial: string): KeyState {
  return { armed: initialArmed(t, initial), last: initial };
}

describe("numeric_state crossing by armed flag (R-08)", () => {
  it("R-08: the old value is never read (same result for any c.old)", () => {
    const value = fc.oneof(
      fc.constantFrom("unknown", "unavailable", "abc", "nan", "inf", "-Infinity", "", "1_000", " 42 "),
      fc.double({ noNaN: false }).map(String),
      fc.integer({ min: -1_000, max: 1_000 }).map(String),
      fc.string({ maxLength: 8 }),
    );
    const threshold = fc.option(fc.integer({ min: -500, max: 500 }), { nil: undefined });
    const forMs = fc.option(fc.integer({ min: 0, max: 600_000 }), { nil: undefined });
    fc.assert(
      fc.property(
        threshold,
        threshold,
        forMs,
        value,
        fc.option(value, { nil: null }),
        fc.option(value, { nil: null }),
        fc.boolean(),
        (above, below, forValue, next, oldA, oldB, armed) => {
          const t: NumericStateTrigger = { kind: "numeric_state", entityIds: [ENTITY], above, below, for: forValue };
          const a: NumericStep = matchNumericTrigger(t, { entityId: ENTITY, old: oldA, new: next }, armed);
          const b: NumericStep = matchNumericTrigger(t, { entityId: ENTITY, old: oldB, new: next }, armed);
          expect(a).toStrictEqual(b);
        },
      ),
      fcConfig,
    );
  });

  it("R-08: above 300 from initial unknown: 400 fires, 350 nothing, 280 arms, 330 fires", () => {
    let s = start(above300, "unknown");
    expect(s.armed).toBe(true);

    let o = observe(above300, s, 0, "400");
    expect(o.action.kind).toBe("fire");
    expect(o.state.armed).toBe(false);
    s = o.state;

    o = observe(above300, s, 1_000, "350");
    expect(o.action).toStrictEqual({ kind: "none" });
    expect(o.state.armed).toBe(false);
    s = o.state;

    o = observe(above300, s, 2_000, "280");
    expect(o.action).toStrictEqual({ kind: "none" });
    expect(o.state.armed).toBe(true);
    s = o.state;

    o = observe(above300, s, 3_000, "330");
    expect(o.action.kind).toBe("fire");
    expect(o.state.armed).toBe(false);
  });

  it("R-08: above 300 from initial 400 is not armed: 350 nothing, 280 arms, 330 fires", () => {
    let s = start(above300, "400");
    expect(s.armed).toBe(false);

    let o = observe(above300, s, 0, "350");
    expect(o.action).toStrictEqual({ kind: "none" });
    expect(o.state.armed).toBe(false);
    s = o.state;

    o = observe(above300, s, 1_000, "280");
    expect(o.action).toStrictEqual({ kind: "none" });
    expect(o.state.armed).toBe(true);
    s = o.state;

    o = observe(above300, s, 2_000, "330");
    expect(o.action.kind).toBe("fire");
    expect(o.state.armed).toBe(false);
  });
});

describe("numeric_state non-numeric values (R-09)", () => {
  it("R-09: abc between two in-range values does not cause a second fire", () => {
    let s = start(above300, "280");
    expect(s.armed).toBe(true);

    let o = observe(above300, s, 0, "400");
    expect(o.action.kind).toBe("fire");
    s = o.state;

    o = observe(above300, s, 1_000, "abc");
    expect(o.action).toStrictEqual({ kind: "none" });
    expect(o.state.armed).toBe(false);
    s = o.state;

    o = observe(above300, s, 2_000, "400");
    expect(o.action).toStrictEqual({ kind: "none" });
    expect(o.state.armed).toBe(false);
  });

  it("R-09: abc after an out-of-range value leaves the entity armed, so the next in-range value fires", () => {
    let s = start(above300, "unknown");
    let o = observe(above300, s, 0, "280");
    expect(o.state.armed).toBe(true);
    s = o.state;

    o = observe(above300, s, 1_000, "abc");
    expect(o.action).toStrictEqual({ kind: "none" });
    expect(o.state.armed).toBe(true);
    s = o.state;

    o = observe(above300, s, 2_000, "400");
    expect(o.action.kind).toBe("fire");
    expect(o.state.armed).toBe(false);
  });
});

describe("numeric_state thresholds and nan (R-10, R-40)", () => {
  it("R-10: a value equal to the threshold does not match", () => {
    for (const armed of [true, false]) {
      const step = matchNumericTrigger(above300, { entityId: ENTITY, old: "400", new: "300" }, armed);
      expect(step).toStrictEqual({ armed: true, action: { kind: "none" } });
    }
  });

  it("R-40: nan matches", () => {
    const armedStep = matchNumericTrigger(above300, { entityId: ENTITY, old: "280", new: "nan" }, true);
    expect(armedStep.action.kind).toBe("fire");
    expect(armedStep.armed).toBe(false);

    const disarmedStep = matchNumericTrigger(above300, { entityId: ENTITY, old: "400", new: "nan" }, false);
    expect(disarmedStep).toStrictEqual({ armed: false, action: { kind: "none" } });
  });
});

describe("numeric_state with for (R-11)", () => {
  it("R-11: in-range changes during a for wait do not restart it", () => {
    let s = start(above300for5s, "280");
    let o = observe(above300for5s, s, 0, "400");
    expect(o.action).toStrictEqual({
      kind: "start_wait",
      forMs: 5_000,
      hold: { holdKind: "in_range", above: 300, below: undefined },
    });
    expect(o.state.armed).toBe(false);
    s = o.state;

    o = observe(above300for5s, s, 2_000, "350");
    expect(o.cancelled).toBe(false);
    expect(o.action).toStrictEqual({ kind: "none" });
    expect(o.state.wait).toStrictEqual(s.wait);
    expect(o.state.wait?.expiresAt).toBe(5_000);
  });

  it("R-11: abc during a for wait cancels it, and the next in-range value starts no wait unless re-armed", () => {
    let s = start(above300for5s, "280");
    let o = observe(above300for5s, s, 0, "400");
    expect(o.action.kind).toBe("start_wait");
    s = o.state;

    o = observe(above300for5s, s, 2_000, "abc");
    expect(o.cancelled).toBe(true);
    expect(o.state.wait).toBeUndefined();
    expect(o.state.armed).toBe(false);
    s = o.state;

    o = observe(above300for5s, s, 3_000, "400");
    expect(o.action).toStrictEqual({ kind: "none" });
    expect(o.state.wait).toBeUndefined();
    s = o.state;

    // Re-arming needs a no_match value; only then does an in-range value start a wait.
    o = observe(above300for5s, s, 4_000, "280");
    expect(o.state.armed).toBe(true);
    s = o.state;

    o = observe(above300for5s, s, 5_000, "400");
    expect(o.action.kind).toBe("start_wait");
    expect(o.state.wait?.expiresAt).toBe(10_000);
  });

  it("R-11: numeric in_range wait is cancelled on leaving the range and not restarted by in-range changes", () => {
    let s = start(above300for5s, "280");
    let o = observe(above300for5s, s, 0, "400");
    s = o.state;
    const original = s.wait;
    expect(original?.startedAt).toBe(0);

    o = observe(above300for5s, s, 1_000, "320");
    expect(o.action).toStrictEqual({ kind: "none" });
    expect(o.state.wait).toStrictEqual(original);
    s = o.state;

    // 300 equals the threshold, so it is no_match (R-10): the hold fails and the entity re-arms.
    o = observe(above300for5s, s, 2_000, "300");
    expect(o.cancelled).toBe(true);
    expect(o.state.wait).toBeUndefined();
    expect(o.state.armed).toBe(true);
    expect(o.action).toStrictEqual({ kind: "none" });
  });

  it("R-11: unavailable during a for wait cancels it and re-arms, so the next in-range value starts a new wait", () => {
    let s = start(above300for5s, "280");
    let o = observe(above300for5s, s, 0, "400");
    s = o.state;

    o = observe(above300for5s, s, 2_000, "unavailable");
    expect(o.cancelled).toBe(true);
    expect(o.state.wait).toBeUndefined();
    expect(o.state.armed).toBe(true);
    s = o.state;

    o = observe(above300for5s, s, 3_000, "400");
    expect(o.action.kind).toBe("start_wait");
    expect(o.state.armed).toBe(false);
    expect(o.state.wait?.startedAt).toBe(3_000);
    expect(o.state.wait?.expiresAt).toBe(8_000);
  });
});

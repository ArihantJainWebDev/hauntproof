import { describe, expect, it } from "vitest";
import {
  evaluateConditions,
  OPAQUE_CONDITION_DESCRIPTION,
  opaqueConditionKey,
  type ConditionContext,
} from "../../src/sim/conditions";
import { seededChoice } from "../../src/sim/seededChoice";
import type { Automation, Condition } from "../../src/types";

// Register rows exercised here (.kiro/specs/temporal-simulator/design.md):
// - R-38 is inferred from HA condition docs (HA source not checked): left-to-right
//   short-circuit, `not` true when no child is true.
// - R-39a: `unknown`/`unavailable` giving false is from HA source; treating a raised
//   error (non-numeric value, missing entity) as a plain false leaf is our assumption.
// - R-39b is an assumption: a `state` leaf on an absent entity compares against "".
// - R-24 is a design decision with no HA counterpart: opaque conditions are a keyed
//   seeded choice.

const AUTOMATION_ID = "automation.hall_light";

function automation(conditions: Condition[], id = AUTOMATION_ID): Automation {
  return { id, mode: "single", triggers: [], conditions, actions: [] };
}

interface Draw {
  key: string;
  occurrence: number;
}

/** A context with a fixed state table and a simulator-like per-key occurrence counter. */
function makeCtx(
  states: Record<string, string>,
  seed = 42,
  automationId = AUTOMATION_ID,
  counters: Map<string, number> = new Map(),
): { ctx: ConditionContext; draws: Draw[] } {
  const draws: Draw[] = [];
  const ctx: ConditionContext = {
    getState: (entityId) => (Object.hasOwn(states, entityId) ? states[entityId] : undefined),
    seed,
    automationId,
    nextOccurrence(key) {
      const occurrence = counters.get(key) ?? 0;
      counters.set(key, occurrence + 1);
      draws.push({ key, occurrence });
      return occurrence;
    },
  };
  return { ctx, draws };
}

/** First seed in 0..999 for which the opaque choice for (key, occurrence) is `want`. */
function seedFor(key: string, occurrence: number, want: boolean): number {
  for (let seed = 0; seed < 1000; seed += 1) {
    if (seededChoice(seed, key, occurrence) === want) return seed;
  }
  throw new Error(`no seed in 0..999 gives ${want} for ${key}@${occurrence}`);
}

const opaque: Condition = { kind: "opaque", reason: "template condition" };
const motionOn: Condition = { kind: "state", entityId: "binary_sensor.motion", state: ["on"] };
const luxBelow50: Condition = { kind: "numeric_state", entityId: "sensor.lux", below: 50 };
const doorOpenOrUnlocked = (): Condition => ({
  kind: "or",
  conditions: [
    { kind: "state", entityId: "binary_sensor.door", state: ["on"] },
    { kind: "state", entityId: "lock.front", state: ["unlocked"] },
  ],
});

const passed = (results: { passed: boolean }[]): boolean[] => results.map((r) => r.passed);

describe("evaluateConditions: leaves", () => {
  it("an empty condition list passes and records nothing", () => {
    const { ctx, draws } = makeCtx({});
    expect(evaluateConditions(automation([]), ctx)).toEqual({ passed: true, results: [] });
    expect(draws).toEqual([]);
  });

  it("state leaf passes when the current state is one of the listed states", () => {
    const cond: Condition = { kind: "state", entityId: "light.hall", state: ["on", "dim"] };
    for (const [state, want] of [
      ["on", true],
      ["dim", true],
      ["off", false],
    ] as const) {
      const { ctx } = makeCtx({ "light.hall": state });
      const out = evaluateConditions(automation([cond]), ctx);
      expect(out.passed, state).toBe(want);
      expect(out.results).toHaveLength(1);
      expect(out.results[0]!.passed).toBe(want);
      expect(out.results[0]!.description).toContain("light.hall");
    }
  });

  it("numeric_state leaf passes only strictly inside the thresholds", () => {
    const cond: Condition = { kind: "numeric_state", entityId: "sensor.lux", above: 50, below: 300 };
    for (const [state, want] of [
      ["51", true],
      ["299.5", true],
      ["50", false],
      ["300", false],
      ["10", false],
      ["400", false],
    ] as const) {
      const { ctx } = makeCtx({ "sensor.lux": state });
      const out = evaluateConditions(automation([cond]), ctx);
      expect(out.passed, state).toBe(want);
      expect(out.results).toHaveLength(1);
      expect(out.results[0]!.passed).toBe(want);
      expect(out.results[0]!.description).toContain("sensor.lux");
    }
  });

  it("R-24: an opaque leaf records the seeded choice for its key under the fixed description", () => {
    const key = opaqueConditionKey(AUTOMATION_ID, "0");
    for (const want of [true, false]) {
      const seed = seedFor(key, 0, want);
      const { ctx, draws } = makeCtx({}, seed);
      const out = evaluateConditions(automation([opaque]), ctx);
      expect(out).toEqual({
        passed: want,
        results: [{ description: OPAQUE_CONDITION_DESCRIPTION, passed: want }],
      });
      expect(draws).toEqual([{ key, occurrence: 0 }]);
    }
  });
});

describe("evaluateConditions: combinators (assumption R-38)", () => {
  const on = (id: string): Condition => ({ kind: "state", entityId: id, state: ["on"] });
  const states = { "x.t1": "on", "x.t2": "on", "x.f1": "off", "x.f2": "off" };

  it("R-38: and passes only when every child passes", () => {
    const { ctx } = makeCtx(states);
    expect(evaluateConditions(automation([{ kind: "and", conditions: [on("x.t1"), on("x.t2")] }]), ctx).passed).toBe(true);
    expect(evaluateConditions(automation([{ kind: "and", conditions: [on("x.t1"), on("x.f1")] }]), ctx).passed).toBe(false);
  });

  it("R-38: or passes when any child passes", () => {
    const { ctx } = makeCtx(states);
    expect(evaluateConditions(automation([{ kind: "or", conditions: [on("x.f1"), on("x.t1")] }]), ctx).passed).toBe(true);
    expect(evaluateConditions(automation([{ kind: "or", conditions: [on("x.f1"), on("x.f2")] }]), ctx).passed).toBe(false);
  });

  it("R-38: not is true when no child is true, false when any child is true", () => {
    const { ctx } = makeCtx(states);
    const notOf = (...c: Condition[]): Condition[] => [{ kind: "not", conditions: c }];
    expect(evaluateConditions(automation(notOf(on("x.f1"), on("x.f2"))), ctx).passed).toBe(true);
    expect(evaluateConditions(automation(notOf(on("x.f1"), on("x.t1"))), ctx).passed).toBe(false);
    expect(evaluateConditions(automation(notOf(on("x.t1"))), ctx).passed).toBe(false);
  });

  it("R-38: empty and and not pass, empty or fails, and none records a result", () => {
    const { ctx } = makeCtx({});
    for (const [kind, want] of [
      ["and", true],
      ["or", false],
      ["not", true],
    ] as const) {
      expect(evaluateConditions(automation([{ kind, conditions: [] }]), ctx), kind).toEqual({
        passed: want,
        results: [],
      });
    }
  });

  it("R-38: the top-level list stops at the first failure; later leaves are not recorded and draw nothing", () => {
    const { ctx, draws } = makeCtx({ "binary_sensor.motion": "off", "sensor.lux": "10" });
    const out = evaluateConditions(automation([luxBelow50, motionOn, opaque, luxBelow50]), ctx);
    expect(out.passed).toBe(false);
    expect(passed(out.results)).toEqual([true, false]);
    expect(draws).toEqual([]);
  });

  it("R-38: and stops at the first failing child; a later opaque child draws no seeded choice", () => {
    const { ctx, draws } = makeCtx({ "binary_sensor.motion": "off" });
    const out = evaluateConditions(automation([{ kind: "and", conditions: [motionOn, opaque] }]), ctx);
    expect(out.passed).toBe(false);
    expect(passed(out.results)).toEqual([false]);
    expect(draws).toEqual([]);
  });

  it("R-38: or stops at the first passing child; a later opaque child draws no seeded choice", () => {
    const { ctx, draws } = makeCtx({ "binary_sensor.motion": "on" });
    const out = evaluateConditions(automation([{ kind: "or", conditions: [motionOn, opaque] }]), ctx);
    expect(out.passed).toBe(true);
    expect(passed(out.results)).toEqual([true]);
    expect(draws).toEqual([]);
  });

  it("R-38: not stops at the first true child; a later opaque child draws no seeded choice", () => {
    const { ctx, draws } = makeCtx({ "binary_sensor.motion": "on" });
    const out = evaluateConditions(automation([{ kind: "not", conditions: [motionOn, opaque] }]), ctx);
    expect(out.passed).toBe(false);
    expect(passed(out.results)).toEqual([true]);
    expect(draws).toEqual([]);
  });

  it("R-38: children are evaluated and recorded left to right until the deciding child", () => {
    const { ctx } = makeCtx({
      "binary_sensor.door": "off",
      "lock.front": "unlocked",
      "binary_sensor.motion": "off",
      "sensor.lux": "10",
    });
    const out = evaluateConditions(
      automation([luxBelow50, doorOpenOrUnlocked(), { kind: "not", conditions: [motionOn] }]),
      ctx,
    );
    expect(out.passed).toBe(true);
    const order = ["sensor.lux", "binary_sensor.door", "lock.front", "binary_sensor.motion"];
    expect(out.results).toHaveLength(order.length);
    order.forEach((entityId, i) => expect(out.results[i]!.description).toContain(entityId));
    expect(passed(out.results)).toEqual([true, false, true, false]);
  });
});

describe("evaluateConditions: missing and non-numeric values (R-39a, R-39b)", () => {
  const above5: Condition = { kind: "numeric_state", entityId: "sensor.lux", above: 5 };

  it("R-39a: numeric_state on unknown and unavailable gives false", () => {
    for (const state of ["unknown", "unavailable"]) {
      const { ctx } = makeCtx({ "sensor.lux": state });
      const out = evaluateConditions(automation([above5]), ctx);
      expect(out.passed, state).toBe(false);
      expect(passed(out.results)).toEqual([false]);
    }
  });

  it('R-39a: a non-numeric value such as "abc" fails the leaf (assumed propagation: plain false)', () => {
    const { ctx } = makeCtx({ "sensor.lux": "abc" });
    const out = evaluateConditions(automation([above5]), ctx);
    expect(out.passed).toBe(false);
    expect(passed(out.results)).toEqual([false]);
  });

  it("R-39a: a missing entity fails the numeric_state leaf (assumed propagation: plain false)", () => {
    const { ctx } = makeCtx({});
    const out = evaluateConditions(automation([above5]), ctx);
    expect(out.passed).toBe(false);
    expect(passed(out.results)).toEqual([false]);
  });

  it("R-39a: a failed numeric_state leaf under not counts as a child that is not true (assumption)", () => {
    const cases: Record<string, string>[] = [{ "sensor.lux": "abc" }, { "sensor.lux": "unavailable" }, {}];
    for (const states of cases) {
      const { ctx } = makeCtx(states);
      const out = evaluateConditions(automation([{ kind: "not", conditions: [above5] }]), ctx);
      expect(out.passed, JSON.stringify(states)).toBe(true);
      expect(passed(out.results)).toEqual([false]);
    }
  });

  it("R-39a: evaluation continues past a failed numeric_state leaf as for any false leaf (assumption)", () => {
    const { ctx } = makeCtx({ "sensor.lux": "abc", "binary_sensor.motion": "on" });
    const out = evaluateConditions(automation([{ kind: "or", conditions: [above5, motionOn] }]), ctx);
    expect(out.passed).toBe(true);
    expect(passed(out.results)).toEqual([false, true]);
  });

  it("R-39b: a state condition on an absent entity fails", () => {
    const { ctx } = makeCtx({});
    for (const state of [["on"], ["off"], ["unknown"], ["unavailable"]]) {
      const out = evaluateConditions(
        automation([{ kind: "state", entityId: "binary_sensor.missing", state }]),
        ctx,
      );
      expect(out.passed, state.join()).toBe(false);
      expect(passed(out.results)).toEqual([false]);
    }
  });
});

describe("evaluateConditions: opaque keys and occurrences (design decision R-24)", () => {
  it('R-24: the key is "<automationId>#<conditionPath>"', () => {
    expect(opaqueConditionKey("automation.hall_light", "2.0")).toBe("automation.hall_light#2.0");
    expect(opaqueConditionKey("a", "0")).toBe("a#0");
  });

  it("R-24: top-level paths are indices and nested paths append .<i>", () => {
    // Make every non-opaque leaf the non-deciding value so all opaque nodes are reached:
    // and children pass, or children fail, not children fail.
    const { ctx, draws } = makeCtx({ "binary_sensor.motion": "on" });
    const tree: Condition[] = [
      motionOn, // 0
      opaque, // 1
      { kind: "and", conditions: [motionOn, opaque] }, // 2.1
      {
        kind: "not",
        conditions: [{ kind: "or", conditions: [opaque, { kind: "and", conditions: [opaque] }] }],
      }, // 3.0.0 and 3.0.1.0
    ];
    // Short-circuiting depends on the drawn values, so check only that the keys that
    // were drawn are a prefix of the expected left-to-right order.
    evaluateConditions(automation(tree), ctx);
    const expected = ["1", "2.1", "3.0.0", "3.0.1.0"].map((p) => opaqueConditionKey(AUTOMATION_ID, p));
    expect(draws.map((d) => d.key)).toEqual(expected.slice(0, draws.length));

    // With a seed that makes every one of these opaque draws reach the next, all four are drawn.
    let full: Draw[] | undefined;
    for (let seed = 0; seed < 5000 && full === undefined; seed += 1) {
      // Reaching all four needs: 1 true, 2.1 true, 3.0.0 false, 3.0.1.0 false.
      const wants = [true, true, false, false];
      if (expected.every((k, i) => seededChoice(seed, k, 0) === wants[i])) {
        const run = makeCtx({ "binary_sensor.motion": "on" }, seed);
        const out = evaluateConditions(automation(tree), run.ctx);
        expect(out.passed, `seed=${seed}`).toBe(true);
        full = run.draws;
      }
    }
    expect(full, "no seed in 0..4999 reaches every opaque node").toBeDefined();
    expect(full).toEqual(expected.map((key) => ({ key, occurrence: 0 })));
  });

  it("R-24: the automation id is the first part of the key", () => {
    const { ctx, draws } = makeCtx({}, 7, "automation.lux_off");
    evaluateConditions(automation([opaque], "automation.lux_off"), ctx);
    expect(draws).toEqual([{ key: "automation.lux_off#0", occurrence: 0 }]);
  });

  it("R-24: the same key and occurrence give the same result", () => {
    const key = opaqueConditionKey(AUTOMATION_ID, "0");
    for (const seed of [0, 1, 42, 123_456_789]) {
      for (let occurrence = 0; occurrence < 16; occurrence += 1) {
        const fixed = (): ConditionContext => ({
          getState: () => undefined,
          seed,
          automationId: AUTOMATION_ID,
          nextOccurrence: () => occurrence,
        });
        const a = evaluateConditions(automation([opaque]), fixed());
        const b = evaluateConditions(automation([opaque]), fixed());
        expect(b, `seed=${seed} occ=${occurrence}`).toEqual(a);
        expect(a.passed, `seed=${seed} occ=${occurrence}`).toBe(seededChoice(seed, key, occurrence));
      }
    }
  });

  it("R-24: repeated evaluations draw successive occurrences of the same key", () => {
    const seed = 42;
    const key = opaqueConditionKey(AUTOMATION_ID, "0");
    const counters = new Map<string, number>();
    const got: boolean[] = [];
    for (let i = 0; i < 32; i += 1) {
      const { ctx, draws } = makeCtx({}, seed, AUTOMATION_ID, counters);
      got.push(evaluateConditions(automation([opaque]), ctx).passed);
      expect(draws).toEqual([{ key, occurrence: i }]);
    }
    expect(got).toEqual(Array.from({ length: 32 }, (_, i) => seededChoice(seed, key, i)));
  });
});

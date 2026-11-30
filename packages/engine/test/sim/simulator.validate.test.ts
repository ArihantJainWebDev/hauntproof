import { describe, expect, it } from "vitest";
import { createRunTable } from "../../src/sim/modes";
import { createSimulator } from "../../src/sim/simulator";
import type { Action, Automation, CausalLink, IR, Trigger } from "../../src/types";

// Requirement 1.10: createSimulator rejects a negative or non-finite `for:` or `delay`
// duration with `invalid_duration`, before building any state and without throwing,
// reports only the first one in IR order, and accepts zero (R-18, an assumption).
// Requirement 9.6 / PB-5: the run table lists live runs by ascending automation index,
// at most one per automation.

const SEED = 42;

const BAD_VALUES: Array<[string, number]> = [
  ["negative", -1],
  ["NaN", Number.NaN],
  ["Infinity", Number.POSITIVE_INFINITY],
  ["-Infinity", Number.NEGATIVE_INFINITY],
];

function automation(id: string, triggers: Trigger[], actions: Action[], mode: Automation["mode"] = "single"): Automation {
  return { id, mode, triggers, conditions: [], actions };
}

function ir(...automations: Automation[]): IR {
  return { automations, coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] };
}

function motionTrigger(forMs?: number): Trigger {
  return {
    kind: "state",
    entityIds: ["binary_sensor.hall_motion"],
    to: ["on"],
    ...(forMs !== undefined ? { for: forMs } : {}),
  };
}

function luxTrigger(forMs?: number): Trigger {
  return {
    kind: "numeric_state",
    entityIds: ["sensor.living_lux"],
    below: 50,
    ...(forMs !== undefined ? { for: forMs } : {}),
  };
}

const lightOn: Action = { kind: "service", service: "light.turn_on", entityIds: ["light.hall"] };
const delay = (duration: number): Action => ({ kind: "delay", duration });

/** Calls createSimulator, asserting it does not throw, and returns its result. */
function create(input: IR): ReturnType<typeof createSimulator> {
  let result: ReturnType<typeof createSimulator> | undefined;
  expect(() => {
    result = createSimulator(input, { seed: SEED });
  }).not.toThrow();
  return result!;
}

describe("createSimulator: invalid_duration (Requirement 1.10)", () => {
  for (const [label, value] of BAD_VALUES) {
    it(`rejects a ${label} delay with the automation id and actions.<j>.delay path`, () => {
      const result = create(
        ir(automation("ok_first", [motionTrigger()], [lightOn]), automation("bad_delay", [motionTrigger()], [lightOn, delay(value)])),
      );
      expect(result).toEqual({
        ok: false,
        error: { code: "invalid_duration", automationId: "bad_delay", path: "actions.1.delay", value },
      });
    });

    it(`rejects a ${label} state trigger for: with the automation id and triggers.<i>.for path`, () => {
      const result = create(ir(automation("bad_for", [luxTrigger(), motionTrigger(value)], [lightOn])));
      expect(result).toEqual({
        ok: false,
        error: { code: "invalid_duration", automationId: "bad_for", path: "triggers.1.for", value },
      });
    });

    it(`rejects a ${label} numeric_state trigger for:`, () => {
      const result = create(ir(automation("bad_numeric_for", [luxTrigger(value)], [lightOn])));
      expect(result).toEqual({
        ok: false,
        error: { code: "invalid_duration", automationId: "bad_numeric_for", path: "triggers.0.for", value },
      });
    });
  }

  it("counts opaque triggers in the trigger index of the path", () => {
    const result = create(
      ir(automation("opaque_first", [{ kind: "opaque", reason: "template trigger" }, motionTrigger(-5)], [lightOn])),
    );
    expect(result).toEqual({
      ok: false,
      error: { code: "invalid_duration", automationId: "opaque_first", path: "triggers.1.for", value: -5 },
    });
  });

  it("R-18: accepts a zero delay and a zero for: on both trigger kinds", () => {
    const result = create(
      ir(
        automation("zero_state_for", [motionTrigger(0)], [delay(0), lightOn]),
        automation("zero_numeric_for", [luxTrigger(0)], [lightOn]),
      ),
    );
    expect(result.ok).toBe(true);
  });

  it("reports the earlier automation first, even when its bad duration is an action", () => {
    const result = create(
      ir(automation("first", [motionTrigger()], [delay(-1)]), automation("second", [motionTrigger(-2)], [lightOn])),
    );
    expect(result).toEqual({
      ok: false,
      error: { code: "invalid_duration", automationId: "first", path: "actions.0.delay", value: -1 },
    });
  });

  it("within one automation, reports a bad trigger for: before a bad delay at a lower index", () => {
    const result = create(ir(automation("both", [motionTrigger(), luxTrigger(Number.NaN)], [delay(-3)])));
    expect(result).toEqual({
      ok: false,
      error: { code: "invalid_duration", automationId: "both", path: "triggers.1.for", value: Number.NaN },
    });
  });

  it("with two bad delays in one automation, reports the lower action index", () => {
    const result = create(
      ir(automation("two_delays", [motionTrigger()], [lightOn, delay(Number.POSITIVE_INFINITY), delay(-1)])),
    );
    expect(result).toEqual({
      ok: false,
      error: {
        code: "invalid_duration",
        automationId: "two_delays",
        path: "actions.1.delay",
        value: Number.POSITIVE_INFINITY,
      },
    });
  });

  it("checks durations after duplicate ids: a duplicate id is reported instead", () => {
    const result = create(
      ir(automation("dup", [motionTrigger(-1)], [lightOn]), automation("dup", [motionTrigger()], [delay(-1)])),
    );
    expect(result).toEqual({ ok: false, error: { code: "duplicate_automation_id", automationId: "dup" } });
  });
});

describe("RunTable.list (Requirement 9.6, PB-5)", () => {
  const link = (automationId: string): CausalLink => ({
    automationId,
    triggerIndex: 0,
    triggerDescription: "state binary_sensor.hall_motion to on",
    conditions: [],
    runOutcome: "started",
  });

  it("returns live runs in ascending automation index order, not start order", () => {
    const runs = createRunTable();
    runs.start(2, link("c"), 1);
    runs.start(0, link("a"), 2);
    runs.start(1, link("b"), 3);
    expect(runs.list(3).map((r) => r.automationIndex)).toEqual([0, 1, 2]);
  });

  it("keeps ascending order after a restart (remove then start) of a lower-index automation", () => {
    const runs = createRunTable();
    const a = runs.start(0, link("a"), 1)!;
    const b = runs.start(1, link("b"), 2)!;
    runs.start(3, link("d"), 3);

    expect(runs.remove(0)).toBe(a);
    const restarted = runs.start(0, { ...link("a"), runOutcome: "restarted" }, 4)!;

    const listed = runs.list(4);
    expect(listed.map((r) => r.automationIndex)).toEqual([0, 1, 3]);
    expect(listed[0]).toBe(restarted);
    expect(listed[0]!.runId).not.toBe(a.runId);
    expect(listed[1]).toBe(b);
  });

  it("never returns two runs for one automation and omits removed runs", () => {
    const runs = createRunTable();
    runs.start(1, link("b"), 1);
    expect(runs.start(1, link("b"), 2)).toBeUndefined();
    runs.start(0, link("a"), 3);
    runs.remove(0);
    runs.start(0, link("a"), 4);
    runs.remove(1);

    const listed = runs.list(2);
    expect(listed.map((r) => r.automationIndex)).toEqual([0]);
    const indexes = listed.map((r) => r.automationIndex);
    expect(new Set(indexes).size).toBe(indexes.length);
  });

  it("returns an empty list when no run is live", () => {
    expect(createRunTable().list(5)).toEqual([]);
  });
});

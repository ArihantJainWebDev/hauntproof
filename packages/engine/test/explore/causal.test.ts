/**
 * Causal chain (task 5.3). Requirement 8.7 (X-13).
 */
import { describe, expect, it } from "vitest";
import { involvedAutomations } from "../../src/explore/causal";
import type { Monitor, TraceStep, Violation } from "../../src/types";
import { automationStep, envStep, link, sensorStep, stateStep, timerStep } from "./helpers/steps";

const INVARIANT: Monitor = {
  kind: "Invariant",
  guard: [{ kind: "is", entityId: "binary_sensor.hallway_motion", state: "on", negated: false }],
  forbidden: { entityId: "light.hallway", state: "off" },
  toleranceMs: 5_000,
  sentence: "WHILE binary_sensor.hallway_motion IS on THE HOUSE SHALL NOT light.hallway IS off FOR LONGER THAN 5 seconds",
};

const RESPONSE: Monitor = {
  kind: "Response",
  trigger: [{ kind: "is", entityId: "person.alex", state: "not_home", negated: false }],
  required: { entityId: "lock.front_door", state: "locked" },
  withinMs: 120_000,
  sentence: "WHEN person.alex IS not_home THE HOUSE SHALL lock.front_door IS locked WITHIN 2 minutes",
};

const STABILITY: Monitor = {
  kind: "Stability",
  entityId: "light.x",
  maxFlips: 3,
  windowMs: 600_000,
  sentence: "THE HOUSE SHALL NOT light.x FLIP MORE THAN 3 TIMES IN 10 minutes",
};

function v(monitor: Violation["monitor"], stepIndex: number, time = 0): Violation {
  return { sentence: "s", monitor, stepIndex, time };
}

describe("causal chain (X-13)", () => {
  it("follows state step -> automation step -> triggering state step, and stops at a step without cause", () => {
    const trace: TraceStep[] = [
      envStep(0, 0, { kind: "Motion", area: "hall", on: true }),
      stateStep(1, 0, "binary_sensor.hall_motion", "off", "on"),
      automationStep(2, 0, link("A", 1)),
      stateStep(3, 0, "light.hall", "off", "on", link("A", 2)),
    ];
    expect(involvedAutomations(trace, v("runaway_loop", 3), { monitorKey: "runaway", entity: "A" }, "runaway")).toEqual(["A"]);
  });

  it("walks through a chain of automations", () => {
    const trace: TraceStep[] = [
      envStep(0, 0, { kind: "ManualToggle", light: "light.a" }),
      stateStep(1, 0, "light.a", "off", "on"),
      automationStep(2, 0, link("A", 1)),
      stateStep(3, 0, "switch.b", "off", "on", link("A", 2)),
      automationStep(4, 0, link("B", 3)),
      stateStep(5, 0, "light.c", "off", "on", link("B", 4)),
    ];
    expect(involvedAutomations(trace, v("runaway_loop", 5), { monitorKey: "runaway", entity: "A,B" }, "runaway")).toEqual(["A", "B"]);
  });

  it("ends at a timer step", () => {
    const trace: TraceStep[] = [
      stateStep(0, 0, "light.x", "on", "off", link("Z", undefined)),
      timerStep(1, 5_000, "wait-1"),
      automationStep(2, 5_000, link("B", 1)),
      stateStep(3, 5_000, "light.y", "off", "on", link("B", 2)),
    ];
    expect(involvedAutomations(trace, v("runaway_loop", 3), { monitorKey: "runaway", entity: "B" }, "runaway")).toEqual(["B"]);
  });

  it("ends at a FireOpaque env step", () => {
    const trace: TraceStep[] = [
      envStep(0, 0, { kind: "FireOpaque", automationId: "C", triggerIndex: 0 }),
      automationStep(1, 0, link("C", 0)),
      stateStep(2, 0, "light.y", "off", "on", link("C", 1)),
    ];
    expect(involvedAutomations(trace, v("runaway_loop", 2), { monitorKey: "runaway", entity: "C" }, "runaway")).toEqual(["C"]);
  });

  it("ends at a sensor report (the environment records no cause)", () => {
    const trace: TraceStep[] = [
      sensorStep(0, 2_000, "sensor.lux", 355),
      stateStep(1, 2_000, "sensor.lux", "5", "355"),
      automationStep(2, 2_000, link("B", 1)),
      stateStep(3, 2_000, "light.y", "on", "off", link("B", 2)),
    ];
    expect(involvedAutomations(trace, v("runaway_loop", 3), { monitorKey: "runaway", entity: "B" }, "runaway")).toEqual(["B"]);
  });

  it("anchors an Invariant at the step that entered the forbidden state, not the deadline step", () => {
    const trace: TraceStep[] = [
      automationStep(0, 0, link("A")),
      stateStep(1, 0, "light.hallway", "off", "on", link("A", 0)),
      automationStep(2, 10_000, link("B")),
      stateStep(3, 10_000, "light.hallway", "on", "off", link("B", 2)),
      automationStep(4, 15_000, link("C")),
      stateStep(5, 15_000, "switch.fan", "off", "on", link("C", 4)),
    ];
    const key = { monitorKey: "spec:0", entity: "light.hallway" };
    // The monitor reports the last step at or before the deadline (index 5, written by C).
    expect(involvedAutomations(trace, v(INVARIANT, 5, 15_000), key, "runner")).toEqual(["B"]);
  });

  it("gives an empty list for a Response whose required entity was never written", () => {
    const trace: TraceStep[] = [
      envStep(0, 0, { kind: "Presence", person: "alex", home: false }),
      stateStep(1, 0, "person.alex", "home", "not_home"),
      automationStep(2, 0, link("C", 1)),
      stateStep(3, 0, "switch.fan", "off", "on", link("C", 2)),
    ];
    const key = { monitorKey: "spec:0", entity: "lock.front_door" };
    expect(involvedAutomations(trace, v(RESPONSE, 3, 120_000), key, "runner")).toEqual([]);
  });

  it("anchors a Response at the last write of the required entity", () => {
    const trace: TraceStep[] = [
      automationStep(0, 0, link("U")),
      stateStep(1, 0, "lock.front_door", "locked", "unlocked", link("U", 0)),
      automationStep(2, 1_000, link("C")),
      stateStep(3, 1_000, "switch.fan", "off", "on", link("C", 2)),
    ];
    const key = { monitorKey: "spec:0", entity: "lock.front_door" };
    expect(involvedAutomations(trace, v(RESPONSE, 3, 120_000), key, "runner")).toEqual(["U"]);
  });

  describe("writers of the flipping entity", () => {
    // light.x written by A (index 1) and B (index 3); C writes switch.fan only.
    const trace: TraceStep[] = [
      automationStep(0, 0, link("A")),
      stateStep(1, 0, "light.x", "off", "on", link("A", 0)),
      sensorStep(2, 2_000, "sensor.lux", 355),
      automationStep(3, 2_000, link("B")),
      stateStep(4, 2_000, "light.x", "on", "off", link("B", 3)),
      automationStep(5, 2_000, link("C")),
      stateStep(6, 2_000, "switch.fan", "off", "on", link("C", 5)),
      automationStep(7, 4_000, link("B")),
      stateStep(8, 4_000, "light.x", "off", "on", link("B", 7)),
    ];
    const key = { monitorKey: "x", entity: "light.x" };

    it.each<[string, Violation, "runner" | "loop"]>([
      ["Stability", v(STABILITY, 8), "runner"],
      ["oscillation", v("oscillation", 8), "runner"],
      ["loop check", v("oscillation", 8), "loop"],
    ])("adds them for a %s finding and leaves out the automation that wrote another entity", (_name, violation, source) => {
      expect(involvedAutomations(trace, violation, key, source)).toEqual(["A", "B"]);
    });

    it("does not add them for an Invariant finding", () => {
      const inv: Monitor = { ...INVARIANT, forbidden: { entityId: "light.x", state: "on" } } as Monitor;
      expect(involvedAutomations(trace, v(inv, 8), key, "runner")).toEqual(["B"]);
    });

    it("only counts writes up to the violation's step", () => {
      expect(involvedAutomations(trace, v("oscillation", 4), key, "runner")).toEqual(["A", "B"]);
      expect(involvedAutomations(trace, v("oscillation", 1), key, "runner")).toEqual(["A"]);
    });
  });

  it("terminates on a malformed causedByStep cycle", () => {
    const trace: TraceStep[] = [
      stateStep(0, 0, "light.a", "off", "on", link("A", 1)),
      stateStep(1, 0, "light.b", "off", "on", link("B", 0)),
    ];
    expect(involvedAutomations(trace, v("runaway_loop", 1), { monitorKey: "runaway", entity: "A,B" }, "runaway")).toEqual(["A", "B"]);
  });

  it("ignores a causedByStep outside the trace", () => {
    const trace: TraceStep[] = [stateStep(0, 0, "light.a", "off", "on", link("A", 99))];
    expect(involvedAutomations(trace, v("runaway_loop", 0), { monitorKey: "runaway", entity: "A" }, "runaway")).toEqual(["A"]);
  });
});

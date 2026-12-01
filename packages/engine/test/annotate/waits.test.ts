/**
 * for: wait expiry and opaque trigger text, wait_expiry and unclassified timers
 * (tasks 5.1, 5.2, 5.3). Requirements 3.5, 4.4, 4.5, 4.10.
 * Traces are Hauntproof output, not an HA result.
 */
import { describe, expect, it } from "vitest";
import { annotateCounterexample, type TraceAnnotation } from "../../src/annotate";
import { describeTrigger } from "../../src/annotate/trigger";
import type { Automation, CausalLink, EnvCommand, IR, Layout, TraceStep } from "../../src/types";
import { area, inputFor, irFrom } from "./helpers/build";

const layout: Layout = {
  areas: [
    area("hall", {
      lights: [{ entityId: "light.hall", contributionLux: 100 }],
      luxSensors: ["sensor.hall_lux"],
      motionSensors: ["binary_sensor.hall_motion"],
      doors: ["binary_sensor.door"],
    }),
  ],
};

function annotate(ir: IR, commands: EnvCommand[]): TraceAnnotation {
  const r = annotateCounterexample(inputFor({ ir, layout, commands }));
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.annotation;
}

describe("state for: wait expiry (Req 4.4)", () => {
  const ir = irFrom(`
- id: door_alert
  alias: Door alert
  triggers:
    - trigger: state
      entity_id: binary_sensor.door
      to: "on"
      for: "00:00:05"
  actions:
    - action: light.turn_on
      target:
        entity_id: light.hall
`);
  const a = annotate(ir, [
    { kind: "Door", entityId: "binary_sensor.door", open: true },
    { kind: "Advance", deltaMs: 10_000 },
  ]);
  const run = a.steps.find((s) => s.automation !== undefined)!;
  const timer = a.steps.find((s) => s.what.kind === "timer")!;

  it("names the waited entity and the for: duration", () => {
    expect(run.automation).toMatchObject({
      triggerKind: "state",
      triggerEntityId: "binary_sensor.door",
      triggerText: "state binary_sensor.door stayed on for 5 seconds (for: 5 seconds)",
      causedByStep: timer.index,
    });
    expect(run.line).toBe('"Door alert" fired: state binary_sensor.door stayed on for 5 seconds (for: 5 seconds); no conditions; run started.');
    expect(a.notes).toEqual([]);
  });
  it("classifies the timer as a wait expiry (Req 3.5)", () => {
    expect(timer.what).toEqual({ kind: "timer", timerId: expect.any(String), timer: { kind: "wait_expiry", automationId: "door_alert", automationStep: run.index } });
    expect(timer.line).toBe('The for: wait of "Door alert" ended.');
  });
});

describe("numeric_state for: wait expiry (Req 4.4)", () => {
  it("names the range that held", () => {
    const ir = irFrom(`
- id: dark_hold
  triggers:
    - trigger: numeric_state
      entity_id: sensor.hall_lux
      below: 50
      for: "00:00:03"
  actions:
    - action: light.turn_on
      target:
        entity_id: light.hall
`);
    const a = annotate(ir, [
      { kind: "SetAmbient", area: "hall", level: "dark" },
      { kind: "Advance", deltaMs: 10_000 },
    ]);
    const run = a.steps.find((s) => s.automation !== undefined)!;
    expect(run.automation!.triggerText).toBe("numeric_state sensor.hall_lux stayed below 50 for 3 seconds (for: 3 seconds; now 5)");
    expect(run.automation!.triggerEntityId).toBe("sensor.hall_lux");
  });
});

describe("for: wait fallback (Req 4.4, 4.10)", () => {
  const automation: Automation = {
    id: "w",
    mode: "single",
    triggers: [{ kind: "state", entityIds: ["binary_sensor.a", "binary_sensor.b"], to: ["on"], for: 5000 }],
    conditions: [],
    actions: [],
  };
  const timerStep: TraceStep = { index: 2, time: 5000, channel: "automation", event: { kind: "TimerFired", id: "t1" } };
  const changed: TraceStep[] = [
    { index: 0, time: 0, channel: "state", event: { kind: "StateChanged", entityId: "binary_sensor.b", old: "off", new: "on" }, effect: { entityId: "binary_sensor.b", old: "off", new: "on" } },
    { index: 1, time: 5000, channel: "timer", event: { kind: "TimerFired", id: "t1" } },
    timerStep,
  ];
  const cause = (description: string): CausalLink => ({ automationId: "w", triggerIndex: 0, triggerDescription: description, conditions: [], runOutcome: "started", causedByStep: 1 });
  const get = () => "on";

  it("picks the entity named in the stored description when two entities could match", () => {
    const t = describeTrigger(automation, cause("state binary_sensor.b held for 5000 ms (for: wait expired)"), timerStep, changed, get);
    expect(t).toEqual({ kind: "state", entityId: "binary_sensor.b", text: "state binary_sensor.b stayed on for 5 seconds (for: 5 seconds)", fallback: false });
  });
  it.each([
    ["an entity outside the trigger", "state binary_sensor.c held for 5000 ms (for: wait expired)", "binary_sensor.a"],
    ["a different duration", "state binary_sensor.b held for 4000 ms (for: wait expired)", "binary_sensor.b"],
    ["no change at t - for", "state binary_sensor.a held for 5000 ms (for: wait expired)", "binary_sensor.a"],
    ["an unexpected form", "something else", "binary_sensor.a"],
  ])("falls back to the stored description for %s", (_name, description, entity) => {
    const t = describeTrigger(automation, cause(description), timerStep, changed, get);
    expect(t).toEqual({ kind: "state", entityId: entity, text: description, fallback: true });
  });
});

describe("opaque trigger (Req 4.5)", () => {
  it("says an unmodelled trigger fired through FireOpaque and names no entity", () => {
    const ir = irFrom(`
- id: night
  alias: Night mode
  triggers:
    - trigger: template
      value_template: "{{ now().hour >= 22 }}"
  actions:
    - action: light.turn_on
      target:
        entity_id: light.hall
`);
    const a = annotate(ir, [{ kind: "FireOpaque", automationId: "night", triggerIndex: 0 }]);
    const reason = ir.automations[0]!.triggers[0]!.kind === "opaque" ? (ir.automations[0]!.triggers[0] as { reason: string }).reason : "";
    const run = a.steps.find((s) => s.automation !== undefined)!;
    expect(run.automation).toMatchObject({ triggerKind: "opaque", triggerEntityId: null, triggerText: `unmodelled trigger (${reason}) fired by the explorer's FireOpaque command` });
    expect(a.steps[0]!.line).toBe('The explorer fires unmodelled trigger 1 of "Night mode".');
    const light = a.steps.find((s) => s.effect?.entityId === "light.hall")!;
    expect(light.edge).toEqual({ automationId: "night", fromEntityId: null, toEntityId: "light.hall" });
  });
});

describe("unclassified timer (Req 3.5)", () => {
  it("is a delay whose run continues to another delay", () => {
    const ir = irFrom(`
- id: slow
  triggers:
    - trigger: state
      entity_id: binary_sensor.hall_motion
      to: "on"
  actions:
    - delay: "00:00:01"
    - delay: "00:00:01"
    - action: light.turn_on
      target:
        entity_id: light.hall
`);
    const a = annotate(ir, [
      { kind: "Motion", area: "hall", on: true },
      { kind: "Advance", deltaMs: 5000 },
    ]);
    const timers = a.steps.filter((s) => s.what.kind === "timer");
    expect(timers.map((s) => (s.what.kind === "timer" ? s.what.timer.kind : ""))).toEqual(["unclassified", "delay_end"]);
    const first = timers[0]!;
    expect(first.line).toBe(`Timer ${first.what.kind === "timer" ? first.what.timerId : ""} fired; no state changed at this step.`);
  });
});

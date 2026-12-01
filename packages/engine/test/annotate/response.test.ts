/**
 * Unmet response (task 5.7). Requirements 9.6, 10.1 to 10.8.
 * Traces are Hauntproof output, not an HA result.
 */
import { describe, expect, it } from "vitest";
import { annotateCounterexample, type TraceAnnotation } from "../../src/annotate";
import { createSimulator } from "../../src/sim";
import { collectKnownEntities, parseHouseSpec, runMonitors } from "../../src/spec";
import type { EnvCommand, IR, Layout, Monitor } from "../../src/types";
import { area, inputFor, irFrom } from "./helpers/build";

const layout: Layout = { areas: [area("hall", { lights: [{ entityId: "light.hall", contributionLux: 100 }], motionSensors: ["binary_sensor.hall_motion"] })] };
const RULE = "WHEN person.alex IS not_home THE HOUSE SHALL lock.front_door IS locked WITHIN 2 minutes";
const LEAVE: EnvCommand[] = [
  { kind: "Presence", person: "sam", home: true },
  { kind: "Presence", person: "alex", home: true },
  { kind: "Presence", person: "alex", home: false },
  { kind: "Advance", deltaMs: 180_000 },
  // A step after the deadline, so the monitor observes the window as unmet.
  { kind: "Motion", area: "hall", on: true },
];

// Makes person.alex and lock.front_door known to the house-spec parser without acting on them.
const KNOWN = `
- id: seen
  triggers:
    - trigger: state
      entity_id: person.alex
      to: home
  conditions:
    - condition: state
      entity_id: lock.front_door
      state: locked
  actions:
    - action: input_boolean.turn_on
      target:
        entity_id: input_boolean.seen
`;const LOCK_IF_SAM_AWAY = `
- id: lock_away
  alias: Lock when everyone leaves
  triggers:
    - trigger: state
      entity_id: person.alex
      to: not_home
  conditions:
    - condition: state
      entity_id: person.sam
      state: not_home
  actions:
    - action: lock.lock
      target:
        entity_id: lock.front_door
`;
const LOCK_LATE = `
- id: lock_late
  alias: Lock after a while
  triggers:
    - trigger: state
      entity_id: person.alex
      to: not_home
  actions:
    - delay: "00:05:00"
    - action: lock.lock
      target:
        entity_id: lock.front_door
`;
const LOCK_ON_DOOR = `
- id: lock_on_door
  triggers:
    - trigger: state
      entity_id: binary_sensor.door
      to: "off"
  actions:
    - action: lock.lock
      target:
        entity_id: lock.front_door
`;
const NO_LOCK = `
- id: hall_light
  triggers:
    - trigger: state
      entity_id: person.alex
      to: not_home
  actions:
    - action: light.turn_on
      target:
        entity_id: light.hall
- id: unlock_on_return
  triggers:
    - trigger: state
      entity_id: person.alex
      to: home
  actions:
    - action: lock.unlock
      target:
        entity_id: lock.front_door
`;

function annotate(yaml: string, rule = RULE, commands = LEAVE, shift = 0): { a: TraceAnnotation; ir: IR } {
  const ir = irFrom(yaml);
  const monitors: Monitor[] = parseHouseSpec(rule, collectKnownEntities(ir, layout)).monitors;
  if (monitors.length !== 1) throw new Error("rule did not parse");
  const sim = createSimulator(ir, { seed: 42, layout });
  if (!sim.ok) throw new Error("sim");
  const init = sim.sim.snapshot().states;
  const input = inputFor({
    ir,
    layout,
    commands,
    violation: (t) => {
      const res = runMonitors(monitors, t, init);
      const v = res.first;
      if (v === undefined) throw new Error("expected a Response violation");
      return { ...v, time: v.time + shift };
    },
  });
  const r = annotateCounterexample(input);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return { a: r.annotation, ir };
}

const openStep = (a: TraceAnnotation) => a.steps.find((s) => s.effect?.entityId === "person.alex" && s.effect.new === "not_home")!.index;

describe("unmet response (Req 10; Hauntproof output, not an HA result)", () => {
  it("gives a responder whose condition failed the condition_failed verdict", () => {
    const { a } = annotate(LOCK_IF_SAM_AWAY);
    const u = a.unmetResponse!;
    const k = openStep(a);
    expect(u).toMatchObject({ openedAtStep: k, deadline: a.violation.time, openedAt: a.violation.time - 120_000, required: { entityId: "lock.front_door", state: "locked" }, stateAtDeadline: "unlocked" });
    const run = a.steps.find((s) => s.automation?.automationId === "lock_away")!;
    expect(u.responders).toEqual([
      {
        automationId: "lock_away",
        alias: "Lock when everyone leaves",
        verdict: "condition_failed",
        step: run.index,
        text: `"Lock when everyone leaves" fired at step ${run.index + 1} but did not run: condition 1 failed (person.sam is home, needs not_home: failed)`,
      },
    ]);
    expect(a.violation).toMatchObject({ source: "response", entityId: "lock.front_door", anchorStep: k });
    expect(a.violation.why).toBe(`lock.front_door was not locked within 2 minutes of step ${k + 1} (t = 0 s); at the deadline (t = 120 s) it was unlocked`);
    expect(u.text).toBe(`lock.front_door was not locked within 2 minutes of step ${k + 1}. Automations that can set it: ${u.responders[0]!.text}.`);
    expect(a.steps[a.violation.stepIndex]!.line.endsWith(` Violates the rule: ${a.violation.why}.`)).toBe(true);
  });
  it("gives a responder that started but had not locked yet the ran verdict", () => {
    const { a } = annotate(LOCK_LATE);
    const run = a.steps.find((s) => s.automation?.automationId === "lock_late")!;
    expect(a.unmetResponse!.responders).toEqual([
      { automationId: "lock_late", alias: "Lock after a while", verdict: "ran", step: run.index, text: `"Lock after a while" ran at step ${run.index + 1}: run started` },
    ]);
  });
  it("gives a responder that never fired the never_triggered verdict", () => {
    const { a } = annotate(LOCK_ON_DOOR + KNOWN);
    expect(a.unmetResponse!.responders).toEqual([
      { automationId: "lock_on_door", alias: null, verdict: "never_triggered", step: null, text: `lock_on_door never fired between step ${openStep(a) + 1} and the deadline` },
    ]);
  });
  it("says no automation sets the state when none can, ignoring other services", () => {
    const { a } = annotate(NO_LOCK);
    const u = a.unmetResponse!;
    expect(u.responders).toEqual([]);
    expect(u.text).toBe(`lock.front_door was not locked within 2 minutes of step ${openStep(a) + 1}. No automation in these automations sets lock.front_door to locked.`);
  });
  it("counts a toggle as able to set on and off", () => {
    const yaml = `
- id: flip
  triggers:
    - trigger: state
      entity_id: binary_sensor.door
      to: "on"
  actions:
    - action: light.toggle
      target:
        entity_id: light.hall
`;
    const { a } = annotate(yaml + KNOWN, "WHEN person.alex IS not_home THE HOUSE SHALL light.hall IS on WITHIN 2 minutes");
    expect(a.unmetResponse!.responders.map((r) => [r.automationId, r.verdict])).toEqual([["flip", "never_triggered"]]);
  });
  it("names only the window's start time, with a note, when no step opened the window then", () => {
    const { a } = annotate(LOCK_ON_DOOR + KNOWN, RULE, LEAVE, 1);
    const u = a.unmetResponse!;
    expect(u.openedAtStep).toBeNull();
    expect(u.responders[0]!.text).toBe("lock_on_door never fired before the deadline");
    expect(a.violation.why).toBe("lock.front_door was not locked within 2 minutes of t = 0.001 s; at the deadline (t = 120.001 s) it was unlocked");
    expect(a.notes).toContain("No step opened the response window at the expected time, so the explanation names only the window's start time.");
  });
  it("leaves unmetResponse absent for other sources", () => {
    const { a } = annotate(LOCK_IF_SAM_AWAY);
    expect(a.unmetResponse).toBeDefined();
    const r = annotateCounterexample(
      inputFor({ ir: irFrom(LOCK_IF_SAM_AWAY), layout, commands: LEAVE }),
    );
    expect(r.ok && r.annotation.unmetResponse).toBeUndefined();
  });
});

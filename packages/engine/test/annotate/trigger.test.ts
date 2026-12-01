/**
 * Trigger text (tasks 2.2, 2.12). Requirements 4.2, 4.3, 4.5, 4.10.
 * Integration cases run on simulator output: Hauntproof output, not an HA result.
 */
import { describe, expect, it } from "vitest";
import { annotateCounterexample } from "../../src/annotate";
import { describeTrigger } from "../../src/annotate/trigger";
import type { Automation, CausalLink, TraceStep, Trigger } from "../../src/types";
import { area, inputFor, irFrom } from "./helpers/build";

function automationWith(trigger: Trigger): Automation {
  return { id: "a1", alias: "A one", mode: "single", triggers: [trigger], conditions: [], actions: [] };
}
const cause = (triggerIndex = 0): CausalLink => ({
  automationId: "a1",
  triggerIndex,
  triggerDescription: "recorded text",
  conditions: [],
  runOutcome: "started",
  causedByStep: 0,
});
const dt = (a: Automation | undefined, c: CausalLink, s: TraceStep) => describeTrigger(a, c, s, [], () => undefined);
const stepFor = (entityId: string, old: string | null, next: string): TraceStep => ({
  index: 1,
  time: 0,
  channel: "automation",
  event: { kind: "StateChanged", entityId, old, new: next },
  cause: cause(),
});

describe("state trigger text (Req 4.2)", () => {
  it.each<[string, Partial<Extract<Trigger, { kind: "state" }>>, string]>([
    ["no filter", {}, "state binary_sensor.m changed off → on"],
    ["to", { to: ["on"] }, "state binary_sensor.m changed off → on (to: on)"],
    ["from", { from: ["off"] }, "state binary_sensor.m changed off → on (from: off)"],
    ["from and to", { from: ["off"], to: ["on"] }, "state binary_sensor.m changed off → on (from: off, to: on)"],
    ["several to states", { to: ["on", "detected"] }, "state binary_sensor.m changed off → on (to: on or detected)"],
  ])("%s", (_name, extra, text) => {
    const t = dt(automationWith({ kind: "state", entityIds: ["binary_sensor.m"], ...extra }), cause(), stepFor("binary_sensor.m", "off", "on"));
    expect(t).toEqual({ kind: "state", entityId: "binary_sensor.m", text, fallback: false });
  });
  it("prints a missing old state as (no state)", () => {
    const t = dt(automationWith({ kind: "state", entityIds: ["binary_sensor.m"] }), cause(), stepFor("binary_sensor.m", null, "on"));
    expect(t.text).toBe("state binary_sensor.m changed (no state) → on");
  });
});

describe("numeric_state trigger text (Req 4.3)", () => {
  it.each<[string, { above?: number; below?: number }, string]>([
    ["above", { above: 300 }, "numeric_state sensor.lux crossed above 300 (now 355)"],
    ["below", { below: 50 }, "numeric_state sensor.lux crossed below 50 (now 355)"],
    ["both", { above: 300, below: 1000 }, "numeric_state sensor.lux entered the range above 300 and below 1000 (now 355)"],
    ["neither", {}, "numeric_state sensor.lux changed to 355"],
    ["decimal threshold", { above: 0.5 }, "numeric_state sensor.lux crossed above 0.5 (now 355)"],
  ])("%s", (_name, bounds, text) => {
    const t = dt(automationWith({ kind: "numeric_state", entityIds: ["sensor.lux"], ...bounds }), cause(), stepFor("sensor.lux", "5", "355"));
    expect(t).toEqual({ kind: "numeric_state", entityId: "sensor.lux", text, fallback: false });
  });
});

describe("fallback (Req 4.10)", () => {
  it("uses the stored description for a trigger index out of range", () => {
    const t = dt(automationWith({ kind: "state", entityIds: ["binary_sensor.m"] }), cause(3), stepFor("binary_sensor.m", "off", "on"));
    expect(t).toEqual({ kind: "opaque", entityId: "binary_sensor.m", text: "recorded text", fallback: true });
  });
  it("uses the stored description for an unknown automation", () => {
    const t = dt(undefined, cause(), stepFor("binary_sensor.m", "off", "on"));
    expect(t.fallback).toBe(true);
    expect(t.text).toBe("recorded text");
  });
});

describe("trigger text on a simulator trace (Hauntproof output, not an HA result)", () => {
  it("names the matched trigger of a two-trigger automation", () => {
    const ir = irFrom(`
- id: lamp
  triggers:
    - trigger: state
      entity_id: binary_sensor.m
      to: "on"
    - trigger: numeric_state
      entity_id: sensor.lux
      below: 50
  actions:
    - action: light.turn_on
      target:
        entity_id: light.l
`);
    const layout = { areas: [area("room", { lights: [{ entityId: "light.l", contributionLux: 100 }], luxSensors: ["sensor.lux"], motionSensors: ["binary_sensor.m"] })] };
    const input = inputFor({ ir, layout, commands: [{ kind: "SetAmbient", area: "room", level: "dark" }, { kind: "Advance", deltaMs: 5000 }] });
    const r = annotateCounterexample(input);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    const auto = r.annotation.steps.filter((s) => s.automation !== undefined).map((s) => s.automation!);
    expect(auto[0]).toMatchObject({ triggerIndex: 1, triggerKind: "numeric_state", triggerEntityId: "sensor.lux", triggerText: "numeric_state sensor.lux crossed below 50 (now 5)" });
  });
});

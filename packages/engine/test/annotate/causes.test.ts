/**
 * Effect causes, writes, edges and delay timers (tasks 2.5, 2.14). Requirements 3.5, 5.1 to 5.4.
 * Traces are Hauntproof output, not an HA result.
 */
import { describe, expect, it } from "vitest";
import { annotateCounterexample, type TraceAnnotation } from "../../src/annotate";
import { causeOf } from "../../src/annotate/causes";
import type { TraceStep } from "../../src/types";
import { area, inputFor, irFrom } from "./helpers/build";

const HALL = `
- id: hall_light
  alias: Hall light
  mode: single
  triggers:
    - trigger: state
      entity_id: binary_sensor.hall_motion
      to: "on"
  actions:
    - action: light.turn_on
      target:
        entity_id: light.hall
    - delay: "00:00:10"
    - action: light.turn_off
      target:
        entity_id: light.hall
`;
const layout = {
  areas: [area("hall", { name: "Hall", lights: [{ entityId: "light.hall", contributionLux: 300 }], luxSensors: ["sensor.hall_lux"], motionSensors: ["binary_sensor.hall_motion"] })],
};

function annotate(commands: Parameters<typeof inputFor>[0]["commands"]): TraceAnnotation {
  const r = annotateCounterexample(inputFor({ ir: irFrom(HALL), layout, commands }));
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.annotation;
}

describe("effect causes (Req 5.1 to 5.3)", () => {
  const a = annotate([
    { kind: "SetAmbient", area: "hall", level: "dark" },
    { kind: "Motion", area: "hall", on: true },
    { kind: "Advance", deltaMs: 20_000 },
  ]);
  const byKind = (entityId: string) => a.steps.filter((s) => s.effect?.entityId === entityId);

  it("links the motion sensor's write to the Motion command", () => {
    const motion = byKind("binary_sensor.hall_motion")[0]!;
    const cmd = a.steps.findIndex((s) => s.what.kind === "env_command" && s.what.command.kind === "Motion");
    expect(motion.effect!.cause).toEqual({ kind: "environment", step: cmd });
    expect(motion.line).toBe(`binary_sensor.hall_motion: off → on, from the Motion command (step ${cmd + 1}).`);
  });
  it("links the lux sensor's write to its report", () => {
    const write = byKind("sensor.hall_lux")[0]!;
    expect(write.effect!.cause).toEqual({ kind: "environment", step: write.index - 1 });
    expect(a.steps[write.index - 1]!.what.kind).toBe("sensor_report");
    expect(write.line).toContain("from the sensor report");
  });
  it("links each light write to the run's automation step, and lists them as the run's writes", () => {
    const run = a.steps.find((s) => s.automation !== undefined)!;
    const lights = byKind("light.hall");
    expect(lights.map((s) => s.effect!.cause)).toEqual([
      { kind: "automation", automationId: "hall_light", automationStep: run.index },
      { kind: "automation", automationId: "hall_light", automationStep: run.index },
    ]);
    expect(run.automation!.writes).toEqual(lights.map((s) => s.index));
    expect(lights[0]!.edge).toEqual({ automationId: "hall_light", fromEntityId: "binary_sensor.hall_motion", toEntityId: "light.hall" });
    expect(lights[0]!.line).toBe('"Hall light" turned light.hall on. Hall modelled lux 5 → 305.');
  });
  it("classifies the delay timer and names the run's start step", () => {
    const run = a.steps.find((s) => s.automation !== undefined)!;
    const timer = a.steps.find((s) => s.what.kind === "timer")!;
    expect(timer.what).toEqual({ kind: "timer", timerId: "t1", timer: { kind: "delay_end", automationId: "hall_light", runStartStep: run.index, resumedStep: timer.index + 1 } });
    expect(timer.line).toBe(`A delay in "Hall light" ended (run started at step ${run.index + 1}).`);
  });
  it("gives no edge to environment writes", () => {
    expect(byKind("binary_sensor.hall_motion")[0]!.edge).toBeUndefined();
  });
});

describe("causeOf without an env or sensor step at the same time (Req 5.3)", () => {
  it("returns none", () => {
    const trace: TraceStep[] = [
      { index: 0, time: 0, channel: "env", event: { kind: "EnvCommand", command: { kind: "Advance", deltaMs: 5 } } },
      { index: 1, time: 5, channel: "state", event: { kind: "StateChanged", entityId: "x.y", old: "a", new: "b" }, effect: { entityId: "x.y", old: "a", new: "b" } },
    ];
    expect(causeOf(trace, 1)).toEqual({ kind: "none" });
  });
});

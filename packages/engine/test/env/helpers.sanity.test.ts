/**
 * Sanity tests for the environment test helpers (task 4.5).
 * Requirements 9.4 to 9.10 (the helpers those properties rely on).
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env/assumptions";
import { createEnvironmentModel } from "../../src/env/model";
import type { EnvironmentModel } from "../../src/env/types";
import { simulate } from "../../src/sim";
import type { Area, Assumptions, Layout, TraceStep } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { envRunArb, SHARED_LIGHT } from "./helpers/envHouse";
import { LIGHT, LUX, LUX_LOOP_YAML, luxLoopIr, luxLoopLayout } from "./helpers/luxLoopHouse";
import { reconstructLux } from "./helpers/reconstruct";
import { recordingPort } from "./helpers/recordingPort";

function model(run: { house: { layout: Layout }; assumptions: Assumptions }): EnvironmentModel {
  const created = createEnvironmentModel(run.house.layout, run.assumptions);
  if (!created.ok) throw new Error(`EnvError ${JSON.stringify(created.error)}`);
  return created.model;
}

describe("luxLoopHouse", () => {
  it("parses to two automations with no error diagnostics", () => {
    const ir = luxLoopIr();
    expect(ir.automations.map((a) => a.id)).toEqual(["dark_motion_light_on", "bright_light_off"]);
    expect(ir.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(ir.coverage.unsupported).toEqual([]);
    expect(LUX_LOOP_YAML).toContain(LIGHT);
    expect(luxLoopLayout().areas[0]!.luxSensors).toEqual([LUX]);
  });
});

describe("recordingPort", () => {
  it("leaves the trace unchanged compared with the unwrapped model", () => {
    fc.assert(
      fc.property(envRunArb(), (run) => {
        const plain = simulate(run.house.ir, run.commands, {
          seed: run.seed,
          layout: run.house.layout,
          initialStates: run.house.initialStates,
          environment: model(run),
        });
        const rec = recordingPort(model(run), run.house.layout);
        const wrapped = simulate(run.house.ir, run.commands, {
          seed: run.seed,
          layout: run.house.layout,
          initialStates: run.house.initialStates,
          environment: rec.port,
        });
        expect(wrapped).toEqual(plain);
      }),
      fcConfig,
    );
  });

  it("gives a disabled model a port with no hooks", () => {
    const created = createEnvironmentModel(luxLoopLayout(), { ...DEFAULT_ASSUMPTIONS, environmentEnabled: false });
    if (!created.ok) throw new Error("unexpected EnvError");
    const rec = recordingPort(created.model, luxLoopLayout());
    expect(Object.keys(rec.port)).toEqual([]);
  });
});

describe("reconstructLux", () => {
  const area: Area = luxLoopLayout().areas[0]!;
  const env = (time: number, level: "dark" | "dusk" | "day"): TraceStep => ({
    index: 0,
    time,
    channel: "env",
    event: { kind: "EnvCommand", command: { kind: "SetAmbient", area: "living", level } },
  });
  const light = (time: number, old: string, next: string): TraceStep => ({
    index: 0,
    time,
    channel: "state",
    event: { kind: "StateChanged", entityId: LIGHT, old, new: next },
    effect: { entityId: LIGHT, old, new: next },
  });

  it("is undefined before any SetAmbient", () => {
    expect(reconstructLux([light(0, "off", "on")], {}, area, 10, DEFAULT_ASSUMPTIONS)).toBeUndefined();
  });

  it("uses the last SetAmbient and the last light step before T", () => {
    const trace = [env(0, "day"), env(100, "dark"), light(200, "off", "on"), light(300, "on", "off"), light(400, "off", "on")];
    expect(reconstructLux(trace, { [LIGHT]: "off" }, area, 350, DEFAULT_ASSUMPTIONS)).toBe(5);
    expect(reconstructLux(trace, { [LIGHT]: "off" }, area, 250, DEFAULT_ASSUMPTIONS)).toBe(355);
    expect(reconstructLux(trace, { [LIGHT]: "off" }, area, 401, DEFAULT_ASSUMPTIONS)).toBe(355);
  });

  it("ignores steps at time T itself", () => {
    const trace = [env(0, "dark"), light(2_000, "off", "on")];
    expect(reconstructLux(trace, { [LIGHT]: "off" }, area, 2_000, DEFAULT_ASSUMPTIONS)).toBe(5);
  });

  it("falls back to the initial state for a light with no step", () => {
    expect(reconstructLux([env(0, "dusk")], { [LIGHT]: "on" }, area, 1, DEFAULT_ASSUMPTIONS)).toBe(430);
  });
});

describe("envRunArb", () => {
  it("produces valid model inputs and reaches the varied layout cases", () => {
    const counts = { runs: 0, sharedLight: 0, omittedContribution: 0, twoSensorArea: 0, withReports: 0 };
    fc.assert(
      fc.property(envRunArb(), (run) => {
        counts.runs += 1;
        expect(createEnvironmentModel(run.house.layout, run.assumptions).ok).toBe(true);
        const lights = run.house.layout.areas.flatMap((a) => a.lights);
        if (lights.some((l) => l.entityId === SHARED_LIGHT)) counts.sharedLight += 1;
        if (lights.some((l) => !("contributionLux" in l))) counts.omittedContribution += 1;
        if (run.house.layout.areas.some((a) => a.luxSensors.length >= 2)) counts.twoSensorArea += 1;
        const result = simulate(run.house.ir, run.commands, {
          seed: run.seed,
          layout: run.house.layout,
          initialStates: run.house.initialStates,
          environment: model(run),
        });
        if (result.trace.some((s) => s.event.kind === "SensorReport")) counts.withReports += 1;
      }),
      fcConfig,
    );
    console.log(`envRunArb observed cases: ${JSON.stringify(counts)}`);
    expect(counts.sharedLight).toBeGreaterThan(0);
    expect(counts.omittedContribution).toBeGreaterThan(0);
    expect(counts.twoSensorArea).toBeGreaterThan(0);
    expect(counts.withReports).toBeGreaterThan(0);
  });
});

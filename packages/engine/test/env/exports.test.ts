/**
 * Public surface of the environment model (task 3.5).
 * Requirements 8.1, 8.2.
 */
import { describe, expect, it } from "vitest";
import {
  areaLux,
  createEnvironmentModel,
  createSimulator,
  DEFAULT_ASSUMPTIONS,
  effectiveContribution,
} from "../../src/index";
import type {
  CreateEnvironmentResult,
  EnvError,
  EnvironmentModel,
  IR,
  Layout,
  LightContribution,
  SimulatorOptions,
} from "../../src/index";

const layout: Layout = {
  areas: [
    {
      id: "living",
      name: "Living room",
      lights: [{ entityId: "light.living", contributionLux: 350 }],
      luxSensors: ["sensor.living_lux"],
      motionSensors: [],
      doors: [],
    },
  ],
};

const ir: IR = { automations: [], coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] };

describe("engine entry point exports the environment API (Req 8.2)", () => {
  it("exports the factory, the lux functions and the defaults", () => {
    expect(typeof createEnvironmentModel).toBe("function");
    expect(typeof areaLux).toBe("function");
    expect(typeof effectiveContribution).toBe("function");
    expect(DEFAULT_ASSUMPTIONS.reportIntervalMs).toBe(2_000);
  });

  it("exports the types", () => {
    const result: CreateEnvironmentResult = createEnvironmentModel(layout, DEFAULT_ASSUMPTIONS);
    const error: EnvError = { code: "invalid_parameter", path: "assumptions.deadbandLux", value: -1 };
    const contribution: LightContribution = { areaId: "living", entityId: "light.living", contributionLux: 350, defaulted: false };
    expect(result.ok).toBe(true);
    expect(error.code).toBe("invalid_parameter");
    if (result.ok) {
      const model: EnvironmentModel = result.model;
      expect(model.contributions).toEqual([contribution]);
    }
  });
});

describe("the model plugs into SimulatorOptions.environment (Req 8.1)", () => {
  it("is accepted by createSimulator and drives a sensor report", () => {
    const created = createEnvironmentModel(layout, DEFAULT_ASSUMPTIONS);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const options: SimulatorOptions = { seed: 1, layout, environment: created.model };
    const sim = createSimulator(ir, options);
    expect(sim.ok).toBe(true);
    if (!sim.ok) return;
    sim.sim.apply({ kind: "SetAmbient", area: "living", level: "day" });
    sim.sim.apply({ kind: "Advance", deltaMs: 2_000 });
    expect(sim.sim.getState("sensor.living_lux")).toBe("600");
  });
});

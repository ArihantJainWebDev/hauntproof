/**
 * Modelled room lux and sensor reports (tasks 2.6, 2.15). Requirements 6.1 to 6.7, 7.1 to 7.4.
 * Traces are Hauntproof output, not an HA result; lux values are modelled, not measured.
 */
import { describe, expect, it } from "vitest";
import { annotateCounterexample, type TraceAnnotation } from "../../src/annotate";
import { createStateFold } from "../../src/annotate/fold";
import { buildIndexes } from "../../src/annotate/indexes";
import { reportFor } from "../../src/annotate/lux";
import { NOTE_ENV_DISABLED } from "../../src/annotate/text";
import { DEFAULT_ASSUMPTIONS } from "../../src/env";
import type { Assumptions, EnvCommand, Layout, TraceStep } from "../../src/types";
import { area, inputFor, irFrom } from "./helpers/build";

const ROOM = `
- id: lamp
  triggers:
    - trigger: state
      entity_id: binary_sensor.m
      to: "on"
  actions:
    - action: light.turn_on
      target:
        entity_id: light.shared
`;
const layout: Layout = {
  areas: [
    area("a", { name: "Room A", lights: [{ entityId: "light.shared", contributionLux: 100 }], luxSensors: ["sensor.a_lux"], motionSensors: ["binary_sensor.m"] }),
    area("b", { name: "Room B", lights: [{ entityId: "light.shared", contributionLux: 40 }], luxSensors: ["sensor.b_lux"] }),
  ],
};

function annotate(commands: EnvCommand[], assumptions: Assumptions = { ...DEFAULT_ASSUMPTIONS }): TraceAnnotation {
  const r = annotateCounterexample(inputFor({ ir: irFrom(ROOM), layout, commands, assumptions }));
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.annotation;
}

describe("lux entries and roomLux (Req 6)", () => {
  const a = annotate([
    { kind: "SetAmbient", area: "a", level: "dark" },
    { kind: "Motion", area: "a", on: true },
    { kind: "Advance", deltaMs: 5000 },
  ]);
  it("gives SetAmbient a before/after entry for its area only", () => {
    expect(a.steps[0]!.lux).toEqual([{ areaId: "a", before: null, after: 5 }]);
    expect(a.steps[0]!.roomLux).toEqual({ a: 5, b: null });
    expect(a.steps[0]!.line).toBe("Ambient light in Room A set to dark. Room A modelled lux not set → 5.");
  });
  it("gives a light in two areas one entry per area, null where no ambient is set", () => {
    const light = a.steps.find((s) => s.effect?.entityId === "light.shared")!;
    expect(light.lux).toEqual([
      { areaId: "a", before: 5, after: 105 },
      { areaId: "b", before: null, after: null },
    ]);
    expect(light.roomLux).toEqual({ a: 105, b: null });
    expect(light.line).toBe("lamp turned light.shared on. Room A modelled lux 5 → 105.");
  });
  it("gives other steps no lux entry and carries roomLux forward", () => {
    const motion = a.steps.find((s) => s.effect?.entityId === "binary_sensor.m")!;
    expect(motion.lux).toEqual([]);
    expect(motion.roomLux).toEqual({ a: 5, b: null });
  });
  it("links the report to the light change 2 seconds earlier", () => {
    const report = a.steps.find((s) => s.report !== undefined)!;
    const light = a.steps.find((s) => s.effect?.entityId === "light.shared")!;
    // SetAmbient and the light change share t = 0; the model's last change of that instant is reported.
    expect(report.report).toEqual({
      sensorId: "sensor.a_lux",
      areaId: "a",
      value: 105,
      modelledLux: 105,
      matches: true,
      exact: true,
      reflectsSteps: [0, light.index],
      delayMs: 2000,
    });
    expect(report.line).toBe(`sensor.a_lux reports 105, 2 seconds after light.shared turned on (step ${light.index + 1}).`);
  });
  it("links a report to a SetAmbient when that is the change", () => {
    const b = annotate([
      { kind: "SetAmbient", area: "a", level: "day" },
      { kind: "Advance", deltaMs: 3000 },
    ]);
    const report = b.steps.find((s) => s.report !== undefined)!;
    expect(report.report).toMatchObject({ value: 600, modelledLux: 600, matches: true, reflectsSteps: [0], delayMs: 2000 });
    expect(report.line).toBe("sensor.a_lux reports 600, 2 seconds after ambient light in Room A was set to day (step 1).");
  });
  it("sets every lux value to null and adds a note when the environment model is off", () => {
    const off = annotate(
      [
        { kind: "SetAmbient", area: "a", level: "dark" },
        { kind: "Motion", area: "a", on: true },
      ],
      { ...DEFAULT_ASSUMPTIONS, environmentEnabled: false },
    );
    expect(off.notes).toEqual([NOTE_ENV_DISABLED]);
    for (const s of off.steps) {
      expect(Object.values(s.roomLux).every((v) => v === null)).toBe(true);
      expect(s.lux.every((l) => l.before === null && l.after === null)).toBe(true);
      expect(s.line).not.toContain("modelled lux");
    }
  });
});

describe("reportFor on a value the model does not give (Req 7.4)", () => {
  it("returns matches false with the modelled value", () => {
    const idx = buildIndexes([], { automations: [], coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] }, layout);
    const fold = createStateFold({ "light.shared": "off" }, 2);
    fold.setLevel(0, "dark");
    const step: TraceStep & { event: { kind: "SensorReport"; entityId: string; value: number } } = {
      index: 3,
      time: 2000,
      channel: "sensor",
      event: { kind: "SensorReport", entityId: "sensor.a_lux", value: 999 },
    };
    const r = reportFor({ layout, assumptions: { ...DEFAULT_ASSUMPTIONS }, idx }, step, fold, fold, new Map([[0, [{ step: 0, areaIndex: 0 }]]]));
    expect(r.report).toEqual({ sensorId: "sensor.a_lux", areaId: "a", value: 999, modelledLux: 5, matches: false, exact: true, reflectsSteps: [0], delayMs: 2000 });
  });
});

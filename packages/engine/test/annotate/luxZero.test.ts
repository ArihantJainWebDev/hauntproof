/**
 * Zero report interval and a sensor outside the layout (task 5.4). Requirements 7.5, 7.6.
 * Traces are Hauntproof output, not an HA result; lux values are modelled.
 */
import { describe, expect, it } from "vitest";
import { annotateCounterexample } from "../../src/annotate";
import { NOTE_ZERO_INTERVAL } from "../../src/annotate/annotate";
import { createStateFold } from "../../src/annotate/fold";
import { buildIndexes } from "../../src/annotate/indexes";
import { reportFor } from "../../src/annotate/lux";
import { DEFAULT_ASSUMPTIONS } from "../../src/env";
import type { Layout, TraceStep } from "../../src/types";
import { area, inputFor, irFrom } from "./helpers/build";

const layout: Layout = { areas: [area("room", { name: "Room", lights: [{ entityId: "light.l", contributionLux: 100 }], luxSensors: ["sensor.lux"] })] };

describe("zero report interval (Req 7.5)", () => {
  it("links each report to the same-instant change, marks it approximate, and notes it once", () => {
    const ir = irFrom(`
- id: noop
  triggers:
    - trigger: state
      entity_id: binary_sensor.none
      to: "on"
  actions:
    - action: light.turn_on
      target:
        entity_id: light.l
`);
    const r = annotateCounterexample(
      inputFor({
        ir,
        layout,
        commands: [{ kind: "SetAmbient", area: "room", level: "dark" }, { kind: "ManualToggle", light: "light.l" }],
        assumptions: { ...DEFAULT_ASSUMPTIONS, reportIntervalMs: 0 },
      }),
    );
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    const reports = r.annotation.steps.filter((s) => s.report !== undefined);
    expect(reports.length).toBe(2);
    for (const s of reports) {
      expect(s.report).toMatchObject({ exact: false, delayMs: 0, matches: true });
      expect(s.report!.reflectsSteps.every((k) => k < s.index && r.annotation.steps[k]!.time === s.time)).toBe(true);
      expect(s.line).toContain("zero report interval, approximate");
    }
    expect(reports.map((s) => s.report!.value)).toEqual([5, 105]);
    expect(r.annotation.notes).toEqual([NOTE_ZERO_INTERVAL]);
  });
});

describe("sensor outside the layout (Req 7.6)", () => {
  it("has no area, no modelled value and no match", () => {
    const idx = buildIndexes([], { automations: [], coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] }, layout);
    const fold = createStateFold({}, 1);
    const step: TraceStep & { event: { kind: "SensorReport"; entityId: string; value: number } } = {
      index: 0,
      time: 2000,
      channel: "sensor",
      event: { kind: "SensorReport", entityId: "sensor.elsewhere", value: 7 },
    };
    const r = reportFor({ layout, assumptions: { ...DEFAULT_ASSUMPTIONS }, idx }, step, fold, fold, new Map());
    expect(r).toEqual({
      report: { sensorId: "sensor.elsewhere", areaId: null, value: 7, modelledLux: null, matches: false, exact: true, reflectsSteps: [], delayMs: null },
      approximate: false,
    });
  });
});

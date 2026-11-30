/**
 * Command targets (task 1.9). Requirements 2.2, 2.5 (X-11).
 */
import { describe, expect, it } from "vitest";
import { commandTargets } from "../../src/explore/targets";
import type { Area, Automation, IR, Layout } from "../../src/types";

function area(id: string, overrides: Partial<Area> = {}): Area {
  return { id, name: id, lights: [], luxSensors: [], motionSensors: [], doors: [], ...overrides };
}

function ir(automations: Automation[]): IR {
  return { automations, coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] };
}

function automation(id: string, overrides: Partial<Automation>): Automation {
  return { id, mode: "single", triggers: [], conditions: [], actions: [], ...overrides };
}

describe("commandTargets (X-11)", () => {
  it("picks motion and ambient Areas by their sensors, in Layout order", () => {
    const layout: Layout = {
      areas: [
        area("hall", { motionSensors: ["binary_sensor.hall_motion"] }),
        area("living", { luxSensors: ["sensor.living_lux"], motionSensors: ["binary_sensor.living_motion"] }),
        area("attic"),
        area("study", { luxSensors: ["sensor.study_lux"] }),
      ],
    };
    const t = commandTargets(ir([]), layout);
    expect(t.motionAreas).toEqual(["hall", "living"]);
    expect(t.ambientAreas).toEqual(["living", "study"]);
  });

  it("lists doors and lights once each, in Layout order", () => {
    const layout: Layout = {
      areas: [
        area("a", { lights: [{ entityId: "light.a", contributionLux: 1 }, { entityId: "light.shared", contributionLux: 1 }], doors: ["binary_sensor.d1"] }),
        area("b", { lights: [{ entityId: "light.shared", contributionLux: 2 }, { entityId: "light.b", contributionLux: 1 }], doors: ["binary_sensor.d1", "binary_sensor.d2"] }),
      ],
    };
    const t = commandTargets(ir([]), layout);
    expect(t.lights).toEqual(["light.a", "light.shared", "light.b"]);
    expect(t.doors).toEqual(["binary_sensor.d1", "binary_sensor.d2"]);
  });

  it("finds persons in triggers, nested conditions and service actions, once each, in IR order", () => {
    const house = ir([
      automation("a0", {
        triggers: [{ kind: "state", entityIds: ["person.sam", "binary_sensor.x"] }],
        conditions: [
          {
            kind: "and",
            conditions: [
              { kind: "not", conditions: [{ kind: "state", entityId: "person.alex", state: ["home"] }] },
              { kind: "or", conditions: [{ kind: "state", entityId: "person.sam", state: ["home"] }] },
            ],
          },
        ],
      }),
      automation("a1", {
        actions: [{ kind: "service", service: "input_boolean.turn_on", entityIds: ["person.kim", "input_boolean.g"] }],
      }),
    ]);
    expect(commandTargets(house, { areas: [] }).persons).toEqual(["sam", "alex", "kim"]);
  });

  it("ignores ids that are only the person prefix", () => {
    const house = ir([automation("a0", { triggers: [{ kind: "state", entityIds: ["person."] }] })]);
    expect(commandTargets(house, { areas: [] }).persons).toEqual([]);
  });

  it("lists opaque triggers with their indexes, in IR order", () => {
    const house = ir([
      automation("a0", {
        triggers: [
          { kind: "state", entityIds: ["binary_sensor.x"] },
          { kind: "opaque", reason: "unsupported trigger: time" },
        ],
      }),
      automation("a1", { triggers: [{ kind: "opaque", reason: "unsupported trigger: sun" }] }),
    ]);
    expect(commandTargets(house, { areas: [] }).opaque).toEqual([
      { automationId: "a0", triggerIndex: 1 },
      { automationId: "a1", triggerIndex: 0 },
    ]);
  });

  it("gives empty lists for an empty IR and layout", () => {
    expect(commandTargets(ir([]), { areas: [] })).toEqual({
      motionAreas: [],
      ambientAreas: [],
      doors: [],
      lights: [],
      persons: [],
      opaque: [],
    });
  });
});

import { describe, expect, it } from "vitest";
import { collectKnownEntities, validateEntity } from "../../src/spec/entities";
import type { Token } from "../../src/spec/tokenize";
import type { Automation, IR, Layout } from "../../src/types";

/** Requirements 9.1, 9.2, 9.3, 9.5. */

function tok(text: string, col = 1): Token {
  return {
    text,
    range: { start: { line: 1, col }, end: { line: 1, col: col + text.length } },
  };
}

function automation(partial: Partial<Automation> & { id: string }): Automation {
  return { mode: "single", triggers: [], conditions: [], actions: [], ...partial };
}

function ir(automations: Automation[]): IR {
  return { automations, coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] };
}

describe("validateEntity", () => {
  it("accepts a known entity", () => {
    expect(validateEntity(tok("light.living"), { ids: ["light.living"] })).toBeUndefined();
  });

  it("suggests light.living for the unknown light.livng, as an error at the Token", () => {
    const t = tok("light.livng", 5);
    const d = validateEntity(t, { ids: ["binary_sensor.hall_motion", "light.hall", "light.living"] });
    expect(d).toBeDefined();
    expect(d!.severity).toBe("error");
    expect(d!.message).toContain("light.livng");
    expect(d!.suggestion).toBe("light.living");
    expect(d!.range).toEqual(t.range);
  });

  it("breaks a distance tie with the lexicographically smallest ID", () => {
    // light.b is distance 1 from both; the input order puts the larger one first.
    const d = validateEntity(tok("light.b"), { ids: ["light.c", "light.a"] });
    expect(d!.severity).toBe("error");
    expect(d!.suggestion).toBe("light.a");
  });

  it("gives no suggestion when Known_Entities is empty", () => {
    const d = validateEntity(tok("light.livng"), { ids: [] });
    expect(d).toBeDefined();
    expect(d!.severity).toBe("error");
    expect(d!.message).toContain("light.livng");
    expect(d).not.toHaveProperty("suggestion");
  });
});

describe("collectKnownEntities", () => {
  const sample = ir([
    automation({
      id: "a1",
      triggers: [
        { kind: "state", entityIds: ["binary_sensor.hall_motion", "light.living"] },
        { kind: "numeric_state", entityIds: ["sensor.hall_lux"], below: 30 },
        { kind: "opaque", reason: "time trigger" },
      ],
      conditions: [
        { kind: "state", entityId: "input_boolean.guest_mode", state: ["off"] },
        {
          kind: "and",
          conditions: [
            {
              kind: "or",
              conditions: [
                { kind: "not", conditions: [{ kind: "state", entityId: "lock.front", state: ["locked"] }] },
                { kind: "numeric_state", entityId: "sensor.deep_lux", above: 10 },
              ],
            },
            { kind: "opaque", reason: "template" },
          ],
        },
      ],
      actions: [
        { kind: "service", service: "light.turn_on", entityIds: ["light.hall", "light.living"] },
        { kind: "delay", duration: 1000 },
      ],
    }),
  ]);

  it("collects trigger, nested condition and action entities, sorted and de-duplicated", () => {
    expect(collectKnownEntities(sample).ids).toEqual([
      "binary_sensor.hall_motion",
      "input_boolean.guest_mode",
      "light.hall",
      "light.living",
      "lock.front",
      "sensor.deep_lux",
      "sensor.hall_lux",
    ]);
  });

  it("adds Layout lights, lux sensors, motion sensors and doors", () => {
    const layout: Layout = {
      areas: [
        {
          id: "hall",
          name: "Hall",
          lights: [{ entityId: "light.hall", contributionLux: 350 }],
          luxSensors: ["sensor.hall_lux"],
          motionSensors: ["binary_sensor.hall_motion"],
          doors: ["binary_sensor.front_door"],
        },
        {
          id: "porch",
          name: "Porch",
          lights: [{ entityId: "light.porch", contributionLux: 200 }],
          luxSensors: [],
          motionSensors: [],
          doors: [],
        },
      ],
    };
    const ids = collectKnownEntities(sample, layout).ids;
    expect(ids).toEqual([
      "binary_sensor.front_door",
      "binary_sensor.hall_motion",
      "input_boolean.guest_mode",
      "light.hall",
      "light.living",
      "light.porch",
      "lock.front",
      "sensor.deep_lux",
      "sensor.hall_lux",
    ]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("returns an empty list for an empty IR and no Layout", () => {
    expect(collectKnownEntities(ir([])).ids).toEqual([]);
  });
});

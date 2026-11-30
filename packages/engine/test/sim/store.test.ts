import { describe, expect, it } from "vitest";
import type { Automation, IR, Layout } from "../../src/types";
import {
  collectEntityIds,
  createStateStore,
  defaultStateFor,
  readState,
  setEntityState,
} from "../../src/sim/store";

function automation(id: string, parts: Partial<Automation> = {}): Automation {
  return { id, mode: "single", triggers: [], conditions: [], actions: [], ...parts };
}

function irOf(automations: Automation[]): IR {
  return { automations, coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] };
}

const lightA = automation("a", {
  triggers: [{ kind: "numeric_state", entityIds: ["sensor.lux"], below: 50 }],
  conditions: [
    {
      kind: "and",
      conditions: [
        { kind: "state", entityId: "binary_sensor.motion", state: ["on"] },
        { kind: "not", conditions: [{ kind: "numeric_state", entityId: "sensor.temp", above: 30 }] },
      ],
    },
  ],
  actions: [
    { kind: "service", service: "light.turn_on", entityIds: ["light.ceiling"] },
    { kind: "delay", duration: 1000 },
  ],
});

const lockB = automation("b", {
  triggers: [
    { kind: "state", entityIds: ["person.alice", "binary_sensor.door"], to: ["off"] },
    { kind: "opaque", reason: "unsupported trigger" },
  ],
  actions: [{ kind: "service", service: "lock.lock", entityIds: ["lock.front"] }],
});

const layout: Layout = {
  areas: [
    {
      id: "living",
      name: "Living room",
      lights: [{ entityId: "light.lamp", contributionLux: 350 }],
      luxSensors: ["sensor.living_lux"],
      motionSensors: ["binary_sensor.living_motion"],
      doors: ["binary_sensor.patio"],
    },
  ],
};

describe("defaultStateFor (assumption R-26: domain defaults, not HA behaviour)", () => {
  it.each([
    ["light.ceiling", "off"],
    ["switch.fan", "off"],
    ["input_boolean.guest_mode", "off"],
    ["binary_sensor.motion", "off"],
    ["lock.front", "unlocked"],
    ["person.alice", "not_home"],
  ])("R-26 (assumption): %s defaults to %s", (entityId, expected) => {
    expect(defaultStateFor(entityId)).toBe(expected);
  });

  it("R-26 (assumption): any other domain falls back to unknown", () => {
    expect(defaultStateFor("sensor.lux")).toBe("unknown");
    expect(defaultStateFor("climate.hall")).toBe("unknown");
    expect(defaultStateFor("no_domain")).toBe("unknown");
    expect(defaultStateFor(".light")).toBe("unknown");
  });
});

describe("collectEntityIds", () => {
  it("collects ids from triggers, nested conditions, service actions, layout and initialStates", () => {
    const ids = collectEntityIds(irOf([lightA, lockB]), layout, { "switch.extra": "on" });
    expect(ids).toEqual([
      "binary_sensor.door",
      "binary_sensor.living_motion",
      "binary_sensor.motion",
      "binary_sensor.patio",
      "light.ceiling",
      "light.lamp",
      "lock.front",
      "person.alice",
      "sensor.living_lux",
      "sensor.lux",
      "sensor.temp",
      "switch.extra",
    ]);
  });

  it("initialisation order is sorted and independent of input order", () => {
    const forward = createStateStore(irOf([lightA, lockB]), layout, { "switch.z": "on", "switch.a": "on" });
    const reversed = createStateStore(irOf([lockB, lightA]), layout, { "switch.a": "on", "switch.z": "on" });
    const keys = [...forward.keys()];
    expect(keys).toEqual([...keys].sort());
    expect([...reversed.keys()]).toEqual(keys);
    expect([...reversed.entries()]).toEqual([...forward.entries()]);
  });

  it("returns each id once", () => {
    const dup = automation("c", {
      triggers: [{ kind: "state", entityIds: ["light.ceiling"], to: ["on"] }],
      actions: [{ kind: "service", service: "light.turn_off", entityIds: ["light.ceiling"] }],
    });
    expect(collectEntityIds(irOf([dup, lightA]), undefined, { "light.ceiling": "on" })).toEqual([
      "binary_sensor.motion",
      "light.ceiling",
      "sensor.lux",
      "sensor.temp",
    ]);
  });
});

describe("createStateStore", () => {
  it("R-26 (assumption): applies domain defaults at t = 0 when initialStates gives no value", () => {
    const store = createStateStore(irOf([lightA, lockB]), layout);
    expect(readState(store, "light.ceiling")).toBe("off");
    expect(readState(store, "lock.front")).toBe("unlocked");
    expect(readState(store, "person.alice")).toBe("not_home");
    expect(readState(store, "sensor.lux")).toBe("unknown");
    for (const entry of store.values()) expect(entry.lastChanged).toBe(0);
  });

  it("initialStates overrides the R-26 default and adds entities not in the IR or layout", () => {
    const store = createStateStore(irOf([lightA]), undefined, {
      "light.ceiling": "on",
      "sensor.lux": "12",
      "input_boolean.vacation": "on",
    });
    expect(readState(store, "light.ceiling")).toBe("on");
    expect(readState(store, "sensor.lux")).toBe("12");
    expect(readState(store, "input_boolean.vacation")).toBe("on");
    expect(readState(store, "binary_sensor.motion")).toBe("off");
  });

  it("R-02: attributes are always empty (attributes are not modelled)", () => {
    const store = createStateStore(irOf([lightA, lockB]), layout, { "light.ceiling": "on" });
    for (const entry of store.values()) expect(entry.attributes).toEqual({});
    setEntityState(store, "light.ceiling", "off", 5000);
    setEntityState(store, "switch.new", "on", 6000);
    expect(store.get("light.ceiling")?.attributes).toEqual({});
    expect(store.get("switch.new")?.attributes).toEqual({});
  });
});

describe("readState and setEntityState", () => {
  it("readState returns undefined for an absent entity", () => {
    expect(readState(createStateStore(irOf([])), "light.nowhere")).toBeUndefined();
  });

  it("setEntityState returns the previous state and stamps lastChanged", () => {
    const store = createStateStore(irOf([lightA]));
    expect(setEntityState(store, "light.ceiling", "on", 2000)).toBe("off");
    expect(store.get("light.ceiling")).toEqual({ state: "on", attributes: {}, lastChanged: 2000 });
  });

  it("R-29 (assumption): writing an entity the store has never seen returns null", () => {
    const store = createStateStore(irOf([]));
    expect(setEntityState(store, "switch.new", "on", 1000)).toBeNull();
    expect(readState(store, "switch.new")).toBe("on");
  });
});

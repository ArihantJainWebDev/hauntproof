/**
 * State fold and pre-pass indexes (tasks 1.4, 1.6). Requirements 6.2, 6.3, 6.5; D-1, D-2, D-6.
 */
import { describe, expect, it } from "vitest";
import { createStateFold } from "../../src/annotate/fold";
import { buildIndexes } from "../../src/annotate/indexes";
import type { IR } from "../../src/types";
import { area } from "./helpers/build";

const EMPTY_IR: IR = { automations: [], coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] };

describe("StateFold (D-1)", () => {
  it("applies effects and levels, and a copy is independent", () => {
    const fold = createStateFold({ "light.a": "off" }, 2);
    fold.apply({ entityId: "light.a", new: "on" });
    fold.setLevel(1, "dark");
    const snap = fold.copy();
    fold.apply({ entityId: "light.a", new: "off" });
    fold.setLevel(1, "day");
    expect(snap.get("light.a")).toBe("on");
    expect(snap.level(1)).toBe("dark");
    expect(fold.get("light.a")).toBe("off");
    expect(fold.level(1)).toBe("day");
    expect(fold.level(0)).toBeUndefined();
  });
  it("stores an entity id __proto__ as data and reports absent ids as undefined", () => {
    const fold = createStateFold({}, 0);
    fold.apply({ entityId: "__proto__", new: "on" });
    expect(fold.get("__proto__")).toBe("on");
    expect(Object.keys(fold.states)).toEqual(["__proto__"]);
    expect(fold.get("constructor")).toBeUndefined();
  });
  it("does not change the initial record", () => {
    const init = { "light.a": "off" };
    const fold = createStateFold(init, 0);
    fold.apply({ entityId: "light.a", new: "on" });
    expect(init).toEqual({ "light.a": "off" });
  });
});

describe("buildIndexes (D-2, D-6)", () => {
  it("lists a light shared by two areas under both, and first-occurrence area ids", () => {
    const layout = {
      areas: [
        area("a", { lights: [{ entityId: "light.shared", contributionLux: 1 }], luxSensors: ["sensor.lux"] }),
        area("b", { lights: [{ entityId: "light.shared", contributionLux: 2 }], luxSensors: ["sensor.lux"] }),
        area("a", { lights: [{ entityId: "light.x", contributionLux: 3 }] }),
      ],
    };
    const idx = buildIndexes([], EMPTY_IR, layout);
    expect(idx.areasOfLight.get("light.shared")).toEqual([0, 1]);
    expect(idx.areasOfLight.get("light.x")).toEqual([2]);
    expect(idx.areaOfSensor.get("sensor.lux")).toBe(0);
    expect(idx.areaIndexById.get("a")).toBe(0);
    expect(idx.uniqueAreas).toEqual([0, 1]);
  });
});

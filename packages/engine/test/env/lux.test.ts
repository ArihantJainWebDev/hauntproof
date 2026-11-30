/**
 * Unit tests for the lux formula (task 1.7).
 * Requirements 1.5, 2.2, 2.3, 2.4, 2.5, 2.7, 2.8.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env/assumptions";
import { areaLux, effectiveContribution } from "../../src/env/lux";
import type { AmbientLevel, Area } from "../../src/types";

function area(lights: Array<{ entityId: string; contributionLux?: number }>): Pick<Area, "lights"> {
  // A light entry without contributionLux models an unvalidated layout.json (E-08).
  return { lights: lights as Area["lights"] };
}

function states(map: Record<string, string>): (id: string) => string | undefined {
  return (id) => map[id];
}

const living = area([{ entityId: "light.living", contributionLux: 350 }]);

describe("areaLux (Req 2.2 to 2.5, 2.8)", () => {
  it("is undefined with no ambient level, even with lights on (E-03)", () => {
    expect(areaLux(living, undefined, states({ "light.living": "on" }), DEFAULT_ASSUMPTIONS)).toBeUndefined();
  });

  it.each<[AmbientLevel, number]>([
    ["dark", 5],
    ["dusk", 80],
    ["day", 600],
  ])("gives the ambient value for %s with all lights off", (level, lux) => {
    expect(areaLux(living, level, states({ "light.living": "off" }), DEFAULT_ASSUMPTIONS)).toBe(lux);
  });

  it("adds the full contribution of a light that is on (brightnessFraction = 1)", () => {
    expect(areaLux(living, "dark", states({ "light.living": "on" }), DEFAULT_ASSUMPTIONS)).toBe(355);
  });

  it.each(["off", "unknown", "unavailable", "ON", "On", ""])("counts the state %j as 0 lx", (state) => {
    expect(areaLux(living, "dusk", states({ "light.living": state }), DEFAULT_ASSUMPTIONS)).toBe(80);
  });

  it("counts an absent entity as 0 lx", () => {
    expect(areaLux(living, "dusk", states({}), DEFAULT_ASSUMPTIONS)).toBe(80);
  });

  it("adds every light that is on, and only those", () => {
    const room = area([
      { entityId: "light.a", contributionLux: 350 },
      { entityId: "light.b", contributionLux: 120 },
      { entityId: "light.c", contributionLux: 40 },
    ]);
    const s = states({ "light.a": "on", "light.b": "on", "light.c": "off" });
    expect(areaLux(room, "dark", s, DEFAULT_ASSUMPTIONS)).toBe(5 + 350 + 120);
  });

  it("uses the default contribution for an entry without contributionLux (E-08)", () => {
    const room = area([{ entityId: "light.lamp" }]);
    expect(areaLux(room, "dark", states({ "light.lamp": "on" }), DEFAULT_ASSUMPTIONS)).toBe(5 + 350);
    const assumptions = { ...DEFAULT_ASSUMPTIONS, defaultLightContributionLux: 42 };
    expect(areaLux(room, "dark", states({ "light.lamp": "on" }), assumptions)).toBe(5 + 42);
  });

  it("counts a shared light in each Area with that Area's own entry (Req 2.7)", () => {
    const kitchen = area([{ entityId: "light.open_plan", contributionLux: 200 }]);
    const dining = area([{ entityId: "light.open_plan", contributionLux: 90 }]);
    const s = states({ "light.open_plan": "on" });
    expect(areaLux(kitchen, "dark", s, DEFAULT_ASSUMPTIONS)).toBe(205);
    expect(areaLux(dining, "dark", s, DEFAULT_ASSUMPTIONS)).toBe(95);
  });

  it("adds nothing for a light with contribution 0", () => {
    const room = area([{ entityId: "light.dim", contributionLux: 0 }]);
    expect(areaLux(room, "day", states({ "light.dim": "on" }), DEFAULT_ASSUMPTIONS)).toBe(600);
  });

  it("uses the ambientLux values from the assumptions it is given", () => {
    const assumptions = { ...DEFAULT_ASSUMPTIONS, ambientLux: { dark: 1, dusk: 2, day: 3 } };
    expect(areaLux(living, "day", states({ "light.living": "on" }), assumptions)).toBe(353);
  });

  it("sums ambient first, then lights in area.lights order (D-6)", () => {
    // (0.3 + 0.1) + 0.2 and (0.3 + 0.2) + 0.1 differ in floating point, so the order is observable.
    const ordered = 0.3 + 0.1 + 0.2;
    const reversed = 0.3 + 0.2 + 0.1;
    expect(ordered).not.toBe(reversed);
    const assumptions = { ...DEFAULT_ASSUMPTIONS, ambientLux: { dark: 0.3, dusk: 80, day: 600 } };
    const s = states({ "light.x": "on", "light.y": "on" });
    const xy = area([
      { entityId: "light.x", contributionLux: 0.1 },
      { entityId: "light.y", contributionLux: 0.2 },
    ]);
    const yx = area([
      { entityId: "light.y", contributionLux: 0.2 },
      { entityId: "light.x", contributionLux: 0.1 },
    ]);
    expect(areaLux(xy, "dark", s, assumptions)).toBe(ordered);
    expect(areaLux(yx, "dark", s, assumptions)).toBe(reversed);
  });
});

describe("effectiveContribution (Req 1.5, E-08)", () => {
  it("returns contributionLux when the entry has one, including 0", () => {
    expect(effectiveContribution({ entityId: "light.a", contributionLux: 120 }, DEFAULT_ASSUMPTIONS)).toBe(120);
    expect(effectiveContribution({ entityId: "light.a", contributionLux: 0 }, DEFAULT_ASSUMPTIONS)).toBe(0);
  });

  it("returns defaultLightContributionLux when the entry has none", () => {
    expect(effectiveContribution({ entityId: "light.a" }, DEFAULT_ASSUMPTIONS)).toBe(350);
    expect(effectiveContribution({ entityId: "light.a" }, { defaultLightContributionLux: 7 })).toBe(7);
  });
});

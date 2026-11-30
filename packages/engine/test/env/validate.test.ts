/// <reference types="node" />
/**
 * Unit tests for input validation (task 1.9).
 * Requirements 1.3, 1.4, 3.7 (E-04, E-09).
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env/assumptions";
import { validateEnvironmentInputs } from "../../src/env/validate";
import type { Area, Assumptions, Layout } from "../../src/types";

const HOLLOW_LAYOUT_PATH = fileURLToPath(
  new URL("../../../../fixtures/samples/hollow-house/layout.json", import.meta.url),
);
const hollowLayout = JSON.parse(fs.readFileSync(HOLLOW_LAYOUT_PATH, "utf8")) as Layout;

function makeArea(id: string, overrides: Partial<Area> = {}): Area {
  return {
    id,
    name: id,
    lights: [{ entityId: `light.${id}`, contributionLux: 350 }],
    luxSensors: [`sensor.${id}_lux`],
    motionSensors: [],
    doors: [],
    ...overrides,
  };
}

const twoAreas: Layout = { areas: [makeArea("living"), makeArea("hall")] };

function withAssumptions(overrides: Partial<Assumptions>): Assumptions {
  return { ...DEFAULT_ASSUMPTIONS, ...overrides };
}

const BAD_VALUES = [-1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];

describe("validateEnvironmentInputs (Req 1.3, 1.4)", () => {
  it("accepts the defaults with the Hollow House layout", () => {
    expect(validateEnvironmentInputs(hollowLayout, DEFAULT_ASSUMPTIONS)).toBeUndefined();
  });

  it("accepts an empty layout", () => {
    expect(validateEnvironmentInputs({ areas: [] }, DEFAULT_ASSUMPTIONS)).toBeUndefined();
  });

  describe.each<[string, (v: number) => Assumptions]>([
    ["assumptions.reportIntervalMs", (v) => withAssumptions({ reportIntervalMs: v })],
    ["assumptions.deadbandLux", (v) => withAssumptions({ deadbandLux: v })],
    ["assumptions.defaultLightContributionLux", (v) => withAssumptions({ defaultLightContributionLux: v })],
    ["assumptions.ambientLux.dark", (v) => withAssumptions({ ambientLux: { dark: v, dusk: 80, day: 600 } })],
    ["assumptions.ambientLux.dusk", (v) => withAssumptions({ ambientLux: { dark: 5, dusk: v, day: 600 } })],
    ["assumptions.ambientLux.day", (v) => withAssumptions({ ambientLux: { dark: 5, dusk: 80, day: v } })],
  ])("%s", (path, make) => {
    it.each(BAD_VALUES)("rejects %d with the exact path and value", (value) => {
      expect(validateEnvironmentInputs(twoAreas, make(value))).toEqual({ code: "invalid_parameter", path, value });
    });

    it("accepts 0", () => {
      expect(validateEnvironmentInputs(twoAreas, make(0))).toBeUndefined();
    });
  });

  describe("layout contributionLux", () => {
    it.each(BAD_VALUES)("rejects %d with the area and light index in the path", (value) => {
      const layout: Layout = {
        areas: [
          makeArea("living"),
          makeArea("hall", {
            lights: [
              { entityId: "light.hall", contributionLux: 350 },
              { entityId: "light.hall_lamp", contributionLux: value },
            ],
          }),
        ],
      };
      expect(validateEnvironmentInputs(layout, DEFAULT_ASSUMPTIONS)).toEqual({
        code: "invalid_parameter",
        path: "layout.areas.1.lights.1.contributionLux",
        value,
      });
    });

    it("accepts 0 and an omitted contributionLux (E-08)", () => {
      const layout: Layout = {
        areas: [
          makeArea("living", {
            lights: [
              { entityId: "light.a", contributionLux: 0 },
              { entityId: "light.b" } as Area["lights"][number],
            ],
          }),
        ],
      };
      expect(validateEnvironmentInputs(layout, DEFAULT_ASSUMPTIONS)).toBeUndefined();
    });
  });

  describe("lux sensors in several Areas (E-04)", () => {
    it("rejects a sensor listed in two Areas, naming both in Layout order", () => {
      const layout: Layout = {
        areas: [makeArea("living", { luxSensors: ["sensor.shared"] }), makeArea("hall", { luxSensors: ["sensor.shared"] })],
      };
      expect(validateEnvironmentInputs(layout, DEFAULT_ASSUMPTIONS)).toEqual({
        code: "lux_sensor_in_several_areas",
        entityId: "sensor.shared",
        areaIds: ["living", "hall"],
      });
    });

    it("names all three Areas when a sensor is listed in three", () => {
      const layout: Layout = {
        areas: [
          makeArea("a", { luxSensors: ["sensor.x"] }),
          makeArea("b", { luxSensors: ["sensor.y"] }),
          makeArea("c", { luxSensors: ["sensor.x"] }),
          makeArea("d", { luxSensors: ["sensor.x"] }),
        ],
      };
      expect(validateEnvironmentInputs(layout, DEFAULT_ASSUMPTIONS)).toEqual({
        code: "lux_sensor_in_several_areas",
        entityId: "sensor.x",
        areaIds: ["a", "c", "d"],
      });
    });

    it("accepts a sensor repeated inside one Area", () => {
      const layout: Layout = { areas: [makeArea("living", { luxSensors: ["sensor.l", "sensor.l"] })] };
      expect(validateEnvironmentInputs(layout, DEFAULT_ASSUMPTIONS)).toBeUndefined();
    });

    it("reports the first shared sensor in Layout order", () => {
      const layout: Layout = {
        areas: [
          makeArea("a", { luxSensors: ["sensor.p", "sensor.q"] }),
          makeArea("b", { luxSensors: ["sensor.q", "sensor.p"] }),
        ],
      };
      expect(validateEnvironmentInputs(layout, DEFAULT_ASSUMPTIONS)).toMatchObject({ entityId: "sensor.p" });
    });
  });

  describe("fixed check order", () => {
    const sharedSensor: Layout = {
      areas: [
        makeArea("a", { luxSensors: ["sensor.s"], lights: [{ entityId: "light.a", contributionLux: -5 }] }),
        makeArea("b", { luxSensors: ["sensor.s"] }),
      ],
    };

    it("reports the scalar parameters before ambient levels, contributions and sensors", () => {
      const assumptions = withAssumptions({
        deadbandLux: -1,
        reportIntervalMs: Number.NaN,
        ambientLux: { dark: -1, dusk: 80, day: 600 },
      });
      expect(validateEnvironmentInputs(sharedSensor, assumptions)).toMatchObject({
        path: "assumptions.reportIntervalMs",
      });
      const noInterval = { ...assumptions, reportIntervalMs: 2000 };
      expect(validateEnvironmentInputs(sharedSensor, noInterval)).toMatchObject({ path: "assumptions.deadbandLux" });
    });

    it("reports ambient levels before contributions, and contributions before shared sensors", () => {
      const badAmbient = withAssumptions({ ambientLux: { dark: 5, dusk: -1, day: Number.NaN } });
      expect(validateEnvironmentInputs(sharedSensor, badAmbient)).toMatchObject({ path: "assumptions.ambientLux.dusk" });
      expect(validateEnvironmentInputs(sharedSensor, DEFAULT_ASSUMPTIONS)).toEqual({
        code: "invalid_parameter",
        path: "layout.areas.0.lights.0.contributionLux",
        value: -5,
      });
    });
  });
});

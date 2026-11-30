/**
 * Living-room light and the Quiet House off threshold (task 5.4).
 * Requirements 8.1, 8.7, 8.8, 13.15.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/index";
import type { IR } from "../../src/index";
import { HOUSES, loadHouse } from "./helpers/samples";

/**
 * Daytime ambient lux, the `day` value of the ambient table in `03` §3.3 (600 lux).
 * Read from the engine's defaults so the test follows the model it guards.
 */
const DAY_AMBIENT_LUX: number = DEFAULT_ASSUMPTIONS.ambientLux.day;

const LIVING_ROOM = "living_room";
const LUX_SENSOR = "sensor.living_room_lux";

interface LayoutLight {
  readonly entityId: string;
  readonly contributionLux: number;
}
interface LayoutArea {
  readonly id: string;
  readonly lights: readonly LayoutLight[];
}

function livingRoomLights(layout: unknown): readonly LayoutLight[] {
  const areas = (layout as { areas: readonly LayoutArea[] }).areas;
  const area = areas.find((a) => a.id === LIVING_ROOM);
  if (area === undefined) throw new Error(`layout has no ${LIVING_ROOM} area`);
  return area.lights;
}

type NumericTrigger = Extract<IR["automations"][number]["triggers"][number], { kind: "numeric_state" }>;

describe.each(HOUSES)("%s living_room", (house) => {
  it("has exactly one light, light.living_room at 350 lux", () => {
    const lights = livingRoomLights(loadHouse(house).layout);
    expect(lights).toHaveLength(1);
    expect(lights[0].entityId).toBe("light.living_room");
    expect(lights[0].contributionLux).toBe(350);
  });
});

describe("quiet-house bright-light-off threshold", () => {
  it("is above day ambient plus every living_room light", () => {
    expect(DAY_AMBIENT_LUX).toBe(600);
    const { ir, layout } = loadHouse("quiet-house");
    const automation = ir.automations.find((a) => a.id === "bright-light-off");
    if (automation === undefined) throw new Error("no automation with id bright-light-off");

    const numeric = automation.triggers.filter(
      (t): t is NumericTrigger => t.kind === "numeric_state" && t.entityIds.includes(LUX_SENSOR),
    );
    expect(numeric).toHaveLength(1);
    const above = numeric[0].above;
    if (above === undefined) throw new Error("bright-light-off numeric_state trigger has no above");

    const lightSum = livingRoomLights(layout).reduce((sum, l) => sum + l.contributionLux, 0);
    expect(above).toBeGreaterThan(DAY_AMBIENT_LUX + lightSum);
  });
});

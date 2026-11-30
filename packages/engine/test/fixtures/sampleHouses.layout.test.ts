import { describe, expect, it } from "vitest";
import { collectKnownEntities } from "../../src/index";
import type { Area, Layout } from "../../src/index";
import { HOUSES, loadHouse } from "./helpers/samples";

// Local copy of the Layout_Shape check in `parseLayout` (apps/web/src/samples.ts).
// The engine must not import from apps/web, so the shape is mirrored here.
const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

function isArea(value: unknown): value is Area {
  if (typeof value !== "object" || value === null) return false;
  const area = value as Record<string, unknown>;
  return (
    typeof area.id === "string" &&
    typeof area.name === "string" &&
    Array.isArray(area.lights) &&
    area.lights.every(
      (light) =>
        typeof light === "object" &&
        light !== null &&
        typeof (light as Record<string, unknown>).entityId === "string" &&
        typeof (light as Record<string, unknown>).contributionLux === "number",
    ) &&
    isStringArray(area.luxSensors) &&
    isStringArray(area.motionSensors) &&
    isStringArray(area.doors)
  );
}

function isLayout(value: unknown): value is Layout {
  if (typeof value !== "object" || value === null) return false;
  const areas = (value as Record<string, unknown>).areas;
  return Array.isArray(areas) && areas.every(isArea);
}

type PlacedKind = "light" | "motion" | "lux" | "door";

/** Kind of a layout-placed entity, or undefined for entities that are not placed (switch, lock, person, ...). */
function placedKind(id: string): PlacedKind | undefined {
  if (id.startsWith("light.")) return "light";
  if (id.startsWith("binary_sensor.") && id.endsWith("_motion")) return "motion";
  if (id.startsWith("sensor.") && id.endsWith("_lux")) return "lux";
  if (id.startsWith("binary_sensor.") && id.endsWith("_door")) return "door";
  return undefined;
}

/** Area ids whose matching list contains `id`. */
function areasListing(layout: Layout, id: string, kind: PlacedKind): string[] {
  return layout.areas
    .filter((area) => {
      switch (kind) {
        case "light":
          return area.lights.some((light) => light.entityId === id);
        case "motion":
          return area.motionSensors.includes(id);
        case "lux":
          return area.luxSensors.includes(id);
        case "door":
          return area.doors.includes(id);
      }
    })
    .map((area) => area.id);
}

describe.each(HOUSES)("%s layout.json", (house) => {
  const loaded = loadHouse(house);

  it("conforms to the Layout_Shape", () => {
    expect(isLayout(loaded.layout)).toBe(true);
  });

  it("uses area ids matching ^[a-z0-9_]+$", () => {
    if (!isLayout(loaded.layout)) throw new Error("layout.json does not conform to the Layout_Shape");
    for (const area of loaded.layout.areas) expect(area.id).toMatch(/^[a-z0-9_]+$/);
  });

  it("lists sensor.living_room_lux as the only lux sensor", () => {
    if (!isLayout(loaded.layout)) throw new Error("layout.json does not conform to the Layout_Shape");
    const luxSensors = loaded.layout.areas.flatMap((area) => area.luxSensors);
    expect(luxSensors).toEqual(["sensor.living_room_lux"]);
  });

  it("places every light, motion, lux and door entity of the IR in exactly one area", () => {
    if (!isLayout(loaded.layout)) throw new Error("layout.json does not conform to the Layout_Shape");
    const layout = loaded.layout;
    const referenced = collectKnownEntities(loaded.ir).ids.flatMap((id) => {
      const kind = placedKind(id);
      return kind === undefined ? [] : [{ id, kind }];
    });
    // Guard against a vacuous pass: the house uses each kind at least once.
    expect(new Set(referenced.map((entry) => entry.kind))).toEqual(
      new Set<PlacedKind>(["light", "motion", "lux", "door"]),
    );
    const misplaced = referenced
      .map(({ id, kind }) => ({ id, areas: areasListing(layout, id, kind) }))
      .filter((entry) => entry.areas.length !== 1);
    expect(misplaced).toEqual([]);
  });
});

describe("layout.json across houses", () => {
  it("is equal as parsed JSON in every house", () => {
    const [first, ...rest] = HOUSES.map((house) => loadHouse(house).layout);
    for (const layout of rest) expect(layout).toEqual(first);
  });
});

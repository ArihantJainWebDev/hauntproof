import { describe, expect, it } from "vitest";
import type { Area, EnvCommand, Layout } from "../../src/types";
import { resolveCommand } from "../../src/sim/commandResolver";

// R-27 is a Hauntproof modelling assumption (design.md, assumption table), not
// Home Assistant behaviour. These tests pin the mapping the simulator uses.

function area(id: string, parts: Partial<Area> = {}): Area {
  return { id, name: id, lights: [], luxSensors: [], motionSensors: [], doors: [], ...parts };
}

// Motion sensors are deliberately out of alphabetical order so the test can tell
// layout order from sorted order. The second area has a name equal to the first
// area's id, so a lookup by name instead of id would pick the wrong area.
const layout: Layout = {
  areas: [
    area("living", {
      name: "Living room",
      motionSensors: ["binary_sensor.z_motion", "binary_sensor.a_motion", "binary_sensor.m_motion"],
    }),
    area("hall", { name: "living", motionSensors: ["binary_sensor.hall_motion"] }),
  ],
};

const noState = (): string | undefined => undefined;

describe("resolveCommand (R-27, Hauntproof modelling assumption, not an HA fact)", () => {
  it("R-27 (assumption): Motion on sets every motion sensor of the area to on, in layout order", () => {
    expect(resolveCommand({ kind: "Motion", area: "living", on: true }, layout, noState)).toEqual({
      ok: true,
      writes: [
        { entityId: "binary_sensor.z_motion", state: "on" },
        { entityId: "binary_sensor.a_motion", state: "on" },
        { entityId: "binary_sensor.m_motion", state: "on" },
      ],
    });
  });

  it("R-27 (assumption): Motion off sets every motion sensor of the area to off, looked up by area id", () => {
    expect(resolveCommand({ kind: "Motion", area: "hall", on: false }, layout, noState)).toEqual({
      ok: true,
      writes: [{ entityId: "binary_sensor.hall_motion", state: "off" }],
    });
  });

  it("R-27 (assumption): Motion in an area with no motion sensors gives no writes", () => {
    const empty: Layout = { areas: [area("attic")] };
    expect(resolveCommand({ kind: "Motion", area: "attic", on: true }, empty, noState)).toEqual({
      ok: true,
      writes: [],
    });
  });

  it("R-27 (assumption): Motion with an area missing from the layout returns unknown_area", () => {
    expect(resolveCommand({ kind: "Motion", area: "cellar", on: true }, layout, noState)).toEqual({
      ok: false,
      error: { code: "unknown_area", area: "cellar" },
    });
  });

  it("R-27 (assumption): Motion with no layout returns unknown_area", () => {
    expect(resolveCommand({ kind: "Motion", area: "living", on: true }, undefined, noState)).toEqual({
      ok: false,
      error: { code: "unknown_area", area: "living" },
    });
  });

  it("R-27 (assumption): Door open sets the entity to on and Door closed sets it to off", () => {
    const door = "binary_sensor.front_door";
    expect(resolveCommand({ kind: "Door", entityId: door, open: true }, layout, noState)).toEqual({
      ok: true,
      writes: [{ entityId: door, state: "on" }],
    });
    expect(resolveCommand({ kind: "Door", entityId: door, open: false }, undefined, noState)).toEqual({
      ok: true,
      writes: [{ entityId: door, state: "off" }],
    });
  });

  it("R-27 (assumption): Presence sets person.<name> to home or not_home", () => {
    expect(resolveCommand({ kind: "Presence", person: "alice", home: true }, layout, noState)).toEqual({
      ok: true,
      writes: [{ entityId: "person.alice", state: "home" }],
    });
    expect(resolveCommand({ kind: "Presence", person: "alice", home: false }, undefined, noState)).toEqual({
      ok: true,
      writes: [{ entityId: "person.alice", state: "not_home" }],
    });
  });

  it("R-27 (assumption): ManualToggle sets an on light to off and any other state to on", () => {
    const light = "light.ceiling";
    const cmd: EnvCommand = { kind: "ManualToggle", light };
    const cases: Array<[string | undefined, string]> = [
      ["on", "off"],
      ["off", "on"],
      ["unknown", "on"],
      [undefined, "on"],
    ];
    for (const [current, expected] of cases) {
      const seen: string[] = [];
      const getState = (id: string): string | undefined => {
        seen.push(id);
        return current;
      };
      expect(resolveCommand(cmd, layout, getState)).toEqual({
        ok: true,
        writes: [{ entityId: light, state: expected }],
      });
      expect(seen).toEqual([light]);
    }
  });

  it("R-27 (assumption): SetAmbient, Advance and FireOpaque give no writes", () => {
    const cmds: EnvCommand[] = [
      { kind: "SetAmbient", area: "living", level: "dark" },
      { kind: "SetAmbient", area: "cellar", level: "day" },
      { kind: "Advance", deltaMs: 5000 },
      { kind: "Advance", deltaMs: "to_next_timer" },
      { kind: "FireOpaque", automationId: "a", triggerIndex: 0 },
    ];
    for (const cmd of cmds) {
      expect(resolveCommand(cmd, layout, noState)).toEqual({ ok: true, writes: [] });
      expect(resolveCommand(cmd, undefined, noState)).toEqual({ ok: true, writes: [] });
    }
  });
});

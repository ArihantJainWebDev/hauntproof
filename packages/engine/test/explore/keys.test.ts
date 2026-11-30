/**
 * Violation keys (task 2.5). Requirement 4.1 (X-09, D-5).
 */
import { describe, expect, it } from "vitest";
import { entityOf, keyString, violationKey } from "../../src/explore/keys";
import { parseHouseSpec } from "../../src/spec";
import type { Monitor, Violation } from "../../src/types";
import { link, stateStep } from "./helpers/steps";

const KNOWN = {
  ids: [
    "binary_sensor.hallway_motion",
    "light.hallway",
    "light.living_room",
    "lock.front_door",
    "person.alex",
  ].sort(),
};

const SPEC = [
  "THE HOUSE SHALL NOT light.living_room FLIP MORE THAN 10 TIMES IN 1 minute",
  "WHILE binary_sensor.hallway_motion IS on THE HOUSE SHALL NOT light.hallway IS off FOR LONGER THAN 5 seconds",
  "WHEN person.alex IS not_home THE HOUSE SHALL lock.front_door IS locked WITHIN 2 minutes",
].join("\n");

const spec = parseHouseSpec(SPEC, KNOWN);
const monitors: Monitor[] = spec.monitors;

function violationOf(monitor: Violation["monitor"], stepIndex = 0): Violation {
  return { sentence: "s", monitor, stepIndex, time: 0 };
}

describe("violationKey (X-09)", () => {
  it("parses the three sample sentences", () => {
    expect(spec.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(monitors.map((m) => m.kind)).toEqual(["Stability", "Invariant", "Response"]);
  });

  it("keys a Stability violation by monitor index and its entity", () => {
    expect(violationKey(violationOf(monitors[0]!), "runner", [], monitors)).toEqual({
      monitorKey: "spec:0",
      entity: "light.living_room",
    });
  });

  it("keys an Invariant violation by the forbidden entity", () => {
    expect(violationKey(violationOf(monitors[1]!), "runner", [], monitors)).toEqual({
      monitorKey: "spec:1",
      entity: "light.hallway",
    });
  });

  it("keys a Response violation by the required entity", () => {
    expect(violationKey(violationOf(monitors[2]!), "runner", [], monitors)).toEqual({
      monitorKey: "spec:2",
      entity: "lock.front_door",
    });
  });

  it("finds the monitor by reference, so equal-looking monitors keep their own index (D-5)", () => {
    const copy = { ...monitors[0]! } as Monitor;
    const list = [monitors[0]!, copy];
    expect(violationKey(violationOf(copy), "runner", [], list).monitorKey).toBe("spec:1");
  });

  it("takes an oscillation violation's entity from the trace step at stepIndex", () => {
    const trace = [
      stateStep(0, 0, "switch.fan", "off", "on", link("a", 9)),
      stateStep(1, 0, "light.living_room", "off", "on", link("b", 9)),
    ];
    const v = violationOf("oscillation", 1);
    expect(violationKey(v, "runner", trace, monitors)).toEqual({ monitorKey: "oscillation", entity: "light.living_room" });
  });

  it("keys a loop-check violation by the given entity", () => {
    const v = violationOf("oscillation", 0);
    expect(violationKey(v, "loop", [], monitors, { loopEntity: "light.x" })).toEqual({ monitorKey: "loop", entity: "light.x" });
  });

  it("keys a runaway by its sorted automation ids", () => {
    const v = violationOf("runaway_loop", 0);
    expect(violationKey(v, "runaway", [], monitors, { runawayIds: ["b2", "a1", "c3"] })).toEqual({
      monitorKey: "runaway",
      entity: "a1,b2,c3",
    });
  });

  it("gives an empty entity when the oscillation step has no effect (never expected)", () => {
    expect(entityOf(violationOf("oscillation", 5), "runner", [])).toBe("");
  });
});

describe("keyString", () => {
  it("joins the monitor key and entity with @", () => {
    expect(keyString({ monitorKey: "spec:1", entity: "light.hallway" })).toBe("spec:1@light.hallway");
    expect(keyString({ monitorKey: "runaway", entity: "a,b" })).toBe("runaway@a,b");
  });
});

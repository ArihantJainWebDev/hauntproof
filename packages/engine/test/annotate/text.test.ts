/**
 * Line templates and formatting (tasks 2.1, 2.9, 2.17). Requirements 11.1 to 11.8.
 */
import { describe, expect, it } from "vitest";
import * as t from "../../src/annotate/text";

describe("formatting (Req 11.7, 11.8; D-8, D-9)", () => {
  it("numbers steps from 1", () => {
    expect(t.stepRef(0)).toBe("step 1");
    expect(t.stepRef(6)).toBe("step 7");
  });
  it("writes times in seconds", () => {
    expect(t.fmtTime(65_000)).toBe("t = 65 s");
    expect(t.fmtTime(2500)).toBe("t = 2.5 s");
    expect(t.fmtTime(0)).toBe("t = 0 s");
  });
  it("writes durations as the house-spec printer does, in lower case", () => {
    expect(t.fmtDuration(2000)).toBe("2 seconds");
    expect(t.fmtDuration(1000)).toBe("1 second");
    expect(t.fmtDuration(60_000)).toBe("1 minute");
    expect(t.fmtDuration(600_000)).toBe("10 minutes");
    expect(t.fmtDuration(3_600_000)).toBe("1 hour");
    expect(t.fmtDuration(2500)).toBe("2.5 seconds");
    expect(t.fmtDuration(0)).toBe("0 seconds");
  });
  it("writes lux with String and null as not set", () => {
    expect(t.fmtLux(351.5)).toBe("351.5");
    expect(t.fmtLux(null)).toBe("not set");
  });
  it("names an automation by its alias in quotes, else its id (Req 11.2)", () => {
    expect(t.nameOf({ id: "a1", alias: "Hall light" }, "a1")).toBe('"Hall light"');
    expect(t.nameOf({ id: "a1" }, "a1")).toBe("a1");
    expect(t.nameOf({ id: "a1", alias: "" }, "a1")).toBe("a1");
    expect(t.nameOf(undefined, "gone")).toBe("gone");
  });
});

describe("env lines (Req 11.1)", () => {
  const area = (id: string) => (id === "living" ? "Living room" : id);
  const auto = (id: string) => `"${id} alias"`;
  it.each<[Parameters<typeof t.envLine>[0], string]>([
    [{ kind: "Motion", area: "living", on: true }, "Motion detected in Living room."],
    [{ kind: "Motion", area: "living", on: false }, "Motion cleared in Living room."],
    [{ kind: "Presence", person: "alex", home: true }, "alex arrives home."],
    [{ kind: "Presence", person: "alex", home: false }, "alex leaves home."],
    [{ kind: "Door", entityId: "binary_sensor.front_door", open: true }, "binary_sensor.front_door opened."],
    [{ kind: "Door", entityId: "binary_sensor.front_door", open: false }, "binary_sensor.front_door closed."],
    [{ kind: "SetAmbient", area: "living", level: "dusk" }, "Ambient light in Living room set to dusk."],
    [{ kind: "ManualToggle", light: "light.l" }, "light.l toggled by hand."],
    [{ kind: "FireOpaque", automationId: "night", triggerIndex: 0 }, 'The explorer fires unmodelled trigger 1 of "night alias".'],
    [{ kind: "Advance", deltaMs: 120_000 }, "Time advances 2 minutes."],
    [{ kind: "Advance", deltaMs: "to_next_timer" }, "Time advances to the next timer."],
  ])("%j", (command, line) => {
    expect(t.envLine(command, area, auto)).toBe(line);
  });
});

describe("step lines (Req 11.3 to 11.6)", () => {
  it("writes lux suffixes only for entries with a number", () => {
    expect(
      t.luxSuffix([
        { areaName: "Living room", before: 5, after: 355 },
        { areaName: "Hall", before: null, after: null },
        { areaName: "Den", before: null, after: 80 },
      ]),
    ).toBe(" Living room modelled lux 5 → 355. Den modelled lux not set → 80.");
  });
  it("writes report lines", () => {
    expect(t.reportLineMatched("sensor.lux", 355, 2000, t.reflectedLightText("light.l", "on"), 8)).toBe(
      "sensor.lux reports 355, 2 seconds after light.l turned on (step 9).",
    );
    expect(t.reportLineMatched("sensor.lux", 5, 2000, t.reflectedAmbientText("Living room", "dark"), 0)).toBe(
      "sensor.lux reports 5, 2 seconds after ambient light in Living room was set to dark (step 1).",
    );
    expect(t.reportLineSameInstant("sensor.lux", 5, t.reflectedLightText("light.l", "dim"), 2)).toBe(
      "sensor.lux reports 5 at the same instant as light.l changed to dim (step 3); zero report interval, approximate.",
    );
    expect(t.reportLineUnmatched("sensor.lux", 999, 5)).toBe("sensor.lux reports 999; this cannot be traced to a modelled change (modelled lux: 5).");
  });
  it("writes timer lines", () => {
    expect(t.timerLineWait('"Door alert"')).toBe('The for: wait of "Door alert" ended.');
    expect(t.timerLineDelay('"Hall light"', 2)).toBe('A delay in "Hall light" ended (run started at step 3).');
    expect(t.timerLineUnclassified("t4")).toBe("Timer t4 fired; no state changed at this step.");
  });
  it("writes automation lines", () => {
    expect(t.automationLine('"A"', "state m changed off → on", t.conditionSummary(0), "run started")).toBe('"A" fired: state m changed off → on; no conditions; run started.');
    expect(t.conditionSummary(1)).toBe("1 condition passed");
    expect(t.conditionSummary(2)).toBe("2 conditions passed");
    expect(t.automationLineSkipped('"A"', "state m changed off → on", "did not run: condition 2 failed", ["l is unknown, needs below 50"])).toBe(
      '"A" was triggered (state m changed off → on) but did not run: condition 2 failed (l is unknown, needs below 50).',
    );
    expect(t.automationLineSkipped("a", "x", "did not run: a condition failed", [])).toBe("a was triggered (x) but did not run: a condition failed.");
    expect(t.automationLineIgnored('"A"', "state m changed off → on (to: on)", "ignored: already running (mode: single)")).toBe(
      '"A" was triggered (state m changed off → on (to: on)) but was ignored: already running (mode: single).',
    );
    expect(t.checkText("l is unknown, needs below 50: failed")).toBe("l is unknown, needs below 50");
    expect(t.checkText("opaque condition (seeded choice): passed")).toBe("opaque condition (seeded choice)");
    expect(t.checkText("l needs on: not evaluated")).toBe("l needs on: not evaluated");
  });
  it("writes state lines for each cause and value kind", () => {
    expect(t.stateLineAutomation('"A"', "light.l", "on")).toBe('"A" turned light.l on.');
    expect(t.stateLineAutomation('"A"', "lock.f", "locked")).toBe('"A" locked lock.f.');
    expect(t.stateLineAutomation('"A"', "lock.f", "unlocked")).toBe('"A" unlocked lock.f.');
    expect(t.stateLineAutomation('"A"', "input_select.x", "b")).toBe('"A" set input_select.x to b.');
    expect(t.stateLineEnvironment("binary_sensor.m", "off", "on", { command: "Motion" }, 1)).toBe("binary_sensor.m: off → on, from the Motion command (step 2).");
    expect(t.stateLineEnvironment("sensor.lux", null, "5", "report", 5)).toBe("sensor.lux: (no state) → 5, from the sensor report (step 6).");
    expect(t.stateLinePlain("x.y", "a", "b")).toBe("x.y: a → b.");
  });
  it("ends the violating line with the why", () => {
    expect(t.violationSuffix("flip 11 of 10 allowed in 1 minute")).toBe(" Violates the rule: flip 11 of 10 allowed in 1 minute.");
  });
});

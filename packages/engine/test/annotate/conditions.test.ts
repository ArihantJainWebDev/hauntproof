/**
 * Condition walker and outcome text (tasks 2.3, 2.4, 2.13). Requirements 4.6 to 4.9.
 */
import { describe, expect, it } from "vitest";
import { annotateCounterexample } from "../../src/annotate";
import { walkConditions } from "../../src/annotate/conditions";
import { outcomeText } from "../../src/annotate/text";
import type { Condition } from "../../src/types";
import { area, inputFor, irFrom } from "./helpers/build";

const M = "binary_sensor.m";
const LUX = "sensor.lux";
const motionOn: Condition = { kind: "state", entityId: M, state: ["on"] };
const luxBelow50: Condition = { kind: "numeric_state", entityId: LUX, below: 50 };
const states = (s: Record<string, string>) => (id: string) => s[id];
const entry = (description: string, passed: boolean) => ({ description, passed });

describe("walkConditions (Req 4.6 to 4.8)", () => {
  it("pairs a flat list and reads observed values", () => {
    const w = walkConditions([motionOn, luxBelow50], [entry("a", true), entry("b", true)], "started", states({ [M]: "on", [LUX]: "12" }));
    expect(w.exact).toBe(true);
    expect(w.failingTop).toBeNull();
    expect(w.conditions).toEqual([
      { path: "0", text: "binary_sensor.m is on, needs on: passed", evaluated: true, passed: true, observed: "on", recordedDescription: "a" },
      { path: "1", text: "sensor.lux is 12, needs below 50: passed", evaluated: true, passed: true, observed: "12", recordedDescription: "b" },
    ]);
  });
  it("stops the top level at the first failure and lists the rest as not evaluated", () => {
    const w = walkConditions([luxBelow50, motionOn], [entry("b", false)], "skipped_conditions_failed", states({ [M]: "on", [LUX]: "unknown" }));
    expect(w.exact).toBe(true);
    expect(w.failingTop).toBe(0);
    expect(w.conditions.map((c) => [c.path, c.evaluated, c.passed, c.text])).toEqual([
      ["0", true, false, "sensor.lux is unknown, needs below 50: failed"],
      ["1", false, null, "binary_sensor.m needs on: not evaluated"],
    ]);
  });
  it("follows or/and/not short-circuit with paths like the simulator's", () => {
    const tree: Condition[] = [
      { kind: "or", conditions: [motionOn, luxBelow50] },
      { kind: "not", conditions: [{ kind: "and", conditions: [luxBelow50, motionOn] }] },
    ];
    // or: motion on -> true, lux skipped. not(and(lux 400 below 50 -> false, skipped)) -> and false -> not true.
    const w = walkConditions(tree, [entry("m", true), entry("l", false)], "started", states({ [M]: "on", [LUX]: "400" }));
    expect(w.exact).toBe(true);
    expect(w.conditions.map((c) => [c.path, c.evaluated, c.passed])).toEqual([
      ["0.0", true, true],
      ["0.1", false, null],
      ["1.0.0", true, false],
      ["1.0.1", false, null],
    ]);
  });
  it("keeps an opaque leaf's stored seeded result", () => {
    const w = walkConditions([{ kind: "opaque", reason: "template" }], [entry("opaque condition (seeded choice)", false)], "skipped_conditions_failed", states({}));
    expect(w.exact).toBe(true);
    expect(w.conditions[0]).toMatchObject({ text: "opaque condition (seeded choice): failed", observed: null, passed: false });
  });
  it("reads an absent entity as no state and fails a state leaf (R-39b)", () => {
    const w = walkConditions([motionOn], [entry("a", false)], "skipped_conditions_failed", states({}));
    expect(w.exact).toBe(true);
    expect(w.conditions[0]!.text).toBe("binary_sensor.m is (no state), needs on: failed");
  });
  it.each<[string, Array<{ description: string; passed: boolean }>, "started" | "skipped_conditions_failed"]>([
    ["an entry is missing", [entry("a", true)], "started"],
    ["an entry is left over", [entry("a", true), entry("b", true), entry("c", true)], "started"],
    ["a recomputed result differs", [entry("a", true), entry("b", false)], "skipped_conditions_failed"],
    ["the outcome disagrees", [entry("a", true), entry("b", true)], "skipped_conditions_failed"],
  ])("falls back to the stored descriptions when %s", (_name, entries, outcome) => {
    const w = walkConditions([motionOn, luxBelow50], entries, outcome, states({ [M]: "on", [LUX]: "12" }));
    expect(w.exact).toBe(false);
    expect(w.failingTop).toBeNull();
    expect(w.conditions.map((c) => c.text)).toEqual(entries.map((e) => `${e.description}: ${e.passed ? "passed" : "failed"}`));
    expect(w.conditions.every((c) => c.observed === null)).toBe(true);
  });
});

describe("outcomeText (Req 4.9)", () => {
  it("covers every run outcome", () => {
    expect(outcomeText("started", "single", false, null)).toBe("run started");
    expect(outcomeText("restarted", "restart", false, null)).toBe("restarted: the previous run was stopped (mode: restart)");
    expect(outcomeText("ignored_already_running", "single", false, null)).toBe("ignored: already running (mode: single)");
    expect(outcomeText("ignored_already_running", "queued", true, null)).toBe("ignored: already running (mode: queued, simulated as single)");
    expect(outcomeText("ignored_already_running", "parallel", true, null)).toBe("ignored: already running (mode: parallel, simulated as single)");
    expect(outcomeText("skipped_conditions_failed", "single", false, 1)).toBe("did not run: condition 2 failed");
    expect(outcomeText("skipped_conditions_failed", "single", false, null)).toBe("did not run: a condition failed");
  });
});

describe("conditions on a simulator trace (Hauntproof output, not an HA result)", () => {
  it("pairs the stored results of a skipped and a started run", () => {
    const ir = irFrom(`
- id: lamp
  triggers:
    - trigger: state
      entity_id: binary_sensor.m
      to: "on"
    - trigger: numeric_state
      entity_id: sensor.lux
      below: 50
  conditions:
    - condition: state
      entity_id: binary_sensor.m
      state: "on"
    - condition: numeric_state
      entity_id: sensor.lux
      below: 50
  actions:
    - action: light.turn_on
      target:
        entity_id: light.l
`);
    const layout = { areas: [area("room", { lights: [{ entityId: "light.l", contributionLux: 100 }], luxSensors: ["sensor.lux"], motionSensors: ["binary_sensor.m"] })] };
    const input = inputFor({
      ir,
      layout,
      commands: [
        { kind: "SetAmbient", area: "room", level: "dark" },
        { kind: "Motion", area: "room", on: true },
        { kind: "Advance", deltaMs: 5000 },
      ],
    });
    const r = annotateCounterexample(input);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    const runs = r.annotation.steps.filter((s) => s.automation !== undefined);
    expect(runs.map((s) => s.automation!.outcome)).toEqual(["skipped_conditions_failed", "started"]);
    expect(runs.every((s) => s.automation!.conditionsExact)).toBe(true);
    expect(runs[0]!.automation!.outcomeText).toBe("did not run: condition 2 failed");
    expect(runs[0]!.line).toBe(
      "lamp was triggered (state binary_sensor.m changed off → on (to: on)) but did not run: condition 2 failed (sensor.lux is unknown, needs below 50).",
    );
    expect(runs[1]!.line).toBe("lamp fired: numeric_state sensor.lux crossed below 50 (now 5); 2 conditions passed; run started.");
    expect(runs[1]!.automation!.conditions.map((c) => c.text)).toEqual(["binary_sensor.m is on, needs on: passed", "sensor.lux is 5, needs below 50: passed"]);
    expect(r.annotation.notes).toEqual([]);
  });
});

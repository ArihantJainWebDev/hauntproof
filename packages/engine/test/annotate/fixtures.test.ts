/// <reference types="node" />
/**
 * Fixture examples (tasks 6.1 to 6.3). Requirements 15.1 to 15.5.
 * Every trace here is Hauntproof output, not an HA result.
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { annotateCounterexample, type TraceAnnotation } from "../../src/annotate";
import { createSimulator } from "../../src/sim";
import { runMonitors } from "../../src/spec";
import type { EnvCommand, IR, Layout } from "../../src/types";
import { COUNTERFACTUAL_COMMANDS, COUNTERFACTUAL_INITIAL_STATES, luxLoopIr, luxLoopLayout } from "../env/helpers/luxLoopHouse";
import { area, baseLine, inputFor, irFrom, type RunSpec } from "./helpers/build";

const simFixture = (name: string) => irFrom(fs.readFileSync(fileURLToPath(new URL(`../sim/fixtures/${name}`, import.meta.url)), "utf8"));

function annotate(spec: RunSpec): TraceAnnotation {
  const r = annotateCounterexample(inputFor(spec));
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.annotation;
}

/** Every step has its "why" data (Req 15.1). */
function expectWhyEverywhere(a: TraceAnnotation): void {
  for (const s of a.steps) {
    expect(s.line.length).toBeGreaterThan(0);
    if (s.what.kind === "automation") {
      expect(s.automation!.triggerText.length).toBeGreaterThan(0);
      expect(s.automation!.conditionsExact).toBe(true);
    }
    if (s.what.kind === "state_change") expect(s.effect!.cause.kind).not.toBe("none");
    if (s.what.kind === "sensor_report") expect(s.report!.matches).toBe(true);
    if (s.what.kind === "timer") expect(s.what.timer.kind).not.toBe("unclassified");
  }
}

describe("S1: the environment-model lux-loop house (Req 15.1; Hauntproof output, not an HA result)", () => {
  const ir = luxLoopIr();
  const layout = luxLoopLayout();
  const sim = createSimulator(ir, { seed: 42, layout, initialStates: { ...COUNTERFACTUAL_INITIAL_STATES } });
  if (!sim.ok) throw new Error("sim");
  const init = sim.sim.snapshot().states;
  const a = annotate({
    ir,
    layout,
    commands: [...COUNTERFACTUAL_COMMANDS],
    initialStates: { ...COUNTERFACTUAL_INITIAL_STATES },
    violation: (t) => runMonitors([], t, init).first!,
  });

  it("has why data on every step", () => {
    expectWhyEverywhere(a);
    console.info(`S1 (Hauntproof output, not an HA result): ${a.steps.length} steps annotated`);
  });
  it("shows the loop: light on, report, other automation off, report, first automation on", () => {
    const runs = a.steps.filter((s) => s.automation !== undefined).map((s) => s.automation!.triggerText);
    expect(runs.slice(0, 3)).toEqual([
      "state binary_sensor.living_motion changed off → on (to: on)",
      "numeric_state sensor.living_lux crossed above 300 (now 355)",
      "numeric_state sensor.living_lux crossed below 50 (now 5)",
    ]);
  });
});

describe("S2: single and restart (Req 15.2; Hauntproof output, not an HA result)", () => {
  const layout: Layout = { areas: [area("hall", { name: "Hall", lights: [{ entityId: "light.hall", contributionLux: 350 }], motionSensors: ["binary_sensor.hall_motion"] })] };
  const commands: EnvCommand[] = [
    { kind: "Motion", area: "hall", on: true },
    { kind: "Advance", deltaMs: 3_000 },
    { kind: "Motion", area: "hall", on: false },
    { kind: "Advance", deltaMs: 4_000 },
    { kind: "Motion", area: "hall", on: true },
    { kind: "Advance", deltaMs: 20_000 },
  ];
  it.each<[string, string, string, number]>([
    ["single", "s2-single.yaml", "ignored: already running (mode: single)", 10_000],
    ["restart", "s2-restart.yaml", "restarted: the previous run was stopped (mode: restart)", 17_000],
  ])("%s", (_mode, file, outcome, offAt) => {
    const a = annotate({ ir: simFixture(file), layout, commands });
    expectWhyEverywhere(a);
    const runs = a.steps.filter((s) => s.automation !== undefined);
    expect(runs.map((s) => s.automation!.outcomeText)).toEqual(["run started", outcome]);
    const retrigger = "state binary_sensor.hall_motion changed off → on (to: on)";
    expect(baseLine(runs[1]!)).toBe(
      outcome.startsWith("ignored")
        ? `"S2 motion light" was triggered (${retrigger}) but was ignored: already running (mode: single).`
        : `"S2 motion light" fired: ${retrigger}; no conditions; ${outcome}.`,
    );
    const timer = a.steps.find((s) => s.what.kind === "timer")!;
    expect(timer.time).toBe(offAt);
    expect(timer.what.kind === "timer" && timer.what.timer.kind).toBe("delay_end");
    const off = a.steps[timer.index + 1]!;
    expect(baseLine(off)).toBe('"S2 motion light" turned light.hall off.');
  });
});

describe("S3: for: reset (Req 15.3; Hauntproof output, not an HA result)", () => {
  it("names the door and the 5-second for:, with a wait-expiry timer", () => {
    const layout: Layout = { areas: [area("entry", { doors: ["binary_sensor.front_door"] })] };
    const a = annotate({
      ir: simFixture("s3.yaml"),
      layout,
      commands: [
        { kind: "Door", entityId: "binary_sensor.front_door", open: true },
        { kind: "Advance", deltaMs: 3_000 },
        { kind: "Door", entityId: "binary_sensor.front_door", open: false },
        { kind: "Advance", deltaMs: 1_000 },
        { kind: "Door", entityId: "binary_sensor.front_door", open: true },
        { kind: "Advance", deltaMs: 10_000 },
      ],
    });
    expectWhyEverywhere(a);
    const runs = a.steps.filter((s) => s.automation !== undefined);
    expect(runs.length).toBe(1);
    expect(runs[0]!.time).toBe(9_000);
    expect(runs[0]!.automation!.triggerText).toBe("state binary_sensor.front_door stayed on for 5 seconds (for: 5 seconds)");
    const timer = a.steps[runs[0]!.automation!.causedByStep!]!;
    expect(timer.what).toMatchObject({ kind: "timer", timer: { kind: "wait_expiry", automationId: "s3_door_alarm" } });
  });
});

describe("hand-built houses (Req 15.4; Hauntproof output, not an HA result)", () => {
  // Response cases live in response.test.ts, a light in two areas in lux.test.ts, and the
  // zero report interval in luxZero.test.ts. The two below run here.
  it("links a manual toggle to its command, with modelled lux and no edge", () => {
    const ir: IR = irFrom(`
- id: none
  triggers:
    - trigger: state
      entity_id: binary_sensor.never
      to: "on"
  actions:
    - action: light.turn_off
      target:
        entity_id: light.den
`);
    const layout: Layout = { areas: [area("den", { name: "Den", lights: [{ entityId: "light.den", contributionLux: 120 }], luxSensors: ["sensor.den_lux"] })] };
    const a = annotate({ ir, layout, commands: [{ kind: "SetAmbient", area: "den", level: "dusk" }, { kind: "ManualToggle", light: "light.den" }] });
    const toggle = a.steps.find((s) => s.effect?.entityId === "light.den")!;
    expect(toggle.effect!.cause).toEqual({ kind: "environment", step: toggle.index - 1 });
    expect(toggle.edge).toBeUndefined();
    expect(baseLine(toggle)).toBe(`light.den: off → on, from the ManualToggle command (step ${toggle.index}). Den modelled lux 80 → 200.`);
  });
  it("pairs a nested or with short-circuit on a real run", () => {
    const ir = irFrom(`
- id: lamp
  triggers:
    - trigger: state
      entity_id: binary_sensor.m
      to: "on"
  conditions:
    - condition: or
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
    const layout: Layout = { areas: [area("room", { lights: [{ entityId: "light.l", contributionLux: 100 }], luxSensors: ["sensor.lux"], motionSensors: ["binary_sensor.m"] })] };
    const a = annotate({ ir, layout, commands: [{ kind: "Motion", area: "room", on: true }] });
    const run = a.steps.find((s) => s.automation !== undefined)!.automation!;
    expect(run.conditionsExact).toBe(true);
    expect(run.conditions.map((c) => [c.path, c.evaluated, c.text])).toEqual([
      ["0.0", true, "binary_sensor.m is on, needs on: passed"],
      ["0.1", false, "sensor.lux needs below 50: not evaluated"],
    ]);
  });
});

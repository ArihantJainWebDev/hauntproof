/// <reference types="node" />
/**
 * S2 `single` semantics fixture (task 15.1, design Property 8).
 *
 * Hauntproof output, not an HA result.
 *
 * The expectations below are what the Hauntproof simulator produces for scenario S2
 * under `mode: single`. No real Home Assistant result exists for this scenario yet;
 * the real-HA columns of fixtures/semantics/README.md stay empty until M9.
 *
 * The automation is real HA YAML (modern 2024.10+ syntax) read from
 * test/sim/fixtures/s2-single.yaml, parsed with the public `parseAutomations`, and the
 * resulting IR is fed to `createSimulator`. The YAML file carries no comments because
 * task 15.2 requires s2-restart.yaml to be identical to it except for the `mode` line.
 * Every import goes through the public `@hauntproof/engine` entry point.
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createSimulator, parseAutomations } from "@hauntproof/engine";
import type { Action, Condition, EnvCommand, IR, Layout, TraceStep, Trigger } from "@hauntproof/engine";
import { simSeedMessage } from "./helpers/seed";

const FIXTURE = fileURLToPath(new URL("./fixtures/s2-single.yaml", import.meta.url));

const MOTION = "binary_sensor.hall_motion";
const LIGHT = "light.hall";
const SEED = 42;

const LAYOUT: Layout = {
  areas: [
    {
      id: "hall",
      name: "Hall",
      lights: [{ entityId: LIGHT, contributionLux: 350 }],
      luxSensors: [],
      motionSensors: [MOTION],
      doors: [],
    },
  ],
};

/** Motion on t0, off t3, on t7, then run well past the 10 s delay. */
const COMMANDS: readonly EnvCommand[] = [
  { kind: "Motion", area: "hall", on: true },
  { kind: "Advance", deltaMs: 3_000 },
  { kind: "Motion", area: "hall", on: false },
  { kind: "Advance", deltaMs: 4_000 },
  { kind: "Motion", area: "hall", on: true },
  { kind: "Advance", deltaMs: 20_000 },
];

function conditionHasOpaque(c: Condition): boolean {
  if (c.kind === "opaque") return true;
  if (c.kind === "and" || c.kind === "or" || c.kind === "not") return c.conditions.some(conditionHasOpaque);
  return false;
}

function opaqueNodes(ir: IR): string[] {
  const found: string[] = [];
  for (const a of ir.automations) {
    a.triggers.forEach((t: Trigger, i) => {
      if (t.kind === "opaque") found.push(`${a.id} triggers.${i}: ${t.reason}`);
    });
    a.conditions.forEach((c: Condition, i) => {
      if (conditionHasOpaque(c)) found.push(`${a.id} conditions.${i}`);
    });
    a.actions.forEach((x: Action, i) => {
      if (x.kind === "opaque") found.push(`${a.id} actions.${i}: ${x.reason}`);
    });
  }
  return found;
}

/** Last state step for `entityId` at or before trace index `upTo`. */
function lastStateOf(trace: readonly TraceStep[], entityId: string, upTo: number): string | undefined {
  for (let i = upTo; i >= 0; i -= 1) {
    const s = trace[i]!;
    if (s.channel === "state" && s.effect?.entityId === entityId) return s.effect.new;
  }
  return undefined;
}

describe("S2 single fixture (Property 8), Hauntproof output, not an HA result", () => {
  const ir = parseAutomations(fs.readFileSync(FIXTURE, "utf8"));

  it("parses the fixture YAML into the supported subset with the fields S2 depends on", () => {
    expect(ir.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(ir.automations).toHaveLength(1);
    expect(opaqueNodes(ir)).toEqual([]);
    expect(ir.coverage.unsupported).toEqual([]);
    expect(ir.coverage.total).toBeGreaterThan(0);
    expect(ir.coverage.supported).toBe(ir.coverage.total);

    const a = ir.automations[0]!;
    expect(a.mode).toBe("single");
    expect(a.modeApproximated ?? false).toBe(false);
    expect(a.triggers).toHaveLength(1);
    expect(a.triggers[0]).toMatchObject({ kind: "state", entityIds: [MOTION], to: ["on"] });
    expect(a.triggers[0]).not.toHaveProperty("for");
    expect(a.conditions).toEqual([]);
    expect(a.actions).toHaveLength(3);
    expect(a.actions[0]).toMatchObject({ kind: "service", service: "light.turn_on", entityIds: [LIGHT] });
    expect(a.actions[1]).toMatchObject({ kind: "delay", duration: 10_000 });
    expect(a.actions[2]).toMatchObject({ kind: "service", service: "light.turn_off", entityIds: [LIGHT] });
  });

  it("turns the light off at t10 while motion is on, and ignores the t7 re-trigger", () => {
    const made = createSimulator(ir, { seed: SEED, layout: LAYOUT });
    expect(made.ok, simSeedMessage(SEED, "createSimulator")).toBe(true);
    if (!made.ok) return;
    const sim = made.sim;
    for (const cmd of COMMANDS) {
      const res = sim.apply(cmd);
      expect(res.ok, simSeedMessage(SEED, `apply ${JSON.stringify(cmd)}`)).toBe(true);
      if (res.ok) expect(res.outcome.kind, simSeedMessage(SEED, `apply ${JSON.stringify(cmd)}`)).toBe("quiescent");
    }
    const trace = sim.trace;
    const automationId = ir.automations[0]!.id;

    // Light off: exactly one write, at t10, with motion on at that point in the trace.
    const lightOff = trace.filter((s) => s.channel === "state" && s.effect?.entityId === LIGHT && s.effect.new === "off");
    expect(lightOff.map((s) => s.time), simSeedMessage(SEED)).toEqual([10_000]);
    const off = lightOff[0]!;
    expect(lastStateOf(trace, MOTION, off.index), simSeedMessage(SEED)).toBe("on");

    // Automation steps: started at t0, ignored_already_running at t7, nothing else.
    const automationSteps = trace
      .filter((s) => s.channel === "automation")
      .map((s) => ({ time: s.time, automationId: s.cause?.automationId, runOutcome: s.cause?.runOutcome }));
    expect(automationSteps, simSeedMessage(SEED)).toEqual([
      { time: 0, automationId, runOutcome: "started" },
      { time: 7_000, automationId, runOutcome: "ignored_already_running" },
    ]);

    // The off write belongs to the t0 run.
    const started = trace.find((s) => s.channel === "automation" && s.cause?.runOutcome === "started")!;
    expect(off.cause?.causedByStep, simSeedMessage(SEED)).toBe(started.index);

    expect(sim.getState(LIGHT), simSeedMessage(SEED)).toBe("off");
    expect(sim.getState(MOTION), simSeedMessage(SEED)).toBe("on");
    expect(sim.now, simSeedMessage(SEED)).toBe(27_000);
  });
});

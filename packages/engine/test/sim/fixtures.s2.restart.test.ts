/// <reference types="node" />
/**
 * S2 `restart` semantics fixture (task 15.2). Hauntproof output, not an HA result.
 *
 * Property 9: delayed off (S2, `restart`). Validates Requirement 17.2; also exercises
 * Requirements 9.3 (restart stops the live run and removes its pending `delay` timer) and
 * 9.4 (no further action from the stopped run).
 *
 * The fixture `fixtures/s2-restart.yaml` is real Home Assistant automation YAML in modern
 * syntax, read from disk and parsed with `parseAutomations`; the IR is never hand-built.
 * It is identical to `fixtures/s2-single.yaml` except for the `mode:` line.
 *
 * Every expectation below is the Hauntproof simulator's output only. No real-HA result
 * exists: the real-HA columns of fixtures/semantics/README.md stay empty until M9, when the
 * validation harness runs S2 against Home Assistant.
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  parseAutomations,
  simulate,
  type EnvCommand,
  type Layout,
  type TraceStep,
} from "@hauntproof/engine";

const RESTART_PATH = fileURLToPath(new URL("./fixtures/s2-restart.yaml", import.meta.url));
const SINGLE_PATH = fileURLToPath(new URL("./fixtures/s2-single.yaml", import.meta.url));

const SEED = 42;
const MOTION = "binary_sensor.hall_motion";
const LIGHT = "light.hall";

const layout: Layout = {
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

// Motion on at t0, off at t3, on at t7, then run past t17.
const commands: EnvCommand[] = [
  { kind: "Motion", area: "hall", on: true },
  { kind: "Advance", deltaMs: 3_000 },
  { kind: "Motion", area: "hall", on: false },
  { kind: "Advance", deltaMs: 4_000 },
  { kind: "Motion", area: "hall", on: true },
  { kind: "Advance", deltaMs: 20_000 },
];

function readText(path: string): string {
  return fs.readFileSync(path, "utf8");
}

/** Lines without the `mode:` line, with CRLF normalised to LF. */
function withoutModeLine(text: string): string[] {
  return text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => !/^\s*mode:/.test(line));
}

function modeLines(text: string): string[] {
  return text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => /^\s*mode:/.test(line))
    .map((line) => line.trim());
}

function lightWrites(trace: readonly TraceStep[]): TraceStep[] {
  return trace.filter((s) => s.channel === "state" && s.effect?.entityId === LIGHT);
}

function motionAt(trace: readonly TraceStep[], index: number): string | undefined {
  let value: string | undefined;
  for (const step of trace.slice(0, index + 1)) {
    if (step.effect?.entityId === MOTION) value = step.effect.new;
  }
  return value;
}

describe("S2 restart fixture (Hauntproof output, not an HA result)", () => {
  const yaml = readText(RESTART_PATH);
  const ir = parseAutomations(yaml);

  it("parses to one fully supported restart automation with a 10 s delay", () => {
    expect(ir.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(ir.coverage.unsupported).toEqual([]);
    expect(ir.coverage.total).toBeGreaterThan(0);
    expect(ir.coverage.supported).toBe(ir.coverage.total);
    expect(ir.automations).toHaveLength(1);
    const a = ir.automations[0]!;
    expect(a.id).toBe("s2_motion_light");
    expect(a.mode).toBe("restart");
    expect(a.modeApproximated).toBeFalsy();
    expect(a.conditions).toEqual([]);
    const nodes = [...a.triggers, ...a.conditions, ...a.actions];
    expect(nodes.some((n) => n.kind === "opaque")).toBe(false);
    expect(a.triggers).toMatchObject([{ kind: "state", entityIds: [MOTION], to: ["on"] }]);
    expect(a.triggers[0]).not.toHaveProperty("for");
    expect(a.actions).toMatchObject([
      { kind: "service", service: "light.turn_on", entityIds: [LIGHT] },
      { kind: "delay", duration: 10_000 },
      { kind: "service", service: "light.turn_off", entityIds: [LIGHT] },
    ]);
  });

  it.skipIf(!fs.existsSync(SINGLE_PATH))(
    "is identical to s2-single.yaml except for the mode line",
    () => {
      const single = readText(SINGLE_PATH);
      expect(modeLines(single)).toEqual(["mode: single"]);
      expect(modeLines(yaml)).toEqual(["mode: restart"]);
      expect(withoutModeLine(yaml)).toEqual(withoutModeLine(single));
    },
  );

  it("Property 9: the t7 re-trigger restarts the run and the light goes off at t17, not t10", () => {
    const result = simulate(ir, commands, { seed: SEED, layout });
    const context = `seed=${SEED}`;
    expect(result.last, context).toMatchObject({ ok: true, outcome: { kind: "quiescent" } });
    const { trace } = result;

    const automationSteps = trace.filter((s) => s.channel === "automation");
    expect(
      automationSteps.map((s) => [s.time, s.cause?.automationId, s.cause?.runOutcome]),
      context,
    ).toEqual([
      [0, "s2_motion_light", "started"],
      [7_000, "s2_motion_light", "restarted"],
    ]);

    // Requirement 9.3 / 9.4: the first run's t10 delay timer is removed, so no light-off at t10.
    const writes = lightWrites(trace);
    expect(writes.filter((s) => s.time === 10_000 && s.effect?.new === "off"), context).toEqual([]);

    // The light is turned on once at t0. The restarted run's turn_on at t7 finds it already
    // on, so it writes no step (R-03). The only light-off is at t17.
    expect(
      writes.map((s) => [s.time, s.effect?.old, s.effect?.new]),
      context,
    ).toEqual([
      [0, "off", "on"],
      [17_000, "on", "off"],
    ]);

    const off = writes.find((s) => s.effect?.new === "off")!;
    expect(off.time).toBe(17_000);
    // The off write is caused by the restarted run's automation step.
    const restartedIndex = automationSteps[1]!.index;
    expect(off.cause?.runOutcome, context).toBe("restarted");
    expect(off.cause?.causedByStep, context).toBe(restartedIndex);
    expect(motionAt(trace, off.index), context).toBe("on");
    expect(result.finalState[LIGHT], context).toBe("off");
  });
});

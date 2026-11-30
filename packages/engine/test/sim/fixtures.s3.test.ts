/// <reference types="node" />
// Task 15.3, Property 10: S3, `for` reset (Requirements 17.3, 5.5).
//
// Hauntproof output, not an HA result. These are Hauntproof simulator results only.
// No real Home Assistant run exists for S3; the real-HA columns of
// fixtures/semantics/README.md stay empty until M9.
//
// Source: .kiro/specs/temporal-simulator/design.md, "Property 10: S3, `for` reset",
// register row R-05 (Verified from HA source, not from an HA run): a single-state `to`
// trigger with `for:` cancels its wait when the entity leaves the state and starts a
// fresh full-duration wait when it returns.
//
// Fixture: test/sim/fixtures/s3.yaml (modern HA syntax), read from disk and run through
// the public `parseAutomations`, then `createSimulator`. The IR is not hand-built.
// Commands: Door open (t0), Advance 3 s, Door closed (t3), Advance 1 s, Door open (t4),
// Advance 10 s. Expected: exactly one automation step, at t9 000; none at t5 000.

import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createSimulator, parseAutomations, type EnvCommand, type IR, type Simulator } from "@hauntproof/engine";
import { simSeedMessage } from "./helpers/seed";

const FIXTURE = fileURLToPath(new URL("./fixtures/s3.yaml", import.meta.url));

const AUTOMATION_ID = "s3_door_alarm";
const DOOR = "binary_sensor.front_door";
const ALARM = "input_boolean.alarm";
const SEED = 42;

/** The S3 command list with the clock value expected after each command. */
const COMMANDS: ReadonlyArray<{ cmd: EnvCommand; nowAfter: number }> = [
  { cmd: { kind: "Door", entityId: DOOR, open: true }, nowAfter: 0 },
  { cmd: { kind: "Advance", deltaMs: 3_000 }, nowAfter: 3_000 },
  { cmd: { kind: "Door", entityId: DOOR, open: false }, nowAfter: 3_000 },
  { cmd: { kind: "Advance", deltaMs: 1_000 }, nowAfter: 4_000 },
  { cmd: { kind: "Door", entityId: DOOR, open: true }, nowAfter: 4_000 },
  { cmd: { kind: "Advance", deltaMs: 10_000 }, nowAfter: 14_000 },
];

function hasOpaque(ir: IR): boolean {
  return ir.automations.some(
    (a) =>
      a.triggers.some((t) => t.kind === "opaque") ||
      a.conditions.some((c) => c.kind === "opaque") ||
      a.actions.some((x) => x.kind === "opaque"),
  );
}

describe("S3 fixture (Property 10), Hauntproof output, not an HA result", () => {
  const ir = parseAutomations(fs.readFileSync(FIXTURE, "utf8"));

  it("parses the fixture YAML into the supported subset with the fields S3 depends on", () => {
    expect(ir.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(hasOpaque(ir)).toBe(false);
    expect(ir.coverage.unsupported).toEqual([]);
    expect(ir.coverage.total).toBeGreaterThan(0);
    expect(ir.coverage.supported).toBe(ir.coverage.total);

    expect(ir.automations).toHaveLength(1);
    const a = ir.automations[0]!;
    expect(a.id).toBe(AUTOMATION_ID);
    expect(a.mode).toBe("single");
    expect(a.conditions).toEqual([]);
    expect(a.triggers).toHaveLength(1);
    const t = a.triggers[0]!;
    expect(t.kind).toBe("state");
    if (t.kind !== "state") return;
    expect(t.entityIds).toEqual([DOOR]);
    expect(t.to).toEqual(["on"]);
    expect(t.from).toBeUndefined();
    expect(t.for).toBe(5_000);
    expect(a.actions).toEqual([
      expect.objectContaining({ kind: "service", service: "input_boolean.turn_on", entityIds: [ALARM] }),
    ]);
  });

  it("R-05: open t0, close t3, open t4 with `for: 5 s` fires once at t9 and not at t5", () => {
    const made = createSimulator(ir, { seed: SEED });
    expect(made.ok ? "ok" : JSON.stringify(made.error), simSeedMessage(SEED, "createSimulator")).toBe("ok");
    if (!made.ok) return;
    const sim: Simulator = made.sim;

    expect(sim.getState(DOOR), simSeedMessage(SEED, "door at t0 before commands")).toBe("off");
    expect(sim.getState(ALARM), simSeedMessage(SEED, "alarm at t0 before commands")).toBe("off");

    for (const { cmd, nowAfter } of COMMANDS) {
      const res = sim.apply(cmd);
      const where = simSeedMessage(SEED, `apply ${JSON.stringify(cmd)}`);
      expect(res.ok ? res.outcome.kind : JSON.stringify(res.error), where).toBe("quiescent");
      expect(sim.now, where).toBe(nowAfter);
      // The alarm stays off through t4, before the final Advance reaches t9.
      if (nowAfter < 9_000) expect(sim.getState(ALARM), `${where}: alarm before t9`).toBe("off");
    }

    const trace = sim.trace;
    const automationSteps = trace.filter((s) => s.channel === "automation");
    expect(
      automationSteps.map((s) => ({ time: s.time, id: s.cause?.automationId, outcome: s.cause?.runOutcome })),
      simSeedMessage(SEED, "exactly one automation step, at t9 000"),
    ).toEqual([{ time: 9_000, id: AUTOMATION_ID, outcome: "started" }]);
    expect(trace.some((s) => s.channel === "automation" && s.time === 5_000), simSeedMessage(SEED, "no fire at t5")).toBe(
      false,
    );

    // The first wait was cancelled at t3, so no timer step exists at t5; the fresh wait expires at t9.
    const timerSteps = trace.filter((s) => s.channel === "timer");
    expect(timerSteps.map((s) => s.time), simSeedMessage(SEED, "timer expiries")).toEqual([9_000]);
    const fired = automationSteps[0]!;
    expect(fired.cause?.triggerIndex).toBe(0);
    expect(fired.cause?.causedByStep, simSeedMessage(SEED, "automation step caused by the t9 timer step")).toBe(
      timerSteps[0]!.index,
    );

    // The alarm was off until t9: its only write is off -> on at t9, made by the run.
    const alarmWrites = trace.filter((s) => s.channel === "state" && s.effect?.entityId === ALARM);
    expect(
      alarmWrites.map((s) => ({ time: s.time, effect: s.effect, by: s.cause?.automationId })),
      simSeedMessage(SEED, "alarm writes"),
    ).toEqual([{ time: 9_000, effect: { entityId: ALARM, old: "off", new: "on" }, by: AUTOMATION_ID }]);

    expect(sim.getState(ALARM), simSeedMessage(SEED, "alarm at the end")).toBe("on");
    expect(sim.getState(DOOR), simSeedMessage(SEED, "door at the end")).toBe("on");
  });
});

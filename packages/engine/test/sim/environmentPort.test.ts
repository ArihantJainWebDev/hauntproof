import { describe, expect, it } from "vitest";
import { createSimulator } from "../../src/sim/simulator";
import type { EnvContext, EnvironmentPort, ReportHandle, Simulator, SimulatorOptions } from "../../src/sim/types";
import type { Action, Automation, EnvCommand, IR, Layout, TraceStep, Trigger } from "../../src/types";

// Task 8.2: the EnvironmentPort (Requirements 11.5, 14.1 to 14.4).
// The ports here are hand-written recorders. They read the simulator through a
// closure, so they can report what the trace and the timers looked like at the
// moment each hook was called. R-36 (the step order inside one StateChanged) and
// A-ORD (b) (FIFO at one instant) are Hauntproof assumptions, not Home Assistant facts.

const SEED = 42;

const layout: Layout = {
  areas: [
    {
      id: "hall",
      name: "Hall",
      lights: [{ entityId: "light.hall", contributionLux: 350 }],
      luxSensors: ["sensor.hall_lux"],
      motionSensors: ["binary_sensor.hall_motion", "binary_sensor.hall_motion_2"],
      doors: ["binary_sensor.front_door"],
    },
  ],
};

function automation(id: string, triggers: Trigger[], actions: Action[], mode: Automation["mode"] = "single"): Automation {
  return { id, mode, triggers, conditions: [], actions };
}

function ir(...automations: Automation[]): IR {
  return { automations, coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] };
}

const turnOn = (entityId: string): Action => ({ kind: "service", service: "light.turn_on", entityIds: [entityId] });
const turnOff = (entityId: string): Action => ({ kind: "service", service: "light.turn_off", entityIds: [entityId] });

/** Builds a simulator, failing the test on a creation error. */
function build(input: IR, options: Omit<SimulatorOptions, "seed"> = {}): Simulator {
  const made = createSimulator(input, { seed: SEED, layout, ...options });
  expect(made.ok ? "ok" : made.error.code).toBe("ok");
  if (!made.ok) throw new Error("unreachable: asserted above");
  return made.sim;
}

/** Applies each command and asserts a quiescent outcome. */
function applyAll(sim: Simulator, commands: readonly EnvCommand[]): void {
  for (const cmd of commands) {
    const res = sim.apply(cmd);
    expect(res.ok ? res.outcome.kind : res.error.code, JSON.stringify(cmd)).toBe("quiescent");
  }
}

function stepsOn(trace: readonly TraceStep[], channel: TraceStep["channel"]): TraceStep[] {
  return trace.filter((s) => s.channel === channel);
}

describe("EnvironmentPort.onStateChanged (Requirement 14.1)", () => {
  it("R-36 (assumption): called when the StateChanged is dequeued, before trigger matching starts runs or waits", () => {
    interface Seen {
      entityId: string;
      old: string | null;
      new: string;
      traceLength: number;
      pendingWaits: number;
      storeValue: string | undefined;
    }
    const seen: Seen[] = [];
    let sim: Simulator | undefined;
    const port: EnvironmentPort = {
      onStateChanged(change, ctx) {
        seen.push({
          ...change,
          traceLength: sim!.trace.length,
          pendingWaits: sim!.snapshot().pendingTimers.filter((t) => t.kind === "wait").length,
          storeValue: ctx.getState(change.entityId),
        });
      },
    };
    sim = build(
      ir(
        automation("hall_light", [{ kind: "state", entityIds: ["binary_sensor.hall_motion"], to: ["on"] }], [turnOn("light.hall")]),
        automation(
          "hall_for",
          [{ kind: "state", entityIds: ["binary_sensor.hall_motion_2"], to: ["on"], for: 5_000 }],
          [turnOn("light.porch")],
        ),
      ),
      { environment: port },
    );

    applyAll(sim, [{ kind: "Motion", area: "hall", on: true }]);

    // Trace: 0 env, 1 motion on, 2 motion_2 on, 3 automation hall_light, 4 light.hall on.
    // Both motion writes are committed before the first StateChanged is dequeued, so the
    // hook for motion sees 3 steps (a call at write time would have seen 1).
    expect(seen).toEqual([
      { entityId: "binary_sensor.hall_motion", old: "off", new: "on", traceLength: 3, pendingWaits: 0, storeValue: "on" },
      { entityId: "binary_sensor.hall_motion_2", old: "off", new: "on", traceLength: 5, pendingWaits: 0, storeValue: "on" },
      { entityId: "light.hall", old: "off", new: "on", traceLength: 5, pendingWaits: 1, storeValue: "on" },
    ]);
    // The automation step for the motion change comes after the hook call for it.
    expect(sim.trace[3]).toMatchObject({ channel: "automation", cause: { automationId: "hall_light", causedByStep: 1 } });
    // The for: wait on motion_2 exists only after its hook call returned.
    expect(sim.snapshot().pendingTimers).toEqual([{ id: "t1", at: 5_000, kind: "wait", owner: "hall_for" }]);
  });
});

describe("EnvironmentPort.onEnvCommand (Requirement 14.2)", () => {
  it("called when the EnvCommand is dequeued: after its env step, before its entity writes; Advance is not queued", () => {
    const log: string[] = [];
    let sim: Simulator | undefined;
    const port: EnvironmentPort = {
      onEnvCommand(command, ctx) {
        const last = sim!.trace[sim!.trace.length - 1]!;
        log.push(
          `onEnvCommand ${command.kind} now=${ctx.now} traceLength=${sim!.trace.length} last=${last.channel}:${
            last.event.kind === "EnvCommand" ? last.event.command.kind : last.event.kind
          } motion=${ctx.getState("binary_sensor.hall_motion")}`,
        );
      },
      onStateChanged(change) {
        log.push(`onStateChanged ${change.entityId}`);
      },
    };
    sim = build(ir(), { environment: port });

    applyAll(sim, [
      { kind: "Advance", deltaMs: 2_000 },
      { kind: "Motion", area: "hall", on: true },
    ]);

    expect(log).toEqual([
      "onEnvCommand Motion now=2000 traceLength=2 last=env:Motion motion=off",
      "onStateChanged binary_sensor.hall_motion",
      "onStateChanged binary_sensor.hall_motion_2",
    ]);
  });
});

describe("EnvContext.scheduleSensorReport and cancelSensorReport (Requirement 14.3)", () => {
  it("an earlier report time is clamped to now", () => {
    let handle: ReportHandle | undefined;
    const port: EnvironmentPort = {
      onEnvCommand(command, ctx) {
        if (command.kind === "Door") handle = ctx.scheduleSensorReport(1_000, "sensor.hall_lux", 7);
      },
    };
    const sim = build(ir(), { environment: port });

    applyAll(sim, [
      { kind: "Advance", deltaMs: 5_000 },
      { kind: "Door", entityId: "binary_sensor.front_door", open: true },
    ]);

    expect(handle).toBeDefined();
    expect(sim.now).toBe(5_000);
    const sensor = stepsOn(sim.trace, "sensor");
    expect(sensor.map((s) => ({ time: s.time, event: s.event }))).toEqual([
      { time: 5_000, event: { kind: "SensorReport", entityId: "sensor.hall_lux", value: 7 } },
    ]);
    expect(sim.getState("sensor.hall_lux")).toBe("7");
    // Time stays non-decreasing across the whole trace (PB-4).
    for (let i = 1; i < sim.trace.length; i += 1) expect(sim.trace[i]!.time).toBeGreaterThanOrEqual(sim.trace[i - 1]!.time);
  });

  it("a cancelled report never produces a sensor step and never moves the clock", () => {
    let later: ReportHandle | undefined;
    const port: EnvironmentPort = {
      onEnvCommand(command, ctx: EnvContext) {
        if (command.kind !== "Door") return;
        if (command.open) {
          later = ctx.scheduleSensorReport(ctx.now + 3_000, "sensor.hall_lux", 400);
          return;
        }
        ctx.cancelSensorReport(later!);
        // Scheduled and cancelled inside one hook, at the current instant.
        ctx.cancelSensorReport(ctx.scheduleSensorReport(ctx.now, "sensor.hall_lux", 5));
      },
    };
    const sim = build(ir(), { environment: port });

    applyAll(sim, [
      { kind: "Door", entityId: "binary_sensor.front_door", open: true },
      { kind: "Advance", deltaMs: 1_000 },
      { kind: "Door", entityId: "binary_sensor.front_door", open: false },
      { kind: "Advance", deltaMs: "to_next_timer" },
    ]);
    // The only queued entry was the cancelled report, so to_next_timer finds nothing.
    expect(sim.now).toBe(1_000);

    applyAll(sim, [{ kind: "Advance", deltaMs: 10_000 }]);

    expect(sim.now).toBe(11_000);
    expect(stepsOn(sim.trace, "sensor")).toEqual([]);
    expect(sim.getState("sensor.hall_lux")).toBe("unknown");
  });

  it("Requirement 11.5: a processed report writes String(value) with no cause; the run it triggers writes with a cause", () => {
    const port: EnvironmentPort = {
      onEnvCommand(command, ctx) {
        if (command.kind === "SetAmbient") ctx.scheduleSensorReport(ctx.now, "sensor.hall_lux", 12.5);
      },
    };
    const sim = build(
      ir(automation("dark_hall", [{ kind: "numeric_state", entityIds: ["sensor.hall_lux"], below: 50 }], [turnOn("light.hall")])),
      { environment: port },
    );

    applyAll(sim, [{ kind: "SetAmbient", area: "hall", level: "dark" }]);

    // 0 env SetAmbient, 1 sensor report, 2 lux state, 3 automation, 4 light state.
    const [env, sensor, lux, auto, light] = sim.trace;
    expect(sim.trace).toHaveLength(5);
    expect(env!.channel).toBe("env");
    expect(sensor).toEqual({
      index: 1,
      time: 0,
      channel: "sensor",
      event: { kind: "SensorReport", entityId: "sensor.hall_lux", value: 12.5 },
    });
    expect(lux).toMatchObject({ index: 2, channel: "state", effect: { entityId: "sensor.hall_lux", old: "unknown", new: "12.5" } });
    expect("cause" in lux!).toBe(false);
    expect(sim.getState("sensor.hall_lux")).toBe(String(12.5));
    // The lux write is an ordinary StateChanged: the armed numeric_state trigger fires on it.
    expect(auto).toMatchObject({ channel: "automation", cause: { automationId: "dark_hall", runOutcome: "started", causedByStep: 2 } });
    expect(light).toMatchObject({ channel: "state", effect: { entityId: "light.hall", new: "on" }, cause: { causedByStep: 3 } });
  });
});

describe("no EnvironmentPort (Requirement 14.4)", () => {
  // S2 shape: motion on t0, off t3, on t7; actions turn_on, delay 10 s, turn_off.
  const s2Commands: EnvCommand[] = [
    { kind: "Motion", area: "hall", on: true },
    { kind: "Advance", deltaMs: 3_000 },
    { kind: "Motion", area: "hall", on: false },
    { kind: "Advance", deltaMs: 4_000 },
    { kind: "Motion", area: "hall", on: true },
    { kind: "Advance", deltaMs: 20_000 },
  ];
  const s2 = (mode: Automation["mode"]): IR =>
    ir(
      automation(
        "motion_light",
        [{ kind: "state", entityIds: ["binary_sensor.hall_motion"], to: ["on"] }],
        [turnOn("light.hall"), { kind: "delay", duration: 10_000 }, turnOff("light.hall")],
        mode,
      ),
    );

  function summary(sim: Simulator) {
    return {
      automation: stepsOn(sim.trace, "automation").map((s) => [s.time, s.cause?.runOutcome]),
      light: stepsOn(sim.trace, "state")
        .filter((s) => s.effect?.entityId === "light.hall")
        .map((s) => [s.time, s.effect?.new]),
      sensorSteps: stepsOn(sim.trace, "sensor").length,
    };
  }

  it("R-15, A-ORD-2 (assumption): the S2-shaped single automation runs; the t7 re-trigger is ignored and the light goes off at t10", () => {
    const sim = build(s2("single"));
    applyAll(sim, s2Commands);
    expect(summary(sim)).toEqual({
      automation: [
        [0, "started"],
        [7_000, "ignored_already_running"],
      ],
      light: [
        [0, "on"],
        [10_000, "off"],
      ],
      sensorSteps: 0,
    });
    expect(sim.now).toBe(27_000);
    expect(sim.getState("light.hall")).toBe("off");
  });

  it("R-16, R-03: the S2-shaped restart automation runs; the t7 re-trigger restarts the delay and the light goes off at t17", () => {
    const sim = build(s2("restart"));
    applyAll(sim, s2Commands);
    expect(summary(sim)).toEqual({
      automation: [
        [0, "started"],
        [7_000, "restarted"],
      ],
      // turn_on at t7 writes the current value, so it adds no step (R-03).
      light: [
        [0, "on"],
        [17_000, "off"],
      ],
      sensorSteps: 0,
    });
    expect(sim.snapshot().pendingTimers).toEqual([]);
  });
});

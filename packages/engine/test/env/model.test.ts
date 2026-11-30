/**
 * Unit tests for the environment model (task 3.4).
 * Requirements 1.1, 1.3, 1.4, 1.6, 2.1, 2.5, 2.6, 2.7, 3.2 to 3.7, 4.1 to 4.4, 5.1, 5.3,
 * 6.1, 8.3.
 *
 * Scenarios run on the real simulator where commands can reach the case. Cases that
 * commands cannot produce (a light going `off` -> `unavailable`, a SetAmbient for an
 * area the simulator would reject) call the hooks directly with a fake EnvContext.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env/assumptions";
import { createEnvironmentModel } from "../../src/env/model";
import type { EnvironmentModel } from "../../src/env/types";
import { createSimulator } from "../../src/sim";
import type { EnvContext, EnvironmentPort, ReportHandle, Simulator } from "../../src/sim";
import type { Area, Assumptions, EnvCommand, IR, Layout, TraceStep } from "../../src/types";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const EMPTY_IR: IR = { automations: [], coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] };

function makeArea(id: string, overrides: Partial<Area> = {}): Area {
  return {
    id,
    name: id,
    lights: [{ entityId: `light.${id}`, contributionLux: 350 }],
    luxSensors: [`sensor.${id}_lux`],
    motionSensors: [],
    doors: [],
    ...overrides,
  };
}

const LIVING: Layout = { areas: [makeArea("living")] };

function assumptionsWith(overrides: Partial<Assumptions> = {}): Assumptions {
  return { ...DEFAULT_ASSUMPTIONS, ...overrides };
}

function mustModel(layout: Layout, assumptions: Assumptions): EnvironmentModel {
  const created = createEnvironmentModel(layout, assumptions);
  if (!created.ok) throw new Error(`unexpected EnvError ${JSON.stringify(created.error)}`);
  return created.model;
}

interface CallLog {
  schedules: Array<{ now: number; at: number; entityId: string; value: number; handle: ReportHandle }>;
  cancels: Array<{ now: number; handle: ReportHandle }>;
}

/** Forwards every hook and context call, logging schedule and cancel calls. */
function logging(model: EnvironmentModel): { port: EnvironmentPort; log: CallLog } {
  const log: CallLog = { schedules: [], cancels: [] };
  const wrap = (ctx: EnvContext): EnvContext => ({
    get now() {
      return ctx.now;
    },
    getState: (id) => ctx.getState(id),
    scheduleSensorReport(at, entityId, value) {
      const handle = ctx.scheduleSensorReport(at, entityId, value);
      log.schedules.push({ now: ctx.now, at, entityId, value, handle });
      return handle;
    },
    cancelSensorReport(handle) {
      log.cancels.push({ now: ctx.now, handle });
      ctx.cancelSensorReport(handle);
    },
  });
  const port: EnvironmentPort = {};
  if (model.onEnvCommand) port.onEnvCommand = (command, ctx) => model.onEnvCommand!(command, wrap(ctx));
  if (model.onStateChanged) port.onStateChanged = (change, ctx) => model.onStateChanged!(change, wrap(ctx));
  return { port, log };
}

interface Run {
  sim: Simulator;
  log: CallLog;
}

function start(layout: Layout, assumptions: Assumptions, initialStates?: Record<string, string>): Run {
  const { port, log } = logging(mustModel(layout, assumptions));
  const created = createSimulator(EMPTY_IR, {
    seed: 42,
    layout,
    environment: port,
    ...(initialStates !== undefined ? { initialStates } : {}),
  });
  if (!created.ok) throw new Error(`unexpected SimError ${JSON.stringify(created.error)}`);
  return { sim: created.sim, log };
}

function apply(run: Run, ...commands: EnvCommand[]): void {
  for (const command of commands) {
    const result = run.sim.apply(command);
    if (!result.ok) throw new Error(`unexpected SimError ${JSON.stringify(result.error)}`);
  }
}

const ambient = (area: string, level: "dark" | "dusk" | "day"): EnvCommand => ({ kind: "SetAmbient", area, level });
const toggle = (light: string): EnvCommand => ({ kind: "ManualToggle", light });
const advance = (deltaMs: number): EnvCommand => ({ kind: "Advance", deltaMs });

function reports(trace: readonly TraceStep[], entityId?: string): Array<{ time: number; entityId: string; value: number }> {
  const out: Array<{ time: number; entityId: string; value: number }> = [];
  for (const step of trace) {
    if (step.event.kind !== "SensorReport") continue;
    if (entityId !== undefined && step.event.entityId !== entityId) continue;
    out.push({ time: step.time, entityId: step.event.entityId, value: step.event.value });
  }
  return out;
}

interface Fake {
  ctx: EnvContext;
  states: Record<string, string>;
  calls: Array<{ kind: "schedule"; at: number; entityId: string; value: number } | { kind: "cancel"; handle: number }>;
  setNow(t: number): void;
}

/** A hand-driven EnvContext for hook calls that commands cannot produce. */
function fakeCtx(states: Record<string, string> = {}): Fake {
  let now = 0;
  let handle = 0;
  const calls: Fake["calls"] = [];
  return {
    states,
    calls,
    setNow: (t) => {
      now = t;
    },
    ctx: {
      get now() {
        return now;
      },
      getState: (id) => states[id],
      scheduleSensorReport(at, entityId, value) {
        handle += 1;
        calls.push({ kind: "schedule", at, entityId, value });
        return handle;
      },
      cancelSensorReport(h) {
        calls.push({ kind: "cancel", handle: h });
      },
    },
  };
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

describe("createEnvironmentModel: factory (Req 1.1, 1.3, 1.4, 1.6, 6.1)", () => {
  it("returns the validation error, also when the model is disabled", () => {
    const layout: Layout = { areas: [makeArea("living", { lights: [{ entityId: "light.x", contributionLux: -1 }] })] };
    for (const environmentEnabled of [true, false]) {
      expect(createEnvironmentModel(layout, assumptionsWith({ environmentEnabled }))).toEqual({
        ok: false,
        error: { code: "invalid_parameter", path: "layout.areas.0.lights.0.contributionLux", value: -1 },
      });
    }
    const shared: Layout = {
      areas: [makeArea("a", { luxSensors: ["sensor.s"] }), makeArea("b", { luxSensors: ["sensor.s"] })],
    };
    expect(createEnvironmentModel(shared, assumptionsWith({ environmentEnabled: false }))).toEqual({
      ok: false,
      error: { code: "lux_sensor_in_several_areas", entityId: "sensor.s", areaIds: ["a", "b"] },
    });
  });

  it("lists every light's effective contribution in Layout order, marking defaults", () => {
    const layout: Layout = {
      areas: [
        makeArea("living", {
          lights: [
            { entityId: "light.ceiling", contributionLux: 350 },
            { entityId: "light.lamp" } as Area["lights"][number],
          ],
        }),
        makeArea("hall", { lights: [{ entityId: "light.hall", contributionLux: 0 }] }),
      ],
    };
    const model = mustModel(layout, assumptionsWith({ defaultLightContributionLux: 120 }));
    expect(model.contributions).toEqual([
      { areaId: "living", entityId: "light.ceiling", contributionLux: 350, defaulted: false },
      { areaId: "living", entityId: "light.lamp", contributionLux: 120, defaulted: true },
      { areaId: "hall", entityId: "light.hall", contributionLux: 0, defaulted: false },
    ]);
  });

  it("gives a disabled model no hook properties", () => {
    const model = mustModel(LIVING, assumptionsWith({ environmentEnabled: false }));
    expect(model.enabled).toBe(false);
    expect("onStateChanged" in model).toBe(false);
    expect("onEnvCommand" in model).toBe(false);
    expect(model.contributions).toHaveLength(1);
  });

  it("gives an enabled model both hooks", () => {
    const model = mustModel(LIVING, DEFAULT_ASSUMPTIONS);
    expect(model.enabled).toBe(true);
    expect(typeof model.onStateChanged).toBe("function");
    expect(typeof model.onEnvCommand).toBe("function");
  });
});

// ---------------------------------------------------------------------------
// Ambient and the first report
// ---------------------------------------------------------------------------

describe("ambient level and the first report (Req 2.1, 2.5, 5.1, 5.3)", () => {
  it("reports the ambient value one interval after the first SetAmbient when the sensor is unknown", () => {
    const run = start(LIVING, DEFAULT_ASSUMPTIONS);
    expect(run.sim.getState("sensor.living_lux")).toBe("unknown");
    apply(run, ambient("living", "dark"), advance(1_999));
    expect(run.sim.getState("sensor.living_lux")).toBe("unknown");
    apply(run, advance(1));
    expect(reports(run.sim.trace)).toEqual([{ time: 2_000, entityId: "sensor.living_lux", value: 5 }]);
    expect(run.sim.getState("sensor.living_lux")).toBe("5");
  });

  it("includes lights that are already on at the first SetAmbient (Req 5.3)", () => {
    const run = start(LIVING, DEFAULT_ASSUMPTIONS, { "light.living": "on" });
    apply(run, ambient("living", "dusk"), advance(2_000));
    expect(reports(run.sim.trace)).toEqual([{ time: 2_000, entityId: "sensor.living_lux", value: 430 }]);
  });

  it("schedules nothing for a light change before any SetAmbient (Req 2.5)", () => {
    const run = start(LIVING, DEFAULT_ASSUMPTIONS);
    apply(run, toggle("light.living"), advance(10_000), toggle("light.living"), advance(10_000));
    expect(reports(run.sim.trace)).toEqual([]);
    expect(run.log.schedules).toEqual([]);
    expect(run.sim.getState("sensor.living_lux")).toBe("unknown");
  });

  it("schedules nothing before its first hook call (Req 5.1)", () => {
    const run = start(LIVING, DEFAULT_ASSUMPTIONS);
    apply(run, advance(60_000), { kind: "Advance", deltaMs: "to_next_timer" });
    expect(run.log.schedules).toEqual([]);
    expect(run.sim.trace.every((s) => s.channel === "env")).toBe(true);
  });

  it("uses the level of the latest SetAmbient", () => {
    const run = start(LIVING, DEFAULT_ASSUMPTIONS);
    apply(run, ambient("living", "day"), advance(2_000), ambient("living", "dusk"), advance(2_000));
    expect(reports(run.sim.trace).map((r) => r.value)).toEqual([600, 80]);
  });
});

// ---------------------------------------------------------------------------
// Deadband
// ---------------------------------------------------------------------------

describe("deadband against the last reported value (Req 4.1 to 4.4, E-02)", () => {
  it("reports a difference of exactly deadbandLux", () => {
    const run = start(LIVING, assumptionsWith({ ambientLux: { dark: 5, dusk: 80, day: 600 } }), {
      "sensor.living_lux": "0",
    });
    apply(run, ambient("living", "dark"), advance(2_000));
    expect(reports(run.sim.trace)).toEqual([{ time: 2_000, entityId: "sensor.living_lux", value: 5 }]);
  });

  it("does not report a difference just below deadbandLux", () => {
    const run = start(LIVING, assumptionsWith({ ambientLux: { dark: 4.999, dusk: 80, day: 600 } }), {
      "sensor.living_lux": "0",
    });
    apply(run, ambient("living", "dark"), advance(10_000));
    expect(reports(run.sim.trace)).toEqual([]);
    expect(run.sim.getState("sensor.living_lux")).toBe("0");
  });

  it("compares with the sensor's state, not with the last computed lux", () => {
    // Two 30 lx lamps, deadband 50. Reported 5. Lamp A on: 35, |35 - 5| < 50, no report.
    // Lamp B on: 65. Against the reported 5 the change is 60 (reported); against the
    // last computed 35 it would be 30 (not reported).
    const layout: Layout = {
      areas: [
        makeArea("living", {
          lights: [
            { entityId: "light.a", contributionLux: 30 },
            { entityId: "light.b", contributionLux: 30 },
          ],
        }),
      ],
    };
    const run = start(layout, assumptionsWith({ deadbandLux: 50 }));
    apply(run, ambient("living", "dark"), advance(2_000));
    expect(run.sim.getState("sensor.living_lux")).toBe("5");
    apply(run, toggle("light.a"), advance(5_000));
    expect(reports(run.sim.trace).map((r) => r.value)).toEqual([5]);
    apply(run, toggle("light.b"), advance(2_000));
    expect(reports(run.sim.trace)).toEqual([
      { time: 2_000, entityId: "sensor.living_lux", value: 5 },
      { time: 9_000, entityId: "sensor.living_lux", value: 65 },
    ]);
  });

  it("treats a numeric initialStates value as the last report", () => {
    const run = start(LIVING, DEFAULT_ASSUMPTIONS, { "sensor.living_lux": "5" });
    apply(run, ambient("living", "dark"), advance(10_000));
    expect(reports(run.sim.trace)).toEqual([]);
    expect(run.log.schedules).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Restart reporter
// ---------------------------------------------------------------------------

describe("restart reporter (Req 3.2, 3.3, E-01)", () => {
  it("cancels the pending report on a second change and delivers only the latest value", () => {
    const run = start(LIVING, DEFAULT_ASSUMPTIONS);
    apply(run, ambient("living", "dark"), advance(2_000)); // reported 5 at 2000
    apply(run, toggle("light.living"), advance(1_000)); // pending 355 at 4000
    apply(run, ambient("living", "dusk"), advance(5_000)); // lux 430 at 3000: pending moves to 5000
    expect(reports(run.sim.trace)).toEqual([
      { time: 2_000, entityId: "sensor.living_lux", value: 5 },
      { time: 5_000, entityId: "sensor.living_lux", value: 430 },
    ]);
    expect(run.log.cancels.map((c) => c.now)).toContain(3_000);
  });

  it("delivers nothing when lux changes and returns to the reported value within the interval", () => {
    const run = start(LIVING, DEFAULT_ASSUMPTIONS);
    apply(run, ambient("living", "dark"), advance(2_000));
    apply(run, toggle("light.living"), advance(1_000), toggle("light.living"), advance(10_000));
    expect(reports(run.sim.trace)).toEqual([{ time: 2_000, entityId: "sensor.living_lux", value: 5 }]);
    expect(run.sim.getState("sensor.living_lux")).toBe("5");
  });

  it("schedules every report exactly one interval after the change", () => {
    const run = start(LIVING, assumptionsWith({ reportIntervalMs: 750 }));
    apply(run, ambient("living", "dark"), advance(100), toggle("light.living"), advance(5_000));
    expect(run.log.schedules.map((s) => s.at - s.now)).toEqual([750, 750]);
  });
});

// ---------------------------------------------------------------------------
// No-op changes (E-06), driven through the hooks
// ---------------------------------------------------------------------------

describe("unchanged lux leaves reports alone (Req 3.4, E-06)", () => {
  it("ignores a light going off -> unavailable", () => {
    const model = mustModel(LIVING, DEFAULT_ASSUMPTIONS);
    const fake = fakeCtx({ "light.living": "on", "sensor.living_lux": "5" });
    model.onEnvCommand!(ambient("living", "dark"), fake.ctx);
    fake.states["light.living"] = "off";
    model.onStateChanged!({ entityId: "light.living", old: "on", new: "off" }, fake.ctx);
    const before = fake.calls.length;
    expect(fake.calls).toEqual([
      { kind: "schedule", at: 2_000, entityId: "sensor.living_lux", value: 355 },
      { kind: "cancel", handle: 1 },
    ]);
    fake.states["light.living"] = "unavailable";
    model.onStateChanged!({ entityId: "light.living", old: "off", new: "unavailable" }, fake.ctx);
    expect(fake.calls).toHaveLength(before);
  });

  it("ignores a SetAmbient that repeats the current level", () => {
    const run = start(LIVING, DEFAULT_ASSUMPTIONS);
    apply(run, ambient("living", "dark"), advance(500), ambient("living", "dark"), advance(5_000));
    expect(run.log.schedules).toHaveLength(1);
    expect(run.log.cancels).toEqual([]);
    expect(reports(run.sim.trace)).toEqual([{ time: 2_000, entityId: "sensor.living_lux", value: 5 }]);
  });

  it("ignores state changes of entities that are not layout lights", () => {
    const model = mustModel(LIVING, DEFAULT_ASSUMPTIONS);
    const fake = fakeCtx();
    model.onEnvCommand!(ambient("living", "dark"), fake.ctx);
    const before = fake.calls.length;
    model.onStateChanged!({ entityId: "sensor.living_lux", old: "unknown", new: "5" }, fake.ctx);
    model.onStateChanged!({ entityId: "switch.fan", old: "off", new: "on" }, fake.ctx);
    expect(fake.calls).toHaveLength(before);
  });
});

// ---------------------------------------------------------------------------
// Sensors per Area
// ---------------------------------------------------------------------------

describe("sensors per Area (Req 3.5, 3.6, 3.7)", () => {
  it("schedules several sensors in luxSensors order with the same value", () => {
    const layout: Layout = { areas: [makeArea("living", { luxSensors: ["sensor.b", "sensor.a"] })] };
    const run = start(layout, DEFAULT_ASSUMPTIONS);
    apply(run, ambient("living", "day"), advance(2_000));
    expect(run.log.schedules.map((s) => [s.entityId, s.value])).toEqual([
      ["sensor.b", 600],
      ["sensor.a", 600],
    ]);
    expect(reports(run.sim.trace).map((r) => r.entityId)).toEqual(["sensor.b", "sensor.a"]);
  });

  it("schedules nothing for an Area without lux sensors", () => {
    const layout: Layout = { areas: [makeArea("hall", { luxSensors: [] })] };
    const run = start(layout, DEFAULT_ASSUMPTIONS);
    apply(run, ambient("hall", "dark"), toggle("light.hall"), advance(10_000));
    expect(run.log.schedules).toEqual([]);
    expect(reports(run.sim.trace)).toEqual([]);
  });

  it("reports once to a sensor repeated in one Area", () => {
    const layout: Layout = { areas: [makeArea("living", { luxSensors: ["sensor.l", "sensor.l"] })] };
    const run = start(layout, DEFAULT_ASSUMPTIONS);
    apply(run, ambient("living", "dark"), advance(2_000));
    expect(reports(run.sim.trace)).toEqual([{ time: 2_000, entityId: "sensor.l", value: 5 }]);
  });

  it("delivers at the current instant when reportIntervalMs is 0", () => {
    const run = start(LIVING, assumptionsWith({ reportIntervalMs: 0 }));
    apply(run, ambient("living", "dark"));
    expect(reports(run.sim.trace)).toEqual([{ time: 0, entityId: "sensor.living_lux", value: 5 }]);
    apply(run, toggle("light.living"));
    expect(reports(run.sim.trace)).toEqual([
      { time: 0, entityId: "sensor.living_lux", value: 5 },
      { time: 0, entityId: "sensor.living_lux", value: 355 },
    ]);
    expect(run.sim.now).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Area isolation and shared lights
// ---------------------------------------------------------------------------

describe("Area isolation (Req 2.6, 2.7, E-04)", () => {
  const twoAreas: Layout = { areas: [makeArea("living"), makeArea("hall", { lights: [{ entityId: "light.hall", contributionLux: 180 }] })] };

  it("does not touch another Area's sensors on a light change or SetAmbient", () => {
    const run = start(twoAreas, DEFAULT_ASSUMPTIONS);
    apply(run, ambient("living", "dark"), advance(2_000));
    apply(run, toggle("light.living"), advance(2_000));
    expect(reports(run.sim.trace, "sensor.hall_lux")).toEqual([]);
    apply(run, ambient("hall", "dusk"), advance(2_000));
    expect(reports(run.sim.trace, "sensor.living_lux").map((r) => r.value)).toEqual([5, 355]);
    expect(reports(run.sim.trace, "sensor.hall_lux")).toEqual([{ time: 6_000, entityId: "sensor.hall_lux", value: 80 }]);
  });

  it("counts a shared light in each Area with that Area's own contribution", () => {
    const layout: Layout = {
      areas: [
        makeArea("kitchen", { lights: [{ entityId: "light.open_plan", contributionLux: 200 }] }),
        makeArea("dining", { lights: [{ entityId: "light.open_plan", contributionLux: 90 }] }),
      ],
    };
    const run = start(layout, DEFAULT_ASSUMPTIONS);
    apply(run, ambient("kitchen", "dark"), ambient("dining", "dark"), advance(2_000));
    apply(run, toggle("light.open_plan"), advance(2_000));
    expect(reports(run.sim.trace).filter((r) => r.time === 4_000)).toEqual([
      { time: 4_000, entityId: "sensor.kitchen_lux", value: 205 },
      { time: 4_000, entityId: "sensor.dining_lux", value: 95 },
    ]);
  });
});

// ---------------------------------------------------------------------------
// Unknown Area
// ---------------------------------------------------------------------------

describe("SetAmbient for an Area the model does not know (Req 8.3)", () => {
  it("does nothing and does not throw", () => {
    const model = mustModel(LIVING, DEFAULT_ASSUMPTIONS);
    const fake = fakeCtx();
    expect(() => model.onEnvCommand!(ambient("attic", "day"), fake.ctx)).not.toThrow();
    expect(fake.calls).toEqual([]);
  });

  it("ignores commands other than SetAmbient", () => {
    const model = mustModel(LIVING, DEFAULT_ASSUMPTIONS);
    const fake = fakeCtx();
    model.onEnvCommand!({ kind: "Motion", area: "living", on: true }, fake.ctx);
    model.onEnvCommand!(toggle("light.living"), fake.ctx);
    expect(fake.calls).toEqual([]);
  });
});

/**
 * Properties 6 to 9: sensor reports (task 6.5).
 * Requirements 2.5, 2.6, 3.3, 4.1 to 4.3, 5.1, 9.6, 9.7, 9.8, 9.9.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { areaLux } from "../../src/env/lux";
import { createEnvironmentModel } from "../../src/env/model";
import { reportedValue } from "../../src/env/reported";
import { createSimulator } from "../../src/sim";
import type { Area, TraceStep } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { delayEqualsIntervalRunArb, envRunArb, type EnvRun } from "./helpers/envHouse";
import { recordingPort, type CallRecord, type ScheduleRecord } from "./helpers/recordingPort";

interface Recorded {
  trace: readonly TraceStep[];
  calls: readonly CallRecord[];
  initialStates: Record<string, string>;
}

/** Runs like `simulate` (stop at the first error or runaway), with a recording port. */
function record(run: EnvRun): Recorded {
  const created = createEnvironmentModel(run.house.layout, run.assumptions);
  if (!created.ok) throw new Error(`EnvError ${JSON.stringify(created.error)}`);
  const rec = recordingPort(created.model, run.house.layout);
  const sim = createSimulator(run.house.ir, {
    seed: run.seed,
    layout: run.house.layout,
    initialStates: run.house.initialStates,
    environment: rec.port,
  });
  if (!sim.ok) throw new Error(`SimError ${JSON.stringify(sim.error)}`);
  const initialStates = sim.sim.snapshot().states;
  for (const command of run.commands) {
    const r = sim.sim.apply(command);
    if (!r.ok || r.outcome.kind === "runaway") break;
  }
  return { trace: sim.sim.trace, calls: rec.calls, initialStates };
}

function areaOfSensor(areas: readonly Area[], sensor: string): Area {
  const area = areas.find((a) => a.luxSensors.includes(sensor));
  if (area === undefined) throw new Error(`no area lists ${sensor}`);
  return area;
}

const schedules = (calls: readonly CallRecord[]): ScheduleRecord[] =>
  calls.filter((c): c is ScheduleRecord => c.kind === "schedule");

describe("Feature: environment-model, Property 6: formula at scheduling time (Req 9.6)", () => {
  it("every scheduled value is areaLux of the inputs at the call, due one interval later", () => {
    let checked = 0;
    fc.assert(
      fc.property(envRunArb(), (run) => {
        const { calls } = record(run);
        for (const s of schedules(calls)) {
          const area = areaOfSensor(run.house.layout.areas, s.entityId);
          const expected = areaLux(area, s.levels[area.id], (id) => s.lightStates[id], run.assumptions);
          expect(s.value).toBe(expected);
          expect(s.at).toBe(s.now + run.assumptions.reportIntervalMs);
          checked += 1;
        }
      }),
      fcConfig,
    );
    console.log(`Property 6: ${checked} schedule calls checked`);
    expect(checked).toBeGreaterThan(0);
  });
});

const PROPERTY_7_SOURCES: ReadonlyArray<[string, () => fc.Arbitrary<EnvRun>]> = [
  ["generated houses", () => envRunArb()],
  ["delay equal to the report interval", () => delayEqualsIntervalRunArb()],
];

describe("Feature: environment-model, Property 7: restart and deadband (Req 3.3, 4.1 to 4.3, 9.7)", () => {
  it.each(PROPERTY_7_SOURCES)("at most one report is pending per sensor (%s)", (name, arb) => {
    let pairs = 0;
    fc.assert(
      fc.property(arb(), (run) => {
        const { calls } = record(run);
        const last = new Map<string, ScheduleRecord>();
        for (const s of schedules(calls)) {
          const prev = last.get(s.entityId);
          if (prev !== undefined) {
            const cancelled = calls.some(
              (c) => c.kind === "cancel" && c.handle === prev.handle && c.seq > prev.seq && c.seq < s.seq,
            );
            const deliveredEarlier = prev.at < s.now;
            expect(cancelled || deliveredEarlier).toBe(true);
            pairs += 1;
          }
          last.set(s.entityId, s);
        }
      }),
      fcConfig,
    );
    console.log(`Property 7 (${name}): ${pairs} consecutive schedule pairs checked`);
    expect(pairs).toBeGreaterThan(0);
  });

  it.each(PROPERTY_7_SOURCES)("consecutive reports of a sensor differ by at least deadbandLux (%s)", (name, arb) => {
    let pairs = 0;
    fc.assert(
      fc.property(arb(), (run) => {
        const { trace, initialStates } = record(run);
        const previous = new Map<string, number | undefined>();
        for (const step of trace) {
          if (step.event.kind !== "SensorReport") continue;
          const id = step.event.entityId;
          const before = previous.has(id) ? previous.get(id) : reportedValue(initialStates[id]);
          if (before !== undefined) {
            expect(Math.abs(step.event.value - before)).toBeGreaterThanOrEqual(run.assumptions.deadbandLux);
            pairs += 1;
          }
          previous.set(id, step.event.value);
        }
      }),
      fcConfig,
    );
    console.log(`Property 7 (${name}): ${pairs} consecutive report pairs checked`);
    expect(pairs).toBeGreaterThan(0);
  });
});

describe("Feature: environment-model, Property 8: Area isolation (Req 2.6, 9.8)", () => {
  it("a hook for one Area schedules only that Area's sensors", () => {
    let checked = 0;
    fc.assert(
      fc.property(envRunArb({ isolatedAreas: true }), (run) => {
        const areas = run.house.layout.areas;
        expect(areas.length).toBeGreaterThanOrEqual(2);
        const { calls } = record(run);
        for (const s of schedules(calls)) {
          const owners =
            s.hook === "onEnvCommand"
              ? areas.filter((a) => a.id === s.subject)
              : areas.filter((a) => a.lights.some((l) => l.entityId === s.subject));
          expect(owners).toHaveLength(1);
          expect(owners[0]!.luxSensors).toContain(s.entityId);
          checked += 1;
        }
      }),
      fcConfig,
    );
    console.log(`Property 8: ${checked} schedule calls checked`);
    expect(checked).toBeGreaterThan(0);
  });
});

describe("Feature: environment-model, Property 9: no reports without ambient (Req 2.5, 5.1, 9.9)", () => {
  it("an Area with no SetAmbient in the command list gets no sensor report", () => {
    let areasChecked = 0;
    fc.assert(
      fc.property(envRunArb(), (run) => {
        const { trace } = record(run);
        for (const area of run.house.layout.areas) {
          const hasAmbient = run.commands.some((c) => c.kind === "SetAmbient" && c.area === area.id);
          if (hasAmbient) continue;
          areasChecked += 1;
          const reported = trace.some(
            (s) => s.event.kind === "SensorReport" && area.luxSensors.includes(s.event.entityId),
          );
          expect(reported).toBe(false);
        }
      }),
      fcConfig,
    );
    console.log(`Property 9: ${areasChecked} areas without SetAmbient checked`);
    expect(areasChecked).toBeGreaterThan(0);
  });
});

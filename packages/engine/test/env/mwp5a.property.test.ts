/**
 * Property 1: report interval (task 6.2). Requirements 3.2, 9.1 (MWP-5a).
 *
 * Turning on light.living raises sensor.living_lux by the light's contribution exactly
 * one report interval later, and not a millisecond earlier.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env/assumptions";
import { areaLux } from "../../src/env/lux";
import { createEnvironmentModel } from "../../src/env/model";
import { createSimulator } from "../../src/sim";
import type { EnvCommand } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { simSeedArb } from "../sim/helpers/seed";
import { LIGHT, LUX, luxLoopIr, luxLoopLayout, mwp5aCommands } from "./helpers/luxLoopHouse";

describe("Feature: environment-model, Property 1: report interval (Req 9.1, MWP-5a)", () => {
  it("the sensor rises by the contribution at exactly t0 + reportIntervalMs", () => {
    fc.assert(
      fc.property(
        fc.record({
          level: fc.constantFrom("dark" as const, "dusk" as const, "day" as const),
          contribution: fc.oneof(fc.integer({ min: 5, max: 2_000 }), fc.constantFrom(5, 351.5, 1_000.25)),
          intervalMs: fc.integer({ min: 1, max: 10_000 }),
          extraMs: fc.integer({ min: 0, max: 10_000 }),
          seed: simSeedArb,
        }),
        ({ level, contribution, intervalMs, extraMs, seed }) => {
          const layout = luxLoopLayout(contribution);
          const assumptions = { ...DEFAULT_ASSUMPTIONS, reportIntervalMs: intervalMs };
          const created = createEnvironmentModel(layout, assumptions);
          if (!created.ok) throw new Error(`EnvError ${JSON.stringify(created.error)}`);
          // No automations: only the environment acts, so the light stays as toggled.
          const ir = { ...luxLoopIr(), automations: [] };
          const sim = createSimulator(ir, { seed, layout, environment: created.model });
          if (!sim.ok) throw new Error(`SimError ${JSON.stringify(sim.error)}`);
          const s = sim.sim;
          const applyAll = (commands: EnvCommand[]) => {
            for (const c of commands) expect(s.apply(c).ok).toBe(true);
          };
          const { setup, beforeDue, atDue } = mwp5aCommands(level, intervalMs, extraMs);
          const ambient = assumptions.ambientLux[level];

          applyAll(setup);
          const t0 = intervalMs + extraMs;
          expect(s.now).toBe(t0);
          expect(s.getState(LIGHT)).toBe("on");
          expect(s.getState(LUX)).toBe(String(ambient));
          const reportsBefore = s.trace.filter((st) => st.event.kind === "SensorReport").length;

          applyAll(beforeDue);
          expect(s.now).toBe(t0 + intervalMs - 1);
          expect(s.getState(LUX)).toBe(String(ambient));

          applyAll(atDue);
          const newReports = s.trace.filter((st) => st.event.kind === "SensorReport").slice(reportsBefore);
          const expected = areaLux(layout.areas[0]!, level, (id) => s.getState(id), assumptions);
          expect(expected).toBe(ambient + contribution);
          expect(newReports).toHaveLength(1);
          expect(newReports[0]!.time).toBe(t0 + intervalMs);
          expect(newReports[0]!.event).toEqual({ kind: "SensorReport", entityId: LUX, value: ambient + contribution });
          expect(s.getState(LUX)).toBe(String(ambient + contribution));
        },
      ),
      fcConfig,
    );
  });
});

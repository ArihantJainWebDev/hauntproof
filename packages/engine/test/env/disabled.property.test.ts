/**
 * Property 4: disabled equals absent (task 6.3). Requirements 6.2, 9.4.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createEnvironmentModel } from "../../src/env/model";
import { simulate } from "../../src/sim";
import { fcConfig } from "../helpers/fc";
import { envRunArb } from "./helpers/envHouse";

describe("Feature: environment-model, Property 4: disabled equals absent (Req 6.2, 9.4)", () => {
  it("a run with a disabled model equals a run with no environment option", () => {
    fc.assert(
      fc.property(envRunArb({ enabled: false }), (run) => {
        const created = createEnvironmentModel(run.house.layout, run.assumptions);
        if (!created.ok) throw new Error(`EnvError ${JSON.stringify(created.error)}`);
        expect(created.model.enabled).toBe(false);
        const base = { seed: run.seed, layout: run.house.layout, initialStates: run.house.initialStates };
        const withModel = simulate(run.house.ir, run.commands, { ...base, environment: created.model });
        const without = simulate(run.house.ir, run.commands, base);
        expect(withModel).toEqual(without);
      }),
      fcConfig,
    );
  });
});

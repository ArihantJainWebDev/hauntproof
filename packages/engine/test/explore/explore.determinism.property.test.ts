/**
 * Determinism (task 9.3). Property 8 (PB-3). Requirements 12.1, 14.11.
 *
 * Each outer case runs two full explorations, so the outer numRuns is 10.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { explore } from "../../src/explore/explore";
import { fcConfig } from "../helpers/fc";
import { houseArb } from "../sim/helpers/houseGen";
import { plantHouse, type PlantedGhost } from "./helpers/houses";

describe("Feature: explorer, Property 8: determinism (PB-3, Req 12.1, 14.11)", () => {
  it("two explorations with the same inputs and no clock give deep-equal results", () => {
    const counts = { cases: 0, findings: 0 };
    fc.assert(
      fc.property(
        houseArb(),
        fc.constantFrom<PlantedGhost>("lux_loop", "premature_off"),
        fc.integer({ min: -(2 ** 31), max: 2 ** 31 - 1 }),
        (house, planted, seed) => {
          const h = plantHouse(house, planted);
          const input = { ir: h.ir, monitors: h.monitors, layout: h.layout, options: { initialStates: h.initialStates, budget: { seed } } };
          const a = explore(input);
          const b = explore(input);
          expect(b).toEqual(a);
          counts.cases += 1;
          if (a.ok) counts.findings += a.result.findings.length;
        },
      ),
      { ...fcConfig, numRuns: 10 },
    );
    console.info(`Property 8 (information only): ${JSON.stringify(counts)}`);
  });
});

/**
 * Planted-ghost houses (task 9.2). Properties 6 (PB-11) and 7 (PB-9).
 * Requirements 7.2, 14.9, 14.10.
 *
 * Each outer case runs a full exploration (default budget), so the outer numRuns is 10.
 * Counts are logged with console.info for information only (testing steering); the
 * "planted ghost is reached" case is also covered by fixed example houses below.
 *
 * Hauntproof output, not an HA result.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env";
import { describeCommand } from "../../src/explore/commands";
import { explore } from "../../src/explore/explore";
import { parsePath } from "../../src/explore/path";
import { executeRun } from "../../src/explore/run";
import type { InvestigationResult } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { houseArb } from "../sim/helpers/houseGen";
import { plantHouse, type PlantedGhost, type PlantedHouse } from "./helpers/houses";

const OUTER = { ...fcConfig, numRuns: 10 };

function exploreHouse(h: PlantedHouse): InvestigationResult {
  const out = explore({ ir: h.ir, monitors: h.monitors, layout: h.layout, options: { initialStates: h.initialStates } });
  if (!out.ok) throw new Error(`explore failed: ${JSON.stringify(out.error)}`);
  return out.result;
}

function plantedFound(h: PlantedHouse, result: InvestigationResult): boolean {
  return result.findings.some((f) => f.ghostClass === h.expected.ghostClass && f.id.endsWith(`@${h.expected.entity}`));
}

const plantedArb: fc.Arbitrary<PlantedHouse> = fc
  .tuple(houseArb(), fc.constantFrom<PlantedGhost>("lux_loop", "premature_off"))
  .map(([house, planted]) => plantHouse(house, planted));

describe("Feature: explorer, Property 7: planted ghost found (PB-9, Req 14.10)", () => {
  it("finds the planted ghost in generated distractor houses with the default budget", () => {
    const counts = { cases: 0, luxLoop: 0, prematureOff: 0, withDistractorFindings: 0 };
    fc.assert(
      fc.property(plantedArb, (h) => {
        const result = exploreHouse(h);
        expect(plantedFound(h, result)).toBe(true);
        counts.cases += 1;
        if (h.planted === "lux_loop") counts.luxLoop += 1;
        else counts.prematureOff += 1;
        if (result.findings.some((f) => !f.id.endsWith(`@${h.expected.entity}`))) counts.withDistractorFindings += 1;
      }),
      OUTER,
    );
    console.info(`Property 7 (information only): ${JSON.stringify(counts)}`);
  });

  it.each<PlantedGhost>(["lux_loop", "premature_off"])("fixed example: finds the planted %s with seed 42", (planted) => {
    const [distractor] = fc.sample(houseArb(), { numRuns: 1, seed: 42 });
    const h = plantHouse(distractor!, planted);
    const result = exploreHouse(h);
    const f = result.findings.find((x) => x.ghostClass === h.expected.ghostClass && x.id.endsWith(`@${h.expected.entity}`));
    console.info(
      `Property 7 fixed ${planted} (Hauntproof output, not an HA result): findings ${JSON.stringify(result.findings.map((x) => x.id))}; ` +
        `planted counterexample: ${f?.counterexample.commands.map(describeCommand).join(", ")}`,
    );
    expect(f).toBeDefined();
  });
});

describe("Feature: explorer, Property 6: shrunk counterexamples are locally minimal (PB-11, Req 14.9)", () => {
  it("every counterexample marked locallyMinimal loses its key when any single command is removed", () => {
    const counts = { cases: 0, counterexamples: 0, markedMinimal: 0, removalsChecked: 0 };
    fc.assert(
      fc.property(plantedArb, (h) => {
        const result = exploreHouse(h);
        counts.cases += 1;
        const env = { ir: h.ir, layout: h.layout, monitors: h.monitors, assumptions: DEFAULT_ASSUMPTIONS, initialStates: h.initialStates };
        for (const f of result.findings) {
          counts.counterexamples += 1;
          const cex = f.counterexample;
          if (cex.locallyMinimal !== true) continue;
          counts.markedMinimal += 1;
          const parsed = parsePath(cex.path);
          if (!parsed.ok) throw new Error(`bad stored path: ${parsed.reason}`);
          for (let i = 0; i < cex.commands.length; i += 1) {
            const ctx = executeRun(env, cex.seed, { kind: "target", key: parsed.key }, cex.commands.filter((_, j) => j !== i));
            expect(ctx.outcome.kind).not.toBe("violation");
            counts.removalsChecked += 1;
          }
        }
      }),
      OUTER,
    );
    console.info(`Property 6 (information only): ${JSON.stringify(counts)}`);
  });
});

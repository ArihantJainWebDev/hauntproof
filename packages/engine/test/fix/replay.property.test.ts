/**
 * Property test for the Replay_Check on the unpatched IR (task 7.4).
 *
 * Feature: fix-and-reverify, Property 14: Replay reproduces the original on the unpatched IR.
 * For any planted house explored to a finding, running the Replay_Check with Original_IR
 * in place of Patched_IR reproduces the stored trace (Replay_Divergence null) and yields
 * ghost_persists with the Original_Finding's identity.
 *
 * **Validates: Requirements 9.1, 9.3, 9.6**
 *
 * Houses: the explorer's planted-ghost houses (PB-9 helpers, `test/explore/helpers/houses.ts`):
 * a generated distractor house (`test/sim/helpers/houseGen.ts`) plus a planted lux loop or
 * `single`-mode premature-off ghost in an attic Area. Distractors with person entities are
 * filtered out, because persons need `initialStates` and a Fix_Input carries none, so the
 * explorer and the Replay_Check run on the same simulator setup.
 *
 * Each house is explored with a small budget (numRuns 50, maxCommands 12, generated seed,
 * no clock). Every finding of the house is replayed, not only the first. "ghost_persists"
 * is checked through `originalSeen`, which is what `combineVerdict` maps to
 * `replayedOriginal: ghost_persists` (9.3).
 *
 * Houses with no finding are possible and pass vacuously. The number of houses with a
 * finding is logged for information only and never asserted (Requirement 16.7); the
 * fixed examples below cover a house that does have findings.
 *
 * Hauntproof output, not an HA result.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { explore } from "../../src/explore/explore";
import { identityOfFinding } from "../../src/fix/identity";
import { runReplayCheck } from "../../src/fix/replayCheck";
import type { FixInput } from "../../src/fix/types";
import type { Finding, InvestigationResult } from "../../src/types";
import { plantHouse, type PlantedGhost, type PlantedHouse } from "../explore/helpers/houses";
import { fcConfig } from "../helpers/fc";
import { houseArb } from "../sim/helpers/houseGen";
import { logCounts, tally } from "./arbitraries";

const TAG =
  "Feature: fix-and-reverify, Property 14: Replay reproduces the original on the unpatched IR";

const SMALL_BUDGET = { numRuns: 50, maxCommands: 12 } as const;

const distractorArb = houseArb().filter((h) => Object.keys(h.initialStates).length === 0);

const plantedArb: fc.Arbitrary<PlantedHouse> = fc
  .tuple(distractorArb, fc.constantFrom<PlantedGhost>("lux_loop", "premature_off"))
  .map(([house, planted]) => plantHouse(house, planted));

function exploreHouse(h: PlantedHouse, seed: number): InvestigationResult {
  const out = explore({
    ir: h.ir,
    monitors: h.monitors,
    layout: h.layout,
    options: { budget: { ...SMALL_BUDGET, seed } },
  });
  if (!out.ok) throw new Error(`explore failed: ${JSON.stringify(out.error)}`);
  return out.result;
}

function fixInputFor(h: PlantedHouse, result: InvestigationResult, finding: Finding): FixInput {
  return {
    finding,
    findings: result.findings,
    ir: h.ir,
    // The planted IR is built directly, not parsed from text; the Replay_Check does not read the YAML.
    yaml: "",
    monitors: h.monitors,
    layout: h.layout,
    budget: result.budget,
    assumptions: result.assumptions,
  };
}

/** Asserts Property 14 for one finding. */
function checkFinding(h: PlantedHouse, result: InvestigationResult, finding: Finding): void {
  const out = runReplayCheck(fixInputFor(h, result, finding), h.ir);
  if (!out.ok) throw new Error(`replay_failed for ${finding.id}: ${out.error.detail}`);
  const r = out.result;
  const stored = finding.counterexample;

  // 9.1: every stored command, in order; 9.6: no divergence from the stored trace.
  expect(r.commands).toEqual(stored.commands);
  expect(r.replayDivergence).toBeNull();
  expect(r.trace).toEqual(stored.trace);

  // 9.3: the Original_Finding's Ghost_Identity is seen, so replayedOriginal is ghost_persists.
  const identity = identityOfFinding(finding);
  expect(identity).not.toBeNull();
  expect(r.originalIdentity).toEqual(identity);
  expect(r.originalSeen).toBe(true);
  expect(r.original).not.toBeNull();
  expect(r.original!.identity).toEqual(identity);
  expect(r.original!.counterexample.trace).toEqual(stored.trace);
  expect(r.original!.counterexample.seed).toBe(stored.seed);
}

describe(TAG, () => {
  it("replaying every finding's counterexample on Original_IR reproduces it", () => {
    const counts: Record<string, number> = {};
    fc.assert(
      fc.property(plantedArb, fc.integer(), (h, seed) => {
        const result = exploreHouse(h, seed);
        tally(counts, `planted:${h.planted}`);
        tally(counts, result.findings.length > 0 ? "housesWithFinding" : "housesWithoutFinding");
        for (const finding of result.findings) {
          tally(counts, `finding:${finding.ghostClass}`);
          checkFinding(h, result, finding);
        }
      }),
      fcConfig,
    );
    logCounts("Property 14 (information only)", counts);
  });

  it.each<PlantedGhost>(["lux_loop", "premature_off"])(
    "fixed example: every finding of a planted %s house (seed 42) replays without divergence",
    (planted) => {
      const [distractor] = fc.sample(distractorArb, { numRuns: 1, seed: 42 });
      const h = plantHouse(distractor!, planted);
      const out = explore({ ir: h.ir, monitors: h.monitors, layout: h.layout });
      if (!out.ok) throw new Error(`explore failed: ${JSON.stringify(out.error)}`);
      const result = out.result;
      console.info(
        `Property 14 fixed ${planted} (Hauntproof output, not an HA result): findings ` +
          JSON.stringify(result.findings.map((f) => ({ id: f.id, seed: f.counterexample.seed, path: f.counterexample.path }))),
      );
      expect(
        result.findings.some((f) => f.ghostClass === h.expected.ghostClass && f.id.endsWith(`@${h.expected.entity}`)),
      ).toBe(true);
      for (const finding of result.findings) checkFinding(h, result, finding);
    },
  );
});

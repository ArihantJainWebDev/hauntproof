/**
 * Acceptance test (task 12.6): the Hollow House hallway phantom with `motion_clear_off`
 * gives the Verdict `no_violation_in_bound`, and the lux loop, when found during this
 * re-verification, is a Pre_Existing_Ghost and not a New_Ghost.
 * Requirements 18.1, 18.2, 15.4, 15.5, 15.6.
 *
 * Seed 42, the default budget and no clock (15.6), through `hollowHouse.helpers.ts`.
 * Findings are selected by `ghostClass`, `monitorSentence` and `involvedAutomationIds`
 * (15.4). `reverify` logs the seed and counterexample path of the Fix_Report through
 * `logFixReport` (15.5).
 *
 * The lux loop is matched by Ghost_Identity (poltergeist on its entity, F-17), not by
 * finding id, because a slowed loop is keyed `loop@<entity>` instead of `spec:<i>@<entity>`.
 *
 * If this test fails, stop and report the actual verdict, the reverify seeds and any
 * counterexample. Do not change the test, the expected verdict, the budget or the seed.
 *
 * Hauntproof output, not an HA result.
 */
import { describe, expect, it } from "vitest";
import { identityOfFinding, sameIdentity, type GhostIdentity } from "../../src/fix/identity";
import type { Finding } from "../../src";
import {
  HALLWAY_PHANTOM_EXPECTED_ID,
  LUX_LOOP_EXPECTED_ID,
  logFinding,
  requireFindingFor,
  reverify,
} from "./hollowHouse.helpers";

function requireIdentity(finding: Finding): GhostIdentity {
  const identity = identityOfFinding(finding);
  if (identity === null) throw new Error(`no Ghost_Identity for finding ${finding.id}`);
  return identity;
}

function hasIdentity(ghosts: readonly Finding[], identity: GhostIdentity): boolean {
  return ghosts.some((g) => {
    const other = identityOfFinding(g);
    return other !== null && sameIdentity(other, identity);
  });
}

describe("Feature: fix-and-reverify, acceptance: Hollow House hallway phantom + motion_clear_off", () => {
  it("reports no_violation_in_bound and keeps the lux loop a pre-existing ghost (18.1, 18.2)", () => {
    const hallway = requireFindingFor(HALLWAY_PHANTOM_EXPECTED_ID);
    logFinding(HALLWAY_PHANTOM_EXPECTED_ID, hallway);
    const luxLoop = requireFindingFor(LUX_LOOP_EXPECTED_ID);
    logFinding(LUX_LOOP_EXPECTED_ID, luxLoop);
    const luxIdentity = requireIdentity(luxLoop);
    expect(luxIdentity).toEqual({ ghostClass: "poltergeist", entity: "light.living_room" });

    const report = reverify(hallway, "motion_clear_off");
    expect(report.templateName).toBe("motion_clear_off");
    expect(report.fixResult.template).toBe("for_stabilisation");

    // 18.1
    expect(report.fixResult.outcome.kind).toBe("no_violation_in_bound");

    // 18.2: if the lux loop was found during this re-verification, it is pre-existing, not new.
    const reverifyGhosts = [...report.preExistingGhosts, ...report.newGhosts];
    const luxFound = hasIdentity(reverifyGhosts, luxIdentity);
    console.info(
      `lux loop (${luxIdentity.ghostClass}@${luxIdentity.entity}) found during re-verification: ${String(luxFound)} ` +
        "(information only; Hauntproof output, not an HA result)",
    );
    if (luxFound) {
      expect(hasIdentity(report.preExistingGhosts, luxIdentity)).toBe(true);
      expect(hasIdentity(report.newGhosts, luxIdentity)).toBe(false);
    }
    // Unconditional: no New_Ghost has the lux-loop identity.
    expect(hasIdentity(report.newGhosts, luxIdentity)).toBe(false);
  });
});

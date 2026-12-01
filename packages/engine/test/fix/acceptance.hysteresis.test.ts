/**
 * Acceptance test (task 9.3): Hollow House lux loop + `hysteresis` gives `no_violation_in_bound`.
 * Requirements 15.2, 15.4, 15.5, 15.6, 15.7.
 *
 * Seed 42, the default budget and no clock (15.6). The Original_Finding is selected from
 * `fixtures/samples/expected.json` by ghost class, sentence and involved automation ids
 * (15.4). The helper's `reverify` logs the seed and counterexample path of the Fix_Report (15.5).
 *
 * If this test fails, report the actual result; do not change the test, the expected
 * verdict, the budget or the seed.
 *
 * Hauntproof output, not an HA result.
 */
import { describe, expect, it } from "vitest";
import { HYSTERESIS_MARGIN_LUX } from "../../src/fix/constants";
import type { NumericStateTrigger, Trigger } from "../../src";
import {
  HALLWAY_PHANTOM_EXPECTED_ID,
  LUX_LOOP_EXPECTED_ID,
  exploreHollowHouse,
  proposalFor,
  requireFindingFor,
  reverify,
} from "./hollowHouse.helpers";

const LUX_SENSOR = "sensor.living_room_lux";
const TARGET_AUTOMATION = "bright-light-off";

function isLuxAboveTrigger(t: Trigger): t is NumericStateTrigger {
  return t.kind === "numeric_state" && t.entityIds.includes(LUX_SENSOR) && t.above !== undefined;
}

describe("Hollow House lux loop + hysteresis (seed 42, default budget, no clock)", () => {
  exploreHollowHouse();
  const luxLoop = requireFindingFor(LUX_LOOP_EXPECTED_ID);
  const hallwayPhantom = requireFindingFor(HALLWAY_PHANTOM_EXPECTED_ID);

  it("raises above on sensor.living_room_lux to 600 + 350 + HYSTERESIS_MARGIN_LUX (15.7)", () => {
    const expectedAbove = 600 + 350 + HYSTERESIS_MARGIN_LUX;
    expect(expectedAbove).toBe(1000);

    const proposal = proposalFor(luxLoop, "hysteresis");
    const automation = proposal.patchedIr.automations.find((a) => a.id === TARGET_AUTOMATION);
    expect(automation).toBeDefined();
    const trigger = automation!.triggers[0]!;
    expect(isLuxAboveTrigger(trigger)).toBe(true);
    if (isLuxAboveTrigger(trigger)) expect(trigger.above).toBe(expectedAbove);
  });

  it("re-verifies as no_violation_in_bound, with the hallway phantom pre-existing (15.2)", () => {
    const report = reverify(luxLoop, "hysteresis");
    expect(report.fixResult.outcome.kind).toBe("no_violation_in_bound");
    expect(report.preExistingGhosts.map((f) => f.id)).toContain(hallwayPhantom.id);
    expect(report.newGhosts).toEqual([]);
  });
});

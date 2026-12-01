/**
 * Deterministic Hollow House fix report (task 10). Requirements 7.1, 8.1, 8.2, 12.1, 12.2,
 * 12.4, 13.3, 14.1, 14.4, 15.5.
 *
 * View the report:
 *   pnpm -F @hauntproof/engine exec vitest --run test/fix/hollowHouse.report.test.ts
 *
 * The report is built twice from real runs: once on the memoised exploration of the 9.1
 * helper, once on a fresh exploration, each rerunning `proposeFixes` and `reverifyFix`.
 * The test asserts only that both builds are equal; the verdicts themselves are asserted
 * by the acceptance tests of tasks 9.2 to 9.4 and 12.6 (the motion_clear_off block was
 * added by task 12.7).
 *
 * Hauntproof output, not an HA result.
 */
import { describe, expect, it } from "vitest";
import { exploreHollowHouse } from "./hollowHouse.helpers";
import { buildFixReport, exploreHollowHouseFresh } from "./report";

describe("Hollow House fix report (seed 42, default budget, no clock)", () => {
  it("builds the same report twice from real runs and prints it (14.1, 15.5)", () => {
    const first = buildFixReport(exploreHollowHouse());
    const second = buildFixReport(exploreHollowHouseFresh());
    console.log(first.text);
    expect(second.blocks).toEqual(first.blocks);
    expect(second.text).toBe(first.text);
  }, 600_000);
});

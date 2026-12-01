/**
 * Acceptance test (task 9.2): Hollow House lux loop + `for_stabilisation` gives `ghost_persists`.
 * Requirements 15.1, 15.4, 15.5, 15.6. Covers MWP-10c and release blocker 4: the
 * `for:`-only lux fix must never be reported as fixed.
 *
 * Seed 42, the default budget and no clock (set by the helper, 15.6). The lux-loop finding
 * is selected from `fixtures/samples/expected.json` by ghost class, monitor sentence and
 * involved automation ids (15.4). The helper logs the counterexample seed and path, the
 * reverify seeds and the verdict of the report (15.5).
 *
 * If this test fails, do not change the test, the expected verdict, the budget or the seed.
 * Report the actual result to the user.
 *
 * Hauntproof output, not an HA result.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { Finding, FixReport } from "../../src";
import { LUX_LOOP_EXPECTED_ID, logFinding, requireFindingFor, reverify } from "./hollowHouse.helpers";

describe("Hollow House lux loop + for_stabilisation (seed 42, default budget, no clock)", () => {
  let finding: Finding;
  let report: FixReport;

  beforeAll(() => {
    finding = requireFindingFor(LUX_LOOP_EXPECTED_ID);
    logFinding(LUX_LOOP_EXPECTED_ID, finding);
    report = reverify(finding, "for_stabilisation");
  }, 300_000);

  it("reports the verdict ghost_persists (15.1, MWP-10c, release blocker 4)", () => {
    expect(report.fixResult.outcome.kind).toBe("ghost_persists");
  });

  it("is the for_stabilisation template (5.6)", () => {
    expect(report.templateName).toBe("for_stabilisation");
    expect(report.fixResult.template).toBe("for_stabilisation");
  });

  it("ran every fresh exploration to its full budget without a clock (12.6, 15.6)", () => {
    expect(report.fixResult.bound.timedOut).toBe(false);
  });

  it("phrases the verdict as a persisting ghost (13.2)", () => {
    expect(report.verdictText.startsWith("Ghost persists.")).toBe(true);
  });

  it("records the original counterexample seed and path for replay (14.4, 15.5)", () => {
    expect(report.originalSeed).toBe(finding.counterexample.seed);
    expect(report.originalPath).toBe(finding.counterexample.path);
  });
});

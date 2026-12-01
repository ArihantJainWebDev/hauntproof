/**
 * Acceptance test (task 9.4): the Hollow House hallway phantom with `restart_mode`
 * gives the Verdict `ghost_persists`, matching `expectedFixOutcomes` in
 * `fixtures/samples/expected.json`. Requirements 15.3, 15.4, 15.5, 15.6.
 *
 * Seed 42, the default budget and no clock (15.6), through `hollowHouse.helpers.ts`.
 * The finding is selected by `ghostClass`, `monitorSentence` and `involvedAutomationIds`
 * (15.4). `reverify` logs the seed and counterexample path of the Fix_Report through
 * `logFixReport` (15.5).
 *
 * If this test fails, stop and report the actual verdict, the reverify seeds and any
 * counterexample. Do not change the test, the expected verdict, the budget or the seed.
 *
 * Hauntproof output, not an HA result.
 */
import { describe, expect, it } from "vitest";
import type { ReverifyOutcome } from "../../src";
import {
  HALLWAY_PHANTOM_EXPECTED_ID,
  expectedGhost,
  logFinding,
  requireFindingFor,
  reverify,
} from "./hollowHouse.helpers";

/**
 * The human-readable `expectedReverification` strings of `expected.json` mapped to the
 * frozen `ReverifyOutcome` kinds. Exhaustive over the three kinds; any other string
 * fails the test.
 */
const EXPECTED_REVERIFICATION_KIND: Readonly<Record<string, ReverifyOutcome["kind"]>> = Object.freeze({
  "ghost persists": "ghost_persists",
  "no violation in bound": "no_violation_in_bound",
  "new ghost introduced": "new_ghost_introduced",
});

function expectedKind(text: string): ReverifyOutcome["kind"] {
  const kind = Object.hasOwn(EXPECTED_REVERIFICATION_KIND, text) ? EXPECTED_REVERIFICATION_KIND[text] : undefined;
  if (kind === undefined) {
    throw new Error(
      `unknown expectedReverification "${text}" in expected.json; known: ${Object.keys(EXPECTED_REVERIFICATION_KIND).join(", ")}`,
    );
  }
  return kind;
}

describe("Feature: fix-and-reverify, acceptance: Hollow House hallway phantom + restart_mode", () => {
  it("reports ghost_persists, matching expectedFixOutcomes in expected.json (15.3)", () => {
    const entry = expectedGhost(HALLWAY_PHANTOM_EXPECTED_ID);
    const outcomes = (entry.expectedFixOutcomes ?? []).filter((o) => o.template === "restart_mode");
    expect(outcomes).toHaveLength(1);
    const expected = expectedKind(outcomes[0]!.expectedReverification);
    expect(expected).toBe("ghost_persists");

    const finding = requireFindingFor(entry);
    logFinding(HALLWAY_PHANTOM_EXPECTED_ID, finding);

    const report = reverify(finding, "restart_mode");
    expect(report.templateName).toBe("restart_mode");
    expect(report.fixResult.template).toBe("restart_mode");
    expect(report.fixResult.outcome.kind).toBe(expected);
  });
});

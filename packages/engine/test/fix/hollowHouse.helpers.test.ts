/**
 * Sanity checks for the Hollow House acceptance helper (task 9.1). Requirements 15.4, 15.5, 15.6.
 *
 * Each P0 `expected.json` entry (lux loop, hallway phantom) matches exactly one finding of
 * the seed-42, default-budget, no-clock exploration. The helper's error values for no
 * match and several matches are checked with fixed examples. Verdicts are asserted by the
 * acceptance tests (tasks 9.2 to 9.4), not here.
 *
 * Hauntproof output, not an HA result.
 */
import { describe, expect, it } from "vitest";
import {
  HALLWAY_PHANTOM_EXPECTED_ID,
  HOLLOW_BUDGET,
  LUX_LOOP_EXPECTED_ID,
  expectedGhost,
  exploreHollowHouse,
  findingFor,
  fixInputFor,
  logFinding,
} from "./hollowHouse.helpers";

describe("Hollow House acceptance helper (seed 42, default budget, no clock)", () => {
  const { findings, budget } = exploreHollowHouse();

  it("explores with seed 42 and the default budget", () => {
    expect(budget).toEqual({ numRuns: 300, maxCommands: 20, timeoutMs: 8000, seed: 42 });
    expect(HOLLOW_BUDGET.seed).toBe(42);
  });

  it.each([LUX_LOOP_EXPECTED_ID, HALLWAY_PHANTOM_EXPECTED_ID])(
    "expected.json entry %s matches exactly one finding",
    (id) => {
      const entry = expectedGhost(id);
      const m = findingFor(entry);
      if (!m.ok) throw new Error(m.message);
      logFinding(`${id} (involvedAutomationIds order matches expected.json: ${String(m.orderMatches)})`, m.finding);
      expect(m.finding.ghostClass).toBe(entry.ghostClass);
      expect(m.finding.violation.sentence).toBe(entry.monitorSentence);
      expect([...m.finding.involvedAutomationIds].sort()).toEqual([...entry.involvedAutomationIds].sort());
    },
  );

  it("the two entries select different findings", () => {
    const a = findingFor(LUX_LOOP_EXPECTED_ID);
    const b = findingFor(HALLWAY_PHANTOM_EXPECTED_ID);
    expect(a.ok && b.ok && a.finding.id !== b.finding.id).toBe(true);
  });

  it("fixInputFor builds the input from the exploration, with no clock", () => {
    const m = findingFor(LUX_LOOP_EXPECTED_ID);
    if (!m.ok) throw new Error(m.message);
    const input = fixInputFor(m.finding);
    expect(input.finding).toBe(m.finding);
    expect(input.findings).toBe(findings);
    expect(input.budget).toEqual(budget);
    expect(input.clock).toBeUndefined();
  });

  it("returns no_match with every finding as a candidate when nothing matches", () => {
    const entry = { ...expectedGhost(LUX_LOOP_EXPECTED_ID), monitorSentence: "no such sentence" };
    const m = findingFor(entry);
    expect(m.ok).toBe(false);
    if (!m.ok) {
      expect(m.reason).toBe("no_match");
      expect(m.candidates).toEqual(findings);
      expect(m.message).toContain("candidates:");
    }
  });

  it("returns several_matches listing the matches when more than one finding matches", () => {
    const one = findingFor(HALLWAY_PHANTOM_EXPECTED_ID);
    if (!one.ok) throw new Error(one.message);
    const m = findingFor(HALLWAY_PHANTOM_EXPECTED_ID, [one.finding, one.finding]);
    expect(m.ok).toBe(false);
    if (!m.ok) {
      expect(m.reason).toBe("several_matches");
      expect(m.candidates).toEqual([one.finding, one.finding]);
    }
  });
});

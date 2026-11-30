/**
 * Checks of the pre-registered expected ghosts file `fixtures/samples/expected.json` (task 7.2).
 * Requirements 11.4, 12.1, 12.2, 12.3, 12.4, 12.6, 12.7, 12.8, 13.6, 13.9, 13.13.
 *
 * This test reads fixtures only. It runs neither the explorer nor the simulator and makes no
 * claim about what the explorer finds.
 */
import { describe, expect, it } from "vitest";
import { HOUSES, loadHouse, nonBlankLines, readSamplesFile } from "./helpers/samples";

const EXPECTED_STATUS = "expected, not yet verified";
const GHOST_CLASSES = ["poltergeist", "phantom", "runaway", "unmet_response"] as const;
const HOUSE_KEYS = ["hollow-house", "quiet-house"] as const;
// Whole word, case-insensitive. Built from parts so this file itself does not contain the word.
const BANNED_WORD = new RegExp(`\\b${"sa"}${"fe"}\\b`, "i");

interface FixOutcome {
  template: string;
  expectedReverification: string;
  status: string;
}

interface Ghost {
  id: string;
  ghostClass: string;
  monitorSentence: string;
  involvedAutomationIds: string[];
  mechanism: string;
  sources: string[];
  status: string;
  expectedFixOutcomes?: FixOutcome[];
  notes?: string;
}

interface HouseEntry {
  expectedGhosts: Ghost[];
  assumptions?: string[];
}

interface ExpectedFile {
  schemaVersion: number;
  status: string;
  houses: Record<string, HouseEntry>;
}

const expectedText = readSamplesFile("expected.json");
const sourcesText = readSamplesFile("SOURCES.md");
const expected = JSON.parse(expectedText) as ExpectedFile;

function ghostsOf(house: string): Ghost[] {
  return expected.houses[house].expectedGhosts;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === "string");
}

describe("expected.json schema (Req 12.1, 12.2)", () => {
  it("has schemaVersion 1, the Expected_Status and both house keys", () => {
    expect(expected.schemaVersion).toBe(1);
    expect(expected.status).toBe(EXPECTED_STATUS);
    expect(Object.keys(expected.houses).sort()).toEqual([...HOUSE_KEYS].sort());
  });

  it.each(HOUSE_KEYS)("%s ghosts have every required field with the right type", (house) => {
    const ghosts = ghostsOf(house);
    expect(Array.isArray(ghosts)).toBe(true);
    for (const ghost of ghosts) {
      expect(typeof ghost.id, `id of ${ghost.id}`).toBe("string");
      expect(GHOST_CLASSES as readonly string[]).toContain(ghost.ghostClass);
      expect(typeof ghost.monitorSentence).toBe("string");
      expect(isStringArray(ghost.involvedAutomationIds)).toBe(true);
      expect(typeof ghost.mechanism).toBe("string");
      expect(ghost.mechanism.trim()).not.toBe("");
      expect(isStringArray(ghost.sources)).toBe(true);
      expect(typeof ghost.status).toBe("string");
    }
  });
});

describe("expected.json consistency with the fixtures (Req 12.2, 13.6)", () => {
  it("every status (top level, ghosts, fix outcomes) is the Expected_Status", () => {
    const statuses: string[] = [expected.status];
    for (const house of HOUSE_KEYS) {
      for (const ghost of ghostsOf(house)) {
        statuses.push(ghost.status);
        for (const outcome of ghost.expectedFixOutcomes ?? []) statuses.push(outcome.status);
      }
    }
    for (const status of statuses) expect(status).toBe(EXPECTED_STATUS);
  });

  describe.each(HOUSES)("%s", (house) => {
    const { ir, houseEars } = loadHouse(house);
    const sentences = nonBlankLines(houseEars);
    const automationIds = new Set(ir.automations.map((a) => a.id));

    it("every monitorSentence is a non-blank line of house.ears, character for character", () => {
      for (const ghost of ghostsOf(house)) {
        expect(sentences, `monitorSentence of ${ghost.id}`).toContain(ghost.monitorSentence);
      }
    });

    it("every involvedAutomationIds entry is an automation id of automations.yaml", () => {
      for (const ghost of ghostsOf(house)) {
        for (const id of ghost.involvedAutomationIds) {
          expect(automationIds.has(id), `${ghost.id} names unknown automation ${id}`).toBe(true);
        }
      }
    });

    it("every sources URL appears in SOURCES.md", () => {
      for (const ghost of ghostsOf(house)) {
        expect(ghost.sources.length, `${ghost.id} has no sources`).toBeGreaterThan(0);
        for (const url of ghost.sources) {
          expect(sourcesText.includes(url), `${url} missing from SOURCES.md`).toBe(true);
        }
      }
    });
  });
});

describe("expected ghosts per house (Req 12.3, 12.4, 12.7, 12.8, 13.13)", () => {
  const hollowSentences = nonBlankLines(loadHouse("hollow-house").houseEars);

  it("hollow-house lists exactly the Lux_Loop_Ghost and the Premature_Off_Ghost", () => {
    const ghosts = ghostsOf("hollow-house");
    expect(ghosts).toHaveLength(2);
    const summary = ghosts.map((g) => ({
      ghostClass: g.ghostClass,
      monitorSentence: g.monitorSentence,
      involvedAutomationIds: g.involvedAutomationIds,
    }));
    // house.ears lines are Stability, Invariant, Response in that order (task 2.4).
    expect(summary).toEqual([
      {
        ghostClass: "poltergeist",
        monitorSentence: hollowSentences[0],
        involvedAutomationIds: ["dark-motion-light", "bright-light-off"],
      },
      {
        ghostClass: "phantom",
        monitorSentence: hollowSentences[1],
        involvedAutomationIds: ["hallway-motion-light"],
      },
    ]);
    expect(hollowSentences[0]).toMatch(/FLIP MORE THAN/);
    expect(hollowSentences[1]).toMatch(/^WHILE /);
  });

  it("the Premature_Off_Ghost has one restart_mode -> ghost persists fix outcome", () => {
    const phantom = ghostsOf("hollow-house").find((g) => g.ghostClass === "phantom");
    expect(phantom?.expectedFixOutcomes).toEqual([
      {
        template: "restart_mode",
        expectedReverification: "ghost persists",
        status: EXPECTED_STATUS,
      },
    ]);
  });

  it("the Premature_Off_Ghost notes name the planned M7 'turn off when motion clears' template", () => {
    const phantom = ghostsOf("hollow-house").find((g) => g.ghostClass === "phantom");
    expect(typeof phantom?.notes).toBe("string");
    expect(phantom?.notes).toContain("turn off when motion clears");
    expect(phantom?.notes).toContain("M7");
    expect(phantom?.notes).toMatch(/does not exist yet/);
  });

  it("quiet-house has zero expected ghosts and the D-5 assumptions entry", () => {
    const quiet = expected.houses["quiet-house"];
    expect(quiet.expectedGhosts).toEqual([]);
    expect(isStringArray(quiet.assumptions)).toBe(true);
    const d5 = (quiet.assumptions ?? []).filter((a) => a.includes("D-5"));
    expect(d5).toHaveLength(1);
    expect(d5[0]).toMatch(/automation-caused write into the forbidden state/i);
  });
});

describe("wording (Req 11.4, 12.6)", () => {
  it.each([
    ["expected.json", expectedText],
    ["SOURCES.md", sourcesText],
  ])("%s does not contain the banned whole word", (name, text) => {
    const hits = text
      .split("\n")
      .map((line, i) => ({ line: i + 1, text: line }))
      .filter((l) => BANNED_WORD.test(l.text));
    expect(hits, `banned word found in ${name}`).toEqual([]);
  });
});

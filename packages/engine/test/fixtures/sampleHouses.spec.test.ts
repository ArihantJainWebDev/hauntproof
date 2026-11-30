/**
 * Each sample house's `house.ears` parses cleanly against its own IR and layout (task 2.4).
 * Requirements 10.1, 10.6, 10.9, 13.4. Also: both houses share one house.ears (task 5.2).
 */
import { describe, expect, it } from "vitest";
import { collectKnownEntities, parseHouseSpec } from "../../src/index";
import type { Layout } from "../../src/index";
import { HOUSES, loadHouse, nonBlankLines, readHouseFile } from "./helpers/samples";

// Minimal check before the cast: the full Layout_Shape check lives in sampleHouses.layout.test.ts.
function asLayout(value: unknown): Layout {
  if (
    typeof value !== "object" ||
    value === null ||
    !Array.isArray((value as { areas?: unknown }).areas)
  ) {
    throw new Error("layout.json must be an object with an `areas` array");
  }
  return value as Layout;
}

describe.each(HOUSES)("%s house.ears", (house) => {
  const { ir, houseEars, layout } = loadHouse(house);
  const spec = parseHouseSpec(houseEars, collectKnownEntities(ir, asLayout(layout)));

  it("parses with zero error diagnostics", () => {
    const errors = spec.diagnostics.filter((d) => d.severity === "error");
    expect(errors).toEqual([]);
  });

  it("yields one Stability, Invariant, Response monitor per non-blank line, in order", () => {
    const lines = nonBlankLines(houseEars);
    expect(lines).toHaveLength(3);
    expect(spec.monitors.map((m) => m.kind)).toEqual(["Stability", "Invariant", "Response"]);
    expect(spec.monitors.map((m) => m.sentence.trim())).toEqual(lines.map((l) => l.trim()));
  });
});

// Both houses are held to the same house spec (task 5.2). Requirements 10.5, 13.7.
describe("house.ears across houses", () => {
  it("Hollow House and Quiet House house.ears are identical (CRLF normalised to LF)", () => {
    // readHouseFile normalises CRLF to LF before comparison.
    const hollow = readHouseFile("hollow-house", "house.ears");
    const quiet = readHouseFile("quiet-house", "house.ears");
    expect(quiet).toBe(hollow);
  });
});

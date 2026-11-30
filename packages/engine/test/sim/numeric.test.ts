import { describe, expect, it } from "vitest";
import { classifyNumeric, inRange, parseHaFloat } from "../../src/sim/numeric";

// R-40: that parseHaFloat reproduces CPython float() is an assumption, not a checked HA fact.
describe("parseHaFloat and classifyNumeric (R-40)", () => {
  const accepted: Array<[string, number]> = [
    [" 42 ", 42],
    ["+1.5", 1.5],
    ["-.5", -0.5],
    ["5.", 5],
    ["1e3", 1000],
    ["1_000", 1000],
    ["nan", NaN],
    ["NaN", NaN],
    ["inf", Infinity],
    ["-Infinity", -Infinity],
  ];

  it.each(accepted)("R-40: assumed float() form %j parses to %d", (input, expected) => {
    expect(parseHaFloat(input)).toBe(expected);
  });

  it.each(accepted)("R-40: assumed float() form %j is not classified as error", (input) => {
    expect(classifyNumeric(input)).not.toBe("error");
  });

  const rejected = ["", "0x10", "1__0", "_1", "1_", "abc"];

  it.each(rejected)("R-40: %j is rejected by parseHaFloat", (input) => {
    expect(parseHaFloat(input)).toBeUndefined();
  });

  it.each(rejected)("R-40: %j classifies as error", (input) => {
    expect(classifyNumeric(input, 10)).toBe("error");
    expect(classifyNumeric(input, undefined, 10)).toBe("error");
    expect(inRange(input, 10)).toBe(false);
  });

  it.each([null, "unknown", "unavailable"])("R-40: %j classifies as no_match", (input) => {
    expect(classifyNumeric(input, 10)).toBe("no_match");
    expect(classifyNumeric(input, undefined, 10)).toBe("no_match");
    expect(classifyNumeric(input, 0, 10)).toBe("no_match");
    expect(inRange(input, 0, 10)).toBe(false);
  });
});

describe("numeric_state thresholds (R-10)", () => {
  it("R-10: a value equal to the threshold does not match (above)", () => {
    expect(classifyNumeric("300", 300)).toBe("no_match");
    expect(inRange("300", 300)).toBe(false);
    expect(classifyNumeric("300.5", 300)).toBe("match");
    expect(classifyNumeric("299", 300)).toBe("no_match");
  });

  it("R-10: a value equal to the threshold does not match (below)", () => {
    expect(classifyNumeric("50", undefined, 50)).toBe("no_match");
    expect(inRange("50", undefined, 50)).toBe(false);
    expect(classifyNumeric("49.9", undefined, 50)).toBe("match");
    expect(classifyNumeric("51", undefined, 50)).toBe("no_match");
  });

  it("R-10: a value equal to either bound of a band does not match", () => {
    expect(classifyNumeric("10", 10, 20)).toBe("no_match");
    expect(classifyNumeric("20", 10, 20)).toBe("no_match");
    expect(classifyNumeric("15", 10, 20)).toBe("match");
    expect(inRange("15", 10, 20)).toBe(true);
  });

  const thresholds: Array<[string, number | undefined, number | undefined]> = [
    ["no threshold", undefined, undefined],
    ["above only", 300, undefined],
    ["below only", undefined, 50],
    ["above and below", 10, 20],
    ["an empty band", 20, 10],
  ];

  it.each(thresholds)("R-40: nan matches with %s", (_label, above, below) => {
    expect(classifyNumeric("nan", above, below)).toBe("match");
    expect(classifyNumeric("NaN", above, below)).toBe("match");
    expect(inRange("nan", above, below)).toBe(true);
  });
});

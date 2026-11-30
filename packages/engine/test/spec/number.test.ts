import { describe, expect, it } from "vitest";
import { parseFiniteNumberState } from "../../src/spec/number";

// Finite_Number_State (Req 12.10).
describe("parseFiniteNumberState", () => {
  it.each([
    ["5", 5],
    ["-2.5", -2.5],
    [".5", 0.5],
    ["1e3", 1000],
    ["+7", 7],
    ["5.", 5],
  ])("accepts %j as %d", (state, value) => {
    expect(parseFiniteNumberState(state)).toBe(value);
  });

  it.each([" 5 ", "1_000", "0x10", "nan", "inf", "Infinity", "1e999", ""])(
    "rejects %j",
    (state) => {
      expect(parseFiniteNumberState(state)).toBeUndefined();
    },
  );

  it("treats an absent entity (undefined) as not a number", () => {
    expect(parseFiniteNumberState(undefined)).toBeUndefined();
  });
});

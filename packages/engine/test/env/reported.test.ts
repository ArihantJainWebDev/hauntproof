/**
 * Unit tests for the Reported_Value parser (task 1.8).
 * Requirements 4.3, 4.4 (E-02, D-5).
 */
import { describe, expect, it } from "vitest";
import { reportedValue } from "../../src/env/reported";

describe("reportedValue (Req 4.3, 4.4)", () => {
  it.each<[string, number]>([
    ["5", 5],
    ["355", 355],
    ["0", 0],
    ["351.5", 351.5],
    ["-2", -2],
    ["1e-7", 1e-7],
    ["1e+21", 1e21],
  ])("reads %j as %d", (state, value) => {
    expect(reportedValue(state)).toBe(value);
  });

  it.each([0.1 + 0.2, 5 + 350, 600 + 351.5 + 3, 1e-7, 1e21, 123456789.125])(
    "round-trips String(%d), the form the simulator writes",
    (value) => {
      expect(reportedValue(String(value))).toBe(value);
    },
  );

  it("is undefined for an absent state", () => {
    expect(reportedValue(undefined)).toBeUndefined();
  });

  it.each(["", " ", "unknown", "unavailable", "0x10", "5 ", " 5", "NaN", "Infinity", "-Infinity", "1e999", "abc", "5lx"])(
    "is undefined for %j",
    (state) => {
      expect(reportedValue(state)).toBeUndefined();
    },
  );
});

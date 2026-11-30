/**
 * Segment seeds (task 1.8). Requirement 12.3 (D-8).
 */
import { describe, expect, it } from "vitest";
import { segmentSeed } from "../../src/explore/seeds";

const INT32_MIN = -(2 ** 31);
const INT32_MAX = 2 ** 31 - 1;

describe("segmentSeed (Req 12.3, D-8)", () => {
  it.each([42, 0, -1, INT32_MIN, INT32_MAX])("returns the base itself for segment 0 (base %d)", (base) => {
    expect(segmentSeed(base, 0)).toBe(base);
  });

  it("gives signed 32-bit integers for segments 1 to 1000", () => {
    for (const base of [42, INT32_MIN, INT32_MAX, 0]) {
      for (let k = 1; k <= 1000; k += 1) {
        const s = segmentSeed(base, k);
        expect(Number.isInteger(s)).toBe(true);
        expect(s).toBeGreaterThanOrEqual(INT32_MIN);
        expect(s).toBeLessThanOrEqual(INT32_MAX);
      }
    }
  });

  it("gives distinct seeds for segments 0 to 1000 with base 42", () => {
    const seeds = new Set<number>();
    for (let k = 0; k <= 1000; k += 1) seeds.add(segmentSeed(42, k));
    expect(seeds.size).toBe(1001);
  });

  it("is pure: the same inputs give the same output", () => {
    for (let k = 0; k < 50; k += 1) expect(segmentSeed(42, k)).toBe(segmentSeed(42, k));
    expect(segmentSeed(42, 1)).not.toBe(segmentSeed(43, 1));
  });
});

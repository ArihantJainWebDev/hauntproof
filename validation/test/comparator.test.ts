// Unit tests for the Comparator (task 4.4).
// Requirements: 11.3, 11.6, 11.7, 11.8, 11.9, 11.10.
import { describe, expect, it } from "vitest";
import { compare, TOLERANCE_MS } from "../src/comparator";
import type { CompareOptions, EntitySequences, FlipInput } from "../src/comparator";

const LIGHT = "input_boolean.living_light";
const MOTION = "input_boolean.living_motion";
const LUX = "input_number.living_lux";
const WINDOW_MS = 29000;

function opts(entities: string[], extra: Partial<CompareOptions> = {}): CompareOptions {
  return { toleranceMs: TOLERANCE_MS, comparedWindowMs: WINDOW_MS, entities, isS1: false, ...extra };
}

describe("compare: Diff kinds (Requirements 11.6, 11.7)", () => {
  it("agrees with an empty Diff when sequences are identical", () => {
    const seqs: EntitySequences = {
      [LIGHT]: [{ offsetMs: 100, value: "on" }],
      [LUX]: [{ offsetMs: 2000, value: 360 }],
    };
    const result = compare(seqs, seqs, opts([LIGHT, LUX]));
    expect(result).toEqual({ agree: true, diff: [] });
  });

  it("reports `missing` when HA has an entry and Hauntproof has none", () => {
    const ha: EntitySequences = { [LIGHT]: [{ offsetMs: 100, value: "on" }, { offsetMs: 5000, value: "off" }] };
    const hp: EntitySequences = { [LIGHT]: [{ offsetMs: 120, value: "on" }] };
    const result = compare(ha, hp, opts([LIGHT]));
    expect(result.agree).toBe(false);
    expect(result.diff).toEqual([
      { entityId: LIGHT, position: 1, ha: { offsetMs: 5000, value: "off" }, kind: "missing" },
    ]);
  });

  it("reports `extra` when Hauntproof has an entry and HA has none", () => {
    const ha: EntitySequences = { [LIGHT]: [] };
    const hp: EntitySequences = { [LIGHT]: [{ offsetMs: 300, value: "on" }] };
    const result = compare(ha, hp, opts([LIGHT]));
    expect(result.agree).toBe(false);
    expect(result.diff).toEqual([
      { entityId: LIGHT, position: 0, hp: { offsetMs: 300, value: "on" }, kind: "extra" },
    ]);
  });

  it("treats an entity absent from one side as an empty sequence", () => {
    const ha: EntitySequences = { [MOTION]: [{ offsetMs: 0, value: "on" }] };
    const result = compare(ha, {}, opts([MOTION]));
    expect(result.agree).toBe(false);
    expect(result.diff).toEqual([
      { entityId: MOTION, position: 0, ha: { offsetMs: 0, value: "on" }, kind: "missing" },
    ]);
  });

  it("reports `value_mismatch` with both entries when values differ", () => {
    const ha: EntitySequences = { [LUX]: [{ offsetMs: 2000, value: 360 }] };
    const hp: EntitySequences = { [LUX]: [{ offsetMs: 2000, value: 10 }] };
    const result = compare(ha, hp, opts([LUX]));
    expect(result.agree).toBe(false);
    expect(result.diff).toEqual([
      {
        entityId: LUX,
        position: 0,
        ha: { offsetMs: 2000, value: 360 },
        hp: { offsetMs: 2000, value: 10 },
        kind: "value_mismatch",
      },
    ]);
  });

  it("does not treat a number and its string form as equal", () => {
    const ha: EntitySequences = { [LUX]: [{ offsetMs: 2000, value: "360" }] };
    const hp: EntitySequences = { [LUX]: [{ offsetMs: 2000, value: 360 }] };
    const result = compare(ha, hp, opts([LUX]));
    expect(result.diff.map((d) => d.kind)).toEqual(["value_mismatch"]);
  });

  it("reports `timing` with both entries when equal values are more than the Tolerance apart", () => {
    const ha: EntitySequences = { [LIGHT]: [{ offsetMs: 100, value: "on" }] };
    const hp: EntitySequences = { [LIGHT]: [{ offsetMs: 3100, value: "on" }] };
    const result = compare(ha, hp, opts([LIGHT]));
    expect(result.agree).toBe(false);
    expect(result.diff).toEqual([
      {
        entityId: LIGHT,
        position: 0,
        ha: { offsetMs: 100, value: "on" },
        hp: { offsetMs: 3100, value: "on" },
        kind: "timing",
      },
    ]);
  });

  it("sorts the Diff by entity ID, then position", () => {
    const ha: EntitySequences = {
      [MOTION]: [{ offsetMs: 0, value: "on" }, { offsetMs: 3000, value: "off" }],
      [LIGHT]: [{ offsetMs: 100, value: "on" }],
    };
    const hp: EntitySequences = { [MOTION]: [], [LIGHT]: [] };
    const result = compare(ha, hp, opts([MOTION, LIGHT]));
    expect(result.diff.map((d) => [d.entityId, d.position])).toEqual([
      [LIGHT, 0],
      [MOTION, 0],
      [MOTION, 1],
    ]);
  });
});

describe("compare: Tolerance on each offset from T0 (Requirements 11.3, 11.6)", () => {
  it("matches offsets exactly 1000 ms apart", () => {
    const ha: EntitySequences = { [LIGHT]: [{ offsetMs: 1000, value: "on" }] };
    const hp: EntitySequences = { [LIGHT]: [{ offsetMs: 2000, value: "on" }] };
    expect(compare(ha, hp, opts([LIGHT]))).toEqual({ agree: true, diff: [] });
    expect(compare(hp, ha, opts([LIGHT]))).toEqual({ agree: true, diff: [] });
  });

  it("gives `timing` for offsets 1001 ms apart", () => {
    const ha: EntitySequences = { [LIGHT]: [{ offsetMs: 1000, value: "on" }] };
    const hp: EntitySequences = { [LIGHT]: [{ offsetMs: 2001, value: "on" }] };
    const result = compare(ha, hp, opts([LIGHT]));
    expect(result.agree).toBe(false);
    expect(result.diff.map((d) => d.kind)).toEqual(["timing"]);
  });

  it("matches drift that accumulates across intervals while each offset stays within 1000 ms", () => {
    // HA intervals are all 2000 ms; Hauntproof intervals are 2400, 1800, 2300
    // and 1100 ms. The per-interval differences add up to offset drifts of 400,
    // 800, 600 and 900 ms, so no offset from T0 is more than 1000 ms from its
    // HA partner even though the summed interval error exceeds 1000 ms.
    const haOffsets = [0, 2000, 4000, 6000, 8000];
    const hpOffsets = [400, 2800, 4600, 6900, 8000];
    const toSeq = (offsets: number[]) => offsets.map((offsetMs, i) => ({ offsetMs, value: i % 2 === 0 ? "on" : "off" }));
    const ha: EntitySequences = { [LIGHT]: toSeq(haOffsets) };
    const hp: EntitySequences = { [LIGHT]: toSeq(hpOffsets) };
    for (let i = 0; i < haOffsets.length; i++) {
      expect(Math.abs(haOffsets[i]! - hpOffsets[i]!)).toBeLessThanOrEqual(1000);
    }
    expect(compare(ha, hp, opts([LIGHT]))).toEqual({ agree: true, diff: [] });
  });
});

describe("compare: S1 Flip check (Requirements 11.8, 11.9, 11.10)", () => {
  // Example oscillation: the light turns on, the lux report crosses the
  // threshold and the light turns off, then on again, every report interval.
  const haFlips = [200, 2200, 4200, 6200, 8200, 10200];
  const lightSeq = (offsets: number[]) =>
    offsets.map((offsetMs, i) => ({ offsetMs, value: i % 2 === 0 ? "on" : "off" }));

  function s1(haF: number[], hpF: number[]) {
    const flips: FlipInput = { ha: haF, hp: hpF };
    const ha: EntitySequences = { [LIGHT]: lightSeq(haF), [MOTION]: [{ offsetMs: 0, value: "on" }] };
    const hp: EntitySequences = { [LIGHT]: lightSeq(hpF), [MOTION]: [{ offsetMs: 0, value: "on" }] };
    return compare(ha, hp, opts([LIGHT, MOTION], { isS1: true, flips }));
  }

  it("agrees when Flip counts are equal and each pair is within the Tolerance", () => {
    const hpFlips = haFlips.map((o, i) => o + (i % 2 === 0 ? 1000 : -500));
    const result = s1(haFlips, hpFlips);
    expect(result.agree).toBe(true);
    expect(result.diff).toEqual([]);
    expect(result.flips).toEqual({
      ha: { count: 6, offsets: haFlips },
      hp: { count: 6, offsets: hpFlips },
    });
  });

  it("disagrees when Hauntproof has one extra Flip", () => {
    const hpFlips = [...haFlips, 12200];
    const result = s1(haFlips, hpFlips);
    expect(result.agree).toBe(false);
    expect(result.flips?.ha.count).toBe(6);
    expect(result.flips?.hp.count).toBe(7);
  });

  it("disagrees on the Flip check alone when the counts differ", () => {
    // Entity sequences match; only the Flip lists differ.
    const flips: FlipInput = { ha: haFlips, hp: [...haFlips, 12200] };
    const seqs: EntitySequences = { [LIGHT]: lightSeq(haFlips) };
    const result = compare(seqs, seqs, opts([LIGHT], { isS1: true, flips }));
    expect(result.diff).toEqual([]);
    expect(result.agree).toBe(false);
  });

  it("disagrees when one Flip is 1001 ms late", () => {
    const flips: FlipInput = { ha: haFlips, hp: haFlips.map((o, i) => (i === 3 ? o + 1001 : o)) };
    const seqs: EntitySequences = { [LIGHT]: lightSeq(haFlips) };
    const result = compare(seqs, seqs, opts([LIGHT], { isS1: true, flips }));
    expect(result.diff).toEqual([]);
    expect(result.agree).toBe(false);
    expect(result.flips?.hp.offsets[3]).toBe(6200 + 1001);
  });

  it("reports empty Flip lists when none are given and agrees on matching sequences", () => {
    const seqs: EntitySequences = { [LIGHT]: lightSeq([200]) };
    const result = compare(seqs, seqs, opts([LIGHT], { isS1: true }));
    expect(result).toEqual({
      agree: true,
      diff: [],
      flips: { ha: { count: 0, offsets: [] }, hp: { count: 0, offsets: [] } },
    });
  });

  it("omits the Flip report outside S1", () => {
    const seqs: EntitySequences = { [LIGHT]: lightSeq([200]) };
    const result = compare(seqs, seqs, opts([LIGHT], { flips: { ha: [200], hp: [] } }));
    expect(result.flips).toBeUndefined();
    expect(result.agree).toBe(true);
  });
});

describe("compare: margin rule at the Compared_Window end (Requirement 11.1)", () => {
  // comparedWindowMs 19000: each side keeps entries up to 20000 for matching.
  const CW = 19000;
  const cut = (extra: Partial<CompareOptions> = {}) => opts([LIGHT], { comparedWindowMs: CW, ...extra });

  it("S1: an HA Flip at 18500 ms and a Hauntproof Flip at 19200 ms match", () => {
    const ha: EntitySequences = { [LIGHT]: [{ offsetMs: 18500, value: "on" }] };
    const hp: EntitySequences = { [LIGHT]: [{ offsetMs: 19200, value: "on" }] };
    const result = compare(ha, hp, cut({ isS1: true, flips: { ha: [18500], hp: [19200] } }));
    expect(result).toEqual({
      agree: true,
      diff: [],
      flips: { ha: { count: 1, offsets: [18500] }, hp: { count: 1, offsets: [19200] } },
    });
  });

  it("drops a pair whose entries are both past the window", () => {
    const ha: EntitySequences = { [LIGHT]: [{ offsetMs: 100, value: "on" }, { offsetMs: 19100, value: "off" }] };
    const hp: EntitySequences = { [LIGHT]: [{ offsetMs: 100, value: "on" }, { offsetMs: 19900, value: "on" }] };
    expect(compare(ha, hp, cut())).toEqual({ agree: true, diff: [] });
    const flips = { ha: [19100], hp: [19900] };
    expect(compare(ha, hp, cut({ isS1: true, flips })).flips).toEqual({
      ha: { count: 0, offsets: [] },
      hp: { count: 0, offsets: [] },
    });
  });

  it("drops an unpaired entry that is only in the margin", () => {
    const ha: EntitySequences = { [LIGHT]: [{ offsetMs: 100, value: "on" }] };
    const hp: EntitySequences = { [LIGHT]: [{ offsetMs: 100, value: "on" }, { offsetMs: 19500, value: "off" }] };
    expect(compare(ha, hp, cut())).toEqual({ agree: true, diff: [] });
    expect(compare(hp, ha, cut())).toEqual({ agree: true, diff: [] });
    expect(compare(ha, hp, cut({ isS1: true, flips: { ha: [], hp: [19500] } })).agree).toBe(true);
  });

  it("still reports an unpaired entry inside the window as `missing` or `extra`", () => {
    const ha: EntitySequences = { [LIGHT]: [{ offsetMs: 18900, value: "on" }] };
    const hp: EntitySequences = { [LIGHT]: [] };
    expect(compare(ha, hp, cut()).diff).toEqual([
      { entityId: LIGHT, position: 0, ha: { offsetMs: 18900, value: "on" }, kind: "missing" },
    ]);
    expect(compare(hp, ha, cut()).diff).toEqual([
      { entityId: LIGHT, position: 0, hp: { offsetMs: 18900, value: "on" }, kind: "extra" },
    ]);
    expect(compare(ha, ha, cut({ isS1: true, flips: { ha: [18900], hp: [] } })).agree).toBe(false);
  });

  it("gives `timing` for offsets 1001 ms apart across the cut", () => {
    const ha: EntitySequences = { [LIGHT]: [{ offsetMs: 18500, value: "on" }] };
    const hp: EntitySequences = { [LIGHT]: [{ offsetMs: 19501, value: "on" }] };
    const result = compare(ha, hp, cut());
    expect(result.agree).toBe(false);
    expect(result.diff).toEqual([
      { entityId: LIGHT, position: 0, ha: ha[LIGHT]![0], hp: hp[LIGHT]![0], kind: "timing" },
    ]);
    const s1 = compare(ha, ha, cut({ isS1: true, flips: { ha: [18500], hp: [19501] } }));
    expect(s1.diff).toEqual([]);
    expect(s1.agree).toBe(false);
  });
});

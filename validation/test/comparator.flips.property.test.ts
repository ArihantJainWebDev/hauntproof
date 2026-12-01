// Property 4: S1 exact Flip count (task 4.9). Requirement 11.15.
//
// Matching S1 pairs come from `matchingPairArb({ scenarioId: "s1" })` and
// matching Flip lists from `flipListArb` placed in the same Compared_Window.
// Adding one Flip (at any offset inside [0, comparedWindowMs], so the
// Comparator's window filter keeps it) or removing one Flip on either side
// must make the Run disagree.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { CompareOptions } from "../src/comparator";
import { compare, TOLERANCE_MS } from "../src/comparator";
import type { FlipSample, PairSample } from "./helpers/arbitraries";
import { flipListArb, matchingPairArb } from "./helpers/arbitraries";
import { fcConfig, logSeed } from "./helpers/fc";

logSeed("comparator.flips.property.test");

type Side = "ha" | "hp";

interface S1Sample {
  pair: PairSample;
  flips: FlipSample;
}

const s1SampleArb: fc.Arbitrary<S1Sample> = matchingPairArb({ scenarioId: "s1" }).chain((pair) =>
  flipListArb({ comparedWindowMs: pair.comparedWindowMs }).map((flips) => ({ pair, flips })),
);

function optionsFor(pair: PairSample, flips: { ha: number[]; hp: number[] }): CompareOptions {
  return {
    toleranceMs: TOLERANCE_MS,
    comparedWindowMs: pair.comparedWindowMs,
    entities: pair.entities,
    isS1: true,
    flips,
  };
}

/** Inserts `offset` into an ascending list, keeping it ascending. */
function withAdded(list: number[], offset: number): number[] {
  return [...list, offset].sort((a, b) => a - b);
}

function withRemoved(list: number[], index: number): number[] {
  return list.filter((_, i) => i !== index);
}

function onSide(s: S1Sample, side: Side, change: (list: number[]) => number[]): { ha: number[]; hp: number[] } {
  return {
    ha: side === "ha" ? change(s.flips.ha) : [...s.flips.ha],
    hp: side === "hp" ? change(s.flips.hp) : [...s.flips.hp],
  };
}

describe("Comparator S1 Flip count", () => {
  it("Feature: ha-agreement, Property 4: S1 exact Flip count", () => {
    // Adding one Flip inside the Compared_Window on either side breaks agreement.
    const addArb = s1SampleArb.chain((s) =>
      fc.record({
        s: fc.constant(s),
        offset: fc.integer({ min: 0, max: s.pair.comparedWindowMs }),
        side: fc.constantFrom<Side>("ha", "hp"),
      }),
    );
    fc.assert(
      fc.property(addArb, ({ s, offset, side }) => {
        expect(compare(s.pair.ha, s.pair.hp, optionsFor(s.pair, s.flips)).agree).toBe(true);
        const flips = onSide(s, side, (l) => withAdded(l, offset));
        const r = compare(s.pair.ha, s.pair.hp, optionsFor(s.pair, flips));
        expect(r.agree).toBe(false);
        expect(r.diff).toEqual([]);
        expect(r.flips?.[side].count).toBe(s.flips[side].length + 1);
      }),
      fcConfig,
    );

    // Removing one Flip on either side breaks agreement.
    const removeArb = s1SampleArb
      .filter((s) => s.flips.ha.length > 0)
      .chain((s) =>
        fc.record({
          s: fc.constant(s),
          index: fc.integer({ min: 0, max: s.flips.ha.length - 1 }),
          side: fc.constantFrom<Side>("ha", "hp"),
        }),
      );
    fc.assert(
      fc.property(removeArb, ({ s, index, side }) => {
        expect(compare(s.pair.ha, s.pair.hp, optionsFor(s.pair, s.flips)).agree).toBe(true);
        const flips = onSide(s, side, (l) => withRemoved(l, index));
        const r = compare(s.pair.ha, s.pair.hp, optionsFor(s.pair, flips));
        expect(r.agree).toBe(false);
        expect(r.diff).toEqual([]);
        expect(r.flips?.[side].count).toBe(s.flips[side].length - 1);
      }),
      fcConfig,
    );
  });
});

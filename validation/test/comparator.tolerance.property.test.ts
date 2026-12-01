// Property 3: Tolerance metamorphic (task 4.8). Requirement 11.14.
//
// Matching pairs come from `matchingPairArb` (exact copies, offsets inside
// [1500, window − 1500], gaps ≥ 2500 ms), so a whole-side shift by |d| ≤ 1000
// or a single-entry shift by up to MAX_SINGLE_SHIFT_MS keeps every entry in
// the Compared_Window and each sequence in order.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { CompareOptions, EntitySequences } from "../src/comparator";
import { compare, TOLERANCE_MS } from "../src/comparator";
import type { FlipSample, PairSample } from "./helpers/arbitraries";
import { flipListArb, matchingPairArb, MAX_SINGLE_SHIFT_MS } from "./helpers/arbitraries";
import { fcConfig, logSeed } from "./helpers/fc";

logSeed("comparator.tolerance.property.test");

type Side = "ha" | "hp";

/** A matching pair plus, for S1, matching Flip lists placed in the same window. */
interface MatchingSample {
  pair: PairSample;
  flips?: FlipSample;
}

const matchingSampleArb: fc.Arbitrary<MatchingSample> = matchingPairArb().chain((pair) =>
  pair.isS1
    ? flipListArb({ comparedWindowMs: pair.comparedWindowMs }).map((flips) => ({ pair, flips }))
    : fc.constant({ pair }),
);

function optionsFor(s: MatchingSample, flips?: { ha: number[]; hp: number[] }): CompareOptions {
  return {
    toleranceMs: TOLERANCE_MS,
    comparedWindowMs: s.pair.comparedWindowMs,
    entities: s.pair.entities,
    isS1: s.pair.isS1,
    ...(s.pair.isS1 ? { flips: flips ?? { ha: s.flips!.ha, hp: s.flips!.hp } } : {}),
  };
}

function shiftAll(seqs: EntitySequences, d: number): EntitySequences {
  const out: EntitySequences = {};
  for (const [id, seq] of Object.entries(seqs)) out[id] = seq.map((e) => ({ offsetMs: e.offsetMs + d, value: e.value }));
  return out;
}

function shiftOne(seqs: EntitySequences, entityId: string, position: number, d: number): EntitySequences {
  const out: EntitySequences = {};
  for (const [id, seq] of Object.entries(seqs)) {
    out[id] = seq.map((e, i) => ({
      offsetMs: id === entityId && i === position ? e.offsetMs + d : e.offsetMs,
      value: e.value,
    }));
  }
  return out;
}

/** Positions (entity, index) that exist in the pair's HA side. */
function positionsOf(pair: PairSample): Array<{ entityId: string; position: number }> {
  return pair.entities.flatMap((entityId) => (pair.ha[entityId] ?? []).map((_, position) => ({ entityId, position })));
}

describe("Comparator tolerance", () => {
  it("Feature: ha-agreement, Property 3: Tolerance metamorphic", () => {
    // Half 1: shifting every offset of one side by |d| ≤ Tolerance keeps agreement.
    fc.assert(
      fc.property(
        matchingSampleArb,
        fc.integer({ min: -TOLERANCE_MS, max: TOLERANCE_MS }),
        fc.constantFrom<Side>("ha", "hp"),
        (s, d, side) => {
          expect(compare(s.pair.ha, s.pair.hp, optionsFor(s)).agree).toBe(true);
          const ha = side === "ha" ? shiftAll(s.pair.ha, d) : s.pair.ha;
          const hp = side === "hp" ? shiftAll(s.pair.hp, d) : s.pair.hp;
          // S1: the Flips are shifted with the light sequence of the same side.
          const flips = s.flips && {
            ha: side === "ha" ? s.flips.ha.map((o) => o + d) : s.flips.ha,
            hp: side === "hp" ? s.flips.hp.map((o) => o + d) : s.flips.hp,
          };
          const r = compare(ha, hp, optionsFor(s, flips));
          expect(r.diff).toEqual([]);
          expect(r.agree).toBe(true);
        },
      ),
      fcConfig,
    );

    // Half 2: shifting one entry by more than the Tolerance (keeping order) gives
    // a `timing` Diff entry at that position, and only there.
    const singleShiftArb = matchingSampleArb
      .filter((s) => positionsOf(s.pair).length > 0)
      .chain((s) =>
        fc.record({
          s: fc.constant(s),
          at: fc.constantFrom(...positionsOf(s.pair)),
          magnitude: fc.integer({ min: TOLERANCE_MS + 1, max: MAX_SINGLE_SHIFT_MS }),
          sign: fc.constantFrom(-1, 1),
          side: fc.constantFrom<Side>("ha", "hp"),
        }),
      );
    fc.assert(
      fc.property(singleShiftArb, ({ s, at, magnitude, sign, side }) => {
        const d = sign * magnitude;
        const ha = side === "ha" ? shiftOne(s.pair.ha, at.entityId, at.position, d) : s.pair.ha;
        const hp = side === "hp" ? shiftOne(s.pair.hp, at.entityId, at.position, d) : s.pair.hp;
        const r = compare(ha, hp, optionsFor(s));
        expect(r.agree).toBe(false);
        expect(r.diff).toEqual([
          {
            entityId: at.entityId,
            position: at.position,
            ha: (ha[at.entityId] ?? [])[at.position],
            hp: (hp[at.entityId] ?? [])[at.position],
            kind: "timing",
          },
        ]);
      }),
      fcConfig,
    );
  });
});

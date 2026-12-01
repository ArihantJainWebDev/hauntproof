// Property test for Comparator symmetry (task 4.7).
// **Validates: Requirements 11.13**
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { compare, TOLERANCE_MS } from "../src/comparator";
import type { CompareOptions, DiffEntry, DiffKind, FlipInput } from "../src/comparator";
import { flipListArb, sequencePairArb } from "./helpers/arbitraries";
import { fcConfig, logSeed } from "./helpers/fc";

const NAME = "Feature: ha-agreement, Property 2: Comparator symmetry";

const SWAPPED_KIND: Record<DiffKind, DiffKind> = {
  missing: "extra",
  extra: "missing",
  value_mismatch: "value_mismatch",
  timing: "timing",
};

/** The Diff entry as the swapped comparison should report it. */
function swapEntry(e: DiffEntry): DiffEntry {
  const out: DiffEntry = { entityId: e.entityId, position: e.position, kind: SWAPPED_KIND[e.kind] };
  if (e.hp !== undefined) out.ha = e.hp;
  if (e.ha !== undefined) out.hp = e.ha;
  return out;
}

/** Sort by entity ID, then position: the Comparator's documented Diff order. */
function byEntityThenPosition(a: DiffEntry, b: DiffEntry): number {
  if (a.entityId !== b.entityId) return a.entityId < b.entityId ? -1 : 1;
  return a.position - b.position;
}

describe("Comparator symmetry (Property 2)", () => {
  it(NAME, () => {
    logSeed(NAME);
    // Two independent S1 Flip lists (taking `ha` of each) so Flip counts and
    // offsets can differ between the sides; non-S1 pairs ignore them.
    const flipsArb = fc
      .tuple(flipListArb(), flipListArb())
      .map(([a, b]): FlipInput => ({ ha: a.ha, hp: b.ha }));

    fc.assert(
      fc.property(sequencePairArb(), flipsArb, (pair, flips) => {
        const base: CompareOptions = {
          toleranceMs: TOLERANCE_MS,
          comparedWindowMs: pair.comparedWindowMs,
          entities: pair.entities,
          isS1: pair.isS1,
        };
        const forward = compare(pair.ha, pair.hp, pair.isS1 ? { ...base, flips } : base);
        const backward = compare(
          pair.hp,
          pair.ha,
          pair.isS1 ? { ...base, flips: { ha: flips.hp, hp: flips.ha } } : base,
        );

        expect(backward.agree).toBe(forward.agree);

        const expected = forward.diff.map(swapEntry).sort(byEntityThenPosition);
        expect(backward.diff).toEqual(expected);

        if (pair.isS1) {
          expect(forward.flips).toBeDefined();
          expect(backward.flips).toEqual({ ha: forward.flips?.hp, hp: forward.flips?.ha });
        }
      }),
      fcConfig,
    );
  });
});

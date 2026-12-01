// Property test for Comparator reflexivity (task 4.6).
// Feature: ha-agreement, Property 1: Comparator reflexivity
// **Validates: Requirements 11.12**
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { compare, TOLERANCE_MS } from "../src/comparator";
import type { CompareOptions } from "../src/comparator";
import { entitySequencesArb, flipListArb } from "./helpers/arbitraries";
import type { FlipSample, SequencesSample } from "./helpers/arbitraries";
import { fcConfig, logSeed } from "./helpers/fc";

const NAME = "Feature: ha-agreement, Property 1: Comparator reflexivity";

/** A sequence set plus, for S1, a Flip list placed in the same Compared_Window. */
interface ReflexiveSample {
  s: SequencesSample;
  flips: FlipSample | undefined;
}

const sampleArb: fc.Arbitrary<ReflexiveSample> = entitySequencesArb().chain(
  (s): fc.Arbitrary<ReflexiveSample> =>
    s.isS1
      ? flipListArb({ comparedWindowMs: s.comparedWindowMs }).map((flips) => ({ s, flips }))
      : fc.constant<ReflexiveSample>({ s, flips: undefined }),
);

describe("compare: reflexivity", () => {
  it(NAME, () => {
    logSeed(NAME);
    fc.assert(
      fc.property(sampleArb, ({ s, flips }) => {
        const opts: CompareOptions = {
          toleranceMs: TOLERANCE_MS,
          comparedWindowMs: s.comparedWindowMs,
          entities: s.entities,
          isS1: s.isS1,
          ...(flips === undefined ? {} : { flips: { ha: flips.ha, hp: flips.ha } }),
        };
        const result = compare(s.seqs, s.seqs, opts);
        expect(result.agree).toBe(true);
        expect(result.diff).toEqual([]);
        if (s.isS1 && flips !== undefined) {
          expect(result.flips?.ha).toEqual(result.flips?.hp);
        }
      }),
      fcConfig,
    );
  });
});

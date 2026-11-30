import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { KnownEntities } from "../../src/spec/entities";
import { parseHouseSpec } from "../../src/spec/parseHouseSpec";
import { fcConfig } from "../helpers/fc";
import { DEFAULT_KNOWN, sentenceArb } from "./helpers/specGen";

// Feature: house-spec-and-monitors, Property 5: Parser determinism
// **Validates: Requirements 1.4**

/** A valid Line with one corruption: truncation, a deleted Token, or an inserted junk string. */
function corruptedLineArb(known: KnownEntities): fc.Arbitrary<string> {
  return sentenceArb(known).chain(({ line }) =>
    fc.oneof(
      fc.nat({ max: Math.max(line.length - 1, 0) }).map((n) => line.slice(0, n)),
      fc.nat().map((n) => {
        const toks = line.trim().split(/\s+/);
        toks.splice(n % toks.length, 1);
        return toks.join(" ");
      }),
      fc
        .tuple(
          fc.nat({ max: line.length }),
          fc.oneof(fc.string({ maxLength: 6 }), fc.constantFrom("@", "\u00e9", "\u0000", "NOT", "AND", "99", "-", ".")),
        )
        .map(([i, junk]) => line.slice(0, i) + junk + line.slice(i)),
    ),
  );
}

function lineArb(known: KnownEntities): fc.Arbitrary<string> {
  return fc.oneof(
    { weight: 3, arbitrary: sentenceArb(known).map((s) => s.line) },
    { weight: 2, arbitrary: corruptedLineArb(known) },
    { weight: 1, arbitrary: fc.string({ maxLength: 40 }) },
    { weight: 1, arbitrary: fc.constantFrom("", "   ", "\t", "# comment only") },
  );
}

const EOL = fc.constantFrom("\n", "\r\n", "\r");

function specTextArb(known: KnownEntities): fc.Arbitrary<string> {
  return fc
    .array(fc.tuple(lineArb(known), EOL), { maxLength: 8 })
    .map((parts) => parts.map(([l, e]) => l + e).join(""));
}

const ID_CHARS = [..."abcdefghijklmnopqrstuvwxyz0123456789_"];
const arbitraryKnownArb: fc.Arbitrary<KnownEntities> = fc
  .uniqueArray(
    fc
      .tuple(
        fc.constantFrom("light", "switch", "lock", "person", "sensor", "binary_sensor", "climate", "x"),
        fc.string({ unit: fc.constantFrom(...ID_CHARS), minLength: 1, maxLength: 8 }),
      )
      .map(([d, o]) => `${d}.${o}`),
    { minLength: 1, maxLength: 6 },
  )
  .map((ids) => ({ ids }));

const inputArb: fc.Arbitrary<{ text: string; known: KnownEntities }> = fc
  .oneof(fc.constant(DEFAULT_KNOWN), arbitraryKnownArb)
  .chain((known) =>
    fc
      .oneof(
        { weight: 4, arbitrary: specTextArb(known) },
        { weight: 1, arbitrary: fc.string({ maxLength: 200 }) },
        { weight: 1, arbitrary: fc.string({ unit: "binary", maxLength: 200 }) },
      )
      .map((text) => ({ text, known })),
  );

describe("Feature: house-spec-and-monitors, Property 5: Parser determinism", () => {
  it("parsing the same text and Known_Entities twice gives deeply equal HouseSpec values", () => {
    const seed = Date.now() ^ (Math.random() * 0x7fffffff);
    console.log(`[Property 5: Parser determinism] fast-check seed=${seed}`);
    fc.assert(
      fc.property(inputArb, ({ text, known }) => {
        // Separate copies of Known_Entities so shared references cannot hide state.
        const first = parseHouseSpec(text, { ids: [...known.ids] });
        const second = parseHouseSpec(text, { ids: [...known.ids] });
        expect(second).toStrictEqual(first);
      }),
      { ...fcConfig, seed },
    );
  });
});

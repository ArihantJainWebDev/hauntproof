import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { evalAtom, evalCondition } from "../../src/spec/evalCondition";
import { parseFiniteNumberState } from "../../src/spec/number";
import type { SpecNumericAtom } from "../../src/types";
import { fcConfig } from "../helpers/fc";

// Feature: house-spec-and-monitors, Property 7: Finite-number rule is strict
// **Validates: Requirements 12.5, 12.6, 12.7, 12.8, 12.10**

/** Independent oracle, copied from the Finite_Number_State glossary entry. */
const SPEC_REGEX = /^[+-]?([0-9]+(\.[0-9]*)?|\.[0-9]+)([eE][+-]?[0-9]+)?$/;
const oracle = (s: string): number | undefined => {
  if (!SPEC_REGEX.test(s)) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
};

const ACCEPTED = ["5", "-2.5", ".5", "1e3"] as const;
const REJECTED = [" 5 ", "1_000", "0x10", "nan"] as const;
const NAMED = [
  "unknown",
  "unavailable",
  "nan",
  "NaN",
  "inf",
  "-inf",
  "infinity",
  "Infinity",
  "-Infinity",
  "1e999",
  "-1e999",
  "",
  "on",
  "off",
] as const;

// Strings over the numeric alphabet: mostly near-misses of the regex.
const numericCharArb = fc.constantFrom(
  ..."0123456789".split(""),
  "+",
  "-",
  ".",
  "e",
  "E",
  "_",
  " ",
  "x",
);
const numericishArb = fc
  .array(numericCharArb, { minLength: 0, maxLength: 12 })
  .map((cs) => cs.join(""));

// Valid-looking decimals built from parts, including huge exponents.
const decimalArb = fc
  .tuple(
    fc.constantFrom("", "+", "-"),
    fc.oneof(
      fc.nat().map(String),
      fc.tuple(fc.nat(), fc.nat()).map(([a, b]) => `${a}.${b}`),
      fc.nat().map((b) => `.${b}`),
      fc.nat().map((a) => `${a}.`),
    ),
    fc.oneof(
      fc.constant(""),
      fc
        .tuple(fc.constantFrom("e", "E"), fc.constantFrom("", "+", "-"), fc.integer({ min: 0, max: 1200 }))
        .map(([e, s, n]) => `${e}${s}${n}`),
    ),
  )
  .map(([sign, body, exp]) => `${sign}${body}${exp}`);

// Padded, underscored and hex variants of a decimal.
const mangledArb = fc
  .tuple(decimalArb, fc.constantFrom("pad-left", "pad-right", "pad-both", "tab", "underscore", "hex"))
  .map(([d, how]) => {
    switch (how) {
      case "pad-left":
        return ` ${d}`;
      case "pad-right":
        return `${d} `;
      case "pad-both":
        return ` ${d} `;
      case "tab":
        return `\t${d}\n`;
      case "underscore":
        return d.length > 1 ? `${d.slice(0, 1)}_${d.slice(1)}` : `${d}_0`;
      case "hex":
        return `0x${d.replace(/[^0-9]/g, "") || "1"}`;
    }
  });

const stateArb = fc.oneof(
  fc.constantFrom<string>(...ACCEPTED, ...REJECTED),
  fc.constantFrom<string>(...NAMED),
  numericishArb,
  decimalArb,
  mangledArb,
  fc.string(),
);

const thresholdArb = fc.double({ noNaN: true, noDefaultInfinity: true });
const opArb = fc.constantFrom<"above" | "below">("above", "below");

const seed = Date.now() ^ (Math.random() * 0x7fffffff);
// eslint-disable-next-line no-console
console.log(`[Property 7: Finite-number rule is strict] fast-check seed = ${seed}`);
const config = { ...fcConfig, seed };

const atom = (op: "above" | "below", value: number): SpecNumericAtom => ({
  kind: "numeric",
  entityId: "sensor.x",
  op,
  value,
});

describe("Feature: house-spec-and-monitors, Property 7: Finite-number rule is strict", () => {
  it("fixed examples: 5, -2.5, .5, 1e3 accepted; \" 5 \", 1_000, 0x10, nan rejected", () => {
    expect(parseFiniteNumberState("5")).toBe(5);
    expect(parseFiniteNumberState("-2.5")).toBe(-2.5);
    expect(parseFiniteNumberState(".5")).toBe(0.5);
    expect(parseFiniteNumberState("1e3")).toBe(1000);
    for (const s of REJECTED) {
      expect(parseFiniteNumberState(s)).toBeUndefined();
      expect(evalAtom(atom("above", -1e9), { "sensor.x": s })).toBe(false);
      expect(evalAtom(atom("below", 1e9), { "sensor.x": s })).toBe(false);
    }
  });

  it("returns a number exactly when the regex matches and Number is finite", () => {
    fc.assert(
      fc.property(stateArb, (s) => {
        const expected = oracle(s);
        const actual = parseFiniteNumberState(s);
        if (expected === undefined) {
          expect(actual).toBeUndefined();
        } else {
          expect(actual).toBe(expected);
        }
      }),
      config,
    );
  });

  it("ABOVE/BELOW over a rejected state is false; over an accepted state compares strictly", () => {
    fc.assert(
      fc.property(stateArb, opArb, thresholdArb, (s, op, v) => {
        const states = { "sensor.x": s };
        const a = atom(op, v);
        const n = oracle(s);
        const expected = n === undefined ? false : op === "above" ? n > v : n < v;
        expect(evalAtom(a, states)).toBe(expected);
        expect(evalCondition([a], states)).toBe(expected);
      }),
      config,
    );
  });
});

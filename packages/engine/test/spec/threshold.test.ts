import { describe, expect, it } from "vitest";
import {
  MAX_THRESHOLD_FRACTION_DIGITS,
  MAX_THRESHOLD_INTEGER_DIGITS,
  parseThreshold,
} from "../../src/spec/threshold";
import { isThresholdToken, tokenize, type Token } from "../../src/spec/tokenize";

/** Tokenize a single-Token Sentence and return that real Token. */
function tok(text: string): Token {
  const { tokens, diagnostics } = tokenize(text, 1, 0);
  expect(diagnostics).toEqual([]);
  expect(tokens).toHaveLength(1);
  return tokens[0]!;
}

function okValue(text: string): number {
  const r = parseThreshold(tok(text));
  if (!r.ok) throw new Error(`expected ok for ${text}: ${r.diagnostic.message}`);
  return r.value;
}

function expectErrorAtToken(text: string): void {
  const t = tok(text);
  const r = parseThreshold(t);
  expect(r.ok).toBe(false);
  if (r.ok) return;
  expect(r.diagnostic.severity).toBe("error");
  expect(r.diagnostic.range).toEqual(t.range);
}

describe("parseThreshold accepts Threshold_Tokens (Req 6.3)", () => {
  it.each([
    ["300", 300],
    ["-2.5", -2.5],
    ["0.000001", 0.000001],
  ])("%s parses to %d", (text, value) => {
    expect(okValue(text)).toBe(value);
  });
});

describe("parseThreshold digit limits (Req 6.5)", () => {
  it("uses limits of 15 integer and 6 fraction digits", () => {
    expect(MAX_THRESHOLD_INTEGER_DIGITS).toBe(15);
    expect(MAX_THRESHOLD_FRACTION_DIGITS).toBe(6);
  });

  it("accepts exactly 15 integer digits and 6 fraction digits", () => {
    expect(okValue("123456789012345")).toBe(123456789012345);
    expect(okValue("-123456789012345.123456")).toBe(-123456789012345.123456);
  });

  it("rejects 16 integer digits at the Token", () => {
    expectErrorAtToken("1234567890123456");
    expectErrorAtToken("-1234567890123456");
  });

  it("rejects 7 fraction digits at the Token", () => {
    expectErrorAtToken("0.0000001");
    expectErrorAtToken("-2.1234567");
  });
});

describe("parseThreshold negative zero (Req 6.6)", () => {
  it.each(["-0", "-0.0"])("%s is stored as +0", (text) => {
    expect(Object.is(okValue(text), 0)).toBe(true);
  });
});

describe("non-Threshold_Tokens are rejected", () => {
  it.each(["1e3", ".5"])("%s is not a Threshold_Token", (text) => {
    expect(isThresholdToken(text)).toBe(false);
    expectErrorAtToken(text);
  });
});

import { describe, expect, it } from "vitest";
import {
  MAX_THRESHOLD_DIGITS,
  parseThreshold,
  significantDigits,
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
  expect(r).toMatchObject({ ok: true });
  return r.ok ? r.value : Number.NaN;
}

/** Assert an error Diagnostic at the Token's range; return its message. */
function expectErrorAtToken(text: string): string {
  const t = tok(text);
  const r = parseThreshold(t);
  expect(r.ok).toBe(false);
  if (r.ok) return "";
  expect(r.diagnostic.severity).toBe("error");
  expect(r.diagnostic.range).toEqual(t.range);
  return r.diagnostic.message;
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

describe("Significant_Digits counting (Glossary)", () => {
  it.each([
    ["0.000001", 1],
    ["-2.5", 2],
    ["300", 3],
    ["1.50", 3],
    ["007", 1],
    ["0", 0],
    ["-0.0", 0],
    ["0.0000001234567890123", 13],
  ])("%s has %d", (text, n) => {
    expect(significantDigits(text)).toBe(n);
  });
});

describe("parseThreshold digit limit (Req 6.5)", () => {
  it("uses a limit of 15 Significant_Digits", () => {
    expect(MAX_THRESHOLD_DIGITS).toBe(15);
  });

  it.each([
    ["123456789012345", 123456789012345],
    ["0.0000001234567890123", 0.0000001234567890123],
    ["-12345678901234.5", -12345678901234.5],
    ["0.0000001", 0.0000001],
  ])("accepts %s (at most 15 Significant_Digits)", (text, value) => {
    expect(okValue(text)).toBe(value);
  });

  it.each(["123456789012345.6", "1234567890123456", "1.000000000000000", "-1234567890123456"])(
    "rejects %s (16 Significant_Digits) at the Token with the exact message",
    (text) => {
      const r = expectErrorAtToken(text);
      expect(r).toBe("number has too many digits (max 15)");
    },
  );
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

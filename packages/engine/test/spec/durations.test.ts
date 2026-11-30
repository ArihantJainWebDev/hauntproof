import { describe, expect, it } from "vitest";
import { parseDuration, parseFlipCount, type NumberResult } from "../../src/spec/durations";
import { tokenize, type Token } from "../../src/spec/tokenize";

/** Tokenize `text` on line 1 starting at column 1. */
function toks(text: string): Token[] {
  const r = tokenize(text, 1, 1);
  expect(r.diagnostics).toEqual([]);
  return r.tokens;
}

function duration(text: string): NumberResult {
  const [count, unit] = toks(text);
  return parseDuration(count!, unit!);
}

function expectValue(r: NumberResult, value: number): void {
  expect(r).toEqual({ ok: true, value });
}

function expectError(r: NumberResult, at: Token, messagePattern: RegExp): void {
  expect(r.ok).toBe(false);
  if (r.ok) return;
  expect(r.diagnostic.severity).toBe("error");
  expect(r.diagnostic.range).toEqual(at.range);
  expect(r.diagnostic.message).toMatch(messagePattern);
}

describe("parseDuration (Req 7.1, 7.2)", () => {
  it.each([
    ["5 seconds", 5_000],
    ["1 second", 1_000],
    ["2 minute", 120_000],
    ["2 minutes", 120_000],
    ["1 hours", 3_600_000],
    ["1 hour", 3_600_000],
    ["10 minutes", 600_000],
  ])("converts %s to %d ms", (text, ms) => {
    expectValue(duration(text), ms);
  });

  it.each([
    ["5 SECONDS", 5_000],
    ["5 Seconds", 5_000],
    ["2 MiNuTe", 120_000],
    ["1 HOURS", 3_600_000],
  ])("matches mixed-case unit %s", (text, ms) => {
    expectValue(duration(text), ms);
  });

  it("accepts the largest count whose conversion stays within MAX_SAFE_INTEGER", () => {
    expectValue(duration("9007199254740 seconds"), 9_007_199_254_740_000);
  });
});

describe("parseDuration rejections (Req 7.3, 7.4, 7.5)", () => {
  it.each(["0 seconds", "0 minute", "00 hours"])("rejects %s as not positive", (text) => {
    const [count, unit] = toks(text);
    expectError(parseDuration(count!, unit!), count!, /positive/i);
  });

  it.each(["1.5 seconds", "-1 seconds", "five seconds"])(
    "rejects %s as not a whole number",
    (text) => {
      const [count, unit] = toks(text);
      expectError(parseDuration(count!, unit!), count!, /whole number/i);
    },
  );

  it("rejects a count that exceeds MAX_SAFE_INTEGER after conversion", () => {
    // 9,007,199,254,741 is a safe integer, but ×1,000 ms exceeds MAX_SAFE_INTEGER.
    const [count, unit] = toks("9007199254741 seconds");
    expect(Number.isSafeInteger(Number(count!.text))).toBe(true);
    expectError(parseDuration(count!, unit!), count!, /too large/i);
  });

  it("rejects a count that is itself beyond MAX_SAFE_INTEGER", () => {
    const [count, unit] = toks("9007199254740992 hours");
    expectError(parseDuration(count!, unit!), count!, /too large/i);
  });

  it("places the error on the count Token's own range", () => {
    const r = tokenize("x 0 seconds", 3, 5);
    const [, count, unit] = r.tokens;
    const res = parseDuration(count!, unit!);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.diagnostic.range).toEqual({
        start: { line: 3, col: 7 },
        end: { line: 3, col: 8 },
      });
    }
  });
});

describe("parseFlipCount (Req 3.4, 7.4, 7.5)", () => {
  it.each([
    ["0", 0],
    ["3", 3],
    ["9007199254740991", Number.MAX_SAFE_INTEGER],
  ])("accepts %s", (text, n) => {
    const [tok] = toks(text);
    expectValue(parseFlipCount(tok!), n);
  });

  it.each(["1.5", "-1", "five"])("rejects %s as not a whole number", (text) => {
    const [tok] = toks(text);
    expectError(parseFlipCount(tok!), tok!, /whole number/i);
  });

  it("rejects a flip count beyond MAX_SAFE_INTEGER", () => {
    const [tok] = toks("9007199254740992");
    expectError(parseFlipCount(tok!), tok!, /too large/i);
  });
});

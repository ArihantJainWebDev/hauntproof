import { describe, expect, it } from "vitest";
import { err, info, warn } from "../../src/spec/diagnostics";
import { afterLast, charRange, pos, range } from "../../src/spec/range";
import {
  BASE_KEYWORDS,
  DURATION_UNITS,
  durationUnitMs,
  isDurationUnit,
  isKeyword,
} from "../../src/spec/keywords";
import { keywordSeqDistance, levenshtein } from "../../src/spec/distance";

describe("spec diagnostics constructors (Req 21.5)", () => {
  const ctors = [
    ["err", err, "error"],
    ["warn", warn, "warning"],
    ["info", info, "info"],
  ] as const;

  for (const [name, ctor, severity] of ctors) {
    it(`${name} keeps a given message and sets severity ${severity}`, () => {
      const d = ctor("something went wrong");
      expect(d.severity).toBe(severity);
      expect(d.message).toBe("something went wrong");
    });

    it(`${name} never returns an empty message`, () => {
      for (const m of ["", "   ", "\n\t"]) {
        const d = ctor(m);
        expect(d.message.trim().length).toBeGreaterThan(0);
      }
    });

    it(`${name} copies extras only when provided`, () => {
      const r = charRange(2, 5);
      const d = ctor("msg", { suggestion: "try this", range: r, path: ["a", 0] });
      expect(d.suggestion).toBe("try this");
      expect(d.range).toEqual(r);
      expect(d.path).toEqual(["a", 0]);
      const bare = ctor("msg");
      expect(bare).not.toHaveProperty("suggestion");
      expect(bare).not.toHaveProperty("range");
      expect(bare).not.toHaveProperty("path");
    });
  }
});

describe("spec ranges (Req 2.1)", () => {
  it("pos and range build 1-based positions", () => {
    expect(pos(1, 1)).toEqual({ line: 1, col: 1 });
    expect(range(pos(1, 1), pos(1, 4))).toEqual({
      start: { line: 1, col: 1 },
      end: { line: 1, col: 4 },
    });
  });

  it("charRange covers exactly one column", () => {
    expect(charRange(1, 1)).toEqual({
      start: { line: 1, col: 1 },
      end: { line: 1, col: 2 },
    });
    expect(charRange(3, 7)).toEqual({
      start: { line: 3, col: 7 },
      end: { line: 3, col: 8 },
    });
  });

  it("afterLast starts at the token's end position", () => {
    // Token "house" at line 2, cols 5..10 (end is just after the last char).
    const token = { range: range(pos(2, 5), pos(2, 10)) };
    expect(afterLast(token)).toEqual({
      start: { line: 2, col: 10 },
      end: { line: 2, col: 11 },
    });
  });

  it("counts UTF-16 code units, so a character after a surrogate pair is at col 3", () => {
    const line = "\u{1F383}x"; // jack-o'-lantern (2 code units) then "x"
    expect(line.length).toBe(3);
    const xCol = line.indexOf("x") + 1;
    expect(xCol).toBe(3);
    expect(charRange(1, xCol)).toEqual({
      start: { line: 1, col: 3 },
      end: { line: 1, col: 4 },
    });
    // A token spanning only the emoji ends at col 3; afterLast points at "x".
    const emojiToken = { range: range(pos(1, 1), pos(1, 3)) };
    expect(afterLast(emojiToken)).toEqual(charRange(1, 3));
  });
});

describe("keywords (Req 2.2, 7.1, 7.2)", () => {
  it("isKeyword ignores case", () => {
    for (const w of ["the", "The", "THE", "Seconds"]) {
      expect(isKeyword(w)).toBe(true);
    }
  });

  it("isKeyword rejects entity ids and non-keywords", () => {
    expect(isKeyword("light.hall")).toBe(false);
    expect(isKeyword("on")).toBe(false);
    expect(isKeyword("")).toBe(false);
  });

  it("every base keyword and duration unit is a keyword", () => {
    for (const k of [...BASE_KEYWORDS, ...DURATION_UNITS]) {
      expect(isKeyword(k)).toBe(true);
      expect(isKeyword(k.toUpperCase())).toBe(true);
    }
  });

  it("durationUnitMs converts all six units in mixed case", () => {
    const cases: Array<[string, number]> = [
      ["second", 1_000],
      ["Seconds", 1_000],
      ["MINUTE", 60_000],
      ["mInUtEs", 60_000],
      ["Hour", 3_600_000],
      ["HOURS", 3_600_000],
    ];
    for (const [unit, ms] of cases) {
      expect(durationUnitMs(unit)).toBe(ms);
      expect(isDurationUnit(unit)).toBe(true);
    }
    expect(DURATION_UNITS).toHaveLength(6);
  });

  it("durationUnitMs returns undefined for non-units", () => {
    expect(durationUnitMs("the")).toBeUndefined();
    expect(durationUnitMs("ms")).toBeUndefined();
    expect(durationUnitMs("days")).toBeUndefined();
    expect(isDurationUnit("the")).toBe(false);
  });
});

describe("edit distances", () => {
  it("levenshtein on known pairs", () => {
    expect(levenshtein("", "abc")).toBe(3);
    expect(levenshtein("abc", "")).toBe(3);
    expect(levenshtein("", "")).toBe(0);
    expect(levenshtein("kitten", "sitting")).toBe(3);
    expect(levenshtein("sitting", "kitten")).toBe(3);
    expect(levenshtein("flaw", "lawn")).toBe(2);
    expect(levenshtein("shall", "shall")).toBe(0);
    expect(levenshtein("shal", "shall")).toBe(1);
  });

  it("keywordSeqDistance compares whole keywords, ignoring case", () => {
    const flip = ["the", "house", "shall", "not", "flip"];
    expect(keywordSeqDistance(flip, flip)).toBe(0);
    expect(keywordSeqDistance(["THE", "House"], ["the", "house"])).toBe(0);
    // One missing keyword.
    expect(keywordSeqDistance(["the", "house", "shall", "flip"], flip)).toBe(1);
    // One substituted keyword.
    expect(keywordSeqDistance(["the", "house", "will", "not", "flip"], flip)).toBe(1);
    // Empty vs non-empty.
    expect(keywordSeqDistance([], flip)).toBe(5);
    expect(keywordSeqDistance(flip, [])).toBe(5);
    // Element-wise, not character-wise: "shall" vs "shal" is one substitution.
    expect(keywordSeqDistance(["shal"], ["shall"])).toBe(1);
  });
});

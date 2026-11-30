import { describe, expect, it } from "vitest";
import { isKeyword } from "../../src/spec/keywords";
import {
  isEntityIdToken,
  isStateToken,
  tokenize,
} from "../../src/spec/tokenize";

function r(line: number, startCol: number, endCol: number) {
  return { start: { line, col: startCol }, end: { line, col: endCol } };
}

describe("tokenize: ranges and separators (Req 2.1, 2.5)", () => {
  // Two spaces, one tab, two tabs and single spaces as separators.
  const s = "WHEN  switch.Hall_Lamp\tis\t\tOn for 5 Minutes";

  it("splits on runs of spaces and tabs and gives 1-based ranges with exclusive end", () => {
    const { tokens, diagnostics } = tokenize(s, 2, 3);
    expect(diagnostics).toEqual([]);
    expect(tokens).toEqual([
      { text: "WHEN", range: r(2, 3, 7) },
      { text: "switch.Hall_Lamp", range: r(2, 9, 25) },
      { text: "is", range: r(2, 26, 28) },
      { text: "On", range: r(2, 30, 32) },
      { text: "for", range: r(2, 33, 36) },
      { text: "5", range: r(2, 37, 38) },
      { text: "Minutes", range: r(2, 39, 46) },
    ]);
  });

  it("range length equals token length in UTF-16 code units", () => {
    const { tokens } = tokenize(s, 1, 1);
    for (const t of tokens) {
      expect(t.range.end.col - t.range.start.col).toBe(t.text.length);
      expect(s.slice(t.range.start.col - 1, t.range.end.col - 1)).toBe(t.text);
    }
  });

  it("returns no tokens for an empty or whitespace-only sentence", () => {
    expect(tokenize("", 1, 1)).toEqual({ tokens: [], diagnostics: [] });
    expect(tokenize(" \t \t", 1, 1)).toEqual({ tokens: [], diagnostics: [] });
  });
});

describe("tokenize: case handling (Req 2.2, 2.3)", () => {
  it("keeps entity and state text exactly as written", () => {
    const { tokens } = tokenize("WHEN Light.Kitchen IS On", 1, 1);
    expect(tokens.map((t) => t.text)).toEqual(["WHEN", "Light.Kitchen", "IS", "On"]);
  });

  it("matches Keywords and Duration_Units case-insensitively", () => {
    for (const w of ["WHEN", "When", "when", "IS", "Shall", "MINUTES", "Second", "hOuRs"]) {
      expect(isKeyword(w)).toBe(true);
    }
    expect(isKeyword("On")).toBe(false);
    expect(isKeyword("light.kitchen")).toBe(false);
  });

  it("does not lower-case entity IDs for classification", () => {
    expect(isEntityIdToken("light.kitchen")).toBe(true);
    expect(isEntityIdToken("Light.Kitchen")).toBe(false);
  });
});

describe("tokenize: disallowed characters (Req 2.4)", () => {
  it.each([
    ["light.a=b", 7, "="],
    ["foo(bar)", 3, "("],
    ["café", 3, "é"],
  ])("%s gives one single-character error naming the character", (word, idx, ch) => {
    const colOffset = 4;
    const { tokens, diagnostics } = tokenize(`is ${word}`, 3, colOffset);
    // The bad Token is still returned.
    expect(tokens.map((t) => t.text)).toEqual(["is", word]);
    expect(diagnostics).toHaveLength(1);
    const d = diagnostics[0]!;
    expect(d.severity).toBe("error");
    const col = colOffset + 3 + idx;
    expect(d.range).toEqual(r(3, col, col + 1));
    expect(d.message).toContain(`"${ch}"`);
    expect(d.message).not.toMatch(/quoted values/i);
  });

  it.each([
    ['"on"', '"'],
    ["'on'", "'"],
  ])("%s gives the quoted-values message at the first quote", (word, ch) => {
    const { tokens, diagnostics } = tokenize(`is ${word}`, 1, 1);
    expect(tokens.map((t) => t.text)).toEqual(["is", word]);
    expect(diagnostics).toHaveLength(1);
    const d = diagnostics[0]!;
    expect(d.severity).toBe("error");
    expect(d.range).toEqual(r(1, 4, 5));
    expect(d.message).toMatch(/quoted values are not supported/i);
    expect(d.message).toContain(ch);
  });

  it("gives one diagnostic per bad Token", () => {
    const { diagnostics } = tokenize("a=b c(d) ok", 1, 1);
    expect(diagnostics.map((d) => d.range)).toEqual([r(1, 2, 3), r(1, 6, 7)]);
  });

  it("accepts every allowed character without diagnostics", () => {
    expect(tokenize("Az09_-.: x", 1, 1).diagnostics).toEqual([]);
  });
});

describe("isStateToken (Req 2.6)", () => {
  it("accepts one bare word of allowed characters", () => {
    for (const s of ["on", "On", "not_home", "heat-cool", "21.5", "12:00"]) {
      expect(isStateToken(s)).toBe(true);
    }
  });

  it("rejects a Keyword or Duration_Unit in any case", () => {
    for (const s of ["is", "IS", "for", "not", "Minutes", "seconds", "hour"]) {
      expect(isStateToken(s)).toBe(false);
    }
  });

  it("rejects text with disallowed characters or spaces", () => {
    for (const s of ["", "on off", '"on"', "a=b", "café"]) {
      expect(isStateToken(s)).toBe(false);
    }
  });
});

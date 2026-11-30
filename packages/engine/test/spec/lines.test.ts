import { describe, expect, it } from "vitest";
import { splitLines, toSentence, type Line } from "../../src/spec/lines";

function sentenceOf(text: string, lineNo = 1) {
  return toSentence({ lineNo, text });
}

describe("splitLines (Req 1.5)", () => {
  const expected: Line[] = [
    { lineNo: 1, text: "alpha" },
    { lineNo: 2, text: "beta" },
    { lineNo: 3, text: "" },
    { lineNo: 4, text: "gamma" },
  ];

  it.each([
    ["\\n", "alpha\nbeta\n\ngamma"],
    ["\\r\\n", "alpha\r\nbeta\r\n\r\ngamma"],
    ["\\r", "alpha\rbeta\r\rgamma"],
    ["mixed", "alpha\r\nbeta\n\rgamma"],
  ])("gives the same Lines and line numbers for %s endings", (_name, text) => {
    expect(splitLines(text)).toEqual(expected);
  });

  it("treats \\r\\n as one terminator, not two", () => {
    expect(splitLines("a\r\nb")).toEqual([
      { lineNo: 1, text: "a" },
      { lineNo: 2, text: "b" },
    ]);
  });

  it("returns one empty Line for empty text", () => {
    expect(splitLines("")).toEqual([{ lineNo: 1, text: "" }]);
  });
});

describe("toSentence (Req 1.5, 1.7)", () => {
  it.each(["", "   ", "\t \t", "# only a comment", "   # indented comment", "#", ".", " . ", "  .  # dot"])(
    "marks %j as blank",
    (text) => {
      expect(sentenceOf(text, 7)).toEqual({ blank: true, lineNo: 7 });
    },
  );

  it("removes everything from a mid-line # to the end of the Line", () => {
    expect(sentenceOf("THE HOUSE SHALL # not this part # nor this", 2)).toEqual({
      blank: false,
      lineNo: 2,
      text: "THE HOUSE SHALL",
      col: 1,
    });
  });

  it("drops one trailing `.`", () => {
    expect(sentenceOf("THE HOUSE SHALL.")).toMatchObject({ text: "THE HOUSE SHALL" });
  });

  it("keeps one `.` when the Sentence ends in `..`", () => {
    expect(sentenceOf("THE HOUSE SHALL..")).toMatchObject({ text: "THE HOUSE SHALL." });
  });

  it("drops the trailing `.` after trimming whitespace and removing the Comment", () => {
    expect(sentenceOf("  rule.   # note")).toMatchObject({ text: "rule", col: 3 });
  });

  it.each(["rule .", "rule .  # c", "rule\t.\t"])(
    "trims whitespace left before the dropped `.` in %j (Req 1.7)",
    (text) => {
      const s = sentenceOf(text);
      expect(s).toEqual({ blank: false, lineNo: 1, text: "rule", col: 1 });
      // End column (exclusive) is just after the `e` of `rule`.
      if (!s.blank) expect(s.col + s.text.length).toBe(5);
    },
  );

  it("keeps the start column when trimming before the dropped `.`", () => {
    expect(sentenceOf("   rule .  # c")).toEqual({ blank: false, lineNo: 1, text: "rule", col: 4 });
  });

  it("start column accounts for leading whitespace", () => {
    expect(sentenceOf("rule")).toMatchObject({ col: 1 });
    expect(sentenceOf("   rule")).toMatchObject({ col: 4 });
    expect(sentenceOf("\t\trule")).toMatchObject({ col: 3 });
    expect(sentenceOf(" \t rule  ")).toMatchObject({ text: "rule", col: 4 });
  });

  it("keeps line numbers from splitLines across mixed endings", () => {
    const out = splitLines("  a.\r\n# c\rb # x\n\n").map(toSentence);
    expect(out).toEqual([
      { blank: false, lineNo: 1, text: "a", col: 3 },
      { blank: true, lineNo: 2 },
      { blank: false, lineNo: 3, text: "b", col: 1 },
      { blank: true, lineNo: 4 },
      { blank: true, lineNo: 5 },
    ]);
  });
});

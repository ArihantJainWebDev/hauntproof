import { describe, expect, it } from "vitest";
import { keywordSeqDistance } from "../../src/spec/distance";
import {
  EVENT_DRIVEN_PATTERN,
  STATE_DRIVEN_PATTERN,
  UBIQUITOUS_PATTERN,
  patternKeywordSequence,
} from "../../src/spec/grammar";
import { nearestPattern, parseSentence } from "../../src/spec/parseSentence";
import { tokenize } from "../../src/spec/tokenize";

/** Tokens of `sentence` on line 1 starting at column 1; the Tokenizer must accept it. */
function tokensOf(sentence: string) {
  const res = tokenize(sentence, 1, 1);
  expect(res.diagnostics).toEqual([]);
  return res.tokens;
}

/** The single Diagnostic `parseSentence` returns for a malformed Sentence. */
function diagnosticOf(sentence: string) {
  const res = parseSentence(tokensOf(sentence));
  expect(res.ok).toBe(false);
  if (res.ok) throw new Error(`expected a parse error for: ${sentence}`);
  expect(res.diagnostic.severity).toBe("error");
  return res.diagnostic;
}

function r(line: number, startCol: number, endCol: number) {
  return { start: { line, col: startCol }, end: { line, col: endCol } };
}

const UNSUPPORTED = "The `IF … THEN` and `WHERE` EARS patterns are not supported in this version";
const ENTITY_EXPECTED = "an entity ID of the form `domain.object_id`";

describe("malformed sentences: position and message (Req 8.1, 8.2, 8.3)", () => {
  it("`SHAL` is reported at its Token with expected/found and the Ubiquitous template", () => {
    // THE(1-4) HOUSE(5-10) SHAL(11-15)
    const d = diagnosticOf("THE HOUSE SHAL NOT light.a FLIP MORE THAN 3 TIMES IN 5 minutes");
    expect(d.message).toContain("Expected `SHALL`, found `SHAL`");
    expect(d.range).toEqual(r(1, 11, 15));
    expect(d.suggestion).toBe(UBIQUITOUS_PATTERN.template);
  });

  it("a Sentence that ends early is reported just after its last Token", () => {
    // THE(1-4) HOUSE(5-10) SHALL(11-16); the end position is col 16.
    const d = diagnosticOf("THE HOUSE SHALL");
    expect(d.message).toBe("Expected `NOT`, found the end of the sentence.");
    expect(d.range).toEqual(r(1, 16, 17));
    expect(d.suggestion).toBe(UBIQUITOUS_PATTERN.template);
  });

  it("a Sentence that ends inside a duration is reported just after its last Token", () => {
    const sentence = "THE HOUSE SHALL NOT light.a FLIP MORE THAN 3 TIMES IN 5";
    const d = diagnosticOf(sentence);
    expect(d.message).toContain("found the end of the sentence");
    // `5` is at col 55-56, so the position just after it is col 56.
    expect(d.range).toEqual(r(1, 56, 57));
    expect(d.range?.start.col).toBe(sentence.length + 1);
  });
});

describe("nearest pattern (Req 8.3, 8.4, 8.5)", () => {
  it("a `WHILE` start picks the State_Driven template", () => {
    // WHILE(1-6) light.a(7-14) IS(15-17) on(18-20) THE(21-24) HOUSE(25-30) SHAL(31-35)
    const sentence = "WHILE light.a IS on THE HOUSE SHAL NOT light.b IS on FOR LONGER THAN 5 minutes";
    expect(nearestPattern(tokensOf(sentence))).toBe("stateDriven");
    const d = diagnosticOf(sentence);
    expect(d.message).toContain("Expected `SHALL`, found `SHAL`");
    expect(d.range).toEqual(r(1, 31, 35));
    expect(d.suggestion).toBe(STATE_DRIVEN_PATTERN.template);
  });

  it("a `WHEN` start picks the Event_Driven template, ignoring case", () => {
    const sentence = "when light.a IS on THE HOUSE SHALL light.b IS on";
    expect(nearestPattern(tokensOf(sentence))).toBe("eventDriven");
    const d = diagnosticOf(sentence);
    expect(d.message).toBe("Expected `WITHIN`, found the end of the sentence.");
    expect(d.suggestion).toBe(EVENT_DRIVEN_PATTERN.template);
  });

  it("a leading `THE` picks Ubiquitous even when the rest looks like another pattern", () => {
    const sentence = "THE HOUSE SHALL light.b IS on WITHIN 5 seconds";
    expect(nearestPattern(tokensOf(sentence))).toBe("ubiquitous");
    expect(diagnosticOf(sentence).suggestion).toBe(UBIQUITOUS_PATTERN.template);
  });

  it("another first Token picks the pattern with the smallest keyword distance", () => {
    // Keywords: THE HOUSE SHALL NOT IS FOR LONGER THAN, i.e. State_Driven without WHILE.
    const sentence = "light.a THE HOUSE SHALL NOT IS FOR LONGER THAN";
    expect(nearestPattern(tokensOf(sentence))).toBe("stateDriven");
    const d = diagnosticOf(sentence);
    expect(d.message).toBe("Expected `THE`, `WHILE` or `WHEN`, found `light.a`.");
    expect(d.range).toEqual(r(1, 1, 8));
    expect(d.suggestion).toBe(STATE_DRIVEN_PATTERN.template);
  });

  it("a Sentence with only `IS` and `WITHIN` as Keywords is nearest to Event_Driven", () => {
    const sentence = "light.a IS on WITHIN";
    expect(nearestPattern(tokensOf(sentence))).toBe("eventDriven");
    expect(diagnosticOf(sentence).suggestion).toBe(EVENT_DRIVEN_PATTERN.template);
  });

  it("a distance tie is broken in pattern order (Ubiquitous before State_Driven)", () => {
    const sentence = "light.a THE HOUSE SHALL NOT FLIP LONGER THAN";
    const seq = ["the", "house", "shall", "not", "flip", "longer", "than"];
    const dU = keywordSeqDistance(seq, patternKeywordSequence("ubiquitous"));
    const dS = keywordSeqDistance(seq, patternKeywordSequence("stateDriven"));
    const dE = keywordSeqDistance(seq, patternKeywordSequence("eventDriven"));
    // Guard: this really is a tie between the two best patterns.
    expect(dU).toBe(dS);
    expect(dE).toBeGreaterThan(dU);

    expect(nearestPattern(tokensOf(sentence))).toBe("ubiquitous");
    expect(diagnosticOf(sentence).suggestion).toBe(UBIQUITOUS_PATTERN.template);
  });
});

describe("unsupported EARS patterns (Req 8.6)", () => {
  it("`IF … THEN` gives the unsupported-patterns message at `IF`", () => {
    const d = diagnosticOf("IF light.a IS on THEN THE HOUSE SHALL light.b IS on WITHIN 5 seconds");
    expect(d.message).toContain(UNSUPPORTED);
    expect(d.range).toEqual(r(1, 1, 3));
  });

  it("`WHERE` gives the unsupported-patterns message at `WHERE`, ignoring case", () => {
    const d = diagnosticOf("where light.a IS on THE HOUSE SHALL light.b IS on WITHIN 5 seconds");
    expect(d.message).toContain(UNSUPPORTED);
    expect(d.range).toEqual(r(1, 1, 6));
  });
});

describe("non-entity in an entity slot (Req 8.7)", () => {
  it("in the Ubiquitous entity slot", () => {
    // THE(1-4) HOUSE(5-10) SHALL(11-16) NOT(17-20) Light(21-26)
    const d = diagnosticOf("THE HOUSE SHALL NOT Light FLIP MORE THAN 3 TIMES IN 5 minutes");
    expect(d.message).toContain(ENTITY_EXPECTED);
    expect(d.message).toContain("found `Light`");
    expect(d.range).toEqual(r(1, 21, 26));
    expect(d.suggestion).toBe(UBIQUITOUS_PATTERN.template);
  });

  it("in a WHILE condition Atom", () => {
    // WHILE(1-6) door(7-11)
    const d = diagnosticOf("WHILE door IS on THE HOUSE SHALL NOT light.b IS on FOR LONGER THAN 5 minutes");
    expect(d.message).toContain(ENTITY_EXPECTED);
    expect(d.range).toEqual(r(1, 7, 11));
  });

  it("in the WHEN consequent", () => {
    // WHEN(1-5) light.a(6-13) IS(14-16) on(17-19) THE(20-23) HOUSE(24-29) SHALL(30-35) hall(36-40)
    const d = diagnosticOf("WHEN light.a IS on THE HOUSE SHALL hall IS on WITHIN 5 seconds");
    expect(d.message).toContain(ENTITY_EXPECTED);
    expect(d.range).toEqual(r(1, 36, 40));
  });
});

describe("trailing Tokens (Req 8.8)", () => {
  it("are reported at the first extra Token", () => {
    // ... minutes(57-64) now(65-68) please(69-75)
    const d = diagnosticOf(
      "THE HOUSE SHALL NOT light.a FLIP MORE THAN 3 TIMES IN 5 minutes now please",
    );
    expect(d.message).toBe("Expected the end of the sentence, found `now`.");
    expect(d.range).toEqual(r(1, 65, 68));
    expect(d.suggestion).toBe(UBIQUITOUS_PATTERN.template);
  });

  it("after a complete Event_Driven Sentence", () => {
    // ... WITHIN(50-56) 5(57-58) seconds(59-66) AND(67-70)
    const d = diagnosticOf("WHEN light.a IS on THE HOUSE SHALL light.b IS on WITHIN 5 seconds AND");
    expect(d.message).toContain("found `AND`");
    expect(d.range).toEqual(r(1, 67, 70));
  });
});

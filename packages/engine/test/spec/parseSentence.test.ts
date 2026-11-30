import { describe, expect, it } from "vitest";
import { completeMonitor, parseSentence } from "../../src/spec/parseSentence";
import { tokenize } from "../../src/spec/tokenize";

/** Tokens of `sentence` on line 1, column 1; the sentence must tokenize cleanly. */
function tokensOf(sentence: string) {
  const t = tokenize(sentence, 1, 1);
  expect(t.diagnostics).toEqual([]);
  return t.tokens;
}

function parse(sentence: string) {
  return parseSentence(tokensOf(sentence));
}

const RANGE = { start: { line: 1, col: 1 }, end: { line: 1, col: 2 } };

describe("parseSentence: Ubiquitous_Pattern -> Stability (Req 3)", () => {
  it("worked example of Req 3.3 gives exactly the stated Monitor", () => {
    const res = parse("THE HOUSE SHALL NOT light.living FLIP MORE THAN 3 TIMES IN 10 minutes");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.kind).toBe("Stability");
    expect(res.value.pattern).toBe("ubiquitous");
    expect(res.value.monitor).toEqual({
      kind: "Stability",
      entityId: "light.living",
      maxFlips: 3,
      windowMs: 600000,
    });
  });

  it("accepts both `TIME` and `TIMES` after <n> (Req 3.2)", () => {
    const one = parse("THE HOUSE SHALL NOT light.living FLIP MORE THAN 1 TIME IN 1 hours");
    const many = parse("THE HOUSE SHALL NOT light.living FLIP MORE THAN 1 TIMES IN 1 hours");
    expect(one.ok && many.ok).toBe(true);
    if (!one.ok || !many.ok) return;
    const expected = { kind: "Stability", entityId: "light.living", maxFlips: 1, windowMs: 3600000 };
    expect(one.value.monitor).toEqual(expected);
    expect(many.value.monitor).toEqual(expected);
  });

  it("accepts lower-case keywords", () => {
    const res = parse("the house shall not light.living flip more than 3 times in 10 minutes");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.monitor).toEqual({
      kind: "Stability",
      entityId: "light.living",
      maxFlips: 3,
      windowMs: 600000,
    });
  });

  it("completeMonitor adds the sentence text and range", () => {
    const sentence = "THE HOUSE SHALL NOT light.living FLIP MORE THAN 3 TIMES IN 10 minutes";
    const res = parse(sentence);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(completeMonitor(res.value.monitor, sentence, RANGE)).toEqual({
      kind: "Stability",
      entityId: "light.living",
      maxFlips: 3,
      windowMs: 600000,
      sentence,
      range: RANGE,
    });
  });
});

describe("parseSentence: State_Driven_Pattern -> Invariant (Req 4)", () => {
  it("worked example of Req 4.2 gives exactly the stated Monitor", () => {
    const res = parse(
      "WHILE binary_sensor.hall_motion IS on THE HOUSE SHALL NOT light.hall IS off FOR LONGER THAN 5 seconds",
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.kind).toBe("Invariant");
    expect(res.value.pattern).toBe("stateDriven");
    expect(res.value.monitor).toEqual({
      kind: "Invariant",
      guard: [{ kind: "is", entityId: "binary_sensor.hall_motion", state: "on", negated: false }],
      forbidden: { entityId: "light.hall", state: "off" },
      toleranceMs: 5000,
    });
  });

  it("accepts lower-case keywords", () => {
    const res = parse(
      "while binary_sensor.hall_motion is on the house shall not light.hall is off for longer than 5 seconds",
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.monitor).toEqual({
      kind: "Invariant",
      guard: [{ kind: "is", entityId: "binary_sensor.hall_motion", state: "on", negated: false }],
      forbidden: { entityId: "light.hall", state: "off" },
      toleranceMs: 5000,
    });
  });

  it("rejects `IS NOT` in the consequent at the `NOT` Token (Req 4.3)", () => {
    const tokens = tokensOf(
      "WHILE binary_sensor.hall_motion IS on THE HOUSE SHALL NOT light.hall IS NOT off FOR LONGER THAN 5 seconds",
    );
    // The consequent's NOT is the last `NOT` Token (the first is in `SHALL NOT`).
    const notTok = [...tokens].reverse().find((t) => t.text === "NOT");
    const res = parseSentence(tokens);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.diagnostic.severity).toBe("error");
    expect(res.diagnostic.range).toEqual(notTok?.range);
    expect(res.diagnostic.message).toMatch(/^The forbidden state takes `IS <state>` only/);
  });
});

describe("parseSentence: Event_Driven_Pattern -> Response (Req 5)", () => {
  it("worked example of Req 5.2 gives exactly the stated Monitor", () => {
    const res = parse(
      "WHEN group.family IS not_home THE HOUSE SHALL lock.front_door IS locked WITHIN 2 minutes",
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.kind).toBe("Response");
    expect(res.value.pattern).toBe("eventDriven");
    expect(res.value.monitor).toEqual({
      kind: "Response",
      trigger: [{ kind: "is", entityId: "group.family", state: "not_home", negated: false }],
      required: { entityId: "lock.front_door", state: "locked" },
      withinMs: 120000,
    });
  });

  it("accepts lower-case keywords", () => {
    const res = parse(
      "when group.family is not_home the house shall lock.front_door is locked within 2 minutes",
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.monitor).toEqual({
      kind: "Response",
      trigger: [{ kind: "is", entityId: "group.family", state: "not_home", negated: false }],
      required: { entityId: "lock.front_door", state: "locked" },
      withinMs: 120000,
    });
  });

  it("rejects `IS NOT` in the consequent at the `NOT` Token (Req 5.3)", () => {
    const tokens = tokensOf(
      "WHEN group.family IS not_home THE HOUSE SHALL lock.front_door IS NOT locked WITHIN 2 minutes",
    );
    const notTok = tokens.find((t) => t.text === "NOT");
    const res = parseSentence(tokens);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.diagnostic.severity).toBe("error");
    expect(res.diagnostic.range).toEqual(notTok?.range);
    expect(res.diagnostic.message).toMatch(/^The required state takes `IS <state>` only/);
  });
});

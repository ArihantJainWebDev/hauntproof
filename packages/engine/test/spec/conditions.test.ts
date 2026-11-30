import { describe, expect, it } from "vitest";
import { parseCondition } from "../../src/spec/conditions";
import { createCursor } from "../../src/spec/cursor";
import { tokenize } from "../../src/spec/tokenize";

/** Tokens of `sentence` on line 1, column 1, ignoring tokenizer diagnostics. */
function cursorFor(sentence: string) {
  return createCursor(tokenize(sentence, 1, 1).tokens);
}

function r(line: number, startCol: number, endCol: number) {
  return { start: { line, col: startCol }, end: { line, col: endCol } };
}

const ONLY_AND = /^Only `AND` is supported to join conditions/;

describe("parseCondition: Atoms (Req 6.1, 6.2, 6.3)", () => {
  it("`IS` gives an is-Atom with negated: false", () => {
    const c = cursorFor("binary_sensor.door IS on THE");
    const res = parseCondition(c, "THE");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.condition).toEqual([
      { kind: "is", entityId: "binary_sensor.door", state: "on", negated: false },
    ]);
    // Stops before the stop Keyword without consuming it.
    expect(c.pos).toBe(3);
  });

  it("`IS NOT` gives an is-Atom with negated: true", () => {
    const res = parseCondition(cursorFor("binary_sensor.door IS NOT on THE"), "THE");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.condition).toEqual([
      { kind: "is", entityId: "binary_sensor.door", state: "on", negated: true },
    ]);
    expect(res.value.atoms[0]?.notTok?.text).toBe("NOT");
  });

  it("`ABOVE` gives a numeric Atom with op above and the value", () => {
    const res = parseCondition(cursorFor("sensor.temp ABOVE 25 THE"), "THE");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.condition).toEqual([
      { kind: "numeric", entityId: "sensor.temp", op: "above", value: 25 },
    ]);
  });

  it("`BELOW` gives a numeric Atom with op below and a negative decimal value", () => {
    const res = parseCondition(cursorFor("sensor.temp below -2.5 THE"), "THE");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.condition).toEqual([
      { kind: "numeric", entityId: "sensor.temp", op: "below", value: -2.5 },
    ]);
  });
});

describe("parseCondition: AND joins (Req 6.4)", () => {
  it("three Atoms joined by `AND` keep written order", () => {
    const c = cursorFor(
      "sensor.temp ABOVE 25 AND binary_sensor.door IS NOT off and light.hall IS on THE",
    );
    const res = parseCondition(c, "THE");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.condition).toEqual([
      { kind: "numeric", entityId: "sensor.temp", op: "above", value: 25 },
      { kind: "is", entityId: "binary_sensor.door", state: "off", negated: true },
      { kind: "is", entityId: "light.hall", state: "on", negated: false },
    ]);
    expect(res.value.atoms.map((a) => a.entityTok.text)).toEqual([
      "sensor.temp",
      "binary_sensor.door",
      "light.hall",
    ]);
    expect(c.tokens[c.pos]?.text).toBe("THE");
  });
});

describe("parseCondition: only AND is supported (Req 6.7)", () => {
  it("rejects `OR` at the `OR` Token", () => {
    // light.a(1-8) IS(9-11) on(12-14) OR(15-17)
    const res = parseCondition(cursorFor("light.a IS on OR light.b IS on THE"), "THE");
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.diagnostic.message).toMatch(ONLY_AND);
    expect(res.diagnostic.message).toContain("found `OR`");
    expect(res.diagnostic.range).toEqual(r(1, 15, 17));
  });

  it("rejects `(` at the Token holding it when an Atom is expected", () => {
    // light.a(1-8) IS(9-11) on(12-14) AND(15-18) ((19-20)
    const res = parseCondition(cursorFor("light.a IS on AND ( light.b IS on ) THE"), "THE");
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.diagnostic.message).toMatch(ONLY_AND);
    expect(res.diagnostic.message).toContain("found `(`");
    expect(res.diagnostic.range).toEqual(r(1, 19, 20));
  });

  it("rejects a leading `(` at the first Token", () => {
    const res = parseCondition(cursorFor("( light.a IS on ) THE"), "THE");
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.diagnostic.message).toMatch(ONLY_AND);
    expect(res.diagnostic.range).toEqual(r(1, 1, 2));
  });
});

import { describe, expect, it } from "vitest";
import { requireNumericDomain, validateState } from "../../src/spec/states";
import { tokenize, type Token } from "../../src/spec/tokenize";

/** Tokenize a Sentence and return its real Tokens. */
function toks(sentence: string): Token[] {
  const { tokens, diagnostics } = tokenize(sentence, 1, 1);
  expect(diagnostics).toEqual([]);
  return tokens;
}

describe("validateState (Req 10.1, 10.2, 10.4)", () => {
  it.each(["on", "off", "unknown", "unavailable"])("light accepts %s", (state) => {
    const [, , stateTok] = toks(`light.hall IS ${state}`);
    expect(validateState("light.hall", stateTok!)).toBeNull();
  });

  it("rejects `On` on light case-sensitively and suggests `on`", () => {
    const [, , stateTok] = toks("light.hall IS On");
    const d = validateState("light.hall", stateTok!);
    expect(d).not.toBeNull();
    expect(d!.severity).toBe("error");
    expect(d!.range).toEqual(stateTok!.range);
    expect(d!.suggestion).toBe("on");
  });

  it("rejects `open` on lock and lists every Valid_State", () => {
    const [, , stateTok] = toks("lock.front IS open");
    const d = validateState("lock.front", stateTok!);
    expect(d).not.toBeNull();
    expect(d!.severity).toBe("error");
    expect(d!.range).toEqual(stateTok!.range);
    for (const s of ["locked", "unlocked", "unknown", "unavailable"]) {
      expect(d!.message).toContain(`"${s}"`);
    }
    expect(d!.suggestion).toBeDefined();
    expect(["locked", "unlocked", "unknown", "unavailable"]).toContain(d!.suggestion);
  });

  it.each([
    ["sensor.lux", "bright"],
    ["sensor.lux", "On"],
    ["sensor.lux", "42.5"],
    ["input_number.target", "anything-goes:1"],
  ])("%s accepts any State_Token (%s)", (entity, state) => {
    const [, , stateTok] = toks(`${entity} IS ${state}`);
    expect(validateState(entity, stateTok!)).toBeNull();
  });
});

describe("requireNumericDomain (Req 10.3)", () => {
  it("rejects ABOVE on light.hall at the ABOVE Token", () => {
    const [, opTok] = toks("light.hall ABOVE 5");
    const d = requireNumericDomain("light.hall", opTok!);
    expect(d).not.toBeNull();
    expect(d!.severity).toBe("error");
    expect(d!.range).toEqual(opTok!.range);
    expect(d!.message).toContain("no numeric state");
  });

  it("accepts ABOVE on sensor.lux", () => {
    const [, opTok] = toks("sensor.lux ABOVE 5");
    expect(requireNumericDomain("sensor.lux", opTok!)).toBeNull();
  });
});

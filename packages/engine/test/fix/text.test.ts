/**
 * Unit tests for the fix text helpers and the banned-word guard (task 4.1).
 * Requirements 8.4, 13.7.
 */
import { describe, expect, it } from "vitest";
import { BANNED_WORDS, automationRef, checkBannedWords, haKey, haSetting, verbatim } from "../../src/fix/text";

describe("checkBannedWords (Req 13.7)", () => {
  it("lists exactly the four banned words", () => {
    expect([...BANNED_WORDS]).toEqual(["safe", "proves", "proven", "guaranteed"]);
  });

  it("returns null for clean text", () => {
    expect(checkBannedWords("No violation in 1200 sequences of ≤20 events, under these assumptions.")).toBeNull();
  });

  it.each([
    ["Your home is safe.", "safe"],
    ["This PROVES it.", "proves"],
    ["Proven within bounds", "proven"],
    ["guaranteed to work", "guaranteed"],
  ])("finds a banned word case-insensitively: %s", (text, word) => {
    expect(checkBannedWords(text)).toBe(word);
  });

  it("matches whole words only", () => {
    expect(checkBannedWords("unsafe safety proverb provenance")).toBeNull();
  });

  it("returns the first banned word in the text", () => {
    expect(checkBannedWords("proven and safe")).toBe("proven");
  });

  it("exempts user-supplied verbatim values such as entity ids", () => {
    const text = `Sets mode: restart on ${verbatim("lock.safe")} ("${verbatim("Safe mode")}").`;
    expect(checkBannedWords(text)).toBe("safe");
    expect(checkBannedWords(text, ["lock.safe", "Safe mode"])).toBeNull();
  });

  it("still flags banned words in the fixed text around a verbatim value", () => {
    expect(checkBannedWords("lock.safe is now safe", ["lock.safe"])).toBe("safe");
  });

  it("masks the longest value first", () => {
    // Masking "lock." first would leave "safe" exposed; longest first masks the whole id.
    expect(checkBannedWords("lock.safe", ["lock.", "lock.safe"])).toBeNull();
  });

  it("ignores empty verbatim values", () => {
    expect(checkBannedWords("clean text", [""])).toBeNull();
  });
});

describe("verbatim rendering (Req 8.4)", () => {
  it("returns user values unchanged", () => {
    expect(verbatim("sensor.living_room_lux")).toBe("sensor.living_room_lux");
  });

  it("renders HA keys as HA writes them", () => {
    expect(haKey("mode")).toBe("mode");
    expect(haKey("above")).toBe("above");
    expect(haKey("for")).toBe("for:");
    expect(haSetting("mode", "restart")).toBe("mode: restart");
    expect(haSetting("above", 1000)).toBe("above: 1000");
    expect(haSetting("for", '"00:01:00"')).toBe('for: "00:01:00"');
  });

  it("renders an automation by id and alias", () => {
    expect(automationRef({ id: "bright-light-off", alias: "Bright: light off" })).toBe('bright-light-off ("Bright: light off")');
    expect(automationRef({ id: "automation-2" })).toBe("automation-2");
    expect(automationRef({ id: "automation-2", alias: "" })).toBe("automation-2");
  });
});

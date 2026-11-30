import { describe, expect, it } from "vitest";
import { MAX_SPEC_BYTES, parseHouseSpec } from "../../src/spec/parseHouseSpec";
import type { KnownEntities } from "../../src/spec/entities";

/**
 * End-to-end unit tests for `parseHouseSpec` (Req 1.1, 1.5–1.9, 9.2, 9.4).
 */

const known: KnownEntities = {
  ids: [
    "binary_sensor.hall_motion",
    "group.family",
    "light.hall",
    "light.living",
    "lock.front_door",
  ].sort(),
};

const STABILITY = "THE HOUSE SHALL NOT light.living FLIP MORE THAN 3 TIMES IN 10 minutes";
const INVARIANT =
  "WHILE binary_sensor.hall_motion IS on THE HOUSE SHALL NOT light.hall IS off FOR LONGER THAN 5 seconds";
const RESPONSE =
  "WHEN group.family IS not_home THE HOUSE SHALL lock.front_door IS locked WITHIN 2 minutes";

function sentenceRange(line: number, col: number, length: number) {
  return { start: { line, col }, end: { line, col: col + length } };
}

function errors(spec: { diagnostics: { severity: string }[] }) {
  return spec.diagnostics.filter((d) => d.severity === "error");
}

const utf8Size = (s: string): number => new TextEncoder().encode(s).length;

/** A valid one-Sentence spec padded with a Comment to exactly `bytes` UTF-8 bytes. */
function paddedSpec(bytes: number, pad: string): string {
  const head = `${STABILITY}\n# `;
  const headBytes = utf8Size(head);
  const padBytes = utf8Size(pad);
  const padCount = Math.floor((bytes - headBytes) / padBytes);
  const fill = bytes - headBytes - padCount * padBytes;
  return head + pad.repeat(padCount) + "x".repeat(fill);
}

describe("parseHouseSpec worked examples (Req 1.7, 3.3, 4.2, 5.2)", () => {
  it("parses the Stability example with sentence and range", () => {
    const spec = parseHouseSpec(STABILITY, known);
    expect(errors(spec)).toEqual([]);
    expect(spec.monitors).toEqual([
      {
        kind: "Stability",
        entityId: "light.living",
        maxFlips: 3,
        windowMs: 600000,
        sentence: STABILITY,
        range: sentenceRange(1, 1, STABILITY.length),
      },
    ]);
  });

  it("parses the Invariant example with sentence and range", () => {
    const spec = parseHouseSpec(INVARIANT, known);
    expect(errors(spec)).toEqual([]);
    expect(spec.monitors).toEqual([
      {
        kind: "Invariant",
        guard: [{ kind: "is", entityId: "binary_sensor.hall_motion", state: "on", negated: false }],
        forbidden: { entityId: "light.hall", state: "off" },
        toleranceMs: 5000,
        sentence: INVARIANT,
        range: sentenceRange(1, 1, INVARIANT.length),
      },
    ]);
  });

  it("parses the Response example with sentence and range", () => {
    const spec = parseHouseSpec(RESPONSE, known);
    expect(errors(spec)).toEqual([]);
    expect(spec.monitors).toEqual([
      {
        kind: "Response",
        trigger: [{ kind: "is", entityId: "group.family", state: "not_home", negated: false }],
        required: { entityId: "lock.front_door", state: "locked" },
        withinMs: 120000,
        sentence: RESPONSE,
        range: sentenceRange(1, 1, RESPONSE.length),
      },
    ]);
  });

  it("parses all three examples on separate Lines in Line order", () => {
    const spec = parseHouseSpec([STABILITY, INVARIANT, RESPONSE].join("\n"), known);
    expect(errors(spec)).toEqual([]);
    expect(spec.monitors.map((m) => m.kind)).toEqual(["Stability", "Invariant", "Response"]);
    expect(spec.monitors.map((m) => m.range?.start.line)).toEqual([1, 2, 3]);
  });

  it("trims a trailing ' .' and a Comment so the range ends at the last non-space character", () => {
    const line = `   ${STABILITY}   .   # keep it calm`;
    const spec = parseHouseSpec(line, known);
    expect(errors(spec)).toEqual([]);
    expect(spec.monitors).toHaveLength(1);
    const m = spec.monitors[0]!;
    expect(m.sentence).toBe(STABILITY);
    expect(m.range).toEqual(sentenceRange(1, 4, STABILITY.length));
    // The character just before range.end is the last character of the Sentence.
    expect(line[m.range!.end.col - 2]).toBe("s");
    expect(line[m.range!.end.col - 1]).toBe(" ");
  });
});

describe("parseHouseSpec blank input (Req 1.5, 1.6)", () => {
  it("gives zero monitors and zero error Diagnostics for empty text", () => {
    const spec = parseHouseSpec("", known);
    expect(spec.monitors).toEqual([]);
    expect(errors(spec)).toEqual([]);
  });

  it("gives zero monitors and zero error Diagnostics for comment-only text", () => {
    const spec = parseHouseSpec("# rules\n   \n\t# more . \r\n.\r#", known);
    expect(spec.monitors).toEqual([]);
    expect(errors(spec)).toEqual([]);
  });
});

describe("parseHouseSpec error recovery (Req 1.8, 9.2, 9.4)", () => {
  it("skips a bad Sentence between two good ones and keeps Line order", () => {
    const text = [STABILITY, "THE HOUSE SHAL NOT light.living FLIP", RESPONSE].join("\n");
    const spec = parseHouseSpec(text, known);
    expect(spec.monitors.map((m) => m.kind)).toEqual(["Stability", "Response"]);
    expect(spec.monitors.map((m) => m.range?.start.line)).toEqual([1, 3]);
    const errs = spec.diagnostics.filter((d) => d.severity === "error");
    expect(errs).toHaveLength(1);
    expect(errs[0]!.range?.start.line).toBe(2);
  });

  it("reports one error Diagnostic per unknown entity and adds no Monitor", () => {
    const text = "WHILE binary_sensor.hall_motoin IS on THE HOUSE SHALL NOT light.hal IS off FOR LONGER THAN 5 seconds";
    const spec = parseHouseSpec(text, known);
    expect(spec.monitors).toEqual([]);
    const errs = spec.diagnostics.filter((d) => d.severity === "error");
    expect(errs).toHaveLength(2);
    expect(errs[0]!.message).toContain("binary_sensor.hall_motoin");
    expect(errs[0]!.range?.start.col).toBe(text.indexOf("binary_sensor.hall_motoin") + 1);
    expect(errs[1]!.message).toContain("light.hal");
    expect(errs[1]!.range?.start.col).toBe(text.indexOf("light.hal ") + 1);
  });
});

describe("parseHouseSpec size cap (Req 1.9)", () => {
  it("has a 65,536-byte limit", () => {
    expect(MAX_SPEC_BYTES).toBe(65536);
  });

  for (const [label, pad] of [
    ["ASCII", "x"],
    ["2-byte", "é"],
    ["4-byte", "👻"],
  ] as const) {
    it(`accepts exactly 65,536 bytes (${label} padding)`, () => {
      const text = paddedSpec(65536, pad);
      expect(utf8Size(text)).toBe(65536);
      const spec = parseHouseSpec(text, known);
      expect(spec.diagnostics.some((d) => /65536|64 KB/.test(d.message))).toBe(false);
      expect(errors(spec)).toEqual([]);
      expect(spec.monitors).toHaveLength(1);
    });

    it(`rejects 65,537 bytes (${label} padding) with one Diagnostic and zero monitors`, () => {
      const text = paddedSpec(65537, pad);
      expect(utf8Size(text)).toBe(65537);
      if (pad !== "x") expect(text.length).toBeLessThan(65537);
      const spec = parseHouseSpec(text, known);
      expect(spec.monitors).toEqual([]);
      expect(spec.diagnostics).toHaveLength(1);
      const d = spec.diagnostics[0]!;
      expect(d.severity).toBe("error");
      expect(d.message).toContain("65536");
      expect(d.message).toContain("65537");
    });
  }

  it("measures UTF-8 bytes, not UTF-16 code units", () => {
    // 32,769 two-byte characters: 32,769 code units but 65,538 bytes.
    const text = "é".repeat(32769);
    expect(text.length).toBeLessThan(MAX_SPEC_BYTES);
    const spec = parseHouseSpec(text, known);
    expect(spec.monitors).toEqual([]);
    expect(spec.diagnostics).toHaveLength(1);
    expect(spec.diagnostics[0]!.message).toContain("65538");
  });
});

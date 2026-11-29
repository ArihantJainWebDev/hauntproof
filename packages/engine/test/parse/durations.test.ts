import { describe, expect, it } from "vitest";
import { convertDuration } from "../../src/parse/durations";

function expectUnrecognised(value: unknown): void {
  const r = convertDuration(value);
  expect(r).toHaveProperty("opaqueReason", "unrecognised duration format");
  const d = (r as { diagnostic?: { severity: string } }).diagnostic;
  expect(d).toBeDefined();
  expect(d!.severity).toBe("warning");
}

describe("convertDuration", () => {
  it("converts number 0 to 0 ms", () => {
    expect(convertDuration(0)).toEqual({ ms: 0 });
  });

  it("converts numbers as seconds", () => {
    expect(convertDuration(2.5)).toEqual({ ms: 2500 });
  });

  it('converts "00:00:00" to 0 ms', () => {
    expect(convertDuration("00:00:00")).toEqual({ ms: 0 });
  });

  it('converts "01:30:00.250" to 5_400_250 ms', () => {
    expect(convertDuration("01:30:00.250")).toEqual({ ms: 5_400_250 });
  });

  it('treats "1:30" as 1 hour 30 minutes (90 minutes)', () => {
    expect(convertDuration("1:30")).toEqual({ ms: 90 * 60_000 });
  });

  // HA config_validation.time_period_seconds: float(value), so a numeric string is seconds.
  it.each([
    ["5", 5000],
    [" 5 ", 5000],
    ["2.5", 2500],
    [".5", 500],
    ["0", 0],
    ["-0", 0],
  ])("converts numeric string %j as seconds", (value, ms) => {
    expect(convertDuration(value)).toEqual({ ms });
  });

  // HA config_validation.time_period_str: leading "-" negates the offset.
  it.each(["-00:00:05", "-1:30", "-5", "-2.5"])("reports negative string %j as a negative duration error", (value) => {
    const r = convertDuration(value);
    expect(r).toHaveProperty("opaqueReason", "negative duration");
    expect((r as { diagnostic?: { severity: string } }).diagnostic?.severity).toBe("error");
  });

  it("treats a negative zero string as zero, not negative", () => {
    expect(convertDuration("-00:00:00")).toEqual({ ms: 0 });
  });

  it.each(["--5", "5s", "1e3", "5 5", "-", ""])("still reports %j as unrecognised", (value) => {
    expectUnrecognised(value);
  });

  it("does not catch exceptions: a throwing value propagates", () => {
    const hostile = {
      get seconds(): number {
        throw new Error("boom");
      },
    };
    expect(() => convertDuration(hostile)).toThrow("boom");
  });

  it("reports a mapping with an unknown key as unrecognised", () => {
    expectUnrecognised({ hours: 1, weeks: 2 });
  });

  it("reports an empty mapping as unrecognised", () => {
    expectUnrecognised({});
  });

  it("reports a boolean as unrecognised", () => {
    expectUnrecognised(true);
  });

  it("reports null as unrecognised", () => {
    expectUnrecognised(null);
  });

  it("treats a string containing {% as a template without a diagnostic", () => {
    const r = convertDuration("{% if x %}00:00:05{% endif %}");
    expect(r).toEqual({ opaqueReason: "duration is a template" });
  });

  it("treats a string containing {{ as a template without a diagnostic", () => {
    expect(convertDuration("{{ delay }}")).toEqual({ opaqueReason: "duration is a template" });
  });

  it("converts a mapping of supported keys", () => {
    expect(convertDuration({ minutes: 1, seconds: 30 })).toEqual({ ms: 90_000 });
  });

  it("reports negative numbers and negative mapping values as errors", () => {
    for (const v of [-1, { seconds: -5 }]) {
      const r = convertDuration(v);
      expect(r).toHaveProperty("opaqueReason", "negative duration");
      expect((r as { diagnostic?: { severity: string } }).diagnostic?.severity).toBe("error");
    }
  });
});

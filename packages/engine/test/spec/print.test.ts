import { describe, expect, it } from "vitest";
import { printDuration, printMonitor, printThreshold } from "../../src/spec/print";
import type { Monitor } from "../../src/types";

describe("printMonitor prints the worked examples canonically (Req 11.1)", () => {
  it("Stability example of Req 3.3", () => {
    const m: Monitor = {
      kind: "Stability",
      entityId: "light.living",
      maxFlips: 3,
      windowMs: 600_000,
      sentence: "the house shall not light.living flip more than 3 time in 10 minutes.",
    };
    expect(printMonitor(m)).toBe(
      "THE HOUSE SHALL NOT light.living FLIP MORE THAN 3 TIMES IN 10 MINUTES",
    );
  });

  it("Invariant example of Req 4.2", () => {
    const m: Monitor = {
      kind: "Invariant",
      guard: [{ kind: "is", entityId: "binary_sensor.hall_motion", state: "on", negated: false }],
      forbidden: { entityId: "light.hall", state: "off" },
      toleranceMs: 5_000,
      sentence: "",
    };
    expect(printMonitor(m)).toBe(
      "WHILE binary_sensor.hall_motion IS on THE HOUSE SHALL NOT light.hall IS off FOR LONGER THAN 5 SECONDS",
    );
  });

  it("Response example of Req 5.2", () => {
    const m: Monitor = {
      kind: "Response",
      trigger: [{ kind: "is", entityId: "group.family", state: "not_home", negated: false }],
      required: { entityId: "lock.front_door", state: "locked" },
      withinMs: 120_000,
      sentence: "",
      range: { start: { line: 1, col: 0 }, end: { line: 1, col: 5 } },
    };
    expect(printMonitor(m)).toBe(
      "WHEN group.family IS not_home THE HOUSE SHALL lock.front_door IS locked WITHIN 2 MINUTES",
    );
  });

  it("prints IS NOT, ABOVE, BELOW and AND in a condition", () => {
    const m: Monitor = {
      kind: "Response",
      trigger: [
        { kind: "is", entityId: "person.ann", state: "home", negated: true },
        { kind: "numeric", entityId: "sensor.temp", op: "above", value: 0.000001 },
        { kind: "numeric", entityId: "sensor.hum", op: "below", value: -2.5 },
      ],
      required: { entityId: "light.hall", state: "on" },
      withinMs: 3_600_000,
      sentence: "",
    };
    expect(printMonitor(m)).toBe(
      "WHEN person.ann IS NOT home AND sensor.temp ABOVE 0.000001 AND sensor.hum BELOW -2.5 THE HOUSE SHALL light.hall IS on WITHIN 1 HOUR",
    );
  });

  it("prints TIMES even for a flip count of 1", () => {
    const m: Monitor = {
      kind: "Stability",
      entityId: "light.living",
      maxFlips: 1,
      windowMs: 60_000,
      sentence: "",
    };
    expect(printMonitor(m)).toBe(
      "THE HOUSE SHALL NOT light.living FLIP MORE THAN 1 TIMES IN 1 MINUTE",
    );
  });
});

describe("printDuration uses the largest exact unit (Req 11.2)", () => {
  it.each([
    [3_600_000, "1 HOUR"],
    [7_200_000, "2 HOURS"],
    [90_000, "90 SECONDS"],
    [60_000, "1 MINUTE"],
    [1_000, "1 SECOND"],
    [5_400_000, "90 MINUTES"],
  ])("%d ms prints %s", (ms, text) => {
    expect(printDuration(ms)).toBe(text);
  });
});

describe("printThreshold prints plain decimals without exponent (Req 11.3)", () => {
  it.each([
    [0.000001, "0.000001"],
    [-2.5, "-2.5"],
    [300, "300"],
    [1.234567890123e-7, "0.0000001234567890123"],
    [-0, "0"],
    [1e21, "1000000000000000000000"],
  ])("%s prints %s", (value, text) => {
    expect(printThreshold(value)).toBe(text);
    expect(printThreshold(value)).not.toMatch(/e/i);
  });
});

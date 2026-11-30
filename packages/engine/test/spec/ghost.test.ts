import { describe, expect, it } from "vitest";
import { ghostClassOf } from "../../src/spec/ghost";
import type { Monitor, Violation } from "../../src/types";

/** Build a Violation for `monitor` with fixed, arbitrary step/time values. */
function violation(monitor: Violation["monitor"], sentence: string): Violation {
  return { sentence, monitor, stepIndex: 3, time: 120_000 };
}

const stability: Monitor = {
  kind: "Stability",
  entityId: "light.hall",
  maxFlips: 3,
  windowMs: 60_000,
  sentence: "light.hall SHALL NOT change state more than 3 times within 1 minute.",
};

const invariant: Monitor = {
  kind: "Invariant",
  guard: [{ kind: "is", entityId: "binary_sensor.hall_motion", state: "on", negated: false }],
  forbidden: { entityId: "light.hall", state: "off" },
  toleranceMs: 0,
  sentence: "WHILE binary_sensor.hall_motion IS on, light.hall SHALL NOT be off.",
};

const response: Monitor = {
  kind: "Response",
  trigger: [{ kind: "numeric", entityId: "sensor.hall_lux", op: "below", value: 20 }],
  required: { entityId: "light.hall", state: "on" },
  withinMs: 5_000,
  sentence: "WHEN sensor.hall_lux BELOW 20, light.hall SHALL be on within 5 seconds.",
};

describe("ghostClassOf (Req 18.2)", () => {
  it("maps a Stability monitor violation to poltergeist", () => {
    expect(ghostClassOf(violation(stability, stability.sentence))).toBe("poltergeist");
  });

  it("maps the built-in oscillation monitor to poltergeist", () => {
    expect(ghostClassOf(violation("oscillation", "built-in oscillation monitor"))).toBe(
      "poltergeist",
    );
  });

  it("maps an Invariant monitor violation to phantom", () => {
    expect(ghostClassOf(violation(invariant, invariant.sentence))).toBe("phantom");
  });

  it("maps a Response monitor violation to unmet_response", () => {
    expect(ghostClassOf(violation(response, response.sentence))).toBe("unmet_response");
  });

  it("maps runaway_loop to runaway", () => {
    expect(ghostClassOf(violation("runaway_loop", "cascade bound exceeded"))).toBe("runaway");
  });
});

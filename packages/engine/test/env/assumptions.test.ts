/**
 * Unit tests for the default assumptions (task 1.6).
 * Requirement 1.7.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env/assumptions";
import { DEFAULT_CASCADE_BOUND, DEFAULT_HORIZON_MS } from "../../src/sim";
import type { Assumptions } from "../../src/types";

describe("DEFAULT_ASSUMPTIONS (Req 1.7)", () => {
  it("has the modelled default values of 03 §3.2 and §3.3", () => {
    expect(DEFAULT_ASSUMPTIONS).toEqual({
      reportIntervalMs: 2_000,
      deadbandLux: 5,
      defaultLightContributionLux: 350,
      ambientLux: { dark: 5, dusk: 80, day: 600 },
      ordering: "A-ORD-fifo",
      cascadeBound: 1_000,
      horizonMs: 24 * 60 * 60 * 1000,
      environmentEnabled: true,
    });
  });

  it("takes the cascade bound and horizon from the simulator constants", () => {
    expect(DEFAULT_ASSUMPTIONS.cascadeBound).toBe(DEFAULT_CASCADE_BOUND);
    expect(DEFAULT_ASSUMPTIONS.horizonMs).toBe(DEFAULT_HORIZON_MS);
  });

  it("is frozen, including ambientLux", () => {
    expect(Object.isFrozen(DEFAULT_ASSUMPTIONS)).toBe(true);
    expect(Object.isFrozen(DEFAULT_ASSUMPTIONS.ambientLux)).toBe(true);
  });

  it("can be spread into an overridable copy without changing the defaults", () => {
    const copy: Assumptions = { ...DEFAULT_ASSUMPTIONS, reportIntervalMs: 500, environmentEnabled: false };
    copy.deadbandLux = 10;
    expect(copy.reportIntervalMs).toBe(500);
    expect(copy.environmentEnabled).toBe(false);
    expect(copy.deadbandLux).toBe(10);
    expect(DEFAULT_ASSUMPTIONS.reportIntervalMs).toBe(2_000);
    expect(DEFAULT_ASSUMPTIONS.deadbandLux).toBe(5);
    expect(DEFAULT_ASSUMPTIONS.environmentEnabled).toBe(true);
  });
});

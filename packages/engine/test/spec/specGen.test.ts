import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Monitor, SpecCondition } from "../../src/types";
import { domainOf } from "../../src/spec/entities";
import { printThreshold } from "../../src/spec/print";
import { FIXED_STATE_DOMAINS, isFixedStateDomain } from "../../src/spec/states";
import { MAX_THRESHOLD_DIGITS, significantDigits } from "../../src/spec/threshold";
import { isEntityIdToken, isStateToken, isThresholdToken } from "../../src/spec/tokenize";
import { fcConfig } from "../helpers/fc";
import {
  DEFAULT_KNOWN,
  durationArb,
  monitorArb,
  sentenceArb,
  stripMeta,
  thresholdTextArb,
} from "./helpers/specGen";

/** Sanity checks for the spec generators (task 8.2). Round trips are tested in 8.4. */

const known = new Set(DEFAULT_KNOWN.ids);

function checkTarget(t: { entityId: string; state: string }): void {
  expect(known.has(t.entityId)).toBe(true);
  expect(isStateToken(t.state)).toBe(true);
  if (isFixedStateDomain(t.entityId)) {
    expect(FIXED_STATE_DOMAINS[domainOf(t.entityId)]).toContain(t.state);
  }
}

function checkCondition(c: SpecCondition): void {
  expect(c.length).toBeGreaterThanOrEqual(1);
  for (const a of c) {
    expect(known.has(a.entityId)).toBe(true);
    if (a.kind === "is") {
      checkTarget(a);
    } else {
      expect(isFixedStateDomain(a.entityId)).toBe(false);
      expect(Object.is(a.value, -0)).toBe(false);
      const printed = printThreshold(a.value);
      expect(isThresholdToken(printed)).toBe(true);
      expect(significantDigits(printed)).toBeLessThanOrEqual(MAX_THRESHOLD_DIGITS);
      expect(Number(printed)).toBe(a.value);
    }
  }
}

function checkDuration(ms: number): void {
  expect(Number.isSafeInteger(ms)).toBe(true);
  expect(ms).toBeGreaterThan(0);
  expect(ms % 1000).toBe(0);
}

function checkMonitor(m: Monitor): void {
  switch (m.kind) {
    case "Stability":
      expect(known.has(m.entityId)).toBe(true);
      expect(Number.isSafeInteger(m.maxFlips) && m.maxFlips >= 0).toBe(true);
      checkDuration(m.windowMs);
      break;
    case "Invariant":
      checkCondition(m.guard);
      checkTarget(m.forbidden);
      checkDuration(m.toleranceMs);
      break;
    case "Response":
      checkCondition(m.trigger);
      checkTarget(m.required);
      checkDuration(m.withinMs);
      break;
  }
}

describe("specGen", () => {
  it("default Known_Entities are Entity_ID_Tokens and cover fixed and numeric domains", () => {
    for (const id of DEFAULT_KNOWN.ids) expect(isEntityIdToken(id)).toBe(true);
    expect(DEFAULT_KNOWN.ids.some(isFixedStateDomain)).toBe(true);
    expect(DEFAULT_KNOWN.ids.some((id) => !isFixedStateDomain(id))).toBe(true);
  });

  it("200 sampled Monitors are valid and cover all three kinds", () => {
    const samples = fc.sample(monitorArb(), { numRuns: 200, seed: 42 });
    const kinds = new Set<string>();
    for (const m of samples) {
      checkMonitor(m);
      kinds.add(m.kind);
    }
    expect(kinds).toEqual(new Set(["Stability", "Invariant", "Response"]));
  });

  it("threshold texts have at most 15 Significant_Digits and stay in the normal range", () => {
    fc.assert(
      fc.property(thresholdTextArb(), (text) => {
        expect(isThresholdToken(text)).toBe(true);
        expect(significantDigits(text)).toBeLessThanOrEqual(MAX_THRESHOLD_DIGITS);
        const v = Number(text);
        expect(v === 0 || Math.abs(v) >= 2.2250738585072014e-308).toBe(true);
      }),
      fcConfig,
    );
  });

  it("durations are positive whole seconds within MAX_SAFE_INTEGER", () => {
    fc.assert(fc.property(durationArb(), (d) => checkDuration(d.ms)), fcConfig);
  });

  it("surface Sentences are single Lines whose bodies are valid Monitors", () => {
    const samples = fc.sample(sentenceArb(), { numRuns: 200, seed: 7 });
    for (const s of samples) {
      expect(/[\r\n]/.test(s.line)).toBe(false);
      checkMonitor({ ...s.body, sentence: "" } as Monitor);
    }
  });

  it("stripMeta removes range and sentence only", () => {
    const m: Monitor = {
      kind: "Stability",
      entityId: "light.hall",
      maxFlips: 3,
      windowMs: 600_000,
      sentence: "x",
      range: { start: { line: 1, col: 1 }, end: { line: 1, col: 2 } },
    };
    expect(stripMeta(m)).toEqual({ kind: "Stability", entityId: "light.hall", maxFlips: 3, windowMs: 600_000 });
  });
});

import { describe, expect, it } from "vitest";
import { evalAtom, evalCondition, stateMatches } from "../../src/spec/evalCondition";
import type { SpecAtom, SpecIsAtom, SpecNumericAtom } from "../../src/types";

const is = (entityId: string, state: string, negated = false): SpecIsAtom => ({
  kind: "is",
  entityId,
  state,
  negated,
});
const num = (entityId: string, op: "above" | "below", value: number): SpecNumericAtom => ({
  kind: "numeric",
  entityId,
  op,
  value,
});

// Absent-entity semantics (Req 12.4).
describe("evalAtom with an absent entity", () => {
  const states = { "light.hall": "on" };

  it("IS is false", () => {
    expect(evalAtom(is("light.porch", "on"), states)).toBe(false);
  });

  it("IS NOT is true", () => {
    expect(evalAtom(is("light.porch", "on", true), states)).toBe(true);
  });

  it("ABOVE and BELOW are false", () => {
    expect(evalAtom(num("sensor.temp", "above", -1e9), states)).toBe(false);
    expect(evalAtom(num("sensor.temp", "below", 1e9), states)).toBe(false);
  });

  it("treats inherited prototype keys such as constructor as absent", () => {
    const empty = {};
    expect(evalAtom(is("constructor", "on"), empty)).toBe(false);
    expect(evalAtom(is("constructor", "on", true), empty)).toBe(true);
    expect(evalAtom(num("toString", "below", 1e9), empty)).toBe(false);
    expect(stateMatches({ entityId: "constructor", state: "on" }, empty)).toBe(false);
  });
});

describe("evalAtom IS / IS NOT on a present entity", () => {
  const states = { "light.hall": "on" };

  it("matches exactly", () => {
    expect(evalAtom(is("light.hall", "on"), states)).toBe(true);
    expect(evalAtom(is("light.hall", "off"), states)).toBe(false);
    expect(evalAtom(is("light.hall", "on", true), states)).toBe(false);
    expect(evalAtom(is("light.hall", "off", true), states)).toBe(true);
  });
});

// Strict comparisons (Req 12.5, 12.6).
describe("evalAtom ABOVE / BELOW", () => {
  it("is strict: a threshold-equal value is false for both", () => {
    const states = { "sensor.temp": "20" };
    expect(evalAtom(num("sensor.temp", "above", 20), states)).toBe(false);
    expect(evalAtom(num("sensor.temp", "below", 20), states)).toBe(false);
  });

  it("compares numerically on either side of the threshold", () => {
    expect(evalAtom(num("sensor.temp", "above", 20), { "sensor.temp": "20.5" })).toBe(true);
    expect(evalAtom(num("sensor.temp", "below", 20), { "sensor.temp": "19.5" })).toBe(true);
    expect(evalAtom(num("sensor.temp", "above", 20), { "sensor.temp": "19.5" })).toBe(false);
    expect(evalAtom(num("sensor.temp", "below", 20), { "sensor.temp": "20.5" })).toBe(false);
  });

  // Non-numeric states (Req 12.7).
  it.each(["unknown", "unavailable", "nan"])("%j gives false for ABOVE and BELOW", (state) => {
    const states = { "sensor.temp": state };
    expect(evalAtom(num("sensor.temp", "above", -1e9), states)).toBe(false);
    expect(evalAtom(num("sensor.temp", "below", 1e9), states)).toBe(false);
  });
});

// Conjunction (Req 12.9).
describe("evalCondition", () => {
  const states = { "light.hall": "on", "sensor.temp": "25" };
  const a: SpecAtom = is("light.hall", "on");
  const b: SpecAtom = num("sensor.temp", "above", 20);

  it("is true when every Atom is true", () => {
    expect(evalCondition([a, b], states)).toBe(true);
  });

  it("is false when one Atom is false", () => {
    expect(evalCondition([a, num("sensor.temp", "below", 20)], states)).toBe(false);
    expect(evalCondition([is("light.hall", "off"), b], states)).toBe(false);
  });
});

describe("stateMatches", () => {
  it("is true only for a present entity in exactly the target state", () => {
    const states = { "lock.front": "unlocked" };
    expect(stateMatches({ entityId: "lock.front", state: "unlocked" }, states)).toBe(true);
    expect(stateMatches({ entityId: "lock.front", state: "locked" }, states)).toBe(false);
    expect(stateMatches({ entityId: "lock.back", state: "unlocked" }, states)).toBe(false);
  });
});

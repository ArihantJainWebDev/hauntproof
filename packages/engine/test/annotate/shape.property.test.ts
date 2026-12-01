/**
 * Properties 1, 2 and 8 (tasks 8.2, 8.3, 8.9): determinism, shape, mismatch detection.
 * Requirements 1.6, 2.2, 2.4, 2.5, 14.1, 14.6, 14.8. Generated runs are Hauntproof
 * output, not an HA result. fcConfig prints the seed and path on failure.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { annotateCounterexample } from "../../src/annotate";
import type { TraceStep } from "../../src/types";
import { envRunArb } from "../env/helpers/envHouse";
import { fcConfig } from "../helpers/fc";
import { counterexampleOf } from "./helpers/counterexample";

function hasUndefined(v: unknown): boolean {
  if (v === undefined) return true;
  if (Array.isArray(v)) return v.some(hasUndefined);
  if (typeof v === "object" && v !== null) return Object.values(v).some(hasUndefined);
  return false;
}

function finiteNumbersOnly(v: unknown): boolean {
  if (typeof v === "number") return Number.isFinite(v);
  if (Array.isArray(v)) return v.every(finiteNumbersOnly);
  if (typeof v === "object" && v !== null) return Object.values(v).every(finiteNumbersOnly);
  return true;
}

describe("Feature: causal-annotation, Property 1: determinism (Req 2.5, 14.1)", () => {
  it("two annotations of the same counterexample are deep-equal", () => {
    fc.assert(
      fc.property(envRunArb(), (run) => {
        const input = counterexampleOf(run);
        fc.pre(input.counterexample.trace.length > 0);
        const a = annotateCounterexample(input);
        const b = annotateCounterexample(counterexampleOf(run));
        expect(a.ok).toBe(true);
        expect(b).toEqual(a);
      }),
      fcConfig,
    );
  });
});

describe("Feature: causal-annotation, Property 2: shape, JSON round trip and structuredClone (Req 2.2, 2.4, 14.6)", () => {
  it("has one annotation per step and survives JSON and structuredClone unchanged", () => {
    fc.assert(
      fc.property(envRunArb(), (run) => {
        const input = counterexampleOf(run);
        const trace = input.counterexample.trace;
        fc.pre(trace.length > 0);
        const r = annotateCounterexample(input);
        if (!r.ok) throw new Error(JSON.stringify(r.error));
        const a = r.annotation;
        expect(a.steps.map((s) => [s.index, s.time, s.channel])).toEqual(trace.map((s) => [s.index, s.time, s.channel]));
        expect(hasUndefined(a)).toBe(false);
        expect(finiteNumbersOnly(a)).toBe(true);
        expect(JSON.parse(JSON.stringify(a))).toStrictEqual(a);
        expect(structuredClone(a)).toStrictEqual(a);
      }),
      fcConfig,
    );
  });
});

describe("Feature: causal-annotation, Property 8: a changed stored step gives trace_mismatch (Req 1.6, 14.8)", () => {
  it("reports the first differing index", () => {
    fc.assert(
      fc.property(envRunArb(), fc.nat(), (run, pick) => {
        const input = counterexampleOf(run);
        const trace = input.counterexample.trace;
        fc.pre(trace.length > 0);
        const k = pick % trace.length;
        const s = trace[k]!;
        const changed: TraceStep = s.cause !== undefined
          ? { ...s, cause: { ...s.cause, triggerDescription: `${s.cause.triggerDescription} (changed)` } }
          : { ...s, cause: { automationId: "__changed__", triggerIndex: 0, triggerDescription: "", conditions: [], runOutcome: "started" } };
        const mutated = trace.map((x, i) => (i === k ? changed : x));
        const r = annotateCounterexample({ ...input, counterexample: { ...input.counterexample, trace: mutated } });
        expect(r.ok).toBe(false);
        if (!r.ok) {
          expect(r.error.code).toBe("trace_mismatch");
          if (r.error.code === "trace_mismatch") expect(r.error.firstDifferentIndex).toBeLessThanOrEqual(k);
        }
      }),
      fcConfig,
    );
  });
});

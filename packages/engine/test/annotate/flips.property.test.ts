/**
 * Property 7 (task 8.8): the flip counts of all three sources equal a brute-force
 * rescan of the prefix at every step. Requirements 8.1 to 8.3, 14.7.
 * fcConfig prints the seed and path on failure.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createFlipCounter } from "../../src/annotate/flips";
import { flipOf, isAutomationFlip, isStimulusStep } from "../../src/spec/timeline";
import type { Monitor, TraceStep, Violation } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { initialStatesArb, stabilityArb, traceArb } from "../spec/helpers/traceGen";

const flipsOf = (s: TraceStep, e: string) => isAutomationFlip(s) && flipOf(s, e);

function lastStimulus(trace: readonly TraceStep[], i: number): number {
  for (let j = i; j >= 0; j -= 1) if (isStimulusStep(trace[j]!)) return j;
  return -1;
}

function reference(trace: readonly TraceStep[], i: number, v: Violation, entity: string): { count: number; runs?: number } {
  const t = trace[i]!.time;
  const m = v.monitor;
  if (m !== "oscillation" && m !== "runaway_loop" && m.kind === "Stability") {
    return { count: trace.slice(0, i + 1).filter((s) => flipsOf(s, entity) && s.time > t - m.windowMs).length };
  }
  const since = trace.slice(lastStimulus(trace, i) + 1, i + 1).filter((s) => flipsOf(s, entity));
  if (v.sentence.startsWith("Built-in loop check:")) {
    return { count: since.length, runs: new Set(since.map((s) => s.cause!.causedByStep ?? -1 - s.index)).size };
  }
  return { count: since.filter((s) => s.time > t - 60_000).length };
}

const caseArb = initialStatesArb.chain((init) =>
  fc.record({
    trace: traceArb(init),
    source: fc.constantFrom("stability" as const, "oscillation" as const, "loop_check" as const),
    stability: stabilityArb,
    pick: fc.nat(),
  }),
);

describe("Feature: causal-annotation, Property 7: flip counts equal a brute-force reference (Req 8.1 to 8.3, 14.7)", () => {
  it("holds at every step for Stability, oscillation and the loop check", () => {
    fc.assert(
      fc.property(caseArb, ({ trace, source, stability, pick }) => {
        const withEffect = trace.filter((s) => s.effect !== undefined);
        fc.pre(trace.length > 0 && (source === "stability" || withEffect.length > 0));
        const at = source === "stability" ? pick % trace.length : withEffect[pick % withEffect.length]!.index;
        const v: Violation =
          source === "stability"
            ? { sentence: (stability as Extract<Monitor, { kind: "Stability" }>).sentence, monitor: stability, stepIndex: at, time: trace[at]!.time }
            : { sentence: source === "loop_check" ? "Built-in loop check: x" : "Built-in oscillation monitor: x", monitor: "oscillation", stepIndex: at, time: trace[at]!.time };
        const entity = source === "stability" ? (stability as Extract<Monitor, { kind: "Stability" }>).entityId : trace[at]!.effect!.entityId;
        const counter = createFlipCounter(v, trace)!;
        trace.forEach((s, i) => {
          const got = counter.onStep(s);
          const want = reference(trace, i, v, entity);
          expect(got.source).toBe(source);
          expect(got.entityId).toBe(entity);
          expect(got.count).toBe(want.count);
          if (source === "loop_check") expect(got.runs).toBe(want.runs);
        });
      }),
      fcConfig,
    );
  });
});

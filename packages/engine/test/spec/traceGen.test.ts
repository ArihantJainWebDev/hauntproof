import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { TraceStep } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { refCondition, refTimeline } from "./helpers/reference";
import { caseArb, chunkSplitArb, entities, monitorsArb } from "./helpers/traceGen";

/** Sanity checks for the trace generators (task 14.2). */

function checkTrace(trace: readonly TraceStep[]): void {
  trace.forEach((s, i) => {
    expect(s.index).toBe(i);
    expect(Number.isSafeInteger(s.time) && s.time >= 0).toBe(true);
    if (i > 0) expect(s.time).toBeGreaterThanOrEqual((trace[i - 1] as TraceStep).time);
    if (s.effect !== undefined) expect(entities).toContain(s.effect.entityId);
  });
}

const caseWithSplitArb = caseArb.chain((c) =>
  chunkSplitArb(c.trace, c.observationTime).map((split) => ({ c, split })),
);

describe("traceGen", () => {
  it("generates valid Traces and Observation_Times", () => {
    fc.assert(
      fc.property(caseArb, ({ trace, observationTime }) => {
        checkTrace(trace);
        const last = trace.length === 0 ? 0 : (trace[trace.length - 1] as TraceStep).time;
        expect(observationTime).toBeGreaterThanOrEqual(last);
      }),
      fcConfig,
    );
  });

  it("chunk splits concatenate back to the Trace with valid per-chunk nows", () => {
    fc.assert(
      fc.property(caseWithSplitArb, ({ c, split }) => {
        expect(split.chunks.flat()).toEqual(c.trace);
        expect(split.nows.length).toBe(split.chunks.length);
        expect(split.nows[split.nows.length - 1]).toBe(c.observationTime);
        let prevNow = 0;
        let pos = 0;
        split.chunks.forEach((chunk, i) => {
          const now = split.nows[i] as number;
          // Every step of the chunk is ≥ the previous now; the now is ≥ the previous now
          // and ≥ the last step time so far, and ≤ the next step's time.
          for (const s of chunk) expect(s.time).toBeGreaterThanOrEqual(prevNow);
          pos += chunk.length;
          expect(now).toBeGreaterThanOrEqual(prevNow);
          if (pos > 0) expect(now).toBeGreaterThanOrEqual((c.trace[pos - 1] as TraceStep).time);
          if (pos < c.trace.length) expect(now).toBeLessThanOrEqual((c.trace[pos] as TraceStep).time);
          prevNow = now;
        });
      }),
      fcConfig,
    );
  });

  it("covers the biased features of Req 19.3 across a sample", () => {
    const samples = fc.sample(caseArb, { numRuns: 300, seed: 14 });
    const seen = new Set<string>();
    for (const { trace, monitors } of samples) {
      for (let i = 0; i < trace.length; i++) {
        const s = trace[i] as TraceStep;
        if (i > 0 && s.time === (trace[i - 1] as TraceStep).time) seen.add("same-instant");
        if (s.cause !== undefined) seen.add("cause");
        if (s.effect !== undefined && s.cause === undefined) seen.add("no-cause effect");
        if (s.effect?.old === null) seen.add("null old");
        if (s.effect !== undefined && ["unknown", "unavailable", "nan", "inf"].includes(s.effect.new)) seen.add("non-numeric");
        if (s.event.kind === "EnvCommand" && s.event.command.kind !== "Advance") seen.add("stimulus");
        if (s.event.kind === "EnvCommand" && s.event.command.kind === "Advance") seen.add("advance");
      }
      for (const m of monitors) seen.add(m.kind);
    }
    for (const f of ["same-instant", "cause", "no-cause effect", "null old", "non-numeric", "stimulus", "advance", "Stability", "Invariant", "Response"]) {
      expect(seen).toContain(f);
    }
  });

  it("covers the Invariant entry features of Req 19.6 across a sample", () => {
    const samples = fc.sample(caseArb, { numRuns: 500, seed: 19 });
    const seen = new Set<string>();
    for (const { trace, monitors, initialStates } of samples) {
      const timeline = refTimeline(trace, initialStates);
      const inForbidden = (p: number, e: string, st: string): boolean => timeline[p]!.states[e] === st && e in timeline[p]!.states;
      for (const m of monitors) {
        if (m.kind !== "Invariant") continue;
        const { entityId, state } = m.forbidden;
        if (inForbidden(0, entityId, state) && refCondition(m.guard, timeline[0]!.states)) seen.add("initially bad");
        trace.forEach((s, j) => {
          const before = inForbidden(j, entityId, state);
          const after = inForbidden(j + 1, entityId, state);
          const writes = s.effect?.entityId === entityId && s.effect.new === state;
          const tag = s.cause !== undefined ? "cause" : "no cause";
          if (after && !before) seen.add(`entry ${tag}`);
          if (writes && before) seen.add(`rewrite ${tag}`);
          if (before && after && !refCondition(m.guard, timeline[j]!.states) && refCondition(m.guard, timeline[j + 1]!.states)) {
            seen.add("guard after entry");
          }
        });
      }
    }
    for (const f of ["initially bad", "entry cause", "entry no cause", "rewrite cause", "rewrite no cause", "guard after entry"]) {
      expect(seen).toContain(f);
    }
  });

  it("monitor lists include Stability on flapped entities and lists without it", () => {
    const lists = fc.sample(monitorsArb, { numRuns: 200, seed: 3 });
    expect(lists.some((l) => l.some((m) => m.kind === "Stability" && m.entityId === "light.a"))).toBe(true);
    expect(lists.some((l) => !l.some((m) => m.kind === "Stability"))).toBe(true);
  });
});

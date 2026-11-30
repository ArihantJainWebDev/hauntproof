import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createMonitorRunner, type FeedResult, type MonitorResult } from "../../src/spec/runner";
import type { TraceStep } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { LIGHT_A, caseArb, chunkSplitArb } from "./helpers/traceGen";

// Feature: house-spec-and-monitors, Property 10: Runner rejects bad ordering without losing state
// **Validates: Requirements 17.7**
//
// After a valid prefix of feed calls, one bad call (index gap, wrong first index,
// step time going back, step time below the current Observation_Time, Observation_Time
// going back, Observation_Time below the last step's time) must return
// `kind: "error"` with a non-empty message, must not throw, and must leave
// `current()` unchanged. The runner must then accept the correct continuation and
// end with the same result as a twin runner that never saw the bad call.

type BadKind =
  | "index_gap"
  | "wrong_first_index"
  | "time_going_back"
  | "step_below_observation"
  | "now_going_back"
  | "now_below_last_step";

const BAD_KINDS: readonly BadKind[] = [
  "index_gap",
  "wrong_first_index",
  "time_going_back",
  "step_below_observation",
  "now_going_back",
  "now_below_last_step",
];

/** A synthetic state-change step, so a partially applied bad call would change state. */
function step(index: number, time: number, next: string): TraceStep {
  return {
    index,
    time,
    channel: "state",
    event: { kind: "StateChanged", entityId: LIGHT_A, old: null, new: next },
    effect: { entityId: LIGHT_A, old: null, new: next },
  };
}

interface BadCall {
  steps: TraceStep[];
  now: number;
  /** What the error message must mention. */
  mentions: RegExp;
}

/**
 * Builds a bad call of `kind` after a prefix ending at `lastIndex`, last step time
 * `lastTime` (0 if none) and Observation_Time `now`. `d` is a positive offset in ms
 * and `skip` a positive index offset.
 */
function badCall(kind: BadKind, lastIndex: number, now: number, d: number, skip: number, next: string): BadCall {
  const i = lastIndex + 1;
  switch (kind) {
    case "index_gap":
      // A good first step, then a gap inside the same call.
      return { steps: [step(i, now, next), step(i + 1 + skip, now, next)], now: now + 1000, mentions: /index/i };
    case "wrong_first_index": {
      // First index of the call is a repeat/earlier one or skips ahead.
      const bad = skip % 2 === 0 ? i + skip : i - skip;
      return { steps: [step(bad, now, next)], now: now + 1000, mentions: /index/i };
    }
    case "time_going_back":
      // Second step earlier than the first, both at or after the current Observation_Time.
      return { steps: [step(i, now + 1000, next), step(i + 1, now + 1000 - Math.min(d, 1000), next)], now: now + 2000, mentions: /time/i };
    case "step_below_observation":
      return { steps: [step(i, now - d, next)], now: now + 1000, mentions: /time/i };
    case "now_going_back":
      return { steps: [], now: now - d, mentions: /time/i };
    case "now_below_last_step":
      // The step itself is valid; the Observation_Time is below it but not below `now`.
      return { steps: [step(i, now + 1000, next)], now: now + 1000 - Math.min(d, 1000), mentions: /time/i };
  }
}

const scenarioArb = caseArb.chain((c) =>
  chunkSplitArb(c.trace, c.observationTime).chain((split) =>
    fc.record({
      c: fc.constant(c),
      split: fc.constant(split),
      // Number of chunks fed before the bad call (at least one, so an Observation_Time exists).
      prefix: fc.integer({ min: 1, max: split.chunks.length }),
      kind: fc.constantFrom(...BAD_KINDS),
      d: fc.oneof(fc.constant(1), fc.constantFrom(500, 1000), fc.integer({ min: 1, max: 100_000 })),
      skip: fc.integer({ min: 1, max: 5 }),
      next: fc.constantFrom("on", "off"),
      // Optional extra time for the empty-continuation case.
      extra: fc.constantFrom(0, 500, 60_000),
    }),
  ),
);

describe("Feature: house-spec-and-monitors, Property 10: Runner rejects bad ordering without losing state", () => {
  it("returns an error, does not throw, keeps current(), and accepts the correct continuation", () => {
    fc.assert(
      fc.property(scenarioArb, ({ c, split, prefix, kind, d, skip, next, extra }) => {
        const runner = createMonitorRunner(c.monitors, c.initialStates);
        const twin = createMonitorRunner(c.monitors, c.initialStates);

        let lastIndex = -1;
        let now = 0;
        for (let k = 0; k < prefix; k++) {
          const chunk = split.chunks[k] as TraceStep[];
          const t = split.nows[k] as number;
          expect(runner.feed(chunk, t).kind).toBe("ok");
          expect(twin.feed(chunk, t).kind).toBe("ok");
          const last = chunk[chunk.length - 1];
          if (last !== undefined) lastIndex = last.index;
          now = t;
        }

        const before: MonitorResult = structuredClone(runner.current());
        const bad = badCall(kind, lastIndex, now, d, skip, next);

        let res: FeedResult | undefined;
        let thrown: unknown;
        try {
          res = runner.feed(bad.steps, bad.now);
        } catch (e) {
          thrown = e;
        }
        expect(thrown).toBeUndefined();
        expect(res?.kind).toBe("error");
        if (res?.kind === "error") {
          expect(typeof res.message).toBe("string");
          expect(res.message.length).toBeGreaterThan(0);
          expect(res.message).toMatch(bad.mentions);
          expect(res.result).toEqual(before);
        }
        expect(runner.current()).toEqual(before);

        // The correct continuation is still accepted and matches the twin.
        for (let k = prefix; k < split.chunks.length; k++) {
          const chunk = split.chunks[k] as TraceStep[];
          const t = split.nows[k] as number;
          const r = runner.feed(chunk, t);
          expect(r.kind).toBe("ok");
          expect(twin.feed(chunk, t).kind).toBe("ok");
          now = t;
        }
        // Always one more valid call, so the continuation is non-empty even when prefix = all chunks.
        expect(runner.feed([], now + extra).kind).toBe("ok");
        expect(twin.feed([], now + extra).kind).toBe("ok");
        expect(runner.current()).toEqual(twin.current());
      }),
      fcConfig,
    );
  });
});

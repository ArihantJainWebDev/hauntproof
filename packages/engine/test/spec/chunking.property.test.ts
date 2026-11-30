import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createMonitorRunner, runMonitors, type MonitorOptions } from "../../src/spec/runner";
import { fcConfig } from "../helpers/fc";
import { caseArb, chunkSplitArb, type ChunkSplit, type MonitorCase } from "./helpers/traceGen";

// Feature: house-spec-and-monitors, Property 9: Online vs batch / chunking independence
// **Validates: Requirements 17.2, 17.3, 17.5, 17.8, 17.9, 19.4**

const seed = Date.now() ^ (Math.random() * 0x7fffffff);
// eslint-disable-next-line no-console
console.log(`[Property 9: Online vs batch / chunking independence] fast-check seed = ${seed}`);
const config = { ...fcConfig, seed };

const optionsArb: fc.Arbitrary<MonitorOptions | undefined> = fc.constantFrom<MonitorOptions | undefined>(
  undefined,
  { oscillation: true },
  { oscillation: false },
);

/** A case plus a split of its Trace whose last now is the case's Observation_Time. */
const splitCaseArb: fc.Arbitrary<{ c: MonitorCase; split: ChunkSplit; options: MonitorOptions | undefined }> =
  caseArb.chain((c) =>
    fc.record({
      c: fc.constant(c),
      split: chunkSplitArb(c.trace, c.observationTime),
      options: optionsArb,
    }),
  );

/** Feeds every chunk; asserts each feed is accepted; returns the final current(). */
function runOnline(c: MonitorCase, split: ChunkSplit, options: MonitorOptions | undefined) {
  const runner = createMonitorRunner(c.monitors, c.initialStates, options);
  split.chunks.forEach((chunk, i) => {
    const r = runner.feed(chunk, split.nows[i] as number);
    expect(r.kind, r.kind === "error" ? r.message : "").toBe("ok");
  });
  return runner.current();
}

describe("Feature: house-spec-and-monitors, Property 9: Online vs batch / chunking independence", () => {
  it("any split fed online ends equal to runMonitors at the final Observation_Time", () => {
    fc.assert(
      fc.property(splitCaseArb, ({ c, split, options }) => {
        // Generator sanity: the split covers the Trace exactly and ends at observationTime.
        expect(split.chunks.flat()).toEqual(c.trace);
        expect(split.nows[split.nows.length - 1]).toBe(c.observationTime);

        const batch = runMonitors(c.monitors, c.trace, c.initialStates, options, c.observationTime);
        const online = runOnline(c, split, options);
        expect(online).toEqual(batch);
        expect(online.first).toEqual(online.violations[0]);
        for (let i = 1; i < online.violations.length; i++) {
          const a = online.violations[i - 1]!;
          const b = online.violations[i]!;
          expect(a.time < b.time || (a.time === b.time && a.stepIndex <= b.stepIndex)).toBe(true);
        }
      }),
      config,
    );
  });

  it("whole-Trace and single-step splits both equal runMonitors", () => {
    fc.assert(
      fc.property(caseArb, optionsArb, (c, options) => {
        const batch = runMonitors(c.monitors, c.trace, c.initialStates, options, c.observationTime);
        const whole: ChunkSplit = { chunks: [c.trace], nows: [c.observationTime] };
        const single: ChunkSplit = {
          chunks: c.trace.map((s) => [s]),
          nows: c.trace.map((s, i) => (i === c.trace.length - 1 ? c.observationTime : s.time)),
        };
        expect(runOnline(c, whole, options)).toEqual(batch);
        if (c.trace.length > 0) expect(runOnline(c, single, options)).toEqual(batch);
      }),
      config,
    );
  });

  it("the same inputs given twice give deeply equal results", () => {
    fc.assert(
      fc.property(splitCaseArb, ({ c, split, options }) => {
        expect(runMonitors(c.monitors, c.trace, c.initialStates, options, c.observationTime)).toEqual(
          runMonitors(c.monitors, c.trace, c.initialStates, options, c.observationTime),
        );
        expect(runOnline(c, split, options)).toEqual(runOnline(c, split, options));
      }),
      config,
    );
  });
});

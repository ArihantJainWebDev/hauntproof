import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { runMonitors } from "../../src/spec/runner";
import type { Monitor, Violation } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { caseArb } from "./helpers/traceGen";

// Feature: house-spec-and-monitors, Property 11: At most one violation per monitor and per oscillation entity
// **Validates: Requirements 13.3, 14.8, 15.7, 16.6, 17.5, 17.6**

const seed = Date.now() ^ (Math.random() * 0x7fffffff);
// eslint-disable-next-line no-console
console.log(`[Property 11: At most one violation per monitor and per oscillation entity] fast-check seed = ${seed}`);
const config = { ...fcConfig, seed };

const OSCILLATION_SENTENCE = /^Built-in oscillation monitor: (\S+) flipped more than /;

/** Entity ID named by an oscillation Violation's sentence. */
function oscillationEntity(v: Violation): string {
  const m = OSCILLATION_SENTENCE.exec(v.sentence);
  if (m === null) throw new Error(`oscillation sentence without entity: ${JSON.stringify(v.sentence)}`);
  return m[1] as string;
}

/** Sort key (Req 17.5): spec monitors rank by list position, then oscillation by entity ID. */
interface Key {
  time: number;
  stepIndex: number;
  group: number;
  sub: number | string;
}

function keyOf(v: Violation, monitors: readonly Monitor[]): Key {
  if (v.monitor === "oscillation") {
    return { time: v.time, stepIndex: v.stepIndex, group: monitors.length, sub: oscillationEntity(v) };
  }
  // Identity lookup; a shared object at several positions ranks at its first one.
  return { time: v.time, stepIndex: v.stepIndex, group: monitors.indexOf(v.monitor as Monitor), sub: 0 };
}

function compareKeys(a: Key, b: Key): number {
  if (a.time !== b.time) return a.time - b.time;
  if (a.stepIndex !== b.stepIndex) return a.stepIndex - b.stepIndex;
  if (a.group !== b.group) return a.group - b.group;
  if (typeof a.sub === "string" && typeof b.sub === "string") return a.sub < b.sub ? -1 : a.sub > b.sub ? 1 : 0;
  return 0;
}

describe("Property 11: At most one violation per monitor and per oscillation entity", () => {
  it("each spec Monitor and each oscillation entity reports at most once; list sorted; first is the head", () => {
    fc.assert(
      fc.property(caseArb, fc.boolean(), ({ monitors, trace, initialStates, observationTime }, oscillation) => {
        const { violations, first } = runMonitors(monitors, trace, initialStates, { oscillation }, observationTime);

        // Every Violation comes from a listed Monitor (by identity) or the oscillation monitor.
        for (const v of violations) {
          if (v.monitor === "oscillation") {
            expect(oscillation).toBe(true);
          } else {
            expect(v.monitor).not.toBe("runaway_loop");
            expect(monitors.some((m) => m === v.monitor)).toBe(true);
          }
        }

        // At most one Violation per Monitor position (Req 13.3, 14.8, 15.7): a Monitor
        // object never reports more often than it occurs in the list.
        for (const m of new Set(monitors)) {
          const reported = violations.filter((v) => v.monitor === m).length;
          const occurrences = monitors.filter((x) => x === m).length;
          expect(reported).toBeLessThanOrEqual(occurrences);
        }

        // At most one oscillation Violation per entity (Req 16.6).
        const oscEntities = violations.filter((v) => v.monitor === "oscillation").map(oscillationEntity);
        expect(new Set(oscEntities).size).toBe(oscEntities.length);

        // Sorted by time, step index, then monitor order (Req 17.5).
        for (let i = 1; i < violations.length; i++) {
          const a = keyOf(violations[i - 1] as Violation, monitors);
          const b = keyOf(violations[i] as Violation, monitors);
          expect(compareKeys(a, b)).toBeLessThanOrEqual(0);
        }

        // `first` is the head of the list, or undefined when empty (Req 17.6).
        expect(first).toBe(violations[0]);
        if (violations.length === 0) expect(first).toBeUndefined();
      }),
      config,
    );
  });
});

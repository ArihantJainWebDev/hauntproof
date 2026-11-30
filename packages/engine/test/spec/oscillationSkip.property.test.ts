import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { OSCILLATION_MAX_FLIPS, OSCILLATION_WINDOW_MS } from "../../src/spec/monitors/oscillation";
import { runMonitors } from "../../src/spec/runner";
import type { Violation } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { caseArb, type MonitorCase } from "./helpers/traceGen";

// Feature: house-spec-and-monitors, Property 12: No oscillation violation for an entity with a Stability monitor
// **Validates: Requirements 16.1, 16.7**

/** The entity named by an oscillation Violation's fixed sentence (Req 16.5). */
const SENTENCE_RE = new RegExp(
  `^Built-in oscillation monitor: (\\S+) flipped more than ${OSCILLATION_MAX_FLIPS} times in ${
    OSCILLATION_WINDOW_MS / 1000
  } seconds`,
);

function entityOf(v: Violation): string {
  const m = SENTENCE_RE.exec(v.sentence);
  if (m === null) throw new Error(`oscillation Violation sentence does not name an entity: ${v.sentence}`);
  return m[1] as string;
}

function oscillationOf(violations: readonly Violation[]): Violation[] {
  return violations.filter((v) => v.monitor === "oscillation");
}

function stabilityEntitiesOf(c: MonitorCase): Set<string> {
  return new Set(c.monitors.flatMap((m) => (m.kind === "Stability" ? [m.entityId] : [])));
}

function runOscillation(c: MonitorCase, monitors: MonitorCase["monitors"]): Violation[] {
  return oscillationOf(
    runMonitors(monitors, c.trace, c.initialStates, { oscillation: true }, c.observationTime).violations,
  );
}

/** Fixed seed and size for the deterministic vacuity guard. */
const GUARD_SEED = 42;
const GUARD_RUNS = 500;

describe("Feature: house-spec-and-monitors, Property 12: No oscillation violation for an entity with a Stability monitor", () => {
  it("skips Stability entities and leaves other entities' oscillation Violations unchanged", () => {
    const seed = Date.now() ^ (Math.random() * 0x100000000);
    console.log(`[Property 12] fast-check seed: ${seed}`);

    fc.assert(
      fc.property(caseArb, (c: MonitorCase) => {
        const stabilityEntities = stabilityEntitiesOf(c);
        const full = runOscillation(c, c.monitors);
        const stripped = runOscillation(
          c,
          c.monitors.filter((m) => m.kind !== "Stability"),
        );

        // No oscillation Violation names a Stability entity (Req 16.1, 16.7).
        for (const v of full) {
          expect(stabilityEntities.has(entityOf(v))).toBe(false);
        }

        // Every other entity's oscillation Violations equal the Stability-free run's.
        const expected = stripped.filter((v) => !stabilityEntities.has(entityOf(v)));
        expect(full).toEqual(expected);
      }),
      { ...fcConfig, seed },
    );
  });

  it("the generator produces cases where the skip removes an oscillation Violation (fixed-seed vacuity guard)", () => {
    const sample = fc.sample(caseArb, { numRuns: GUARD_RUNS, seed: GUARD_SEED });
    let skippedOscillations = 0;
    for (const c of sample) {
      const stabilityEntities = stabilityEntitiesOf(c);
      const stripped = runOscillation(
        c,
        c.monitors.filter((m) => m.kind !== "Stability"),
      );
      if (stripped.some((v) => stabilityEntities.has(entityOf(v)))) skippedOscillations++;
    }
    console.log(
      `[Property 12] vacuity guard (seed ${GUARD_SEED}, ${GUARD_RUNS} cases): skipped oscillations in ${skippedOscillations}`,
    );
    expect(skippedOscillations).toBeGreaterThan(0);
  });
});

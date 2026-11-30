import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { runMonitors } from "../../src/spec/runner";
import { fcConfig } from "../helpers/fc";
import { referenceMonitors } from "./helpers/reference";
import { caseArb } from "./helpers/traceGen";

// Feature: house-spec-and-monitors, Property 8: Monitors agree with the brute-force reference (PB-12)
// **Validates: Requirements 19.1, 19.2, 19.3, 19.4, 12, 13, 14, 15, 16**

const seed = Date.now() ^ (Math.random() * 0x7fffffff);
// eslint-disable-next-line no-console
console.log(`[Property 8: Monitors agree with the brute-force reference] fast-check seed = ${seed}`);
const config = { ...fcConfig, seed };

const optionsArb = fc.constantFrom({}, { oscillation: true }, { oscillation: false });

describe("Feature: house-spec-and-monitors, Property 8: Monitors agree with the brute-force reference (PB-12)", () => {
  it("runMonitors equals referenceMonitors (violations and first), oscillation on and off", () => {
    fc.assert(
      fc.property(caseArb, ({ monitors, trace, initialStates, observationTime }) => {
        for (const options of [{}, { oscillation: false }]) {
          const actual = runMonitors(monitors, trace, initialStates, options, observationTime);
          const expected = referenceMonitors(monitors, trace, initialStates, options, observationTime);
          expect(actual).toStrictEqual(expected);
        }
      }),
      config,
    );
  });

  it("agrees over 500 runs with default Observation_Time and mixed options", () => {
    fc.assert(
      fc.property(caseArb, optionsArb, fc.boolean(), ({ monitors, trace, initialStates, observationTime }, options, useDefaultNow) => {
        const now = useDefaultNow ? undefined : observationTime;
        const actual = runMonitors(monitors, trace, initialStates, options, now);
        const expected = referenceMonitors(monitors, trace, initialStates, options, now);
        expect(actual).toStrictEqual(expected);
      }),
      { ...config, numRuns: 500 },
    );
  });

  it("is not vacuous: at least 10% of 300 sampled cases have a violation", () => {
    const cases = fc.sample(caseArb, { numRuns: 300, seed });
    let withViolation = 0;
    for (const c of cases) {
      if (referenceMonitors(c.monitors, c.trace, c.initialStates, {}, c.observationTime).violations.length > 0) {
        withViolation++;
      }
    }
    // eslint-disable-next-line no-console
    console.log(`[Property 8] ${withViolation}/300 sampled cases have at least one violation`);
    expect(withViolation).toBeGreaterThanOrEqual(30);
  });
});

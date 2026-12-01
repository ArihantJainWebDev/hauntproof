/**
 * Properties 4, 6 and 10 (tasks 8.5, 8.7, 8.11): lux agreement with the model's own
 * reports, wording, roomLux consistency. Requirements 6.2, 6.5, 7.2 to 7.4, 12.1, 14.3,
 * 14.5. Generated runs are Hauntproof output, not an HA result; lux is modelled.
 * fcConfig prints the seed and path on failure.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { annotateCounterexample } from "../../src/annotate";
import { delayEqualsIntervalRunArb, envRunArb, type EnvRun } from "../env/helpers/envHouse";
import { fcConfig } from "../helpers/fc";
import { area, inputFor, irFrom } from "./helpers/build";
import { counterexampleOf, mask, textFields, userTexts } from "./helpers/counterexample";

const FORBIDDEN = /\b(safe|safety|prove|proves|proven|guarantee|guaranteed)\b/i;
const counts = { reports: 0 };

describe("Feature: causal-annotation, Property 4: lux values match every sensor report (Req 7.2 to 7.4, 14.3)", () => {
  it("every report matches the modelled value, its delay and its last reflected change, for intervals of at least 1 ms", () => {
    fc.assert(
      fc.property(fc.oneof(envRunArb({ minIntervalMs: 1 }), delayEqualsIntervalRunArb()), (run: EnvRun) => {
        const input = counterexampleOf(run);
        fc.pre(input.counterexample.trace.length > 0);
        const r = annotateCounterexample(input);
        if (!r.ok) throw new Error(JSON.stringify(r.error));
        const steps = r.annotation.steps;
        for (const s of steps) {
          const rep = s.report;
          if (rep === undefined) continue;
          counts.reports += 1;
          expect(rep).toMatchObject({ matches: true, exact: true, delayMs: run.assumptions.reportIntervalMs });
          expect(rep.modelledLux).toBe(rep.value);
          const last = steps[rep.reflectsSteps[rep.reflectsSteps.length - 1]!]!;
          expect(last.time).toBe(s.time - run.assumptions.reportIntervalMs);
          expect(last.lux.find((l) => l.areaId === rep.areaId)!.after).toBe(rep.value);
        }
      }),
      fcConfig,
    );
    console.info(`Property 4 generator counts (information only): ${JSON.stringify(counts)}`);
  });
});

describe("Feature: causal-annotation, Property 10: roomLux changes only where a lux entry says so (Req 6.2, 6.5)", () => {
  it("roomLux equals the previous step's except for areas with a lux entry, which take its after value", () => {
    fc.assert(
      fc.property(envRunArb(), (run) => {
        const input = counterexampleOf(run);
        fc.pre(input.counterexample.trace.length > 0);
        const r = annotateCounterexample(input);
        if (!r.ok) throw new Error(JSON.stringify(r.error));
        let prev: Record<string, number | null> | undefined;
        for (const s of r.annotation.steps) {
          const expected = { ...(prev ?? Object.fromEntries(Object.keys(s.roomLux).map((k) => [k, null]))) };
          for (const l of s.lux) {
            if (Object.prototype.hasOwnProperty.call(expected, l.areaId)) {
              expect(l.before).toBe(expected[l.areaId]);
              expected[l.areaId] = l.after;
            }
          }
          // Before any SetAmbient every area is null, so a first step without entries keeps nulls.
          expect(s.roomLux).toEqual(expected);
          prev = s.roomLux;
        }
      }),
      fcConfig,
    );
  });
});

describe("Feature: causal-annotation, Property 6: no forbidden words outside User_Text (Req 12.1, 14.5)", () => {
  it("holds for generated annotations", () => {
    fc.assert(
      fc.property(envRunArb(), (run) => {
        const input = counterexampleOf(run);
        fc.pre(input.counterexample.trace.length > 0);
        const r = annotateCounterexample(input);
        if (!r.ok) throw new Error(JSON.stringify(r.error));
        const user = userTexts(input, r.annotation);
        expect(textFields(r.annotation).map((t) => mask(t, user)).filter((t) => FORBIDDEN.test(t))).toEqual([]);
      }),
      fcConfig,
    );
  });
  it("passes on a house whose own names use those words only because they are masked (fixed example)", () => {
    const ir = irFrom(`
- id: guard_lamp
  alias: Guaranteed lamp
  triggers:
    - trigger: state
      entity_id: binary_sensor.safe_room_motion
      to: "on"
  actions:
    - action: lock.lock
      target:
        entity_id: lock.safe_room
    - action: light.turn_on
      target:
        entity_id: light.safe_room
`);
    const layout = { areas: [area("safe_room", { name: "Safe room", lights: [{ entityId: "light.safe_room", contributionLux: 100 }], motionSensors: ["binary_sensor.safe_room_motion"] })] };
    const input = inputFor({ ir, layout, commands: [{ kind: "Motion", area: "safe_room", on: true }] });
    const r = annotateCounterexample(input);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    const texts = textFields(r.annotation);
    expect(texts.some((t) => /\bsafe\b|Guaranteed/i.test(t.replace(/_/g, " ")))).toBe(true);
    const user = userTexts(input, r.annotation);
    expect(texts.map((t) => mask(t, user)).filter((t) => FORBIDDEN.test(t))).toEqual([]);
  });
});

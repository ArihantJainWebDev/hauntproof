/**
 * Properties 3, 5 and 9 (tasks 8.4, 8.6, 8.10): trigger entity, exact conditions,
 * environment causes. Requirements 4.5, 4.7, 4.8, 5.3, 14.2, 14.4. Generated runs are
 * Hauntproof output, not an HA result. fcConfig prints the seed and path on failure.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { annotateCounterexample, type TraceAnnotation } from "../../src/annotate";
import { DEFAULT_ASSUMPTIONS } from "../../src/env";
import { envRunArb, type EnvRun } from "../env/helpers/envHouse";
import { fcConfig } from "../helpers/fc";
import { houseWithCommandsArb } from "../sim/helpers/commands";
import { counterexampleOf } from "./helpers/counterexample";

/** Generated houses with state, numeric_state, for: and opaque triggers, nested and opaque conditions. */
const runArb: fc.Arbitrary<EnvRun> = fc
  .record({ hc: houseWithCommandsArb(), seed: fc.integer({ min: 0, max: 0x7fffffff }) })
  .map(({ hc, seed }) => ({ house: hc.house, commands: hc.commands, seed, assumptions: { ...DEFAULT_ASSUMPTIONS } }));

const counts = { automationSteps: 0, opaque: 0, forWaits: 0, envWrites: 0 };

function annotate(run: EnvRun): TraceAnnotation | undefined {
  const input = counterexampleOf(run);
  if (input.counterexample.trace.length === 0) return undefined;
  const r = annotateCounterexample(input);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.annotation;
}

describe("Feature: causal-annotation, Property 3: the trigger text names an entity that changed at or before the step (Req 4.5, 14.2)", () => {
  it("holds for every non-opaque automation step", () => {
    fc.assert(
      fc.property(fc.oneof(runArb, envRunArb()), (run) => {
        const a = annotate(run);
        fc.pre(a !== undefined);
        for (const s of a!.steps) {
          const auto = s.automation;
          if (auto === undefined) continue;
          counts.automationSteps += 1;
          if (auto.triggerKind === "opaque") {
            counts.opaque += 1;
            expect(auto.triggerEntityId).toBeNull();
            continue;
          }
          if (auto.triggerText.includes("(for: ")) counts.forWaits += 1;
          const e = auto.triggerEntityId;
          expect(e).not.toBeNull();
          expect(auto.triggerText).toContain(e!);
          expect(s.line).toContain(e!);
          expect(a!.steps.slice(0, s.index + 1).some((x) => x.effect?.entityId === e)).toBe(true);
        }
      }),
      fcConfig,
    );
    console.info(`Property 3 generator counts (information only): ${JSON.stringify(counts)}`);
  });
});

describe("Feature: causal-annotation, Property 5: condition results pair exactly (Req 4.7, 4.8, 14.4)", () => {
  it("every automation step has conditionsExact and the trigger text needs no fallback", () => {
    fc.assert(
      fc.property(fc.oneof(runArb, envRunArb()), (run) => {
        const a = annotate(run);
        fc.pre(a !== undefined);
        for (const s of a!.steps) if (s.automation !== undefined) expect(s.automation.conditionsExact).toBe(true);
        expect(a!.notes.filter((n) => n.includes("stored"))).toEqual([]);
      }),
      fcConfig,
    );
  });
});

describe("Feature: causal-annotation, Property 9: environment causes (Req 5.3)", () => {
  it("every state step without a cause points to an earlier env or sensor step at the same time", () => {
    fc.assert(
      fc.property(fc.oneof(runArb, envRunArb()), (run) => {
        const a = annotate(run);
        fc.pre(a !== undefined);
        for (const s of a!.steps) {
          const c = s.effect?.cause;
          if (c === undefined || c.kind === "automation") continue;
          if (c.kind === "environment") {
            counts.envWrites += 1;
            const src = a!.steps[c.step]!;
            expect(c.step).toBeLessThan(s.index);
            expect(src.time).toBe(s.time);
            expect(["env", "sensor"]).toContain(src.channel);
            for (const between of a!.steps.slice(c.step + 1, s.index)) expect(["env", "sensor"]).not.toContain(between.channel);
          } else {
            const earlier = a!.steps.slice(0, s.index).filter((x) => x.time === s.time);
            expect(earlier.some((x) => x.channel === "env" || x.channel === "sensor")).toBe(false);
          }
        }
      }),
      fcConfig,
    );
  });
});

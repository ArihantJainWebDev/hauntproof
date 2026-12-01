import { parseAutomations, simulate, type Finding, type TraceStep } from "@hauntproof/engine";
import { describe, expect, it } from "vitest";
import { flipsUpTo, flippedEntity, parseHeroTrace } from "../src/features/landing/heroTrace";
import { cycleEvidence } from "../src/features/replay/twinModel";
import { parseLayout, sampleById } from "../src/samples";

/**
 * Regression (found by Kiro, 1 Dec): the twin's flip counter counted every
 * change of the entity, including manual toggles, while the Stability and
 * oscillation monitors count only automation flips (steps with a cause). The
 * counter could then disagree with the finding it illustrates.
 */
function hallwayTrace(): TraceStep[] {
  const sample = sampleById("hollow-house");
  const layout = sample ? parseLayout(sample.layout) : null;
  if (!sample || !layout) throw new Error("hollow-house sample missing");
  // Real simulator: hallway-motion-light turns light.hallway on, then a person switches it off by hand.
  const result = simulate(parseAutomations(sample.yaml), [
    { kind: "Motion", area: "hallway", on: true },
    { kind: "ManualToggle", light: "light.hallway" },
  ], { seed: 42, layout });
  return result.trace;
}

function stabilityFinding(trace: TraceStep[], entityId: string): Finding {
  // Only the fields cycleEvidence reads are meaningful here.
  return {
    id: "test",
    ghostClass: "poltergeist",
    title: "test",
    involvedAutomationIds: [],
    violation: { monitor: { kind: "Stability", entityId, maxFlips: 10, windowMs: 60_000 }, stepIndex: trace.length - 1 },
    counterexample: { trace },
  } as unknown as Finding;
}

describe("bugfix: the flip counter counts only automation flips, as the monitors do", () => {
  it("the trace has one automation flip and one manual flip of light.hallway", () => {
    const flips = hallwayTrace().filter((step) => step.effect?.entityId === "light.hallway" && step.effect.old !== null && step.effect.old !== step.effect.new);
    expect(flips.map((step) => (step.cause ? "automation" : "manual"))).toEqual(["automation", "manual"]);
  });

  it("cycleEvidence counts 1, not 2", () => {
    const trace = hallwayTrace();
    expect(cycleEvidence(stabilityFinding(trace, "light.hallway"), trace, trace.length - 1)?.flips).toBe(1);
  });

  it("the hero's flip count ignores the manual toggle too", () => {
    const trace = hallwayTrace();
    expect(flipsUpTo(trace, "light.hallway", trace.length - 1)).toBe(1);
    const hero = parseHeroTrace({ trace });
    expect(hero && flippedEntity(hero)).toBe("light.hallway");
  });
});

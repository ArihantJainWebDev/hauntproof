import { describe, expect, it } from "vitest";
import { parseLayout, sampleName, samples } from "../src/samples";
import { LUX_FLIPS_TO_VIOLATE, mockLuxLoopFinding, mockSlowLuxLoop } from "../src/services/mock/fixtures";

describe("sample discovery (fixtures/samples/*)", () => {
  it("names folders the way sample-houses D-4 expects", () => {
    expect(sampleName("hollow-house")).toBe("Hollow House");
    expect(sampleName("quiet-house")).toBe("Quiet House");
  });

  it("lists every bundled house with all three files, sorted, each with a valid layout", () => {
    expect(samples.map((s) => s.id)).toEqual([...samples.map((s) => s.id)].sort());
    expect(samples.some((s) => s.id === "hollow-house")).toBe(true);
    for (const sample of samples) {
      expect(sample.yaml.length, sample.id).toBeGreaterThan(0);
      expect(parseLayout(sample.layout), sample.id).not.toBeNull();
    }
  });
});

/** Automation flips of light.living_room inside any 60 s window, maximum. */
function maxFlipsPerMinute(times: number[]) {
  return Math.max(0, ...times.map((t) => times.filter((u) => u >= t && u < t + 60_000).length));
}

describe("mock data matches the house rule", () => {
  const flipTimes = (trace: ReturnType<typeof mockSlowLuxLoop>["trace"]) =>
    trace.filter((s) => s.cause && s.effect?.entityId === "light.living_room").map((s) => s.time);

  it("the lux-loop finding breaks FLIP MORE THAN 10 TIMES IN 1 minute at its last step", () => {
    const finding = mockLuxLoopFinding(42);
    const times = flipTimes(finding.counterexample.trace);
    expect(times).toHaveLength(LUX_FLIPS_TO_VIOLATE);
    expect(maxFlipsPerMinute(times)).toBeGreaterThan(10);
    expect(finding.violation.sentence).toBe("THE HOUSE SHALL NOT light.living_room FLIP MORE THAN 10 TIMES IN 1 minute");
    expect(finding.violation.stepIndex).toBe(finding.counterexample.trace.length - 1);
  });

  it("the slowed for: loop does not break the 1-minute rule, so its persisting ghost cites the loop check", () => {
    const slow = mockSlowLuxLoop(42);
    expect(maxFlipsPerMinute(flipTimes(slow.trace))).toBeLessThanOrEqual(10);
    expect(slow.violation.sentence).not.toContain("FLIP MORE THAN");
  });
});

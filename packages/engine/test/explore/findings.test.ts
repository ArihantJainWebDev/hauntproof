/**
 * Findings (task 5.4). Requirements 8.1 to 8.6, 10.6.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env";
import { buildFinding, GHOST_LABEL, mergeFindings, type StoredFinding } from "../../src/explore/findings";
import type { Monitor, TraceStep, Violation } from "../../src/types";
import { automationStep, link, stateStep } from "./helpers/steps";

const TRACE: TraceStep[] = [
  automationStep(0, 0, link("A")),
  stateStep(1, 0, "light.x", "off", "on", link("A", 0)),
  automationStep(2, 2_000, link("B")),
  stateStep(3, 2_000, "light.x", "on", "off", link("B", 2)),
];

const STABILITY: Monitor = { kind: "Stability", entityId: "light.x", maxFlips: 1, windowMs: 60_000, sentence: "s" };
const INVARIANT: Monitor = {
  kind: "Invariant",
  guard: [],
  forbidden: { entityId: "light.x", state: "off" },
  toleranceMs: 0,
  sentence: "i",
};
const RESPONSE: Monitor = { kind: "Response", trigger: [], required: { entityId: "lock.d", state: "locked" }, withinMs: 1, sentence: "r" };

function stored(monitor: Violation["monitor"], source: StoredFinding["source"], monitorKey: string, entity: string): StoredFinding {
  const violation: Violation = { sentence: `sentence for ${monitorKey}`, monitor, stepIndex: 3, time: 2_000 };
  const key = { monitorKey, entity };
  return {
    key,
    keyString: `${monitorKey}@${entity}`,
    source,
    counterexample: { seed: 42, path: "fcx1|0|A|k", commands: [], trace: TRACE, violation, assumptions: DEFAULT_ASSUMPTIONS },
  };
}

describe("buildFinding (Req 8.2, 8.3)", () => {
  it.each<[string, StoredFinding, string, string]>([
    ["Stability", stored(STABILITY, "runner", "spec:0", "light.x"), "poltergeist", "Poltergeist on light.x"],
    ["oscillation", stored("oscillation", "runner", "oscillation", "light.x"), "poltergeist", "Poltergeist on light.x"],
    ["loop check", stored("oscillation", "loop", "loop", "light.x"), "poltergeist", "Poltergeist on light.x"],
    ["Invariant", stored(INVARIANT, "runner", "spec:1", "light.x"), "phantom", "Phantom on light.x"],
    ["Response", stored(RESPONSE, "runner", "spec:2", "lock.d"), "unmet_response", "Unmet response on lock.d"],
    ["runaway", stored("runaway_loop", "runaway", "runaway", "A,B"), "runaway", "Runaway loop: A, B"],
  ])("%s: ghost class, id and title", (_name, s, ghostClass, title) => {
    const f = buildFinding(s);
    expect(f.ghostClass).toBe(ghostClass);
    expect(f.id).toBe(`${ghostClass}:${s.keyString}`);
    expect(f.title).toBe(title);
    expect(f.violation).toBe(s.counterexample.violation);
    expect(f.counterexample).toBe(s.counterexample);
  });

  it("fills involvedAutomationIds from the causal chain and the entity's writers", () => {
    expect(buildFinding(stored(STABILITY, "runner", "spec:0", "light.x")).involvedAutomationIds).toEqual(["A", "B"]);
    expect(buildFinding(stored(INVARIANT, "runner", "spec:1", "light.x")).involvedAutomationIds).toEqual(["B"]);
  });

  it("has a label for every ghost class", () => {
    expect(GHOST_LABEL).toEqual({
      poltergeist: "Poltergeist",
      phantom: "Phantom",
      unmet_response: "Unmet response",
      runaway: "Runaway loop",
    });
  });
});

describe("mergeFindings (Req 8.5, 8.6, 10.6)", () => {
  it("keeps discovery order", () => {
    const list = [
      stored(INVARIANT, "runner", "spec:1", "light.x"),
      stored("runaway_loop", "runaway", "runaway", "A,B"),
      stored(RESPONSE, "runner", "spec:2", "lock.d"),
    ];
    expect(mergeFindings(list).map((f) => f.id)).toEqual([
      "phantom:spec:1@light.x",
      "runaway:runaway@A,B",
      "unmet_response:spec:2@lock.d",
    ]);
  });

  it("keeps a loop-check finding when no other finding shares its entity", () => {
    const list = [stored("oscillation", "loop", "loop", "light.x"), stored(RESPONSE, "runner", "spec:2", "lock.d")];
    expect(mergeFindings(list).map((f) => f.id)).toEqual(["poltergeist:loop@light.x", "unmet_response:spec:2@lock.d"]);
  });

  it("drops a loop-check finding when another finding shares its entity, found before or after it", () => {
    const loop = stored("oscillation", "loop", "loop", "light.x");
    const flip = stored(STABILITY, "runner", "spec:0", "light.x");
    expect(mergeFindings([loop, flip]).map((f) => f.id)).toEqual(["poltergeist:spec:0@light.x"]);
    expect(mergeFindings([flip, loop]).map((f) => f.id)).toEqual(["poltergeist:spec:0@light.x"]);
  });

  it("gives no findings for no stored counterexamples", () => {
    expect(mergeFindings([])).toEqual([]);
  });
});

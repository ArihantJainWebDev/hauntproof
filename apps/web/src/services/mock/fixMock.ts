// MOCK DATA for UI development only. Not an engine result. HP_MOCK_MARKER
import type { Budget, Finding, FixResult, IR } from "@hauntproof/engine";
import type { FixService } from "../types";
import { mockAssumptions, mockBound, mockSlowLuxLoop } from "./fixtures";

const HYSTERESIS_DIFF = [
  "--- automations.yaml",
  "+++ automations.yaml",
  "@@ -23,3 +23,3 @@",
  "     - platform: numeric_state",
  "       entity_id: sensor.living_room_lux",
  "-      above: 300",
  "+      above: 1000",
].join("\n");

const FOR_DIFF = [
  "--- automations.yaml",
  "+++ automations.yaml",
  "@@ -23,3 +23,4 @@",
  "     - platform: numeric_state",
  "       entity_id: sensor.living_room_lux",
  "       above: 300",
  "+      for: \"00:00:30\"",
].join("\n");

function freshBound(budget: Budget) {
  return mockBound(budget, { seeds: [budget.seed, budget.seed + 1, budget.seed + 2, budget.seed + 3] });
}

/** Mock fix proposals for the mock lux-loop finding. Other findings get none. */
export function mockFixResults(finding: Finding, ir: IR, budget: Budget): FixResult[] {
  if (finding.id !== "mock-lux-loop") return [];
  return [
    {
      findingId: finding.id,
      template: "hysteresis",
      patchedIr: ir,
      diff: HYSTERESIS_DIFF,
      rationale: "The off threshold sits above the brightest the room gets with this light on: daylight 600 lx plus the light's own 350 lx plus a 50 lx margin.",
      assumes: ["Daylight ambient level is at most 600 lx.", "light.living_room adds 350 lx to the living room."],
      replayedOriginal: { kind: "no_violation_in_bound" },
      outcome: { kind: "no_violation_in_bound" },
      bound: freshBound(budget),
      assumptions: mockAssumptions,
    },
    {
      findingId: finding.id,
      template: "for_stabilisation",
      patchedIr: ir,
      diff: FOR_DIFF,
      rationale: "Waiting 30 s before switching off filters out short spikes.",
      assumes: ["The lux sensor keeps reporting while the light is on."],
      replayedOriginal: { kind: "ghost_persists", counterexample: mockSlowLuxLoop(budget.seed) },
      outcome: { kind: "ghost_persists", counterexample: mockSlowLuxLoop(budget.seed + 1) },
      bound: freshBound(budget),
      assumptions: mockAssumptions,
    },
  ];
}

export const fixMock: FixService = {
  available: true,
  isMock: true,
  propose: (finding, ir, _spec, budget) => new Promise((resolve) => {
    window.setTimeout(() => resolve(mockFixResults(finding, ir, budget)), 240);
  }),
};

// MOCK DATA for UI development only. Not an engine result. HP_MOCK_MARKER
import type { Budget, Finding, FixProposal, FixReport, IR, ProposalEntry, ReverifyOutcome } from "@hauntproof/engine";
import type { FixEvent, FixRequest, FixService } from "../types";
import { mockAssumptions, mockBound, mockSlowLuxLoop } from "./fixtures";
const HYSTERESIS_DIFF = [
  "--- a/automations.yaml",
  "+++ b/automations.yaml",
  "@@ -26,3 +26,3 @@",
  "     - trigger: numeric_state",
  "       entity_id: sensor.living_room_lux",
  "-      above: 300",
  "+      above: 1000",
].join("\n");
const FOR_DIFF = [
  "--- a/automations.yaml",
  "+++ b/automations.yaml",
  "@@ -26,3 +26,4 @@",
  "     - trigger: numeric_state",
  "       entity_id: sensor.living_room_lux",
  "       above: 300",
  "+      for: \"00:00:30\"",
].join("\n");
const REVERIFY_SEEDS = (budget: Budget) => [budget.seed, budget.seed + 1, budget.seed + 2, budget.seed + 3];
function proposal(finding: Finding, ir: IR, yaml: string, templateName: "hysteresis" | "for_stabilisation"): FixProposal {
  const hysteresis = templateName === "hysteresis";
  return {
    templateName,
    template: templateName,
    applicable: true,
    target: { automationId: finding.involvedAutomationIds[0] ?? "mock", triggerIndexes: [0] },
    patchedYaml: yaml,
    patchedIr: ir,
    diff: hysteresis ? HYSTERESIS_DIFF : FOR_DIFF,
    rationale: hysteresis
      ? "The off threshold sits above the brightest the room gets with this light on: daylight 600 lx plus the light's own 350 lx plus a 50 lx margin."
      : "Waiting 30 s before switching off filters out short spikes.",
    assumes: hysteresis
      ? ["Daylight ambient level is at most 600 lx.", "light.living_room adds 350 lx to the living room."]
      : ["The lux sensor keeps reporting while the light is on."],
  };
}
function report(finding: Finding, p: FixProposal, budget: Budget, replayed: ReverifyOutcome, fresh: ReverifyOutcome): FixReport {
  const bound = mockBound(budget, { sequences: budget.numRuns * 4, seeds: REVERIFY_SEEDS(budget) });
  const sentence = finding.violation.sentence;
  return {
    fixResult: { findingId: finding.id, template: p.template, patchedIr: p.patchedIr, diff: p.diff, rationale: p.rationale, assumes: p.assumes, replayedOriginal: replayed, outcome: fresh.kind === "no_violation_in_bound" ? replayed : fresh, bound, assumptions: mockAssumptions },
    templateName: p.templateName,
    patchedYaml: p.patchedYaml,
    freshOutcome: fresh,
    replayDivergence: null,
    preExistingGhosts: [],
    newGhosts: [],
    verdictText: fresh.kind === "no_violation_in_bound"
      ? `No violation of ${sentence} in ${bound.sequences} sequences of ≤${bound.maxCommands} events (seed ${budget.seed} + 3 fresh seeds), under these assumptions.`
      : `Ghost persists. Violated: ${sentence}. Explored bound: ${bound.sequences} sequences of ≤${bound.maxCommands} events (seed ${budget.seed} + 3 fresh seeds).`,
    reverifySeeds: REVERIFY_SEEDS(budget),
    originalSeed: finding.counterexample.seed,
    originalPath: finding.counterexample.path,
  };
}
const notApplicable = (templateName: ProposalEntry["templateName"], reason: string): ProposalEntry => ({ templateName, applicable: false, reason });
/** The scripted mock check: proposals, then one report per applicable template, then done. */
export function mockFixEvents(request: FixRequest): FixEvent[] {
  const { finding, ir, yaml, budget } = request;
  if (finding.id !== "mock-lux-loop") {
    const reason = "Mock data: no template applies to this mock ghost.";
    return [{ kind: "proposals", entries: [notApplicable("restart_mode", reason), notApplicable("hysteresis", reason), notApplicable("for_stabilisation", reason), notApplicable("motion_clear_off", reason)] }, { kind: "done" }];
  }
  const hysteresis = proposal(finding, ir, yaml, "hysteresis");
  const forStab = proposal(finding, ir, yaml, "for_stabilisation");
  const totalRuns = budget.numRuns * 4;
  return [
    {
      kind: "proposals",
      entries: [
        notApplicable("restart_mode", "Mock data: restart_mode needs an involved automation in mode: single with a delay action."),
        hysteresis,
        forStab,
        notApplicable("motion_clear_off", "Mock data: motion_clear_off needs an involved automation triggered by a motion sensor."),
      ],
    },
    { kind: "progress", templateName: "hysteresis", progress: { sequences: totalRuns / 2, seedIndex: 1, totalRuns } },
    { kind: "report", templateName: "hysteresis", report: report(finding, hysteresis, budget, { kind: "no_violation_in_bound" }, { kind: "no_violation_in_bound" }) },
    { kind: "progress", templateName: "for_stabilisation", progress: { sequences: totalRuns / 2, seedIndex: 1, totalRuns } },
    {
      kind: "report",
      templateName: "for_stabilisation",
      report: report(finding, forStab, budget, { kind: "ghost_persists", counterexample: mockSlowLuxLoop(budget.seed) }, { kind: "ghost_persists", counterexample: mockSlowLuxLoop(budget.seed + 1) }),
    },
    { kind: "done" },
  ];
}
export const fixMock: FixService = {
  available: true,
  isMock: true,
  start(request, onEvent) {
    const events = mockFixEvents(request);
    const timers = events.map((event, i) => window.setTimeout(() => onEvent(event), 240 + i * 40));
    return { cancel: () => timers.forEach((t) => window.clearTimeout(t)) };
  },
};

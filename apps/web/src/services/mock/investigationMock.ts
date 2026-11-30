// MOCK DATA for UI development only. Not an engine result. HP_MOCK_MARKER
import type { Budget, IR } from "@hauntproof/engine";
import type { InvestigationEvent, InvestigationService, MockControls } from "../types";
import { HP_MOCK_MARKER, MOCK_ENGINE_VERSION, mockAssumptions, mockBound, mockLayout, mockLuxLoopFinding, mockPhantomFinding } from "./fixtures";

export const MOCK_SCENARIOS = ["findings", "zero", "timeout", "failure", "slow"] as const;
export type MockScenario = (typeof MOCK_SCENARIOS)[number];

const isScenario = (value: string): value is MockScenario => (MOCK_SCENARIOS as readonly string[]).includes(value);

interface ScriptStep {
  atMs: number;
  event: InvestigationEvent;
}

function script(scenario: MockScenario, ir: IR, budget: Budget): ScriptStep[] {
  const progress = (atMs: number, sequences: number): ScriptStep => ({ atMs, event: { kind: "progress", sequences: Math.min(sequences, budget.numRuns), elapsedMs: atMs } });
  const done = (atMs: number, withFindings: boolean): ScriptStep => ({
    atMs,
    event: {
      kind: "done",
      result: {
        findings: withFindings && ir.automations.length > 0 ? [mockLuxLoopFinding(budget.seed), mockPhantomFinding(budget.seed)] : [],
        bound: mockBound(budget),
        budget,
        assumptions: mockAssumptions,
        layout: mockLayout,
        coverage: ir.coverage,
        engineVersion: MOCK_ENGINE_VERSION,
      },
    },
  });
  switch (scenario) {
    case "findings":
      return [progress(180, 120), progress(320, 260), done(480, true)];
    case "zero":
      return [progress(180, 150), progress(320, budget.numRuns), done(480, false)];
    case "timeout":
      return [
        progress(200, 61),
        progress(400, 137),
        { atMs: 600, event: { kind: "timeout", bound: mockBound(budget, { sequences: 137, timedOut: true }), assumptions: mockAssumptions } },
      ];
    case "failure":
      return [progress(200, 40), { atMs: 400, event: { kind: "failed", message: "Mock failure scenario: the worker stopped responding." } }];
    case "slow":
      return [...Array.from({ length: 20 }, (_, i) => progress(250 * (i + 1), 15 * (i + 1))), done(5250, true)];
  }
}

/**
 * Scripted investigation for UI development and tests. Events are emitted on
 * timers; `cancel` clears every pending timer synchronously, so no event
 * arrives after it.
 */
export function createMockInvestigationService(initial: MockScenario = "findings"): InvestigationService & { controls: MockControls } {
  let scenario: MockScenario = initial;
  const controls: MockControls = {
    marker: HP_MOCK_MARKER,
    scenarios: MOCK_SCENARIOS,
    getScenario: () => scenario,
    setScenario(next) {
      if (isScenario(next)) scenario = next;
    },
  };
  return {
    available: true,
    isMock: true,
    engineVersion: MOCK_ENGINE_VERSION,
    controls,
    start(ir, _spec, _layout, budget, onEvent) {
      const timers = script(scenario, ir, budget).map(({ atMs, event }) => window.setTimeout(() => onEvent(event), atMs));
      return {
        cancel() {
          for (const timer of timers) window.clearTimeout(timer);
        },
      };
    },
  };
}

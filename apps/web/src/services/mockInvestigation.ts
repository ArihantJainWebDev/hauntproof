import type {
  Assumptions,
  Budget,
  Coverage,
  EnvCommand,
  Finding,
  IR,
  InvestigationResult,
  Layout,
  TraceStep,
} from "@hauntproof/engine";

// MOCK DATA for UI development only. Not an engine result. HP_MOCK_MARKER

const assumptions: Assumptions = {
  reportIntervalMs: 2000,
  deadbandLux: 5,
  defaultLightContributionLux: 350,
  ambientLux: { dark: 5, dusk: 80, day: 600 },
  ordering: "A-ORD-fifo",
  cascadeBound: 1000,
  horizonMs: 24 * 60 * 60 * 1000,
  environmentEnabled: true,
};

const command: EnvCommand = { kind: "Motion", area: "living_room", on: true };
const trace: TraceStep[] = [
  { index: 0, time: 0, channel: "env", event: { kind: "EnvCommand", command }, effect: { entityId: "binary_sensor.living_room_motion", old: "off", new: "on" } },
  { index: 1, time: 4, channel: "automation", event: { kind: "StateChanged", entityId: "light.living_room", old: "off", new: "on" }, effect: { entityId: "light.living_room", old: "off", new: "on" }, lux: { area: "living_room", old: 5, new: 355 }, cause: { automationId: "dark-motion-light", triggerIndex: 0, triggerDescription: "state binary_sensor.living_room_motion crossed to on", conditions: [{ description: "binary_sensor.living_room_motion is on", passed: true }], runOutcome: "started", causedByStep: 0 } },
  { index: 2, time: 2004, channel: "sensor", event: { kind: "SensorReport", entityId: "sensor.living_room_lux", value: 355 }, lux: { area: "living_room", old: 5, new: 355 }, cause: { automationId: "bright-light-off", triggerIndex: 0, triggerDescription: "numeric_state sensor.living_room_lux crossed above 300", conditions: [], runOutcome: "started", causedByStep: 1 } },
  { index: 3, time: 2006, channel: "automation", event: { kind: "StateChanged", entityId: "light.living_room", old: "on", new: "off" }, effect: { entityId: "light.living_room", old: "on", new: "off" }, lux: { area: "living_room", old: 355, new: 5 }, cause: { automationId: "bright-light-off", triggerIndex: 0, triggerDescription: "numeric_state sensor.living_room_lux crossed above 300", conditions: [], runOutcome: "started", causedByStep: 2 } },
  { index: 4, time: 4006, channel: "sensor", event: { kind: "SensorReport", entityId: "sensor.living_room_lux", value: 5 }, lux: { area: "living_room", old: 355, new: 5 }, cause: { automationId: "dark-motion-light", triggerIndex: 1, triggerDescription: "numeric_state sensor.living_room_lux crossed below 50", conditions: [{ description: "binary_sensor.living_room_motion is on", passed: true }], runOutcome: "started", causedByStep: 3 } },
];

const emptyBound = (budget: Budget) => ({ sequences: budget.numRuns, maxCommands: budget.maxCommands, seeds: [budget.seed], timedOut: false });

export function startMockInvestigation(ir: IR, budget: Budget, onEvent: (event: { kind: "progress"; sequences: number; elapsedMs: number } | { kind: "done"; result: InvestigationResult }) => void) {
  let cancelled = false;
  const timer = window.setTimeout(() => {
    if (cancelled) return;
    onEvent({ kind: "progress", sequences: Math.min(120, budget.numRuns), elapsedMs: 142 });
    window.setTimeout(() => {
      if (cancelled) return;
      const layout: Layout = { areas: [{ id: "living_room", name: "Living room", lights: [{ entityId: "light.living_room", contributionLux: 350 }], luxSensors: ["sensor.living_room_lux"], motionSensors: ["binary_sensor.living_room_motion"], doors: [] }] };
      const finding: Finding = { id: "mock-lux-loop", ghostClass: "poltergeist", title: "Living room light feeds its own lux sensor", violation: { sentence: "THE HOUSE SHALL NOT light.living_room FLIP MORE THAN 3 TIMES IN 10 minutes.", monitor: "oscillation", stepIndex: 4, time: 4006 }, involvedAutomationIds: ["dark-motion-light", "bright-light-off"], counterexample: { seed: budget.seed, path: "mock:ui-preview", commands: [command], trace, violation: { sentence: "THE HOUSE SHALL NOT light.living_room FLIP MORE THAN 3 TIMES IN 10 minutes.", monitor: "oscillation", stepIndex: 4, time: 4006 }, locallyMinimal: true, assumptions } };
      onEvent({ kind: "done", result: { findings: ir.automations.length > 0 ? [finding] : [], bound: emptyBound(budget), budget, assumptions, layout, coverage: ir.coverage, engineVersion: "mock-ui-preview" } });
    }, 320);
  }, 180);
  return { cancel: () => { cancelled = true; window.clearTimeout(timer); } };
}

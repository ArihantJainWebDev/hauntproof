// MOCK DATA for UI development only. Not an engine result. HP_MOCK_MARKER
import type {
  Assumptions,
  Budget,
  Counterexample,
  EnvCommand,
  ExploredBound,
  Finding,
  Layout,
  Monitor,
  TraceStep,
} from "@hauntproof/engine";

/** Kept as a runtime string so it survives minification; the build scan looks for it. */
export const HP_MOCK_MARKER = "HP_MOCK_MARKER";
export const MOCK_ENGINE_VERSION = "mock-ui-preview";
export const MOCK_PATH_PREFIX = "mock:";

export const mockAssumptions: Assumptions = {
  reportIntervalMs: 2000,
  deadbandLux: 5,
  defaultLightContributionLux: 350,
  ambientLux: { dark: 5, dusk: 80, day: 600 },
  ordering: "A-ORD-fifo",
  cascadeBound: 1000,
  horizonMs: 24 * 60 * 60 * 1000,
  environmentEnabled: true,
};

export const mockLayout: Layout = {
  areas: [
    {
      id: "living_room",
      name: "Living room",
      lights: [{ entityId: "light.living_room", contributionLux: 350 }],
      luxSensors: ["sensor.living_room_lux"],
      motionSensors: ["binary_sensor.living_room_motion"],
      doors: [],
    },
  ],
};

const motionOn: EnvCommand = { kind: "Motion", area: "living_room", on: true };

const LUX_SENTENCE = "THE HOUSE SHALL NOT light.living_room FLIP MORE THAN 3 TIMES IN 10 minutes.";
const PHANTOM_SENTENCE = "WHILE binary_sensor.living_room_motion IS on, light.living_room SHALL be on.";

const darkTrigger = (index: number, description: string, causedByStep: number): TraceStep["cause"] => ({
  automationId: "dark-motion-light",
  triggerIndex: index,
  triggerDescription: description,
  conditions: [{ description: "binary_sensor.living_room_motion is on", passed: true }],
  runOutcome: "started",
  causedByStep,
});

const brightTrigger = (causedByStep: number): TraceStep["cause"] => ({
  automationId: "bright-light-off",
  triggerIndex: 0,
  triggerDescription: "numeric_state sensor.living_room_lux crossed above 300",
  conditions: [],
  runOutcome: "started",
  causedByStep,
});

const light = (old: string, next: string) => ({ entityId: "light.living_room", old, new: next });

/** A lux feedback loop with a configurable sensor report gap (ms). */
function luxLoopTrace(gapMs: number): TraceStep[] {
  return [
    { index: 0, time: 0, channel: "env", event: { kind: "EnvCommand", command: motionOn }, effect: { entityId: "binary_sensor.living_room_motion", old: "off", new: "on" } },
    { index: 1, time: 0, channel: "automation", event: { kind: "StateChanged", entityId: "light.living_room", old: "off", new: "on" }, effect: light("off", "on"), lux: { area: "living_room", old: 5, new: 355 }, cause: darkTrigger(0, "state binary_sensor.living_room_motion changed to on", 0) },
    { index: 2, time: gapMs, channel: "sensor", event: { kind: "SensorReport", entityId: "sensor.living_room_lux", value: 355 } },
    { index: 3, time: gapMs, channel: "automation", event: { kind: "StateChanged", entityId: "light.living_room", old: "on", new: "off" }, effect: light("on", "off"), lux: { area: "living_room", old: 355, new: 5 }, cause: brightTrigger(2) },
    { index: 4, time: gapMs * 2, channel: "sensor", event: { kind: "SensorReport", entityId: "sensor.living_room_lux", value: 5 } },
    { index: 5, time: gapMs * 2, channel: "automation", event: { kind: "StateChanged", entityId: "light.living_room", old: "off", new: "on" }, effect: light("off", "on"), lux: { area: "living_room", old: 5, new: 355 }, cause: darkTrigger(1, "numeric_state sensor.living_room_lux crossed below 50", 4) },
    { index: 6, time: gapMs * 3, channel: "sensor", event: { kind: "SensorReport", entityId: "sensor.living_room_lux", value: 355 } },
    { index: 7, time: gapMs * 3, channel: "automation", event: { kind: "StateChanged", entityId: "light.living_room", old: "on", new: "off" }, effect: light("on", "off"), lux: { area: "living_room", old: 355, new: 5 }, cause: brightTrigger(6) },
  ];
}

function counterexample(seed: number, trace: TraceStep[], violation: Counterexample["violation"], locallyMinimal: boolean): Counterexample {
  return {
    seed,
    path: `${MOCK_PATH_PREFIX}ui-preview`,
    commands: [motionOn],
    trace,
    violation,
    locallyMinimal,
    assumptions: mockAssumptions,
  };
}

export function mockLuxLoopFinding(seed: number): Finding {
  const trace = luxLoopTrace(2000);
  const violation = { sentence: LUX_SENTENCE, monitor: "oscillation" as const, stepIndex: 7, time: 6000 };
  return {
    id: "mock-lux-loop",
    ghostClass: "poltergeist",
    title: "Living room light feeds its own lux sensor",
    violation,
    involvedAutomationIds: ["dark-motion-light", "bright-light-off"],
    counterexample: counterexample(seed, trace, violation, true),
  };
}

const phantomMonitor: Monitor = {
  kind: "Invariant",
  guard: [{ kind: "is", entityId: "binary_sensor.living_room_motion", state: "on", negated: false }],
  forbidden: { entityId: "light.living_room", state: "off" },
  toleranceMs: 0,
  sentence: PHANTOM_SENTENCE,
};

export function mockPhantomFinding(seed: number): Finding {
  const trace = luxLoopTrace(2000).slice(0, 4);
  const violation = { sentence: PHANTOM_SENTENCE, monitor: phantomMonitor, stepIndex: 3, time: 2000 };
  return {
    id: "mock-premature-off",
    ghostClass: "phantom",
    title: "Living room goes dark while someone is still there",
    violation,
    involvedAutomationIds: ["bright-light-off"],
    counterexample: counterexample(seed, trace, violation, false),
  };
}

/** The slower loop the `for:`-only fix still produces (each report waits 32 s). */
export function mockSlowLuxLoop(seed: number): Counterexample {
  const trace = luxLoopTrace(32_000);
  return counterexample(seed, trace, { sentence: LUX_SENTENCE, monitor: "oscillation", stepIndex: 7, time: 96_000 }, false);
}

export function mockBound(budget: Budget, overrides: Partial<ExploredBound> = {}): ExploredBound {
  return { sequences: budget.numRuns, maxCommands: budget.maxCommands, seeds: [budget.seed], timedOut: false, ...overrides };
}

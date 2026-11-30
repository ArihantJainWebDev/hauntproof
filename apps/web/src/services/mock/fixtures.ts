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

/** Stability rule from sample-houses Req 10.2. */
const LUX_SENTENCE = "THE HOUSE SHALL NOT light.living_room FLIP MORE THAN 10 TIMES IN 1 minute";
/** How many automation flips break LUX_SENTENCE. */
export const LUX_FLIPS_TO_VIOLATE = 11;
/**
 * Placeholder wording for a window-independent re-check (fix checks must not depend
 * on the rule's window, architecture-and-tech "Fix templates"). M7 defines the real text.
 */
const LOOP_SENTENCE = "Built-in loop check: light.living_room keeps flipping with no new stimulus";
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

/**
 * A lux feedback loop: motion turns the light on, then every `gapMs` the lux sensor
 * reports and the other automation flips the light. Stops at flip `flips`.
 * Steps: 0 motion, 1 first flip, then (report, flip) pairs; last index = 2 * flips - 1.
 */
function luxLoopTrace(gapMs: number, flips = LUX_FLIPS_TO_VIOLATE): TraceStep[] {
  const trace: TraceStep[] = [
    { index: 0, time: 0, channel: "env", event: { kind: "EnvCommand", command: motionOn }, effect: { entityId: "binary_sensor.living_room_motion", old: "off", new: "on" } },
    { index: 1, time: 0, channel: "automation", event: { kind: "StateChanged", entityId: "light.living_room", old: "off", new: "on" }, effect: light("off", "on"), lux: { area: "living_room", old: 5, new: 355 }, cause: darkTrigger(0, "state binary_sensor.living_room_motion changed to on", 0) },
  ];
  for (let k = 1; k < flips; k += 1) {
    const time = gapMs * k;
    const turningOff = k % 2 === 1;
    const report = 2 * k;
    trace.push({ index: report, time, channel: "sensor", event: { kind: "SensorReport", entityId: "sensor.living_room_lux", value: turningOff ? 355 : 5 } });
    trace.push(turningOff
      ? { index: report + 1, time, channel: "automation", event: { kind: "StateChanged", entityId: "light.living_room", old: "on", new: "off" }, effect: light("on", "off"), lux: { area: "living_room", old: 355, new: 5 }, cause: brightTrigger(report) }
      : { index: report + 1, time, channel: "automation", event: { kind: "StateChanged", entityId: "light.living_room", old: "off", new: "on" }, effect: light("off", "on"), lux: { area: "living_room", old: 5, new: 355 }, cause: darkTrigger(1, "numeric_state sensor.living_room_lux crossed below 50", report) });
  }
  return trace;
}

const lastStep = (trace: TraceStep[]) => trace[trace.length - 1];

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
  const end = lastStep(trace);
  const stability: Monitor = { kind: "Stability", entityId: "light.living_room", maxFlips: 10, windowMs: 60_000, sentence: LUX_SENTENCE };
  const violation = { sentence: LUX_SENTENCE, monitor: stability, stepIndex: end.index, time: end.time };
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

/**
 * The slower loop the `for:`-only fix still produces (each flip waits 32 s). It
 * flips about twice a minute, so it does not break the 1-minute FLIP rule; the
 * loop check that catches it is window-independent.
 */
export function mockSlowLuxLoop(seed: number): Counterexample {
  const trace = luxLoopTrace(32_000, 6);
  const end = lastStep(trace);
  return counterexample(seed, trace, { sentence: LOOP_SENTENCE, monitor: "oscillation", stepIndex: end.index, time: end.time }, false);
}

export function mockBound(budget: Budget, overrides: Partial<ExploredBound> = {}): ExploredBound {
  return { sequences: budget.numRuns, maxCommands: budget.maxCommands, seeds: [budget.seed], timedOut: false, ...overrides };
}

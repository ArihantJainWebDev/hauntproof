import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { classifyNumeric } from "../../src/sim/numeric";
import { createSimulator } from "../../src/sim/simulator";
import { matchNumericTrigger } from "../../src/sim/triggers/numericTrigger";
import { waitHolds } from "../../src/sim/triggers/waitHold";
import type { EnvironmentPort, WaitHold } from "../../src/sim/types";
import type {
  Action,
  AmbientLevel,
  Automation,
  AutomationMode,
  EnvCommand,
  IR,
  Layout,
  NumericStateTrigger,
  TraceStep,
} from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { ADVANCE_DELTAS } from "./helpers/commands";
import { simSeedArb, simSeedMessage } from "./helpers/seed";
import { createStubPort, type ScriptedReport } from "./helpers/stubPort";

// Property 5: crossing only (PB-7).
// Source: .kiro/specs/temporal-simulator/design.md, "Property 5" and "Numeric trigger
// matching", and tasks.md, task 12.4.
//
// Armed flag reference used by both layers (brute force, from the value history only):
// the trigger is armed before a value exactly when the latest earlier value that does not
// classify as `error` classifies as `no_match`. The initial value counts as such an earlier
// value; an initial `error` value (for example "abc") is not armed (R-09).

type Threshold = { above?: number; below?: number };

/** Thresholds with values equal to them in the value pools below (R-10). */
const THRESHOLDS: readonly Threshold[] = [{ above: 300 }, { below: 50 }, { above: 50, below: 300 }];

/** `armed` before each value, from the value history only (see the header comment). */
function referenceArmed(initial: string | null, values: readonly string[], t: Threshold): boolean[] {
  let armed = classifyNumeric(initial, t.above, t.below) === "no_match";
  const out: boolean[] = [];
  for (const v of values) {
    out.push(armed);
    const c = classifyNumeric(v, t.above, t.below);
    if (c !== "error") armed = c === "no_match";
  }
  return out;
}

// ---------------------------------------------------------------------------
// Simulator layer
// ---------------------------------------------------------------------------

const AREA = "living";
const SENSOR = "sensor.living_lux";
const FAN = "switch.fan";

const LAYOUT: Layout = {
  areas: [
    {
      id: AREA,
      name: AREA,
      lights: [{ entityId: "light.living", contributionLux: 350 }],
      luxSensors: [SENSOR],
      motionSensors: ["binary_sensor.living_motion"],
      doors: [],
    },
  ],
};

/** Sensor report values. 50 and 300 equal a threshold; NaN is written as "NaN" and matches (R-40). */
const REPORT_VALUES = [5, 49, 50, 51, 80, 280, 299, 300, 301, 330, 400, 600, NaN, Infinity, -Infinity] as const;

/** Initial sensor states through `initialStates`; `undefined` keeps the R-26 default `unknown`. */
const INITIAL_VALUES = ["unknown", "unavailable", "abc", "nan", "400", "280", "300", "50", "5", undefined] as const;

const FOR_VALUES = [0, 1_000, 2_000, 5_000, 10_000] as const;
const AMBIENT_LEVELS: readonly AmbientLevel[] = ["dark", "dusk", "day"];

interface NumericCase {
  ir: IR;
  initial: string | undefined;
  reports: ScriptedReport[];
  commands: EnvCommand[];
}

const numericTriggerArb = (withFor: boolean): fc.Arbitrary<NumericStateTrigger> =>
  fc
    .record({
      threshold: fc.constantFrom(...THRESHOLDS),
      forMs: fc.constantFrom(...FOR_VALUES),
    })
    .map(({ threshold, forMs }) => ({
      kind: "numeric_state" as const,
      entityIds: [SENSOR],
      ...threshold,
      ...(withFor ? { for: forMs } : {}),
    }));

const actionArb: fc.Arbitrary<Action> = fc.oneof(
  fc.constantFrom("switch.turn_on", "switch.turn_off", "switch.toggle").map(
    (service): Action => ({ kind: "service", service, entityIds: [FAN] }),
  ),
  fc.constantFrom(0, 1_000, 5_000).map((duration): Action => ({ kind: "delay", duration })),
);

/** One or two automations, each with one or two `numeric_state` triggers on the lux sensor. */
const numericCaseArb = (withFor: boolean): fc.Arbitrary<NumericCase> =>
  fc
    .record({
      bodies: fc.array(
        fc.record({
          mode: fc.constantFrom<AutomationMode>("single", "restart"),
          triggers: fc.array(numericTriggerArb(withFor), { minLength: 1, maxLength: 2 }),
          actions: fc.array(actionArb, { minLength: 1, maxLength: 3 }),
        }),
        { minLength: 1, maxLength: 2 },
      ),
      initial: fc.constantFrom(...INITIAL_VALUES),
      reports: fc.array(
        fc.record({ atSec: fc.integer({ min: 0, max: 60 }), value: fc.constantFrom(...REPORT_VALUES) }),
        { maxLength: 15 },
      ),
      firstLevel: fc.constantFrom(...AMBIENT_LEVELS),
      commands: fc.array(
        fc.oneof(
          { arbitrary: fc.constantFrom(...AMBIENT_LEVELS).map((level): EnvCommand => ({ kind: "SetAmbient", area: AREA, level })), weight: 1 },
          { arbitrary: fc.constantFrom(...ADVANCE_DELTAS).map((deltaMs): EnvCommand => ({ kind: "Advance", deltaMs })), weight: 3 },
        ),
        { maxLength: 12 },
      ),
    })
    .map(({ bodies, initial, reports, firstLevel, commands }) => {
      const automations: Automation[] = bodies.map((b, i) => ({
        id: `a${i}`,
        mode: b.mode,
        triggers: b.triggers,
        conditions: [],
        actions: b.actions,
      }));
      return {
        ir: { automations, coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] },
        initial,
        reports: reports.map((r) => ({ at: r.atSec * 1_000, entityId: SENSOR, value: r.value })),
        // The first non-Advance command makes the stub schedule its scripted reports at t = 0.
        commands: [{ kind: "SetAmbient", area: AREA, level: firstLevel }, ...commands],
      };
    });

interface SimRun {
  initial: string | null;
  trace: readonly TraceStep[];
}

function runCase(c: NumericCase, seed: number): SimRun | undefined {
  const stub = createStubPort({ layout: LAYOUT, reports: c.reports });
  const made = createSimulator(c.ir, {
    seed,
    layout: LAYOUT,
    environment: stub.port,
    ...(c.initial !== undefined ? { initialStates: { [SENSOR]: c.initial } } : {}),
  });
  expect(made.ok ? "ok" : JSON.stringify(made.error), simSeedMessage(seed, "createSimulator")).toBe("ok");
  if (!made.ok) return undefined;
  const sim = made.sim;
  const initial = sim.getState(SENSOR) ?? null;
  for (let i = 0; i < c.commands.length; i += 1) {
    const res = sim.apply(c.commands[i]!);
    expect(res.ok ? res.outcome.kind : JSON.stringify(res.error), simSeedMessage(seed, `apply command ${i}`)).toBe(
      "quiescent",
    );
    if (!res.ok || res.outcome.kind !== "quiescent") break;
  }
  return { initial, trace: sim.trace };
}

interface Write {
  index: number;
  time: number;
  value: string;
}

function sensorWrites(trace: readonly TraceStep[]): Write[] {
  return trace
    .filter((s) => s.channel === "state" && s.effect?.entityId === SENSOR)
    .map((s) => ({ index: s.index, time: s.time, value: s.effect!.new }));
}

/** Automation steps caused by trigger `triggerIndex` of `automationId`, any `runOutcome`. */
function firings(trace: readonly TraceStep[], automationId: string, triggerIndex: number): TraceStep[] {
  return trace.filter(
    (s) => s.channel === "automation" && s.cause?.automationId === automationId && s.cause.triggerIndex === triggerIndex,
  );
}

/**
 * Property 5 "with for" rule for one firing at T (design.md, Property 5): some write at
 * T - for (the write that started the wait) classified as `match` while the entity was
 * armed, and every later write in the half-open window [T - for, T) classifies as `match`.
 * Writes at exactly T are not constrained, because under assumption R-37 the expiry is
 * processed before a same-instant cancelling change. With `for: 0` the window is empty,
 * so only the start write is checked here; `checkWithFor` also applies the "without for"
 * crossing check to `for: 0` triggers (R-42). Only writes before the firing step are considered.
 */
function withForJustified(
  writes: readonly Write[],
  initial: string | null,
  t: Threshold,
  forMs: number,
  fire: TraceStep,
): boolean {
  const before = writes.filter((w) => w.index < fire.index);
  const armed = referenceArmed(
    initial,
    before.map((w) => w.value),
    t,
  );
  return before.some((s, k) => {
    if (s.time !== fire.time - forMs) return false;
    if (classifyNumeric(s.value, t.above, t.below) !== "match" || !armed[k]) return false;
    return before
      .slice(k + 1)
      .every((w) => w.time >= fire.time || classifyNumeric(w.value, t.above, t.below) === "match");
  });
}

function describeRun(run: SimRun, t: Threshold): string {
  const writes = sensorWrites(run.trace)
    .map((w) => `#${w.index}@${w.time}=${w.value}(${classifyNumeric(w.value, t.above, t.below)})`)
    .join(", ");
  return `initial ${JSON.stringify(run.initial)}; threshold ${JSON.stringify(t)}; writes [${writes}]`;
}

/**
 * Property 5 "without for" crossing check for one trigger of one run: every firing is
 * caused by a sensor write, and between two consecutive firings some written value is
 * `no_match` (`error` values do not count). Applies to triggers without `for` and, since
 * a `for: 0` trigger behaves as one without `for` (R-42), to triggers with `for: 0`
 * (design Property 3). Returns the number of firings it checked.
 */
function checkCrossingForTrigger(
  run: SimRun,
  writes: readonly Write[],
  automationId: string,
  ai: number,
  ti: number,
  t: Threshold,
  seed: number,
): number {
  const fires = firings(run.trace, automationId, ti);
  // Before the first firing: armed at t = 0 or an earlier no_match value (R-09).
  let sawNoMatch = classifyNumeric(run.initial, t.above, t.below) === "no_match";
  let w = 0;
  for (const f of fires) {
    // A firing is placed in the value sequence by the write that caused it
    // (`causedByStep`), not by its own trace index: a write is committed at once
    // (A-ORD (a)) but its StateChanged is matched later in FIFO order (A-ORD (b)),
    // so later writes at the same instant can appear before the automation step.
    const causeIdx = f.cause?.causedByStep;
    expect(
      causeIdx !== undefined && writes.some((x) => x.index === causeIdx),
      simSeedMessage(seed, `firing at step ${f.index} is not caused by a sensor write`),
    ).toBe(true);
    while (w < writes.length && writes[w]!.index < causeIdx!) {
      if (classifyNumeric(writes[w]!.value, t.above, t.below) === "no_match") sawNoMatch = true;
      w += 1;
    }
    expect(
      sawNoMatch,
      simSeedMessage(
        seed,
        `PB-7: automation ${ai} trigger ${ti} fired at step ${f.index} (t=${f.time}) with no no_match value since the previous firing; ${describeRun(run, t)}`,
      ),
    ).toBe(true);
    sawNoMatch = false;
  }
  return fires.length;
}

/**
 * Property 5 "without for" check for one simulator case. Returns the number of firings
 * it checked, so the fixed example below can show the firing branch really runs.
 */
function checkWithoutFor(c: NumericCase, seed: number): number {
  let checked = 0;
  const run = runCase(c, seed);
  if (run === undefined) return checked;
  const writes = sensorWrites(run.trace);
  c.ir.automations.forEach((a, ai) => {
    a.triggers.forEach((trig, ti) => {
      if (trig.kind !== "numeric_state") return;
      const t: Threshold = { above: trig.above, below: trig.below };
      checked += checkCrossingForTrigger(run, writes, a.id, ai, ti, t, seed);
    });
  });
  return checked;
}

/**
 * Property 5 "with for" check for one simulator case. Returns the number of firings it
 * checked, so the fixed example below can show the firing branch really runs.
 */
function checkWithFor(c: NumericCase, seed: number): number {
  let checked = 0;
  const run = runCase(c, seed);
  if (run === undefined) return checked;
  const writes = sensorWrites(run.trace);
  c.ir.automations.forEach((a, ai) => {
    a.triggers.forEach((trig, ti) => {
      if (trig.kind !== "numeric_state" || trig.for === undefined) return;
      const t: Threshold = { above: trig.above, below: trig.below };
      const forMs = trig.for;
      const fires = firings(run.trace, a.id, ti);
      checked += fires.length;
      // R-42: a `for: 0` trigger behaves as one without `for`, so the "without for"
      // crossing rule applies to it as well (design Property 3).
      if (forMs === 0) checkCrossingForTrigger(run, writes, a.id, ai, ti, t, seed);
      for (const f of fires) {
        expect(
          withForJustified(writes, run.initial, t, forMs, f),
          simSeedMessage(
            seed,
            `PB-7/R-11: automation ${ai} trigger ${ti} (for ${forMs}) fired at step ${f.index} (t=${f.time}) without an armed matching value at t=${f.time - forMs} followed only by matching values in [${f.time - forMs}, ${f.time}) (R-37); ${describeRun(run, t)}`,
          ),
        ).toBe(true);
      }
    });
  });
  return checked;
}

/** One automation `a0` with one `numeric_state` trigger on the lux sensor that turns the fan on. */
function oneTriggerCase(trigger: NumericStateTrigger, initial: string | undefined, reports: ScriptedReport[]): NumericCase {
  return {
    ir: {
      automations: [
        {
          id: "a0",
          mode: "single",
          triggers: [trigger],
          conditions: [],
          actions: [{ kind: "service", service: "switch.turn_on", entityIds: [FAN] }],
        },
      ],
      coverage: { supported: 0, total: 0, unsupported: [] },
      diagnostics: [],
    },
    initial,
    reports,
    // SetAmbient dark writes 5 (no_match for above 300) at t = 0 and schedules the reports.
    commands: [
      { kind: "SetAmbient", area: AREA, level: "dark" },
      { kind: "Advance", deltaMs: 10_000 },
    ],
  };
}

describe("Property 5: crossing only (PB-7), simulator layer", () => {
  /** **Validates: Requirements 6.1, 6.2, 6.3, 6.5** */
  it("without for: between two consecutive firings some written value is no_match; error values do not count", () => {
    let totalFirings = 0;
    fc.assert(
      fc.property(numericCaseArb(false), simSeedArb, (c, seed) => {
        totalFirings += checkWithoutFor(c, seed);
      }),
      fcConfig,
    );
    // Logged only: the count depends on fast-check's seed. The firing branch is covered
    // deterministically by the fixed example "non-vacuity (fixed example): without for ...".
    console.info(`Property 5 (simulator, without for): ${totalFirings} firings checked`);
  });

  it("non-vacuity (fixed example): without for, the checker sees two firings separated by a no_match value", () => {
    const seed = 0;
    const c = oneTriggerCase({ kind: "numeric_state", entityIds: [SENSOR], above: 300 }, "unknown", [
      { at: 1_000, entityId: SENSOR, value: 400 },
      { at: 2_000, entityId: SENSOR, value: 280 },
      { at: 3_000, entityId: SENSOR, value: 330 },
    ]);
    expect(checkWithoutFor(c, seed), simSeedMessage(seed, "firings checked")).toBe(2);
  });

  /** **Validates: Requirements 6.1, 6.2, 6.3, 6.5** */
  // A write at exactly T is not constrained: under assumption R-37 (not verified against
  // real HA, where same-instant ties are not observable) the expiry is processed before a
  // same-instant cancelling change, so only the half-open window [T - for, T) is checked.
  it("with for: a firing at T implies the write at T - for matched while armed and every value in the half-open window [T - for, T) matches (R-37)", () => {
    let totalFirings = 0;
    fc.assert(
      fc.property(numericCaseArb(true), simSeedArb, (c, seed) => {
        totalFirings += checkWithFor(c, seed);
      }),
      fcConfig,
    );
    // Logged only: the count depends on fast-check's seed. The firing branch is covered
    // deterministically by the fixed example "non-vacuity (fixed example): with for ...".
    console.info(`Property 5 (simulator, with for): ${totalFirings} firings checked`);
  });

  it("non-vacuity (fixed example): with for 1 s, the checker sees one firing at t=2000 from the armed 400 write at t=1000", () => {
    const seed = 0;
    const c = oneTriggerCase({ kind: "numeric_state", entityIds: [SENSOR], above: 300, for: 1_000 }, "unknown", [
      { at: 1_000, entityId: SENSOR, value: 400 },
    ]);
    expect(checkWithFor(c, seed), simSeedMessage(seed, "firings checked")).toBe(1);
    const run = runCase(c, seed)!;
    expect(firings(run.trace, "a0", 0).map((f) => f.time), simSeedMessage(seed, describeRun(run, { above: 300 }))).toEqual([
      2_000,
    ]);
  });
});

// ---------------------------------------------------------------------------
// Regression examples for the "with for" rule (fixed inputs, no fast-check)
// ---------------------------------------------------------------------------

function singleAutomationIr(triggers: NumericStateTrigger[]): IR {
  return {
    automations: [
      {
        id: "a0",
        mode: "single",
        triggers,
        conditions: [],
        actions: [{ kind: "service", service: "switch.turn_on", entityIds: [FAN] }],
      },
    ],
    coverage: { supported: 0, total: 0, unsupported: [] },
    diagnostics: [],
  };
}

describe("Property 5 regression examples: R-37 (assumption) and PB-7", () => {
  // R-37 is a Hauntproof assumption: real HA uses wall-clock timers, so a for: expiry and
  // a cancelling change at the same instant cannot be observed there.

  /** **Validates: Requirements 3.7, 6.5** */
  it("R-37, PB-7: a for: 2000 wait expiring at t=5000 fires although the no_match 330 write at t=5000 is committed before the expiry", () => {
    // Shrunk counterexample from the closed-window version of the property
    // (fast-check seed -1613228103, simulator seed 0).
    // Trigger 1's `for: 0` behaves as no `for:` (R-42); the assertions concern trigger 0 only.
    const seed = 0;
    const below50: NumericStateTrigger = { kind: "numeric_state", entityIds: [SENSOR], below: 50, for: 2_000 };
    const above300: NumericStateTrigger = { kind: "numeric_state", entityIds: [SENSOR], above: 300, for: 0 };
    const run = runCase(
      {
        ir: singleAutomationIr([below50, above300]),
        initial: "unknown",
        reports: [
          { at: 3_000, entityId: SENSOR, value: 5 },
          { at: 5_000, entityId: SENSOR, value: 330 },
        ],
        commands: [
          { kind: "SetAmbient", area: AREA, level: "dark" },
          { kind: "SetAmbient", area: AREA, level: "day" },
          { kind: "Advance", deltaMs: 120_000 },
        ],
      },
      seed,
    );
    expect(run, simSeedMessage(seed, "run")).toBeDefined();
    const { trace, initial } = run!;
    const t: Threshold = { below: 50 };
    const fires = firings(trace, "a0", 0).filter((f) => f.time === 5_000);
    expect(fires, simSeedMessage(seed, `trigger 0 fires at t=5000; ${describeRun(run!, t)}`)).toHaveLength(1);
    const fire = fires[0]!;
    const timerStep = trace.find((s) => s.index === fire.cause?.causedByStep)!;
    expect(timerStep.channel, simSeedMessage(seed, "the firing is caused by the wait expiry")).toBe("timer");
    const writes = sensorWrites(trace);
    const w330 = writes.find((w) => w.time === 5_000 && w.value === "330");
    expect(w330, simSeedMessage(seed, `a 330 write at t=5000; ${describeRun(run!, t)}`)).toBeDefined();
    expect(classifyNumeric(w330!.value, t.above, t.below)).toBe("no_match");
    // R-37: the write is committed before the timer step, yet the expiry still fires.
    expect(w330!.index, simSeedMessage(seed, "the 330 write precedes the timer step")).toBeLessThan(timerStep.index);
    expect(withForJustified(writes, initial, t, 2_000, fire), simSeedMessage(seed, describeRun(run!, t))).toBe(true);
  });

});

/**
 * Runs `singleAutomationIr([trigger])` from initial `unknown` with one SetAmbient day
 * command. When the 600 write is handled, the port queues a 5 report at the same instant
 * (the hook runs before trigger matching, R-36 step 1).
 */
function runWithSameInstantNoMatch(trigger: NumericStateTrigger, seed: number): SimRun | undefined {
  const stub = createStubPort({ layout: LAYOUT });
  const port: EnvironmentPort = {
    onEnvCommand: stub.port.onEnvCommand,
    onStateChanged(change, ctx) {
      stub.port.onStateChanged?.(change, ctx);
      if (change.entityId === SENSOR && change.new === "600") ctx.scheduleSensorReport(ctx.now, SENSOR, 5);
    },
  };
  const made = createSimulator(singleAutomationIr([trigger]), {
    seed,
    layout: LAYOUT,
    environment: port,
    initialStates: { [SENSOR]: "unknown" },
  });
  expect(made.ok ? "ok" : JSON.stringify(made.error), simSeedMessage(seed, "createSimulator")).toBe("ok");
  if (!made.ok) return undefined;
  const res = made.sim.apply({ kind: "SetAmbient", area: AREA, level: "day" });
  expect(res.ok ? res.outcome.kind : JSON.stringify(res.error), simSeedMessage(seed, "apply")).toBe("quiescent");
  return { initial: "unknown", trace: made.sim.trace };
}

describe("Property 5 regression examples: R-42 (HA source) and PB-7", () => {
  // R-42: HA numeric_state.py at e8ded26 checks the armed flag first and then starts a
  // wait only `if time_delta:`, so `for: 0` fires as a trigger without `for:`.

  /** **Validates: Requirements 2.4, 2.5 (zero-durations bugfix); 6.5** */
  it("R-42, PB-7: with for: 0 the trigger fires on the matching change, as without for:", () => {
    const seed = 0;
    const above300: NumericStateTrigger = { kind: "numeric_state", entityIds: [SENSOR], above: 300, for: 0 };
    const run = runWithSameInstantNoMatch(above300, seed);
    expect(run, simSeedMessage(seed, "run")).toBeDefined();
    if (run === undefined) return;
    const t: Threshold = { above: 300 };
    const fires = firings(run.trace, "a0", 0);
    expect(fires, simSeedMessage(seed, `one firing; ${describeRun(run, t)}`)).toHaveLength(1);
    const fire = fires[0]!;
    expect(fire.time, simSeedMessage(seed, "the firing is at t=0")).toBe(0);
    const writes = sensorWrites(run.trace);
    expect(
      writes.map((w) => `${w.time}=${w.value}`),
      simSeedMessage(seed, describeRun(run, t)),
    ).toEqual(["0=600", "0=5"]);
    const [start, cancel] = writes as [Write, Write];
    expect(classifyNumeric(start.value, t.above, t.below)).toBe("match");
    expect(classifyNumeric(cancel.value, t.above, t.below)).toBe("no_match");
    const causeStep = run.trace.find((s) => s.index === fire.cause?.causedByStep);
    expect(causeStep?.channel, simSeedMessage(seed, "the firing is caused by a state step")).toBe("state");
    expect(causeStep?.index, simSeedMessage(seed, "the firing is caused by the 600 write")).toBe(start.index);
    expect(
      run.trace.filter((s) => s.channel === "timer").map((s) => s.index),
      simSeedMessage(seed, `no timer step; ${describeRun(run, t)}`),
    ).toEqual([]);
    // The trigger fires before the same-instant 5 write is committed.
    expect(fire.index, simSeedMessage(seed, "the firing precedes the 5 write")).toBeLessThan(cancel.index);
    const withoutFor: NumericStateTrigger = { kind: "numeric_state", entityIds: [SENSOR], above: 300 };
    const twin = runWithSameInstantNoMatch(withoutFor, seed);
    expect(twin, simSeedMessage(seed, "twin run")).toBeDefined();
    expect(JSON.stringify(run.trace), simSeedMessage(seed, "the trace equals the no-for twin's")).toBe(
      JSON.stringify(twin?.trace),
    );
  });
});

// ---------------------------------------------------------------------------
// Pure layer
// ---------------------------------------------------------------------------

/** Values that include threshold-equal values, unknown, unavailable and error values (R-09, R-10, R-40). */
const pureValueArb: fc.Arbitrary<string> = fc.oneof(
  {
    arbitrary: fc.constantFrom(
      "unknown",
      "unavailable",
      "abc",
      "nan",
      "NaN",
      "",
      "0x10",
      "50",
      "300",
      "49.9",
      "50.1",
      "299",
      "301",
      " 400 ",
      "5",
      "1_000",
      "inf",
      "-inf",
    ),
    weight: 3,
  },
  { arbitrary: fc.integer({ min: -50, max: 700 }).map(String), weight: 2 },
  { arbitrary: fc.double().map(String), weight: 1 },
);

const pureInitialArb: fc.Arbitrary<string | null> = fc.oneof(fc.constant(null), pureValueArb);

const pureThresholdArb: fc.Arbitrary<Threshold> = fc.oneof(
  fc.constantFrom(...THRESHOLDS),
  fc
    .record({
      above: fc.option(fc.integer({ min: -50, max: 700 }), { nil: undefined }),
      below: fc.option(fc.integer({ min: -50, max: 700 }), { nil: undefined }),
    })
    .filter((t) => t.above !== undefined || t.below !== undefined),
);

const ENTITY = "sensor.x";

/**
 * Pure-layer "without for" check for one value sequence. Returns the number of firings it
 * checked, so the fixed example below can show the firing branch really runs.
 */
function checkPureWithoutFor(t: Threshold, initial: string | null, values: readonly string[]): number {
  let checked = 0;
  const trig: NumericStateTrigger = { kind: "numeric_state", entityIds: [ENTITY], ...t };
  // Armed table initialisation, as in createSimulator (R-09).
  let armed = classifyNumeric(initial, t.above, t.below) === "no_match";
  let sawNoMatch = armed;
  let prev = initial;
  values.forEach((v, i) => {
    if (classifyNumeric(v, t.above, t.below) === "no_match") sawNoMatch = true;
    const step = matchNumericTrigger(trig, { entityId: ENTITY, old: prev, new: v }, armed);
    armed = step.armed;
    prev = v;
    if (step.action.kind === "fire") {
      checked += 1;
      expect(
        sawNoMatch,
        `PB-7: fired at value ${i} with no no_match value since the previous firing; ${JSON.stringify({ t, initial, values })}`,
      ).toBe(true);
      sawNoMatch = false;
    }
    expect(step.action.kind, "a trigger without for never starts a wait").not.toBe("start_wait");
  });
  return checked;
}

/**
 * Pure-layer "with for" check for one value sequence. Value i arrives at time i. A wait
 * started at time s expires at s + forSteps, before the value at that time is processed
 * (as when the timer is queued first). Returns the number of firings it checked.
 */
function checkPureWithFor(t: Threshold, initial: string | null, values: readonly string[], forSteps: number): number {
  let checked = 0;
  const trig: NumericStateTrigger = { kind: "numeric_state", entityIds: [ENTITY], ...t, for: forSteps };
  const armedRef = referenceArmed(initial, values, t);
  let armed = classifyNumeric(initial, t.above, t.below) === "no_match";
  let prev = initial;
  let waits: Array<{ start: number; hold: WaitHold }> = [];
  const fires: number[] = [];
  const lastTime = values.length + forSteps;
  for (let time = 0; time <= lastTime; time += 1) {
    for (const w of waits) if (w.start + forSteps === time) fires.push(time);
    waits = waits.filter((w) => w.start + forSteps !== time);
    if (time >= values.length) continue;
    const v = values[time]!;
    // R-36 step 2: cancel waits whose hold fails, then match.
    waits = waits.filter((w) => waitHolds(w.hold, v));
    const step = matchNumericTrigger(trig, { entityId: ENTITY, old: prev, new: v }, armed);
    armed = step.armed;
    prev = v;
    expect(step.action.kind, "a trigger with for never fires directly").not.toBe("fire");
    if (step.action.kind === "start_wait") waits.push({ start: time, hold: step.action.hold });
  }
  for (const T of fires) {
    checked += 1;
    const s = T - forSteps;
    const window = values.slice(s, T);
    const ctx = JSON.stringify({ t, initial, values, forSteps, T });
    expect(
      window.every((v) => classifyNumeric(v, t.above, t.below) === "match"),
      `R-11: a value in [T - for, T) does not match; ${ctx}`,
    ).toBe(true);
    expect(armedRef[s], `R-11: the value at T - for did not match while armed; ${ctx}`).toBe(true);
  }
  return checked;
}

describe("Property 5: crossing only (PB-7), pure layer", () => {
  /** **Validates: Requirements 6.1, 6.2, 6.3** */
  it("without for: matchNumericTrigger fires again only after a no_match value; error values do not count", () => {
    let totalFirings = 0;
    fc.assert(
      fc.property(pureThresholdArb, pureInitialArb, fc.array(pureValueArb, { maxLength: 30 }), (t, initial, values) => {
        totalFirings += checkPureWithoutFor(t, initial, values);
      }),
      fcConfig,
    );
    // Logged only: the count depends on fast-check's seed. The firing branch is covered
    // deterministically by the fixed example "non-vacuity (fixed example): pure, without for ...".
    console.info(`Property 5 (pure, without for): ${totalFirings} firings checked`);
  });

  it("non-vacuity (fixed example): pure, without for, 400 fires, abc does not re-arm, 280 re-arms, 330 fires", () => {
    expect(checkPureWithoutFor({ above: 300 }, null, ["400", "abc", "330", "280", "330"])).toBe(2);
  });

  /** **Validates: Requirements 6.1, 6.5** */
  it("with for: a wait that survives waitHolds to expiry covers only matching values and started on an armed match", () => {
    let totalFirings = 0;
    fc.assert(
      fc.property(
        pureThresholdArb,
        pureInitialArb,
        fc.array(pureValueArb, { maxLength: 30 }),
        fc.integer({ min: 1, max: 4 }),
        (t, initial, values, forSteps) => {
          totalFirings += checkPureWithFor(t, initial, values, forSteps);
        },
      ),
      fcConfig,
    );
    // Logged only: the count depends on fast-check's seed. The firing branch is covered
    // deterministically by the fixed example "non-vacuity (fixed example): pure, with for ...".
    console.info(`Property 5 (pure, with for): ${totalFirings} firings checked`);
  });

  it("non-vacuity (fixed example): pure, with for 2 steps, three in-range values give one expiry at time 2", () => {
    expect(checkPureWithFor({ above: 300 }, null, ["400", "400", "400"], 2)).toBe(1);
  });
});

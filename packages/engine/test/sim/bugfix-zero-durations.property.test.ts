import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { stepAction, type ActionStep } from "../../src/sim/actions";
import { classifyNumeric } from "../../src/sim/numeric";
import { matchNumericTrigger } from "../../src/sim/triggers/numericTrigger";
import { matchStateTrigger } from "../../src/sim/triggers/stateTrigger";
import type { NumericStep, TransitionContext, TriggerAction, WaitHold } from "../../src/sim/types";
import { simulate, type SimulationResult, type SimulatorOptions } from "../../src/sim/index";
import type { DelayAction, EnvCommand, IR, NumericStateTrigger, StateTrigger, TimeMs, TraceStep } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { houseWithCommandsArb } from "./helpers/commands";
import { erase } from "./helpers/erase";
import type { GeneratedHouse } from "./helpers/houseGen";
import { simSeedArb, simSeedMessage } from "./helpers/seed";
import { createStubPort, type StubPort } from "./helpers/stubPort";

// Bugfix spec `.kiro/specs/zero-durations`, design "Correctness Properties" and "Preservation
// Checking" item 2.
//
// Property 2 (preservation, pure layer): for every trigger whose `for` is absent or greater
// than 0 and every `delay` greater than 0, `matchStateTrigger`, `matchNumericTrigger` and
// `stepAction` return the same value as the original (pre-fix) decision rule. No input here
// has a zero duration, so isBugConditionAt is false for every call. The reference functions
// below are verbatim copies of the original rule (sim/triggers/stateTrigger.ts,
// sim/triggers/numericTrigger.ts and sim/actions.ts before the fix): fire when
// `for === undefined`, otherwise `start_wait` with `for`; for `delay`,
// `{ kind: "delay", until: now + duration }`. The references never import the code under test,
// except `classifyNumeric` (sim/numeric.ts), which the fix does not touch.
//
// This property was written and run on the unfixed code first (task 2), and is re-run on the
// fixed code (task 7.3). Do not change the references.
//
// Property 1 (fix checking) follows: the pure layer (task 5.2), then the erased-twin
// equivalence (task 5.1) at the end of the file.

/**
 * fast-check seed for every property in this file, drawn once per file and passed explicitly to
 * fast-check so it is logged before the run and printed on failure. Same formula as
 * determinism.property.test.ts. Test code only; the engine stays free of Math.random and Date.now.
 */
const FC_SEED = (Date.now() ^ (Math.random() * 0x1_0000_0000)) | 0;
const NUM_RUNS = 1_000;

const ENTITY = "sensor.x";

// ---------------------------------------------------------------------------
// Reference: the original decision rule, copied verbatim
// ---------------------------------------------------------------------------

function referenceDescribeState(c: TransitionContext): string {
  return `state ${c.entityId} ${c.old ?? "(absent)"} -> ${c.new}`;
}

function referenceHoldForStateTrigger(t: StateTrigger, c: TransitionContext): WaitHold {
  if (t.from !== undefined && t.to === undefined) {
    return { holdKind: "not_returned", heldValue: c.old ?? "" };
  }
  return { holdKind: "stays", heldValue: c.new };
}

function referenceMatchStateTrigger(t: StateTrigger, c: TransitionContext): TriggerAction {
  const fromOk = t.from === undefined || (c.old !== null && t.from.includes(c.old));
  const toOk = t.to === undefined || t.to.includes(c.new);
  if (!(fromOk && toOk)) return { kind: "none" };
  if (t.for === undefined) return { kind: "fire", description: referenceDescribeState(c) };
  return { kind: "start_wait", forMs: t.for, hold: referenceHoldForStateTrigger(t, c) };
}

function referenceDescribeCrossing(t: NumericStateTrigger, c: TransitionContext): string {
  const bounds: string[] = [];
  if (t.above !== undefined) bounds.push(`above ${t.above}`);
  if (t.below !== undefined) bounds.push(`below ${t.below}`);
  const range = bounds.length > 0 ? ` ${bounds.join(" and ")}` : "";
  return `numeric_state ${c.entityId}${range} (value ${c.new})`;
}

function referenceMatchNumericTrigger(t: NumericStateTrigger, c: TransitionContext, armed: boolean): NumericStep {
  switch (classifyNumeric(c.new, t.above, t.below)) {
    case "error":
      return { armed, action: { kind: "none" } };
    case "no_match":
      return { armed: true, action: { kind: "none" } };
    case "match":
      if (!armed) return { armed: false, action: { kind: "none" } };
      if (t.for === undefined) {
        return { armed: false, action: { kind: "fire", description: referenceDescribeCrossing(t, c) } };
      }
      return {
        armed: false,
        action: {
          kind: "start_wait",
          forMs: t.for,
          hold: { holdKind: "in_range", above: t.above, below: t.below },
        },
      };
  }
}

function referenceStepDelay(action: DelayAction, now: TimeMs): ActionStep {
  return { kind: "delay", until: now + action.duration };
}

// ---------------------------------------------------------------------------
// Generators (no zero duration anywhere)
// ---------------------------------------------------------------------------

/** `for` absent or drawn from {1, 500, 1 000, 60 000}: never 0. */
const forArb: fc.Arbitrary<number | undefined> = fc.option(fc.constantFrom(1, 500, 1_000, 60_000), {
  nil: undefined,
});

/**
 * State values: domain states, numeric strings, and the R-40 value pool (threshold-equal values,
 * unknown, unavailable, error values such as "abc", nan and inf forms), as in
 * numeric.property.test.ts.
 */
const valueArb: fc.Arbitrary<string> = fc.oneof(
  {
    arbitrary: fc.constantFrom(
      "on",
      "off",
      "locked",
      "unlocked",
      "home",
      "not_home",
      "1",
      "2",
      "4",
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
    weight: 4,
  },
  { arbitrary: fc.integer({ min: -50, max: 700 }).map(String), weight: 2 },
  { arbitrary: fc.double().map(String), weight: 1 },
);

/** A transition of ENTITY. The old state may be absent (null, R-33). */
const transitionArb: fc.Arbitrary<TransitionContext> = fc.record({
  entityId: fc.constant(ENTITY),
  old: fc.oneof({ arbitrary: fc.constant(null), weight: 1 }, { arbitrary: valueArb, weight: 4 }),
  new: valueArb,
});

/** `from`/`to` lists drawn from the same values, so matches are frequent. */
const stateListArb: fc.Arbitrary<string[] | undefined> = fc.option(
  fc.uniqueArray(valueArb, { minLength: 1, maxLength: 3 }),
  { nil: undefined },
);

const stateTriggerArb: fc.Arbitrary<StateTrigger> = fc
  .record({ from: stateListArb, to: stateListArb, forMs: forArb })
  .map(({ from, to, forMs }) => ({
    kind: "state",
    entityIds: [ENTITY],
    ...(from !== undefined ? { from } : {}),
    ...(to !== undefined ? { to } : {}),
    ...(forMs !== undefined ? { for: forMs } : {}),
  }));

/** State triggers whose lists are built from the transition itself, so the match branch is reached often. */
const matchingStateCaseArb: fc.Arbitrary<{ t: StateTrigger; c: TransitionContext }> = transitionArb.chain((c) =>
  fc
    .record({
      useFrom: fc.boolean(),
      useTo: fc.boolean(),
      extra: fc.uniqueArray(valueArb, { maxLength: 2 }),
      forMs: forArb,
    })
    .map(({ useFrom, useTo, extra, forMs }) => {
      const t: StateTrigger = {
        kind: "state",
        entityIds: [ENTITY],
        ...(useFrom ? { from: [...(c.old !== null ? [c.old] : []), ...extra] } : {}),
        ...(useTo ? { to: [c.new, ...extra] } : {}),
        ...(forMs !== undefined ? { for: forMs } : {}),
      };
      return { t, c };
    }),
);

const numericTriggerArb: fc.Arbitrary<NumericStateTrigger> = fc
  .record({
    above: fc.option(fc.integer({ min: -50, max: 700 }), { nil: undefined }),
    below: fc.option(fc.integer({ min: -50, max: 700 }), { nil: undefined }),
    forMs: forArb,
  })
  .filter(({ above, below }) => above !== undefined || below !== undefined)
  .map(({ above, below, forMs }) => ({
    kind: "numeric_state",
    entityIds: [ENTITY],
    ...(above !== undefined ? { above } : {}),
    ...(below !== undefined ? { below } : {}),
    ...(forMs !== undefined ? { for: forMs } : {}),
  }));

/** Delays greater than 0 and a current virtual time within the 24 h horizon. */
const positiveDelayArb: fc.Arbitrary<DelayAction> = fc
  .oneof(fc.constantFrom(1, 500, 1_000, 60_000), fc.integer({ min: 1, max: 24 * 60 * 60 * 1000 }))
  .map((duration) => ({ kind: "delay", duration }));
const nowArb: fc.Arbitrary<number> = fc.integer({ min: 0, max: 24 * 60 * 60 * 1000 });

// ---------------------------------------------------------------------------
// Property
// ---------------------------------------------------------------------------

/** Runs one property with the file's logged seed and checks that every run executed. */
function runProperty<Ts>(label: string, prop: fc.IProperty<Ts>): void {
  console.info(`${label}: fast-check seed ${FC_SEED}, numRuns ${NUM_RUNS}`);
  const details = fc.check(prop, { ...fcConfig, numRuns: NUM_RUNS, seed: FC_SEED });
  if (details.failed) {
    const cause = details.errorInstance instanceof Error ? details.errorInstance.message : String(details.errorInstance);
    expect.fail(
      [
        `${label} failed after ${details.numRuns} runs and ${details.numShrinks} shrinks.`,
        `Replay: fast-check seed ${details.seed}, path "${details.counterexamplePath ?? ""}"`,
        `Shrunk counterexample: ${details.counterexample !== null ? fc.stringify(details.counterexample) : "<none>"}`,
        `Cause: ${cause}`,
      ].join("\n"),
    );
  }
  expect(details.numRuns, `${label}: runs executed; fast-check seed ${FC_SEED}`).toBe(NUM_RUNS);
}

describe("Property 2: preservation, pure-layer differential", () => {
  /** **Validates: Requirements 3.3, 3.6, 3.7** */
  it("matchStateTrigger equals the original rule for for absent or greater than 0", () => {
    let matched = 0;
    runProperty(
      "Property 2 (matchStateTrigger)",
      fc.property(
        fc.oneof(fc.record({ t: stateTriggerArb, c: transitionArb }), matchingStateCaseArb),
        ({ t, c }) => {
          const actual = matchStateTrigger(t, c);
          if (actual.kind !== "none") matched += 1;
          expect(actual, `trigger ${JSON.stringify(t)}, transition ${JSON.stringify(c)}`).toEqual(
            referenceMatchStateTrigger(t, c),
          );
        },
      ),
    );
    // Logged only: the count depends on fast-check's seed.
    console.info(`Property 2 (matchStateTrigger): ${matched} matching calls compared`);
  });

  /** **Validates: Requirements 3.4, 3.5, 3.7** */
  it("matchNumericTrigger equals the original rule for for absent or greater than 0, armed or not", () => {
    let fired = 0;
    let waits = 0;
    runProperty(
      "Property 2 (matchNumericTrigger)",
      fc.property(numericTriggerArb, transitionArb, fc.boolean(), (t, c, armed) => {
        const actual = matchNumericTrigger(t, c, armed);
        if (actual.action.kind === "fire") fired += 1;
        if (actual.action.kind === "start_wait") waits += 1;
        expect(actual, `trigger ${JSON.stringify(t)}, transition ${JSON.stringify(c)}, armed ${armed}`).toEqual(
          referenceMatchNumericTrigger(t, c, armed),
        );
      }),
    );
    // Logged only: the counts depend on fast-check's seed.
    console.info(`Property 2 (matchNumericTrigger): ${fired} fire and ${waits} start_wait results compared`);
  });

  /** **Validates: Requirements 3.1, 3.2, 3.7** */
  it("stepAction on a delay greater than 0 equals the original rule", () => {
    runProperty(
      "Property 2 (stepAction delay)",
      fc.property(positiveDelayArb, nowArb, (action, now) => {
        const actual = stepAction(action, { now, automationId: "a0", getState: () => undefined });
        expect(actual, `delay ${action.duration} at now ${now}`).toEqual(referenceStepDelay(action, now));
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// Property 1 (fix checking): pure layer
// ---------------------------------------------------------------------------
//
// Design Property 1 and "Fix Checking" (isBugConditionAt): for a trigger with `for: 0`, the
// matcher result deep-equals the result for the same trigger without `for` (R-42); `stepAction`
// on `delay: 0` returns `{ kind: "continue" }` (R-18). The triggers, transitions and armed flags
// reuse the generators above; only `for` is forced to 0. Match counts are logged only.

/** The same trigger with the `for` key removed. */
function withoutFor<T extends StateTrigger | NumericStateTrigger>(t: T): Omit<T, "for"> {
  const { for: _zero, ...rest } = t;
  return rest;
}

const zeroForStateCaseArb: fc.Arbitrary<{ t: StateTrigger; c: TransitionContext }> = fc
  .oneof(fc.record({ t: stateTriggerArb, c: transitionArb }), matchingStateCaseArb)
  .map(({ t, c }) => ({ t: { ...t, for: 0 }, c }));

const zeroForNumericTriggerArb: fc.Arbitrary<NumericStateTrigger> = numericTriggerArb.map((t) => ({ ...t, for: 0 }));

describe("Property 1: bug condition, zero durations behave as absent (pure layer)", () => {
  /** **Validates: Requirements 2.3** */
  it("matchStateTrigger with for: 0 equals the same trigger without for", () => {
    let fired = 0;
    runProperty(
      "Property 1 pure (matchStateTrigger for: 0)",
      fc.property(zeroForStateCaseArb, ({ t, c }) => {
        const actual = matchStateTrigger(t, c);
        if (actual.kind === "fire") fired += 1;
        expect(actual, `trigger ${JSON.stringify(t)}, transition ${JSON.stringify(c)}`).toEqual(
          matchStateTrigger(withoutFor(t), c),
        );
      }),
    );
    // Logged only: the count depends on fast-check's seed.
    console.info(`Property 1 pure (matchStateTrigger for: 0): ${fired} fire results compared`);
  });

  /** **Validates: Requirements 2.4, 2.5** */
  it("matchNumericTrigger with for: 0 equals the same trigger without for, armed or not", () => {
    let fired = 0;
    let armedMatches = 0;
    runProperty(
      "Property 1 pure (matchNumericTrigger for: 0)",
      fc.property(zeroForNumericTriggerArb, transitionArb, fc.boolean(), (t, c, armed) => {
        const actual = matchNumericTrigger(t, c, armed);
        if (actual.action.kind === "fire") fired += 1;
        if (armed && classifyNumeric(c.new, t.above, t.below) === "match") armedMatches += 1;
        expect(actual, `trigger ${JSON.stringify(t)}, transition ${JSON.stringify(c)}, armed ${armed}`).toEqual(
          matchNumericTrigger(withoutFor(t), c, armed),
        );
      }),
    );
    // Logged only: the counts depend on fast-check's seed.
    console.info(
      `Property 1 pure (matchNumericTrigger for: 0): ${fired} fire results, ${armedMatches} armed in-range calls compared`,
    );
  });

  /** **Validates: Requirements 2.1** */
  it("stepAction on delay: 0 returns continue", () => {
    runProperty(
      "Property 1 pure (stepAction delay: 0)",
      fc.property(nowArb, (now) => {
        const actual = stepAction({ kind: "delay", duration: 0 }, { now, automationId: "a0", getState: () => undefined });
        expect(actual, `delay 0 at now ${now}`).toEqual({ kind: "continue" });
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// Property 1 (fix checking): erased-twin equivalence
// ---------------------------------------------------------------------------
//
// Design Property 1: for every input X where isBugCondition(X) holds, with and without the stub
// port, `simulate(ir)` JSON-equals `simulate(erase(ir))` on trace, warnings, final state and last
// ApplyResult. The generator plants the bug condition by construction: a `{ kind: "delay",
// duration: 0 }` is inserted at a drawn position of a drawn automation, and `for: 0` is set on a
// drawn `state` or `numeric_state` trigger when the house has one. The planted counts are logged
// for information only.

/** A generated house with a planted zero delay and, when possible, a planted `for: 0`. */
interface PlantedCase {
  house: GeneratedHouse;
  commands: EnvCommand[];
  /** Where the zero delay was inserted. */
  delayAt: { automationIndex: number; position: number };
  /** The trigger that got `for: 0`, or undefined when the house has no state/numeric_state trigger. */
  forAt: { automationIndex: number; triggerIndex: number } | undefined;
}

function plant(
  house: GeneratedHouse,
  delayAt: PlantedCase["delayAt"],
  forAt: PlantedCase["forAt"],
): GeneratedHouse {
  const automations = house.ir.automations.map((a, ai) => {
    const actions = a.actions.slice();
    if (ai === delayAt.automationIndex) actions.splice(delayAt.position, 0, { kind: "delay", duration: 0 });
    const triggers = a.triggers.map((t, ti) =>
      forAt !== undefined &&
      ai === forAt.automationIndex &&
      ti === forAt.triggerIndex &&
      (t.kind === "state" || t.kind === "numeric_state")
        ? { ...t, for: 0 }
        : t,
    );
    return { ...a, triggers, actions };
  });
  return { ...house, ir: { ...house.ir, automations } };
}

const plantedCaseArb: fc.Arbitrary<PlantedCase> = houseWithCommandsArb().chain(({ house, commands }) => {
  const autos = house.ir.automations;
  const forCandidates: Array<{ automationIndex: number; triggerIndex: number }> = [];
  autos.forEach((a, automationIndex) =>
    a.triggers.forEach((t, triggerIndex) => {
      if (t.kind === "state" || t.kind === "numeric_state") forCandidates.push({ automationIndex, triggerIndex });
    }),
  );
  const delayAtArb = fc
    .integer({ min: 0, max: autos.length - 1 })
    .chain((automationIndex) =>
      fc
        .integer({ min: 0, max: autos[automationIndex]!.actions.length })
        .map((position) => ({ automationIndex, position })),
    );
  const forAtArb: fc.Arbitrary<PlantedCase["forAt"]> =
    forCandidates.length > 0 ? fc.constantFrom(...forCandidates) : fc.constant(undefined);
  return fc.record({ delayAt: delayAtArb, forAt: forAtArb }).map(({ delayAt, forAt }) => ({
    house: plant(house, delayAt, forAt),
    commands,
    delayAt,
    forAt,
  }));
});

/** isBugCondition from the design: some trigger with `for: 0` or some `delay` of duration 0. */
function isBugCondition(ir: IR): boolean {
  return ir.automations.some(
    (a) =>
      a.triggers.some((t) => (t.kind === "state" || t.kind === "numeric_state") && t.for === 0) ||
      a.actions.some((x) => x.kind === "delay" && x.duration === 0),
  );
}

/** The stub port script used by the port variant, as in determinism.property.test.ts: one report per lux sensor. */
function freshStubPort(house: GeneratedHouse): StubPort {
  return createStubPort({
    layout: house.layout,
    reports: house.pools.luxSensors.map((entityId, i) => ({ at: 3_000 + i * 1_000, entityId, value: 400 })),
  });
}

/** First index where the two traces differ, with both steps, or undefined if equal (as in determinism.property.test.ts). */
function firstTraceDifference(a: readonly TraceStep[], b: readonly TraceStep[]): string | undefined {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    const sa = JSON.stringify(a[i]);
    const sb = JSON.stringify(b[i]);
    if (sa !== sb) {
      return `first differing trace index ${i} (lengths ${a.length} and ${b.length}); ir step: ${sa ?? "<none>"}; erase(ir) step: ${sb ?? "<none>"}`;
    }
  }
  return undefined;
}

function expectSameAsTwin(result: SimulationResult, twin: SimulationResult, seed: number, variant: string): void {
  const diff = firstTraceDifference(result.trace, twin.trace);
  expect(diff ?? "equal", simSeedMessage(seed, `${variant}: traces differ; ${diff ?? ""}`)).toBe("equal");
  const fields: Array<[string, unknown, unknown]> = [
    ["warnings", result.warnings, twin.warnings],
    ["finalState", result.finalState, twin.finalState],
    ["last ApplyResult", result.last, twin.last],
  ];
  for (const [name, a, b] of fields) {
    const ja = JSON.stringify(a);
    const jb = JSON.stringify(b);
    expect(ja, simSeedMessage(seed, `${variant}: ${name} differs; ir: ${ja}; erase(ir): ${jb}`)).toBe(jb);
  }
}

describe("Property 1: bug condition, zero durations behave as absent (erased-twin equivalence)", () => {
  /** **Validates: Requirements 2.1, 2.2, 2.3, 2.4** */
  it("simulate(ir) JSON-equals simulate(erase(ir)) with and without the stub port", () => {
    let cases = 0;
    let plantedFor = 0;
    runProperty(
      "Property 1 (erased twin)",
      fc.property(plantedCaseArb, simSeedArb, (c, seed) => {
        cases += 1;
        if (c.forAt !== undefined) plantedFor += 1;
        const { house, commands } = c;
        expect(isBugCondition(house.ir), simSeedMessage(seed, "planted case satisfies isBugCondition")).toBe(true);
        const twinIr = erase(house.ir);
        expect(isBugCondition(twinIr), simSeedMessage(seed, "erase(ir) has no zero duration")).toBe(false);

        const base: SimulatorOptions = { seed, layout: house.layout, initialStates: house.initialStates };
        expectSameAsTwin(simulate(house.ir, commands, base), simulate(twinIr, commands, base), seed, "no port");

        const withPort = (ir: IR): SimulationResult =>
          simulate(ir, commands, { ...base, environment: freshStubPort(house).port });
        expectSameAsTwin(withPort(house.ir), withPort(twinIr), seed, "stub port attached");
      }),
    );
    // Logged only: the counts depend on fast-check's seed (including shrink attempts on failure).
    console.info(`Property 1 (erased twin): ${cases} cases, ${plantedFor} with a planted for: 0 trigger`);
  });
});

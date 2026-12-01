/**
 * Property test for Ghost_Identity (task 7.2).
 *
 * Feature: fix-and-reverify, Property 12: Ghost identity is well defined.
 * For any Finding, the Ghost_Identity computed from its id equals the identity computed
 * from its violation via the explorer key table and ghostClassOf; and a loop-check
 * poltergeist on the Oscillating_Entity has the same identity as the Original_Finding's
 * poltergeist on that entity.
 *
 * **Validates: Requirements 11.1, 11.2**
 *
 * Findings are built with the explorer's own functions (`violationKey`, `keyString`,
 * `buildFinding`), so the id format is not re-implemented here. Each generated case covers
 * one explorer source: a runner spec monitor (Stability, Invariant, Response), the runner's
 * built-in oscillation monitor, the loop check, or a runaway. The expected class and entity
 * come from the generator's ground truth (the monitor's kind and entity field, the flipping
 * trace step's entity, the sorted runaway ids), not from `identity.ts`.
 *
 * Case counts are logged for information only and never asserted (Requirement 16.7).
 */
import fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env";
import { buildFinding } from "../../src/explore/findings";
import { keyString, violationKey, type KeyExtra, type ViolationSource } from "../../src/explore/keys";
import { LOOP_CHECK_SENTENCE_PREFIX } from "../../src/explore/loopCheck";
import {
  identityOfFinding,
  identityOfKeyString,
  identityOfViolation,
  identityString,
  sameIdentity,
  type GhostIdentity,
} from "../../src/fix/identity";
import { ghostClassOf } from "../../src/spec/ghost";
import type { Finding, GhostClass, Monitor, TraceStep, Violation } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { logCounts, tally } from "./arbitraries";

const TAG =
  "Feature: fix-and-reverify, Property 12: Ghost identity is well defined (the identity from a " +
  "Finding id equals the identity from its violation via the explorer key table and ghostClassOf; " +
  "a loop-check poltergeist on the Oscillating_Entity has the same identity as the original " +
  "poltergeist on that entity)";

// Entity ids never contain "@" (HA entity ids are `<domain>.<object_id>`).
const ENTITIES = [
  "light.living_room",
  "light.hallway",
  "light.kitchen",
  "switch.fan",
  "lock.front",
  "input_boolean.guest",
] as const;
// Automation ids may contain "@"; only the first "@" of a Finding id separates the entity.
const AUTOMATION_IDS = ["lux_on", "lux_off", "hall-motion", "a@b", "auto,x"] as const;

const entityArb = fc.constantFrom(...ENTITIES);
const stateArb = fc.constantFrom("on", "off", "locked", "unlocked");

const monitorArb: fc.Arbitrary<Monitor> = fc.oneof(
  fc.record({ entityId: entityArb, maxFlips: fc.integer({ min: 1, max: 9 }) }).map(
    ({ entityId, maxFlips }): Monitor => ({
      kind: "Stability",
      entityId,
      maxFlips,
      windowMs: 60_000,
      sentence: `The ${entityId} shall not flip more than ${maxFlips} times in 1 minute.`,
    }),
  ),
  fc.record({ guardEntity: entityArb, entityId: entityArb, state: stateArb }).map(
    ({ guardEntity, entityId, state }): Monitor => ({
      kind: "Invariant",
      guard: [{ kind: "is", entityId: guardEntity, state: "on", negated: false }],
      forbidden: { entityId, state },
      toleranceMs: 0,
      sentence: `While ${guardEntity} is on, ${entityId} shall not be ${state}.`,
    }),
  ),
  fc.record({ triggerEntity: entityArb, entityId: entityArb, state: stateArb }).map(
    ({ triggerEntity, entityId, state }): Monitor => ({
      kind: "Response",
      trigger: [{ kind: "is", entityId: triggerEntity, state: "on", negated: false }],
      required: { entityId, state },
      withinMs: 60_000,
      sentence: `When ${triggerEntity} is on, ${entityId} shall be ${state} within 1 minute.`,
    }),
  ),
);

function flipStep(index: number, entityId: string, value: "on" | "off"): TraceStep {
  const old = value === "on" ? "off" : "on";
  return {
    index,
    time: index * 1000,
    channel: "state",
    event: { kind: "StateChanged", entityId, old, new: value },
    effect: { entityId, old, new: value },
  };
}

const traceArb: fc.Arbitrary<TraceStep[]> = fc
  .array(fc.record({ entityId: entityArb, value: fc.constantFrom<"on" | "off">("on", "off") }), {
    minLength: 1,
    maxLength: 6,
  })
  .map((steps) => steps.map((s, i) => flipStep(i, s.entityId, s.value)));

type CaseKind = "spec" | "oscillation" | "loop" | "runaway";

/** One generated finding, with its ground-truth identity. */
interface GenCase {
  kind: CaseKind;
  source: ViolationSource;
  violation: Violation;
  trace: TraceStep[];
  extra: KeyExtra;
  expected: GhostIdentity;
}

function classOfMonitor(m: Monitor): GhostClass {
  switch (m.kind) {
    case "Stability":
      return "poltergeist";
    case "Invariant":
      return "phantom";
    case "Response":
      return "unmet_response";
  }
}

function entityOfMonitor(m: Monitor): string {
  switch (m.kind) {
    case "Stability":
      return m.entityId;
    case "Invariant":
      return m.forbidden.entityId;
    case "Response":
      return m.required.entityId;
  }
}

/** A case over a fixed monitors list; `pick` and `step` are reduced modulo the list lengths. */
function caseArb(monitors: readonly Monitor[]): fc.Arbitrary<GenCase> {
  return fc
    .record({
      kind: fc.constantFrom<CaseKind>("spec", "oscillation", "loop", "runaway"),
      pick: fc.nat(),
      step: fc.nat(),
      trace: traceArb,
      runawayIds: fc.uniqueArray(fc.constantFrom(...AUTOMATION_IDS), { minLength: 1, maxLength: 3 }),
    })
    .map(({ kind, pick, step, trace, runawayIds }): GenCase => {
      const stepIndex = step % trace.length;
      const flipEntity = trace[stepIndex]!.effect!.entityId;
      const time = trace[stepIndex]!.time;
      switch (kind) {
        case "spec": {
          const monitor = monitors[pick % monitors.length]!;
          return {
            kind,
            source: "runner",
            violation: { sentence: monitor.sentence, monitor, stepIndex, time },
            trace,
            extra: {},
            expected: { ghostClass: classOfMonitor(monitor), entity: entityOfMonitor(monitor) },
          };
        }
        case "oscillation":
          return {
            kind,
            source: "runner",
            violation: { sentence: "Built-in oscillation monitor", monitor: "oscillation", stepIndex, time },
            trace,
            extra: {},
            expected: { ghostClass: "poltergeist", entity: flipEntity },
          };
        case "loop":
          return {
            kind,
            source: "loop",
            violation: {
              sentence: `${LOOP_CHECK_SENTENCE_PREFIX} ${flipEntity} flipped 4 times from automation writes`,
              monitor: "oscillation",
              stepIndex,
              time,
            },
            trace,
            extra: { loopEntity: flipEntity },
            expected: { ghostClass: "poltergeist", entity: flipEntity },
          };
        case "runaway":
          return {
            kind,
            source: "runaway",
            violation: { sentence: "RunawayLoop", monitor: "runaway_loop", stepIndex, time },
            trace,
            extra: { runawayIds },
            expected: { ghostClass: "runaway", entity: [...runawayIds].sort().join(",") },
          };
      }
    });
}

/** The Finding the explorer would build for this case (`violationKey` → `keyString` → `buildFinding`). */
function explorerFinding(c: GenCase, monitors: readonly Monitor[]): { finding: Finding; key: string } {
  const key = violationKey(c.violation, c.source, c.trace, monitors, c.extra);
  const ks = keyString(key);
  const finding = buildFinding({
    key,
    keyString: ks,
    source: c.source,
    counterexample: {
      seed: 42,
      path: "0",
      commands: [],
      trace: c.trace,
      violation: c.violation,
      assumptions: DEFAULT_ASSUMPTIONS,
    },
  });
  return { finding, key: ks };
}

const monitorsArb = fc.array(monitorArb, { minLength: 1, maxLength: 4 });
const scenarioArb = monitorsArb.chain((monitors) =>
  fc.record({ monitors: fc.constant(monitors), a: caseArb(monitors), b: caseArb(monitors) }),
);

describe(TAG, () => {
  const counts: Record<string, number> = {};
  afterAll(() => logCounts("identity property 12", counts));

  it("identity from the Finding id, the key string and the violation agree and recover (class, entity)", () => {
    fc.assert(
      fc.property(scenarioArb, ({ monitors, a, b }) => {
        const ids: GhostIdentity[] = [];
        for (const c of [a, b]) {
          tally(counts, `case:${c.kind}`);
          const { finding, key } = explorerFinding(c, monitors);

          const fromFinding = identityOfFinding(finding);
          const fromKey = identityOfKeyString(key, monitors);
          const fromViolation = identityOfViolation(c.violation, c.trace, {
            source: c.source,
            ...(c.extra.loopEntity !== undefined ? { loopEntity: c.extra.loopEntity } : {}),
            ...(c.extra.runawayIds !== undefined ? { runawayIds: c.extra.runawayIds } : {}),
          });
          // Default source detection (no `source` passed) must give the same identity.
          const fromViolationDefault = identityOfViolation(
            c.violation,
            c.trace,
            c.extra.runawayIds !== undefined ? { runawayIds: c.extra.runawayIds } : {},
          );

          expect(fromFinding).toEqual(c.expected);
          expect(fromKey).toEqual(c.expected);
          expect(fromViolation).toEqual(c.expected);
          expect(fromViolationDefault).toEqual(c.expected);
          expect(finding.ghostClass).toBe(ghostClassOf(c.violation));

          // Deterministic: a second computation is deep-equal.
          expect(identityOfFinding(explorerFinding(c, monitors).finding)).toEqual(fromFinding);
          ids.push(fromFinding!);
        }

        const [ia, ib] = ids as [GhostIdentity, GhostIdentity];
        const expectSame = a.expected.ghostClass === b.expected.ghostClass && a.expected.entity === b.expected.entity;
        tally(counts, expectSame ? "pair:same" : "pair:different");
        expect(sameIdentity(ia, ib)).toBe(expectSame);
        expect(sameIdentity(ib, ia)).toBe(expectSame);
        // identityString is injective on identities: equal strings exactly when identities are equal.
        expect(identityString(ia) === identityString(ib)).toBe(expectSame);
      }),
      fcConfig,
    );
  });

  it("a loop-check poltergeist on the Oscillating_Entity has the identity of the original poltergeist (11.2)", () => {
    fc.assert(
      fc.property(monitorsArb, traceArb, fc.nat(), fc.nat(), (others, trace, step, at) => {
        const stepIndex = step % trace.length;
        const entity = trace[stepIndex]!.effect!.entityId;
        const time = trace[stepIndex]!.time;
        const stability: Monitor = {
          kind: "Stability",
          entityId: entity,
          maxFlips: 3,
          windowMs: 60_000,
          sentence: `The ${entity} shall not flip more than 3 times in 1 minute.`,
        };
        // The Stability monitor sits at a generated index, so its key is `spec:<i>` for varying i.
        const insertAt = at % (others.length + 1);
        const monitors = [...others.slice(0, insertAt), stability, ...others.slice(insertAt)];

        const spec: GenCase = {
          kind: "spec",
          source: "runner",
          violation: { sentence: stability.sentence, monitor: stability, stepIndex, time },
          trace,
          extra: {},
          expected: { ghostClass: "poltergeist", entity },
        };
        const oscillation: GenCase = {
          kind: "oscillation",
          source: "runner",
          violation: { sentence: "Built-in oscillation monitor", monitor: "oscillation", stepIndex, time },
          trace,
          extra: {},
          expected: { ghostClass: "poltergeist", entity },
        };
        const loop: GenCase = {
          kind: "loop",
          source: "loop",
          violation: {
            sentence: `${LOOP_CHECK_SENTENCE_PREFIX} ${entity} flipped 4 times from automation writes`,
            monitor: "oscillation",
            stepIndex,
            time,
          },
          trace,
          extra: { loopEntity: entity },
          expected: { ghostClass: "poltergeist", entity },
        };

        const fSpec = explorerFinding(spec, monitors);
        const fOsc = explorerFinding(oscillation, monitors);
        const fLoop = explorerFinding(loop, monitors);
        // The explorer keys differ (spec:<i>, oscillation, loop); the identities do not.
        expect(new Set([fSpec.finding.id, fOsc.finding.id, fLoop.finding.id]).size).toBe(3);

        const original = identityOfFinding(fSpec.finding)!;
        expect(original).toEqual({ ghostClass: "poltergeist", entity });
        for (const other of [fOsc, fLoop]) {
          expect(sameIdentity(original, identityOfFinding(other.finding)!)).toBe(true);
          expect(sameIdentity(original, identityOfKeyString(other.key, monitors)!)).toBe(true);
        }
        // The loop-check violation itself, with and without the loop check's entity passed in.
        expect(sameIdentity(original, identityOfViolation(loop.violation, trace)!)).toBe(true);
        expect(sameIdentity(original, identityOfViolation(loop.violation, trace, { loopEntity: entity })!)).toBe(true);
        tally(counts, `loop:insertAt=${insertAt}`);
      }),
      fcConfig,
    );
  });
});

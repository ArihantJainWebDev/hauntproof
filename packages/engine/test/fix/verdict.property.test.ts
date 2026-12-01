/**
 * Property test for the verdict combination (task 7.10).
 *
 * Feature: fix-and-reverify, Property 13: Verdict combination and precedence.
 * For any generated set of Replay_Check and Fresh_Exploration findings with assigned
 * identities, combineVerdict yields ghost_persists iff the Original_Finding's identity
 * appears in the replay or any fresh exploration, else new_ghost_introduced iff any
 * New_Ghost exists, else no_violation_in_bound; the carried counterexample follows
 * 11.6/11.7; every Pre_Existing_Ghost and New_Ghost is listed; FixResult.outcome holds the
 * combined Verdict and the report's freshOutcome holds the fresh-only result; and whenever
 * the Verdict is no_violation_in_bound, FixResult.replayedOriginal is no_violation_in_bound.
 *
 * **Validates: Requirements 10.4, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 11.9**
 *
 * The API under test is the pure `combineVerdictCore`. Findings are built with the
 * explorer's own `buildFinding` and `keyString`, so ids have the real
 * `<ghostClass>:<monitorKey>@<entity>` format. The class and entity pools are small so
 * identities collide often, including different monitor keys (`spec:0`, `oscillation`,
 * `loop`) on the same poltergeist entity.
 *
 * The expected result comes from an independent reference model below. It reads the
 * identity from the generator's ground truth (class and entity of each descriptor), not
 * from `identity.ts` or `verdict.ts`.
 *
 * Generator contract, matching `ReplayCheckResult` (replayCheck.ts): `replay.others` has
 * one entry per identity and never the original identity. The Pre_Existing set is an
 * arbitrary subset of the identity pool (the core takes it as given; computing it is
 * `classifyPreExisting`, which runs the simulator and is not covered here).
 *
 * Case counts are logged for information only and never asserted (Requirement 16.7).
 */
import fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env";
import { buildFinding } from "../../src/explore/findings";
import { keyString } from "../../src/explore/keys";
import { LOOP_CHECK_SENTENCE_PREFIX } from "../../src/explore/loopCheck";
import { combineVerdictCore, type VerdictCoreInput } from "../../src/fix/verdict";
import type { Counterexample, Finding, GhostClass, Monitor, ReverifyOutcome, Violation } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { logCounts, tally } from "./arbitraries";

const TAG =
  "Feature: fix-and-reverify, Property 13: Verdict combination and precedence (ghost_persists iff " +
  "the original identity appears in the replay or any fresh exploration, else new_ghost_introduced " +
  "iff any New_Ghost exists, else no_violation_in_bound; the carried counterexample follows " +
  "11.6/11.7; every Pre_Existing_Ghost and New_Ghost is listed; outcome holds the combined Verdict " +
  "and freshOutcome the fresh-only result; no_violation_in_bound implies replayedOriginal is " +
  "no_violation_in_bound)";

// ---------------------------------------------------------------------------
// Small pools so identities collide often
// ---------------------------------------------------------------------------

const ENTITIES = ["light.living_room", "light.hallway", "switch.fan"] as const;
const CLASSES: readonly GhostClass[] = ["poltergeist", "phantom", "unmet_response", "runaway"];

/** Monitor keys the explorer uses per class. spec:<i> indexes `MONITOR_FOR` below. */
const KEYS_FOR: Readonly<Record<GhostClass, readonly string[]>> = {
  poltergeist: ["spec:0", "oscillation", "loop"],
  phantom: ["spec:1"],
  unmet_response: ["spec:2"],
  runaway: ["runaway"],
};

interface Desc {
  ghostClass: GhostClass;
  monitorKey: string;
  entity: string;
}

interface Identity {
  ghostClass: GhostClass;
  entity: string;
}

const identityArb: fc.Arbitrary<Identity> = fc.record({
  ghostClass: fc.constantFrom(...CLASSES),
  entity: fc.constantFrom(...ENTITIES),
});

const descArb: fc.Arbitrary<Desc> = identityArb.chain((id) =>
  fc.constantFrom(...KEYS_FOR[id.ghostClass]).map((monitorKey) => ({ ...id, monitorKey })),
);

const ALL_IDENTITY_STRINGS: readonly string[] = CLASSES.flatMap((c) => ENTITIES.map((e) => `${c}@${e}`));

function idStr(i: Identity): string {
  return `${i.ghostClass}@${i.entity}`;
}

function sameId(a: Identity, b: Identity): boolean {
  return a.ghostClass === b.ghostClass && a.entity === b.entity;
}

// ---------------------------------------------------------------------------
// Explorer-format findings
// ---------------------------------------------------------------------------

function violationFor(d: Desc): Violation {
  const { entity } = d;
  if (d.monitorKey === "loop") {
    return {
      sentence: `${LOOP_CHECK_SENTENCE_PREFIX} ${entity} flipped 4 times from automation writes`,
      monitor: "oscillation",
      stepIndex: 0,
      time: 0,
    };
  }
  if (d.monitorKey === "oscillation") {
    return { sentence: "Built-in oscillation monitor", monitor: "oscillation", stepIndex: 0, time: 0 };
  }
  if (d.monitorKey === "runaway") {
    return { sentence: "RunawayLoop", monitor: "runaway_loop", stepIndex: 0, time: 0 };
  }
  let monitor: Monitor;
  switch (d.ghostClass) {
    case "poltergeist":
      monitor = {
        kind: "Stability",
        entityId: entity,
        maxFlips: 3,
        windowMs: 60_000,
        sentence: `The ${entity} shall not flip more than 3 times in 1 minute.`,
      };
      break;
    case "phantom":
      monitor = {
        kind: "Invariant",
        guard: [{ kind: "is", entityId: "binary_sensor.guard", state: "on", negated: false }],
        forbidden: { entityId: entity, state: "off" },
        toleranceMs: 0,
        sentence: `While binary_sensor.guard is on, ${entity} shall not be off.`,
      };
      break;
    default:
      monitor = {
        kind: "Response",
        trigger: [{ kind: "is", entityId: "binary_sensor.guard", state: "on", negated: false }],
        required: { entityId: entity, state: "on" },
        withinMs: 60_000,
        sentence: `When binary_sensor.guard is on, ${entity} shall be on within 1 minute.`,
      };
  }
  return { sentence: monitor.sentence, monitor, stepIndex: 0, time: 0 };
}

/** A unique `path` per counterexample, so a carried counterexample is traceable to its finding. */
function counterexampleFor(violation: Violation, path: string, seed: number): Counterexample {
  return { seed, path, commands: [], trace: [], violation, assumptions: DEFAULT_ASSUMPTIONS };
}

function findingFor(d: Desc, path: string, seed: number): Finding {
  const key = { monitorKey: d.monitorKey, entity: d.entity };
  const source = d.monitorKey === "loop" ? "loop" : d.monitorKey === "runaway" ? "runaway" : "runner";
  return buildFinding({
    key,
    keyString: keyString(key),
    source,
    counterexample: counterexampleFor(violationFor(d), path, seed),
  });
}

// ---------------------------------------------------------------------------
// Scenario generator
// ---------------------------------------------------------------------------

interface Located {
  identity: Identity;
  finding: Finding;
}

interface Scenario {
  originalIdentity: Identity;
  replayOriginal: { counterexample: Counterexample } | null;
  replayOthers: Located[];
  explorations: { seedIndex: number; findings: Located[] }[];
  preExisting: Set<string>;
}

const scenarioArb: fc.Arbitrary<Scenario> = fc
  .record({
    original: identityArb,
    replayShowsOriginal: fc.boolean(),
    replayOthers: fc.uniqueArray(descArb, {
      maxLength: 4,
      selector: (d) => `${d.ghostClass}@${d.entity}`,
    }),
    fresh: fc.array(fc.uniqueArray(descArb, { maxLength: 4, selector: (d) => `${d.monitorKey}@${d.entity}` }), {
      minLength: 4,
      maxLength: 4,
    }),
    preExisting: fc.subarray([...ALL_IDENTITY_STRINGS]),
  })
  .map(({ original, replayShowsOriginal, replayOthers, fresh, preExisting }): Scenario => {
    const originalCx = findingFor({ ...original, monitorKey: KEYS_FOR[original.ghostClass][0]! }, "replay-original", 7)
      .counterexample;
    return {
      originalIdentity: original,
      replayOriginal: replayShowsOriginal ? { counterexample: originalCx } : null,
      // ReplayCheckResult.others never holds the original identity.
      replayOthers: replayOthers
        .filter((d) => !sameId(d, original))
        .map((d, i) => ({ identity: { ghostClass: d.ghostClass, entity: d.entity }, finding: findingFor(d, `replay-${i}`, 7) })),
      explorations: fresh.map((ds, seedIndex) => ({
        seedIndex,
        findings: ds.map((d, i) => ({
          identity: { ghostClass: d.ghostClass, entity: d.entity },
          finding: findingFor(d, `fresh-${seedIndex}-${i}`, 100 + seedIndex),
        })),
      })),
      preExisting: new Set(preExisting),
    };
  });

function toCoreInput(s: Scenario): VerdictCoreInput {
  return {
    originalIdentity: s.originalIdentity,
    replay: { original: s.replayOriginal, others: s.replayOthers },
    explorations: s.explorations.map((e) => ({ seedIndex: e.seedIndex, findings: e.findings.map((l) => l.finding) })),
    preExisting: s.preExisting,
  };
}

// ---------------------------------------------------------------------------
// Reference model (independent of verdict.ts and identity.ts)
// ---------------------------------------------------------------------------

interface RefGhost extends Located {
  origin: { kind: "fresh"; seedIndex: number } | { kind: "replay" };
  preExisting: boolean;
}

interface Reference {
  verdict: ReverifyOutcome;
  freshOutcome: ReverifyOutcome;
  replayedOriginal: ReverifyOutcome;
  ghosts: RefGhost[];
  preExistingGhosts: Finding[];
  newGhosts: Finding[];
  originalInReplay: boolean;
  originalInFreshSeedIndexes: number[];
}

function reference(s: Scenario): Reference {
  const orig = s.originalIdentity;
  const isPre = (i: Identity): boolean => s.preExisting.has(idStr(i));

  // Original identity in the fresh explorations, in Reverify_Seed order (11.6).
  const originalInFreshSeedIndexes: number[] = [];
  let firstFreshOriginal: Finding | null = null;
  for (const e of s.explorations) {
    const hit = e.findings.find((l) => sameId(l.identity, orig));
    if (hit === undefined) continue;
    originalInFreshSeedIndexes.push(e.seedIndex);
    firstFreshOriginal ??= hit.finding;
  }

  // Every non-original identity once: fresh in seed order, then the replay's others.
  const ghosts: RefGhost[] = [];
  const listed = new Set<string>();
  const consider = (l: Located, origin: RefGhost["origin"]): void => {
    if (sameId(l.identity, orig) || listed.has(idStr(l.identity))) return;
    listed.add(idStr(l.identity));
    ghosts.push({ ...l, origin, preExisting: isPre(l.identity) });
  };
  for (const e of s.explorations) for (const l of e.findings) consider(l, { kind: "fresh", seedIndex: e.seedIndex });
  for (const l of s.replayOthers) consider(l, { kind: "replay" });

  const newGhosts = ghosts.filter((g) => !g.preExisting);
  const freshNew = newGhosts.filter((g) => g.origin.kind === "fresh");
  const replayNew = s.replayOthers.filter((l) => !sameId(l.identity, orig) && !isPre(l.identity));

  const nv: ReverifyOutcome = { kind: "no_violation_in_bound" };
  const gp = (counterexample: Counterexample): ReverifyOutcome => ({ kind: "ghost_persists", counterexample });
  const ng = (finding: Finding): ReverifyOutcome => ({ kind: "new_ghost_introduced", finding });

  const verdict =
    s.replayOriginal !== null
      ? gp(s.replayOriginal.counterexample)
      : firstFreshOriginal !== null
        ? gp(firstFreshOriginal.counterexample)
        : newGhosts.length > 0
          ? ng(newGhosts[0]!.finding)
          : nv;
  const freshOutcome =
    firstFreshOriginal !== null ? gp(firstFreshOriginal.counterexample) : freshNew.length > 0 ? ng(freshNew[0]!.finding) : nv;
  const replayedOriginal =
    s.replayOriginal !== null ? gp(s.replayOriginal.counterexample) : replayNew.length > 0 ? ng(replayNew[0]!.finding) : nv;

  return {
    verdict,
    freshOutcome,
    replayedOriginal,
    ghosts,
    preExistingGhosts: ghosts.filter((g) => g.preExisting).map((g) => g.finding),
    newGhosts: newGhosts.map((g) => g.finding),
    originalInReplay: s.replayOriginal !== null,
    originalInFreshSeedIndexes,
  };
}

// ---------------------------------------------------------------------------
// Property
// ---------------------------------------------------------------------------

describe(TAG, () => {
  const counts: Record<string, number> = {};
  afterAll(() => logCounts("verdict property 13", counts));

  it("combineVerdictCore matches the F-18 reference model", () => {
    fc.assert(
      fc.property(scenarioArb, (s) => {
        const got = combineVerdictCore(toCoreInput(s));
        const ref = reference(s);
        tally(counts, `verdict:${got.verdict.kind}`);
        tally(counts, `fresh:${got.freshOutcome.kind}`);
        tally(counts, `replayed:${got.replayedOriginal.kind}`);

        // 11.4 precedence, 11.6 / 11.7 carried counterexample or ghost, 11.5 both outcomes.
        expect(got.verdict).toEqual(ref.verdict);
        expect(got.freshOutcome).toEqual(ref.freshOutcome);
        expect(got.replayedOriginal).toEqual(ref.replayedOriginal);
        expect(got.originalInReplay).toBe(ref.originalInReplay);
        expect(got.originalInFreshSeedIndexes).toEqual(ref.originalInFreshSeedIndexes);

        // 11.7 / 11.8: every Pre_Existing_Ghost and New_Ghost is listed, once, in order.
        expect(got.preExistingGhosts).toEqual(ref.preExistingGhosts);
        expect(got.newGhosts).toEqual(ref.newGhosts);
        expect(
          got.ghosts.map((g) => ({ identity: g.identity, finding: g.finding, origin: g.origin, preExisting: g.preExisting })),
        ).toEqual(ref.ghosts.map((g) => ({ identity: g.identity, finding: g.finding, origin: g.origin, preExisting: g.preExisting })));

        // Coverage: the two lists partition every non-original identity seen anywhere.
        const seen = new Set<string>();
        for (const e of s.explorations) for (const l of e.findings) seen.add(idStr(l.identity));
        for (const l of s.replayOthers) seen.add(idStr(l.identity));
        seen.delete(idStr(s.originalIdentity));
        const listedPre = got.ghosts.filter((g) => g.preExisting).map((g) => idStr(g.identity));
        const listedNew = got.ghosts.filter((g) => !g.preExisting).map((g) => idStr(g.identity));
        expect(new Set([...listedPre, ...listedNew])).toEqual(seen);
        expect(listedPre.length + listedNew.length).toBe(seen.size);

        // ghost_persists iff the original identity appears in the replay or a fresh exploration.
        const originalAnywhere =
          s.replayOriginal !== null || s.explorations.some((e) => e.findings.some((l) => sameId(l.identity, s.originalIdentity)));
        expect(got.verdict.kind === "ghost_persists").toBe(originalAnywhere);
        if (!originalAnywhere) {
          expect(got.verdict.kind === "new_ghost_introduced").toBe(got.newGhosts.length > 0);
        }

        // 11.9 / PB-13.
        if (got.verdict.kind === "no_violation_in_bound") {
          expect(got.replayedOriginal.kind).toBe("no_violation_in_bound");
        }
      }),
      fcConfig,
    );
  });
});

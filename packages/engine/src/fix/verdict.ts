/**
 * Verdict of the re-verification step (Requirements 9.3, 9.4, 9.5, 10.4, 11.3 to 11.9;
 * F-17, F-18). `verdictText` (Requirement 13) is added to this file by task 7.12.
 * Source: .kiro/specs/fix-and-reverify/design.md, "Interaction with the explorer" and
 * Property 13.
 *
 * Two layers:
 * - `combineVerdictCore` is pure. It takes the Original_Finding's Ghost_Identity, the
 *   Replay_Check result, the Fresh_Explorations and a precomputed set of identities that
 *   count as Pre_Existing_Ghosts, and returns the Verdict, the Fresh_Outcome, the
 *   `replayedOriginal` outcome and the ghost lists. Property 13 drives this layer.
 * - `combineVerdict` computes the Pre_Existing_Ghost set (`classifyPreExisting`) and then
 *   calls the core. The classification runs the simulator, so it lives outside the core.
 *
 * Rules:
 * - Ghost_Identity (F-17, identity.ts). A replay candidate carries its identity (the
 *   Replay_Check keeps loop identities, 11.2). A fresh finding's identity comes from
 *   `identityOfFinding`; if that is null (a malformed id, an engine defect), the fallback
 *   is `(finding.ghostClass, findingEntity(finding) ?? finding.id)`, so every finding has
 *   an identity and nothing is silently dropped.
 * - Non-original ghosts are collected in this order: the fresh findings in Reverify_Seed
 *   order (finding order within one exploration), then the Replay_Check's other
 *   candidates. The first finding per identity is kept, so both lists are deduplicated by
 *   identity. The original identity is never listed in either list.
 * - Pre_Existing_Ghost vs New_Ghost (11.3): an identity is pre-existing when it is the
 *   identity of one of the Original_Findings, or when replaying the counterexample of any
 *   re-verification finding with that identity (its seed and commands) on Original_IR
 *   shows that identity. Otherwise it is new.
 * - Verdict (F-18, 11.4): `ghost_persists` when the Replay_Check or any Fresh_Exploration
 *   shows the original identity; otherwise `new_ghost_introduced` when any New_Ghost
 *   exists (fresh or replay); otherwise `no_violation_in_bound`.
 * - Carried counterexample (11.6): the Replay_Check's when it showed the original,
 *   otherwise the first fresh finding with the original identity in Reverify_Seed order.
 * - Carried New_Ghost (11.7): the first New_Ghost in Reverify_Seed order; when only the
 *   Replay_Check showed a New_Ghost, the Replay_Check's first New_Ghost.
 * - Fresh_Outcome (10.4, F-18): the same precedence over the fresh findings alone.
 * - `replayedOriginal` (9.3 to 9.5): `ghost_persists` with the Replay_Check counterexample
 *   when it showed the original; otherwise `new_ghost_introduced` with its first New_Ghost
 *   candidate; otherwise `no_violation_in_bound`. A Verdict of `no_violation_in_bound`
 *   therefore implies `replayedOriginal` is `no_violation_in_bound` (11.9, PB-13).
 *
 * Pure apart from the simulator runs of `classifyPreExisting`, which are deterministic:
 * no clock, no randomness, no throw, no catch.
 */

import { isAutomationFlip } from "../spec/timeline";
import type { Counterexample, ExploredBound, Finding, ReverifyOutcome, TraceStep } from "../types";
import type { FreshExploration } from "./explorations";
import {
  findingEntity,
  identityOfFinding,
  identityString,
  sameIdentity,
  type GhostIdentity,
} from "./identity";
import { runReplayCheck, type ReplayCheckResult } from "./replayCheck";
import {
  checkBannedWords,
  flipPeriodSentence,
  ghostPersistsVerdictText,
  newGhostVerdictText,
  noFlipPeriodSentence,
  noViolationVerdictText,
  preExistingGhostsSentence,
  TIME_LIMIT_SENTENCE,
  type VerdictBoundText,
} from "./text";
import { FIX_INTERNAL_ERROR_PREFIX, type FixError, type FixInput } from "./types";

// ---------------------------------------------------------------------------
// Inputs and outputs
// ---------------------------------------------------------------------------

/** The parts of a Replay_Check result the verdict reads (`ReplayCheckResult` fits). */
export interface VerdictReplayInput {
  original: { counterexample: Counterexample } | null;
  others: readonly { identity: GhostIdentity; finding: Finding }[];
}

/** The parts of a Fresh_Exploration the verdict reads (`FreshExploration` fits). */
export interface VerdictFreshInput {
  seedIndex: number;
  findings: readonly Finding[];
}

export interface VerdictCoreInput {
  originalIdentity: GhostIdentity;
  replay: VerdictReplayInput;
  /** In Reverify_Seed order. */
  explorations: readonly VerdictFreshInput[];
  /** `identityString`s of the identities that are Pre_Existing_Ghosts (11.3). */
  preExisting: ReadonlySet<string>;
}

/** Where a listed ghost was first seen. */
export type GhostOrigin = { kind: "fresh"; seedIndex: number } | { kind: "replay" };

export interface ClassifiedGhost {
  identity: GhostIdentity;
  finding: Finding;
  origin: GhostOrigin;
  preExisting: boolean;
}

export interface CombinedVerdict {
  /** Combined Verdict of the Replay_Check and the Fresh_Explorations (`FixResult.outcome`). */
  verdict: ReverifyOutcome;
  /** Fresh_Explorations alone (`FixReport.freshOutcome`). */
  freshOutcome: ReverifyOutcome;
  /** Replay_Check alone (`FixResult.replayedOriginal`). */
  replayedOriginal: ReverifyOutcome;
  /** 11.8, deduplicated by identity. */
  preExistingGhosts: Finding[];
  /** 11.7, deduplicated by identity, in carry order. */
  newGhosts: Finding[];
  /** Every non-original identity, in collection order. */
  ghosts: ClassifiedGhost[];
  originalInReplay: boolean;
  /** Seed indexes of the Fresh_Explorations that showed the original identity. */
  originalInFreshSeedIndexes: number[];
}

// ---------------------------------------------------------------------------
// Identity of a fresh finding
// ---------------------------------------------------------------------------

/** `identityOfFinding`, or the documented fallback for a malformed id. Total. */
export function verdictIdentityOfFinding(finding: Finding): GhostIdentity {
  return (
    identityOfFinding(finding) ?? {
      ghostClass: finding.ghostClass,
      entity: findingEntity(finding) ?? finding.id,
    }
  );
}

interface Collected {
  identity: GhostIdentity;
  finding: Finding;
  origin: GhostOrigin;
}

/** Non-original ghosts: fresh in Reverify_Seed order, then replay; first per identity. */
function collectGhosts(
  originalIdentity: GhostIdentity,
  replay: VerdictReplayInput,
  explorations: readonly VerdictFreshInput[],
): Collected[] {
  const seen = new Set<string>([identityString(originalIdentity)]);
  const out: Collected[] = [];
  const add = (identity: GhostIdentity, finding: Finding, origin: GhostOrigin): void => {
    const key = identityString(identity);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ identity, finding, origin });
  };
  for (const e of explorations) {
    for (const f of e.findings) add(verdictIdentityOfFinding(f), f, { kind: "fresh", seedIndex: e.seedIndex });
  }
  for (const c of replay.others) add(c.identity, c.finding, { kind: "replay" });
  return out;
}

// ---------------------------------------------------------------------------
// Pure core
// ---------------------------------------------------------------------------

export function combineVerdictCore(input: VerdictCoreInput): CombinedVerdict {
  const { originalIdentity, replay, explorations, preExisting } = input;

  // Original identity in the fresh explorations, first in Reverify_Seed order (11.6).
  let firstFreshOriginal: Finding | null = null;
  const originalInFreshSeedIndexes: number[] = [];
  for (const e of explorations) {
    const hit = e.findings.find((f) => sameIdentity(verdictIdentityOfFinding(f), originalIdentity));
    if (hit === undefined) continue;
    originalInFreshSeedIndexes.push(e.seedIndex);
    if (firstFreshOriginal === null) firstFreshOriginal = hit;
  }

  const ghosts: ClassifiedGhost[] = collectGhosts(originalIdentity, replay, explorations).map((g) => ({
    ...g,
    preExisting: preExisting.has(identityString(g.identity)),
  }));
  const newGhosts = ghosts.filter((g) => !g.preExisting);
  const firstFreshNew = newGhosts.find((g) => g.origin.kind === "fresh") ?? null;

  // 9.3 to 9.5: the Replay_Check alone. Its New_Ghosts are the replay's other candidates
  // whose identity is not pre-existing, in the replay's candidate order.
  const replayNew = replay.others.find(
    (c) =>
      !sameIdentity(c.identity, originalIdentity) && !preExisting.has(identityString(c.identity)),
  );
  const replayedOriginal: ReverifyOutcome =
    replay.original !== null
      ? { kind: "ghost_persists", counterexample: replay.original.counterexample }
      : replayNew !== undefined
        ? { kind: "new_ghost_introduced", finding: replayNew.finding }
        : { kind: "no_violation_in_bound" };

  // F-18 over the fresh explorations alone.
  const freshOutcome: ReverifyOutcome =
    firstFreshOriginal !== null
      ? { kind: "ghost_persists", counterexample: firstFreshOriginal.counterexample }
      : firstFreshNew !== null
        ? { kind: "new_ghost_introduced", finding: firstFreshNew.finding }
        : { kind: "no_violation_in_bound" };

  // F-18 over the Replay_Check and the fresh explorations (11.4, 11.6, 11.7).
  let verdict: ReverifyOutcome;
  if (replay.original !== null) {
    verdict = { kind: "ghost_persists", counterexample: replay.original.counterexample };
  } else if (firstFreshOriginal !== null) {
    verdict = { kind: "ghost_persists", counterexample: firstFreshOriginal.counterexample };
  } else if (newGhosts.length > 0) {
    verdict = { kind: "new_ghost_introduced", finding: newGhosts[0]!.finding };
  } else {
    verdict = { kind: "no_violation_in_bound" };
  }

  return {
    verdict,
    freshOutcome,
    replayedOriginal,
    preExistingGhosts: ghosts.filter((g) => g.preExisting).map((g) => g.finding),
    newGhosts: newGhosts.map((g) => g.finding),
    ghosts,
    originalInReplay: replay.original !== null,
    originalInFreshSeedIndexes,
  };
}

// ---------------------------------------------------------------------------
// Pre_Existing_Ghost classification (runs the simulator on Original_IR)
// ---------------------------------------------------------------------------

export type PreExistingOutcome =
  | { ok: true; preExisting: Set<string> }
  | { ok: false; error: Extract<FixError, { code: "replay_failed" }> };

/**
 * True when running `finding`'s counterexample (seed and commands) on Original_IR, with
 * the Fix_Input monitors, layout and assumptions, shows `finding`'s Ghost_Identity. Uses
 * the Replay_Check with `finding` in place of the Original_Finding.
 */
export function reproducesOnOriginal(
  input: FixInput,
  finding: Finding,
): { ok: true; reproduces: boolean } | { ok: false; error: Extract<FixError, { code: "replay_failed" }> } {
  const r = runReplayCheck({ ...input, finding }, input.ir);
  if (!r.ok) {
    return {
      ok: false,
      error: { code: "replay_failed", detail: `reproducing ${finding.id} on the original automations: ${r.error.detail}` },
    };
  }
  return { ok: true, reproduces: r.result.originalSeen };
}

/**
 * 11.3: the identity strings of the non-original ghosts that are Pre_Existing_Ghosts.
 * Original_Findings are checked first; the simulator runs only for the other identities,
 * one finding at a time in collection order, stopping at the first that reproduces.
 */
export function classifyPreExisting(
  input: FixInput,
  replay: VerdictReplayInput,
  explorations: readonly VerdictFreshInput[],
  originalIdentity: GhostIdentity,
): PreExistingOutcome {
  const known = new Set(input.findings.map((f) => identityString(verdictIdentityOfFinding(f))));

  // Every re-verification finding per non-original identity, in collection order.
  const byIdentity = new Map<string, Finding[]>();
  const push = (identity: GhostIdentity, finding: Finding): void => {
    if (sameIdentity(identity, originalIdentity)) return;
    const key = identityString(identity);
    const list = byIdentity.get(key);
    if (list === undefined) byIdentity.set(key, [finding]);
    else list.push(finding);
  };
  for (const e of explorations) for (const f of e.findings) push(verdictIdentityOfFinding(f), f);
  for (const c of replay.others) push(c.identity, c.finding);

  const preExisting = new Set<string>();
  for (const [key, findings] of byIdentity) {
    if (known.has(key)) {
      preExisting.add(key);
      continue;
    }
    for (const f of findings) {
      const r = reproducesOnOriginal(input, f);
      if (!r.ok) return r;
      if (r.reproduces) {
        preExisting.add(key);
        break;
      }
    }
  }
  return { ok: true, preExisting };
}

// ---------------------------------------------------------------------------
// Wrapper
// ---------------------------------------------------------------------------

export type CombineVerdictOutcome =
  | { ok: true; result: CombinedVerdict }
  | { ok: false; error: Extract<FixError, { code: "replay_failed" }> };

/**
 * The Verdict for one Fix_Proposal: classifies the non-original ghosts against
 * Original_IR (`input.ir`) and `input.findings`, then applies `combineVerdictCore`.
 */
export function combineVerdict(
  input: FixInput,
  replay: ReplayCheckResult,
  explorations: readonly FreshExploration[],
): CombineVerdictOutcome {
  const classified = classifyPreExisting(input, replay, explorations, replay.originalIdentity);
  if (!classified.ok) return classified;
  return {
    ok: true,
    result: combineVerdictCore({
      originalIdentity: replay.originalIdentity,
      replay,
      explorations,
      preExisting: classified.preExisting,
    }),
  };
}

// ---------------------------------------------------------------------------
// Verdict text (Requirement 13; task 7.12)
// ---------------------------------------------------------------------------
//
// Rules:
// - 13.1 `no_violation_in_bound`: "No violation of <sentence> in <N> sequences of ≤<K>
//   events (seed <S> + 3 fresh seeds), under these assumptions." The sentence is the
//   Original_Finding's `violation.sentence`, N is `bound.sequences`, K is
//   `bound.maxCommands`, S is `Budget.seed`. Sentences are rendered verbatim, unquoted.
// - 13.2 `ghost_persists`: "Ghost persists. Violated: <sentence>. Explored bound: <N>
//   sequences of ≤<K> events (seed <S> + 3 fresh seeds)." The sentence is the carried
//   counterexample's `violation.sentence`, which for a slowed loop is the loop check's
//   sentence, not the original Stability sentence.
// - 13.3 For a persisting poltergeist (original identity class `poltergeist`), the
//   Oscillating_Entity is the identity's entity. Flips are Automation_Flips
//   (`isAutomationFlip`), the flip notion of the loop check and of F-07. The period is
//   the time from the second-to-last flip into the state of the final flip to the final
//   flip. With fewer than two flips into the same state, a fixed sentence says no
//   period is given.
// - 13.4 `new_ghost_introduced`: "New ghost introduced. <title>. Violated: <sentence>.
//   Explored bound: ..." from the carried New_Ghost.
// - 13.5 then 13.6 are appended in that order: the time-limit sentence when
//   `bound.timedOut`, then the titles of the Pre_Existing_Ghosts joined by "; ".
// - 13.7 The rendered text goes through `checkBannedWords`, with every user-supplied
//   value (sentences, titles, entity, state) masked. A hit is an engine defect in the
//   fixed text and is returned as `{ ok: false, error: { code: "internal", message } }`
//   with a message starting with FIX_INTERNAL_ERROR_PREFIX. Nothing is thrown.

export interface VerdictTextInput {
  /** The combined Verdict (`CombinedVerdict.verdict`), carrying its counterexample or New_Ghost. */
  verdict: ReverifyOutcome;
  /** The Original_Finding's Ghost_Identity. */
  originalIdentity: GhostIdentity;
  /** The Original_Finding's `violation.sentence` (13.1). */
  originalSentence: string;
  bound: Pick<ExploredBound, "sequences" | "maxCommands" | "timedOut">;
  /** `Budget.seed` (S of 13.1). */
  budgetSeed: number;
  /** `CombinedVerdict.preExistingGhosts` (13.6). */
  preExistingGhosts: readonly Pick<Finding, "title">[];
}

export type VerdictTextResult =
  | { ok: true; text: string }
  | { ok: false; error: Extract<FixError, { code: "internal" }> };

/** The last two Automation_Flips of `entityId` into the same state (13.3). */
export interface FlipPeriod {
  state: string;
  ms: number;
}

/**
 * The time between the final Automation_Flip of `entityId` and the latest earlier
 * Automation_Flip of `entityId` into the same state, or `null` when there is no such pair.
 */
export function lastSameStateFlipPeriod(trace: readonly TraceStep[], entityId: string): FlipPeriod | null {
  const flips: { state: string; time: number }[] = [];
  for (const step of trace) {
    if (!isAutomationFlip(step) || step.effect === undefined || step.effect.entityId !== entityId) continue;
    flips.push({ state: step.effect.new, time: step.time });
  }
  const last = flips[flips.length - 1];
  if (last === undefined) return null;
  for (let i = flips.length - 2; i >= 0; i -= 1) {
    const earlier = flips[i]!;
    if (earlier.state === last.state) return { state: last.state, ms: last.time - earlier.time };
  }
  return null;
}

/** The deterministic verdict sentence(s) of Requirement 13. */
export function verdictText(input: VerdictTextInput): VerdictTextResult {
  const b: VerdictBoundText = {
    sequences: input.bound.sequences,
    maxCommands: input.bound.maxCommands,
    seed: input.budgetSeed,
  };
  const parts: string[] = [];
  const userValues: string[] = [input.originalSentence, input.originalIdentity.entity];
  const v = input.verdict;

  if (v.kind === "no_violation_in_bound") {
    parts.push(noViolationVerdictText(input.originalSentence, b));
  } else if (v.kind === "ghost_persists") {
    const sentence = v.counterexample.violation.sentence;
    userValues.push(sentence);
    parts.push(ghostPersistsVerdictText(sentence, b));
    if (input.originalIdentity.ghostClass === "poltergeist") {
      const entity = input.originalIdentity.entity;
      const period = lastSameStateFlipPeriod(v.counterexample.trace, entity);
      if (period === null) {
        parts.push(noFlipPeriodSentence(entity));
      } else {
        userValues.push(period.state);
        parts.push(flipPeriodSentence(entity, period.state, period.ms));
      }
    }
  } else {
    const { title, violation } = v.finding;
    userValues.push(title, violation.sentence);
    parts.push(newGhostVerdictText(title, violation.sentence, b));
  }

  if (input.bound.timedOut) parts.push(TIME_LIMIT_SENTENCE);
  if (input.preExistingGhosts.length > 0) {
    const titles = input.preExistingGhosts.map((g) => g.title);
    userValues.push(...titles);
    parts.push(preExistingGhostsSentence(titles));
  }

  const text = parts.join(" ");
  const banned = checkBannedWords(text, userValues);
  if (banned !== null) {
    return {
      ok: false,
      error: {
        code: "internal",
        message: `${FIX_INTERNAL_ERROR_PREFIX}: verdict text contains the banned word "${banned}"`,
      },
    };
  }
  return { ok: true, text };
}

/**
 * Replay_Check of the re-verification step (Requirements 9.1, 9.2, 9.3, 9.5, 9.6, 9.7;
 * F-19, D-FIX-2).
 * Source: .kiro/specs/fix-and-reverify/design.md, "Interaction with the explorer".
 *
 * What it does:
 * 1. Builds a `RunEnv` from Patched_IR and the Fix_Input monitors, layout and assumptions,
 *    and runs every stored counterexample command, in order, with the counterexample's
 *    seed as simulator seed, through the explorer's `executeRun` (9.1). The stop rule is
 *    `{ kind: "target", key: REPLAY_SENTINEL_KEY }`. Every explorer key string has the form
 *    `<monitorKey>@<entity>`, and the sentinel has no `@`, so no violation can match it and
 *    the run applies every command (D-FIX-2). It still ends early on a runaway (`halted`
 *    or `run_limit`), exactly as the explorer would.
 * 2. Feeds every trace step to a fresh `createLoopCheck()` (9.2).
 * 3. Collects the candidate violations: monitor, oscillation and runaway keys from
 *    `RunContext.rejectedKeys` (the sentinel rule records every key it sees there), and
 *    loop-check violations from the fresh loop check. `loop@...` entries of `rejectedKeys`
 *    come from the run's own loop check, which sees the same steps as the fresh one, so
 *    they are skipped in favour of the fresh loop check's violations.
 * 4. A key string carries no `Violation`. For each non-loop key the `Violation` is obtained
 *    deterministically by re-running the same commands with the same seed and that key as
 *    the target (the explorer's "target" stop rule, the same rule it uses to store a
 *    counterexample). The simulator is deterministic, so the targeted run's trace is a
 *    prefix of the full replay trace, and the violation's `stepIndex` and `time` index the
 *    full trace too.
 * 5. Classifies each candidate by Ghost_Identity (identity.ts) and keeps the first
 *    candidate per identity, ordered by violation time, then step index, then source
 *    (runner, loop, runaway, as the explorer orders candidates), then key string. For the
 *    original identity, the Original_Finding's own key (for example `spec:0@...`) is kept
 *    instead when the replay saw it, so the carried counterexample names the same violated
 *    sentence; otherwise the first candidate (for example a slowed loop's `loop@...`).
 *    Candidates stay in order of each identity's first violation.
 * 6. Computes Replay_Divergence (9.6): the first index at which the replay trace and the
 *    stored `counterexample.trace` differ by structural deep equality, or, when one trace
 *    is a strict prefix of the other, the length of the shorter one; `null` when both are
 *    equal.
 *
 * Each candidate carries a `Counterexample` (9.3, 11.6) and a `Finding` built with the
 * explorer's own `buildFinding` (9.4, 11.7):
 * - `seed`: the stored counterexample's seed (the replay's simulator seed).
 * - `path`: the stored path with its violation key replaced by the candidate's key
 *   (`formatPath` of the parsed stored path). The commands were generated from that path,
 *   so `replay` with Patched_IR reproduces them when the patch leaves the command targets
 *   unchanged (no template in this module changes entities or opaque triggers). When the
 *   stored path does not parse it is copied unchanged.
 * - `commands` and `trace`: the full Replay_Check commands and trace (9.3).
 * - `violation`: the candidate's violation; `assumptions`: the Fix_Input assumptions.
 * - `locallyMinimal` is left unset: the replay runs no local-minimality check.
 *
 * Not applied here: the explorer drops a loop-check finding when another finding shares
 * its entity (explorer Requirements 8.6, 10.6). The Replay_Check keeps every identity,
 * because Requirement 11.2 needs a loop on the Oscillating_Entity to count as the original
 * ghost even when another monitor also reports that entity. `ReplayCandidate.source` lets
 * the verdict step apply its own rule.
 *
 * Errors (9.7): an `executeRun` error outcome (the simulator or environment model rejected
 * Patched_IR, or a later simulator/monitor error) becomes `replay_failed` with the
 * explorer's detail text, which names the rejection code. Two engine-defect cases also
 * return `replay_failed` with an explanatory detail: the Original_Finding has no
 * Ghost_Identity, and a targeted re-run does not reproduce a key the full replay saw.
 *
 * Pure: no clock, no randomness, no throw, no catch.
 */

import { buildFinding } from "../explore/findings";
import type { ViolationSource } from "../explore/keys";
import { createLoopCheck } from "../explore/loopCheck";
import { formatPath, parsePath } from "../explore/path";
import { executeRun, type RunEnv } from "../explore/run";
import type { Counterexample, EnvCommand, Finding, IR, TraceStep, Violation } from "../types";
import {
  identityOfFinding,
  identityOfKeyString,
  identityOfViolation,
  identityString,
  sameIdentity,
  type GhostIdentity,
} from "./identity";
import { structurallyEqual } from "./input";
import type { FixError, FixInput } from "./types";

/** A stop-rule key no violation can have: explorer keys always contain `@` (D-FIX-2). */
export const REPLAY_SENTINEL_KEY = "fix-replay-sentinel";

/** How the full Replay_Check run ended (the explorer's run outcome, without a violation). */
export type ReplayStop =
  /** Every stored command was applied. */
  | "open"
  /** A runaway with involved automations ended the run (its key is a candidate). */
  | "halted"
  /** A runaway with no automation involved ended the run (explorer X-10). */
  | "run_limit";

/** One Ghost_Identity seen in the Replay_Check, with the first violation that showed it. */
export interface ReplayCandidate {
  identity: GhostIdentity;
  /** The explorer key string, e.g. `spec:0@light.living_room` or `loop@light.living_room`. */
  keyString: string;
  source: ViolationSource;
  violation: Violation;
  /** Full Replay_Check commands and trace with this violation (9.3, 11.6). */
  counterexample: Counterexample;
  /** Built with the explorer's `buildFinding` from the key and counterexample (9.4, 11.7). */
  finding: Finding;
}

/**
 * Result of the Replay_Check, consumed by `combineVerdict` (verdict.ts).
 *
 * - `originalSeen` is true exactly when `original` is not null (9.3).
 * - `candidates` has one entry per Ghost_Identity, in violation order; it includes
 *   `original` when seen. `others` is `candidates` without the original identity, the
 *   input for Pre_Existing_Ghost / New_Ghost classification (9.4, 11.3).
 * - `keys` lists every distinct key string seen (including loop keys from the fresh loop
 *   check), in candidate order, for information.
 */
export interface ReplayCheckResult {
  originalIdentity: GhostIdentity;
  originalSeen: boolean;
  original: ReplayCandidate | null;
  candidates: ReplayCandidate[];
  others: ReplayCandidate[];
  keys: string[];
  /** The commands actually applied (all stored commands unless a runaway ended the run). */
  commands: EnvCommand[];
  trace: TraceStep[];
  stop: ReplayStop;
  /** Requirement 9.6. */
  replayDivergence: number | null;
}

export type ReplayCheckOutcome =
  | { ok: true; result: ReplayCheckResult }
  | { ok: false; error: Extract<FixError, { code: "replay_failed" }> };

const SOURCE_ORDER: Readonly<Record<ViolationSource, number>> = { runner: 0, loop: 1, runaway: 2 };

function replayFailed(detail: string): ReplayCheckOutcome {
  return { ok: false, error: { code: "replay_failed", detail } };
}

/**
 * First index where the two traces differ by structural deep equality; the shorter
 * length when one is a strict prefix of the other; `null` when they are equal (9.6).
 */
export function replayDivergence(replayTrace: readonly TraceStep[], storedTrace: readonly TraceStep[]): number | null {
  const n = Math.min(replayTrace.length, storedTrace.length);
  for (let i = 0; i < n; i += 1) {
    if (!structurallyEqual(replayTrace[i], storedTrace[i])) return i;
  }
  return replayTrace.length === storedTrace.length ? null : n;
}

/** The stored path with its violation key replaced, or the stored path when it does not parse. */
function pathForKey(storedPath: string, key: string): string {
  const parsed = parsePath(storedPath);
  return parsed.ok ? formatPath(parsed.counterexamplePath, parsed.replayPath, key) : storedPath;
}

/** The key string of a `Finding.id` (`<ghostClass>:<key>`), or `null` without a `:`. */
function findingKeyString(findingId: string): string | null {
  const colon = findingId.indexOf(":");
  return colon < 0 ? null : findingId.slice(colon + 1);
}

interface RawCandidate {
  identity: GhostIdentity;
  keyString: string;
  source: ViolationSource;
  violation: Violation;
}

/**
 * Runs the Replay_Check of `input.finding`'s counterexample on `irUnderTest` (Patched_IR,
 * or Original_IR for Property 14).
 */
export function runReplayCheck(input: FixInput, irUnderTest: IR): ReplayCheckOutcome {
  const originalIdentity = identityOfFinding(input.finding);
  if (originalIdentity === null) {
    return replayFailed(`the finding ${input.finding.id} has no ghost identity`);
  }

  const stored = input.finding.counterexample;
  const env: RunEnv = {
    ir: irUnderTest,
    layout: input.layout,
    monitors: input.monitors,
    assumptions: input.assumptions,
  };

  // 9.1: every stored command, in order, with the stored seed; nothing can match the sentinel.
  const full = executeRun(env, stored.seed, { kind: "target", key: REPLAY_SENTINEL_KEY }, stored.commands);
  if (full.outcome.kind === "error") return replayFailed(full.outcome.detail);
  if (full.outcome.kind === "violation") {
    // Unreachable: no key equals the sentinel. Reported rather than ignored.
    return replayFailed(`the replay stopped on ${full.outcome.keyString}, which should be impossible`);
  }
  const stop: ReplayStop = full.outcome.kind;
  const commands = full.applied.slice();
  const trace = full.trace().slice();

  // 9.2: a fresh loop check over every replay step.
  const loop = createLoopCheck();
  for (const step of trace) loop.onStep(step);

  const raw: RawCandidate[] = [];
  const loopViolations = loop.violations();
  loop.entities().forEach((entity, i) => {
    const violation = loopViolations[i]!;
    const identity = identityOfViolation(violation, trace, { source: "loop", loopEntity: entity });
    if (identity !== null) raw.push({ identity, keyString: `loop@${entity}`, source: "loop", violation });
  });

  for (const key of full.rejectedKeys) {
    if (key.startsWith("loop@")) continue;
    const identity = identityOfKeyString(key, input.monitors);
    if (identity === null) return replayFailed(`the replay saw the key ${key}, which has no ghost identity`);
    const targeted = executeRun(env, stored.seed, { kind: "target", key }, stored.commands);
    if (targeted.outcome.kind === "error") return replayFailed(targeted.outcome.detail);
    if (targeted.outcome.kind !== "violation") {
      return replayFailed(`a targeted re-run did not reproduce the key ${key} seen in the replay`);
    }
    raw.push({ identity, keyString: key, source: targeted.outcome.source, violation: targeted.outcome.violation });
  }

  raw.sort(
    (a, b) =>
      a.violation.time - b.violation.time ||
      a.violation.stepIndex - b.violation.stepIndex ||
      SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source] ||
      (a.keyString < b.keyString ? -1 : a.keyString > b.keyString ? 1 : 0),
  );

  // One raw candidate per identity: the first in order, except that the original identity
  // prefers the Original_Finding's own key when the replay saw it, so the carried
  // counterexample reports the same violated sentence (13.2).
  const originalKey = findingKeyString(input.finding.id);
  const exactOriginal = raw.find((c) => c.keyString === originalKey && sameIdentity(c.identity, originalIdentity));
  const seen = new Set<string>();
  const candidates: ReplayCandidate[] = [];
  for (const first of raw) {
    const id = identityString(first.identity);
    if (seen.has(id)) continue;
    seen.add(id);
    const c = exactOriginal !== undefined && sameIdentity(first.identity, originalIdentity) ? exactOriginal : first;
    const counterexample: Counterexample = {
      seed: stored.seed,
      path: pathForKey(stored.path, c.keyString),
      commands: commands.slice(),
      trace: trace.slice(),
      violation: c.violation,
      assumptions: input.assumptions,
    };
    const key = { monitorKey: c.keyString.slice(0, c.keyString.indexOf("@")), entity: c.identity.entity };
    const finding = buildFinding({ key, keyString: c.keyString, source: c.source, counterexample });
    candidates.push({ ...c, counterexample, finding });
  }

  const original = candidates.find((c) => sameIdentity(c.identity, originalIdentity)) ?? null;
  return {
    ok: true,
    result: {
      originalIdentity,
      originalSeen: original !== null,
      original,
      candidates,
      others: candidates.filter((c) => c !== original),
      keys: [...new Set(raw.map((c) => c.keyString))],
      commands,
      trace,
      stop,
      replayDivergence: replayDivergence(trace, stored.trace),
    },
  };
}

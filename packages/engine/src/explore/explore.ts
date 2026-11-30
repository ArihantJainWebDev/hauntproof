/**
 * The explorer (M4, Frankenstein part ④). Source: .kiro/specs/explorer/design.md,
 * "Algorithms > explore(input)".
 *
 * Generates environment command sequences with fast-check model-based commands, runs each
 * on a fresh simulator with the environment model, checks every settled state against the
 * house spec, the built-in oscillation monitor and the loop check, and turns each new
 * violation into a shrunk, replayable counterexample and a Finding.
 *
 * - Segments (X-03): one fc.check per Segment; a Segment ends at its first new violation,
 *   which is shrunk toward its key (D-2), stored, checked for local minimality (X-14),
 *   and the next Segment continues with the runs left. budget.numRuns is the total.
 * - Time (X-04, D-7): only the injected clock is read. Without a clock there is no
 *   timeout. fast-check's clock-based options are never used.
 * - Results are bounds: "no violation found in N sequences of up to K commands".
 *
 * Pure apart from the injected clock and onProgress: no Date.now, no Math.random, no
 * exception handling.
 */

import fc from "fast-check";
import { createEnvironmentModel, DEFAULT_ASSUMPTIONS } from "../env";
import { createSimulator } from "../sim";
import type { Counterexample, EnvCommand } from "../types";
import { commandsArbitrary, runCommands } from "./commands";
import { ENGINE_VERSION } from "./defaults";
import { mergeFindings, type StoredFinding } from "./findings";
import { formatPath, readReplayPath } from "./path";
import { executeRun, type RunEnv } from "./run";
import { segmentSeed } from "./seeds";
import { commandTargets } from "./targets";
import type { ExploreInput, ExploreResult, ExploreStats } from "./types";
import { resolveBudget } from "./validate";

export function explore(input: ExploreInput): ExploreResult {
  const options = input.options ?? {};
  const resolved = resolveBudget(options.budget);
  if (!resolved.ok) return { ok: false, error: resolved.error };
  const budget = resolved.budget;
  const assumptions = options.assumptions ?? DEFAULT_ASSUMPTIONS;
  const env: RunEnv = {
    ir: input.ir,
    layout: input.layout,
    monitors: input.monitors,
    assumptions,
    ...(options.initialStates !== undefined ? { initialStates: options.initialStates } : {}),
  };

  // Requirement 1.5: reject bad inputs before any Run. Both factories are deterministic,
  // so every later Run with the same inputs is accepted.
  const model = createEnvironmentModel(input.layout, assumptions);
  if (!model.ok) return { ok: false, error: { code: "environment_rejected", error: model.error } };
  const probe = createSimulator(input.ir, {
    seed: budget.seed,
    layout: input.layout,
    environment: model.model,
    bounds: { cascadeBound: assumptions.cascadeBound, horizonMs: assumptions.horizonMs },
    ...(options.initialStates !== undefined ? { initialStates: options.initialStates } : {}),
  });
  if (!probe.ok) return { ok: false, error: { code: "simulator_rejected", error: probe.error } };

  const targets = commandTargets(input.ir, input.layout);
  const clock = options.clock;
  const start = clock !== undefined ? clock() : 0;
  let timedOut = false;
  const timeUp = (): boolean => {
    if (timedOut) return true;
    if (clock !== undefined && clock() - start >= budget.timeoutMs) timedOut = true;
    return timedOut;
  };

  const stats: ExploreStats = {
    segments: 0,
    runLimits: 0,
    shrinkCandidates: 0,
    minimalityReruns: 0,
    duplicateViolations: 0,
    runsSkippedAfterDeadline: 0,
  };
  const known = new Set<string>();
  const entitiesWithFinding = new Set<string>();
  const stored: StoredFinding[] = [];
  const seeds: number[] = [];
  let sequences = 0;
  let fatal: { detail: string; seed: number; commands: EnvCommand[] } | undefined;

  for (let k = 0; sequences < budget.numRuns && !timedOut && fatal === undefined; k += 1) {
    const seed = segmentSeed(budget.seed, k);
    seeds.push(seed);
    stats.segments += 1;
    /** Undefined while searching; the key being shrunk toward after the first failure (D-2). */
    let target: string | undefined;

    const property = fc.property(commandsArbitrary(targets, budget.maxCommands), (cmds) => {
      if (fatal !== undefined) return true;
      if (target === undefined) {
        // Search.
        if (timeUp()) {
          stats.runsSkippedAfterDeadline += 1;
          return true;
        }
        sequences += 1;
        const ctx = runCommands(env, seed, { kind: "new", known, entitiesWithFinding }, cmds);
        options.onProgress?.({ sequences, findings: stored.length, numRuns: budget.numRuns });
        switch (ctx.outcome.kind) {
          case "error":
            fatal = { detail: ctx.outcome.detail, seed, commands: ctx.applied.slice() };
            return true;
          case "run_limit":
            stats.runLimits += 1;
            break;
          case "violation":
            target = ctx.outcome.keyString;
            return false;
          case "open":
          case "halted":
            break;
        }
        if (ctx.rejectedKeys.size > 0) stats.duplicateViolations += 1;
        return true;
      }
      // Shrink candidate.
      if (timeUp()) return true;
      stats.shrinkCandidates += 1;
      const ctx = runCommands(env, seed, { kind: "target", key: target }, cmds);
      if (ctx.outcome.kind === "error") {
        fatal = { detail: ctx.outcome.detail, seed, commands: ctx.applied.slice() };
        return true;
      }
      return ctx.outcome.kind !== "violation";
    });

    const details = fc.check(property, { seed, numRuns: budget.numRuns - sequences });
    if (fatal !== undefined) break;
    if (!details.failed || target === undefined || details.counterexample === null) continue;

    // Store the counterexample: re-run the shrunk case (D-1, D-11).
    const cmds = details.counterexample[0];
    const replayPath = readReplayPath(String(cmds));
    const ctx = runCommands(env, seed, { kind: "target", key: target }, cmds);
    if (ctx.outcome.kind !== "violation" || replayPath === undefined || details.counterexamplePath === null) {
      fatal = {
        detail:
          replayPath === undefined
            ? "fast-check counterexample carries no replay path"
            : "the shrunk counterexample did not reproduce its violation",
        seed,
        commands: ctx.applied.slice(),
      };
      break;
    }
    const outcome = ctx.outcome;
    const counterexample: Counterexample = {
      seed,
      path: formatPath(details.counterexamplePath, replayPath, outcome.keyString),
      commands: ctx.applied.slice(),
      trace: ctx.trace().slice(),
      violation: outcome.violation,
      assumptions,
    };
    if (isLocallyMinimal(env, counterexample, outcome.keyString, timeUp, stats)) counterexample.locallyMinimal = true;

    stored.push({ key: outcome.key, keyString: outcome.keyString, source: outcome.source, counterexample });
    known.add(outcome.keyString);
    if (outcome.source !== "loop") entitiesWithFinding.add(outcome.key.entity);
  }

  if (fatal !== undefined) return { ok: false, error: { code: "run_failed", ...fatal } };

  return {
    ok: true,
    result: {
      findings: mergeFindings(stored),
      bound: { sequences, maxCommands: budget.maxCommands, seeds, timedOut },
      budget,
      assumptions,
      layout: input.layout,
      coverage: input.ir.coverage,
      engineVersion: ENGINE_VERSION,
    },
    stats,
  };
}

/**
 * X-14: re-run the commands without each single command; locally minimal when no re-run
 * produces the key. Returns false, leaving `locallyMinimal` unset, when the deadline
 * passes before the check completes (X-04).
 */
function isLocallyMinimal(
  env: RunEnv,
  cex: Counterexample,
  key: string,
  timeUp: () => boolean,
  stats: ExploreStats,
): boolean {
  for (let i = 0; i < cex.commands.length; i += 1) {
    if (timeUp()) return false;
    stats.minimalityReruns += 1;
    const without = cex.commands.filter((_, j) => j !== i);
    const ctx = executeRun(env, cex.seed, { kind: "target", key }, without);
    if (ctx.outcome.kind === "violation") return false;
  }
  return true;
}

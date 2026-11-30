/**
 * Replay a stored counterexample from its seed and path (Requirement 6; MWP-7b; X-05).
 *
 * The path carries fast-check's counterexample path, the commands' replay path and the
 * violation key (design "Replay path format"). With `replayPath` and `endOnFailure: true`
 * fast-check evaluates exactly the stored case once (design "X-05 experiment").
 *
 * The inputs (IR, monitors, layout, assumptions, budget.maxCommands, initial states) must
 * be the ones the exploration used, because the command arbitrary depends on them.
 *
 * The one try/catch in src/explore (Requirement 12.4): fast-check throws when a path does
 * not fit the generated value ("Unable to replay"). That is an expected failure for a
 * wrong or tampered path and becomes `invalid_path`; anything else is reported with
 * EXPLORER_INTERNAL_ERROR_PREFIX.
 */

import fc from "fast-check";
import { DEFAULT_ASSUMPTIONS } from "../env";
import { commandsArbitrary, runCommands } from "./commands";
import { EXPLORER_INTERNAL_ERROR_PREFIX } from "./defaults";
import { parsePath } from "./path";
import type { RunContext, RunEnv } from "./run";
import { commandTargets } from "./targets";
import type { ReplayInput, ReplayResult } from "./types";
import { resolveBudget } from "./validate";

const FAST_CHECK_REPLAY_ERROR = "Unable to replay";

export function replay(input: ReplayInput): ReplayResult {
  const parsed = parsePath(input.path);
  if (!parsed.ok) return { ok: false, error: { code: "invalid_path", message: parsed.reason } };
  const options = input.options ?? {};
  const resolved = resolveBudget(options.budget);
  if (!resolved.ok) {
    return { ok: false, error: { code: "invalid_path", message: `invalid budget field ${resolved.error.field}` } };
  }
  const budget = resolved.budget;
  const env: RunEnv = {
    ir: input.ir,
    layout: input.layout,
    monitors: input.monitors,
    assumptions: options.assumptions ?? DEFAULT_ASSUMPTIONS,
    ...(options.initialStates !== undefined ? { initialStates: options.initialStates } : {}),
  };
  const targets = commandTargets(input.ir, input.layout);
  const rule = { kind: "target" as const, key: parsed.key };

  let seen: RunContext | undefined;
  const property = fc.property(commandsArbitrary(targets, budget.maxCommands, parsed.replayPath), (cmds) => {
    seen = runCommands(env, input.seed, rule, cmds);
    return seen.outcome.kind !== "violation";
  });

  let failed: boolean;
  try {
    failed = fc.check(property, {
      seed: input.seed,
      path: parsed.counterexamplePath,
      numRuns: budget.numRuns,
      endOnFailure: true,
    }).failed;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (message.startsWith(FAST_CHECK_REPLAY_ERROR)) {
      return { ok: false, error: { code: "invalid_path", message: `the path does not fit these inputs: ${message}` } };
    }
    return { ok: false, error: { code: "internal", message: `${EXPLORER_INTERNAL_ERROR_PREFIX}: replay failed: ${message}` } };
  }

  const ctx = seen;
  if (!failed || ctx === undefined || ctx.outcome.kind !== "violation") {
    return {
      ok: false,
      error: { code: "replay_mismatch", message: `the replayed case does not produce the violation ${parsed.key}` },
    };
  }
  return {
    ok: true,
    commands: ctx.applied.slice(),
    trace: ctx.trace().slice(),
    violation: ctx.outcome.violation,
    time: ctx.outcome.violation.time,
  };
}

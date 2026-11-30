/**
 * Run execution (design "Runs", "Algorithms > applyAndCheck"; Requirements 3, 4).
 *
 * One Run is one command sequence on a fresh Simulator, Environment_Model, Monitor_Runner
 * and Loop_Check. After each command the new trace steps and the simulator's time are fed
 * to the monitors and the loop check, and the stop rule decides whether a violation ends
 * the Run:
 * - "new" (search): the first violation whose key is not yet known. A Loop_Check
 *   violation is deferred to the end of the Run and only selected if no other monitor
 *   reported the same entity during the Run (Requirement 4.4, D-10).
 * - "target" (shrinking, replay, local minimality, storage): only the target key.
 *
 * `applyAndCheck` is what each fc.Command runs; `executeRun` runs a plain list with the
 * same semantics (D-1), so stored, replayed and re-checked command lists agree.
 *
 * Pure: no clock, no randomness, no exception handling.
 */

import { createEnvironmentModel } from "../env";
import { createSimulator, type Simulator } from "../sim";
import { createMonitorRunner, type MonitorRunner } from "../spec";
import type { Assumptions, EnvCommand, IR, Layout, Monitor, TraceStep, Violation } from "../types";
import { keyString, violationKey, type ViolationSource } from "./keys";
import { createLoopCheck, type LoopCheck } from "./loopCheck";
import type { ViolationKey } from "./types";

export interface RunEnv {
  ir: IR;
  layout: Layout;
  monitors: Monitor[];
  assumptions: Assumptions;
  initialStates?: Record<string, string>;
}

export type StopRule =
  | { kind: "new"; known: ReadonlySet<string>; entitiesWithFinding: ReadonlySet<string> }
  | { kind: "target"; key: string };

export interface Candidate {
  violation: Violation;
  source: ViolationSource;
  key: ViolationKey;
  keyString: string;
}

export type RunOutcome =
  | { kind: "open" }
  | ({ kind: "violation" } & Candidate)
  /** A runaway with no automation involved (X-10). */
  | { kind: "run_limit" }
  /** A runaway whose key the stop rule rejected. */
  | { kind: "halted" }
  | { kind: "error"; detail: string };

export interface RunContext {
  readonly applied: EnvCommand[];
  outcome: RunOutcome;
  /** Keys seen but rejected by the stop rule. */
  readonly rejectedKeys: Set<string>;
  /** The trace so far (empty when the Run could not start). */
  trace(): readonly TraceStep[];
}

interface InternalContext extends RunContext {
  readonly env: RunEnv;
  readonly rule: StopRule;
  readonly sim: Simulator | undefined;
  readonly runner: MonitorRunner | undefined;
  readonly loop: LoopCheck;
  /** Eligible Loop_Check candidates waiting for the end of the Run ("new" rule only). */
  readonly pendingLoops: Candidate[];
  /** Entities reported by the runner or a runaway during this Run. */
  readonly entitiesSeenByOthers: Set<string>;
}

const SOURCE_ORDER: Record<ViolationSource, number> = { runner: 0, loop: 1, runaway: 2 };

/** Fresh Simulator, Environment_Model, Monitor_Runner and Loop_Check (Requirement 3.1). */
export function createRunContext(env: RunEnv, simSeed: number, rule: StopRule): RunContext {
  const base = {
    env,
    rule,
    applied: [] as EnvCommand[],
    rejectedKeys: new Set<string>(),
    loop: createLoopCheck(),
    pendingLoops: [] as Candidate[],
    entitiesSeenByOthers: new Set<string>(),
  };
  const model = createEnvironmentModel(env.layout, env.assumptions);
  if (!model.ok) return failed(base, `environment model rejected the inputs (${model.error.code})`);
  const created = createSimulator(env.ir, {
    seed: simSeed,
    layout: env.layout,
    environment: model.model,
    bounds: { cascadeBound: env.assumptions.cascadeBound, horizonMs: env.assumptions.horizonMs },
    ...(env.initialStates !== undefined ? { initialStates: env.initialStates } : {}),
  });
  if (!created.ok) return failed(base, `simulator rejected the inputs (${created.error.code})`);
  const sim = created.sim;
  const runner = createMonitorRunner(env.monitors, sim.snapshot().states);
  const ctx: InternalContext = {
    ...base,
    sim,
    runner,
    outcome: { kind: "open" },
    trace: () => sim.trace,
  };
  return ctx;
}

function failed(base: Omit<InternalContext, "sim" | "runner" | "outcome" | "trace">, detail: string): RunContext {
  const ctx: InternalContext = {
    ...base,
    sim: undefined,
    runner: undefined,
    outcome: { kind: "error", detail },
    trace: () => [],
  };
  return ctx;
}

function internal(ctx: RunContext): InternalContext {
  return ctx as InternalContext;
}

/**
 * Applies one command, feeds the new steps, updates `outcome`. Returns true when the Run
 * stops (no further command may be applied).
 */
export function applyAndCheck(runCtx: RunContext, command: EnvCommand): boolean {
  const ctx = internal(runCtx);
  if (ctx.outcome.kind !== "open" || ctx.sim === undefined || ctx.runner === undefined) return true;
  const sim = ctx.sim;
  const before = sim.trace.length;
  const r = sim.apply(command);
  ctx.applied.push(command);
  if (!r.ok) {
    ctx.outcome = { kind: "error", detail: `simulator returned ${r.error.code} for ${command.kind}` };
    return true;
  }
  const steps = sim.trace.slice(before);
  const fed = ctx.runner.feed(steps, sim.now);
  if (fed.kind === "error") {
    ctx.outcome = { kind: "error", detail: `monitor runner rejected the trace: ${fed.message}` };
    return true;
  }
  for (const s of steps) ctx.loop.onStep(s);

  const trace = sim.trace;
  const { monitors } = ctx.env;
  const candidates: Candidate[] = [];
  const add = (violation: Violation, source: ViolationSource, extra: { loopEntity?: string; runawayIds?: string[] }) => {
    const key = violationKey(violation, source, trace, monitors, extra);
    candidates.push({ violation, source, key, keyString: keyString(key) });
  };
  for (const v of fed.result.violations) add(v, "runner", {});
  const loopViolations = ctx.loop.violations();
  ctx.loop.entities().forEach((entity, i) => add(loopViolations[i]!, "loop", { loopEntity: entity }));

  const runaway = r.outcome.kind === "runaway" ? r.outcome : undefined;
  if (runaway !== undefined) {
    if (runaway.involvedAutomationIds.length === 0) {
      ctx.outcome = { kind: "run_limit" };
      return true;
    }
    const ids = runaway.involvedAutomationIds;
    add(
      {
        sentence:
          `Runaway loop: ${ids.join(", ")} exceeded the cascade bound of ${ctx.env.assumptions.cascadeBound} ` +
          `events at one instant`,
        monitor: "runaway_loop",
        stepIndex: runaway.lastStepIndex,
        time: runaway.time,
      },
      "runaway",
      { runawayIds: ids },
    );
  }

  candidates.sort(
    (a, b) =>
      a.violation.time - b.violation.time ||
      a.violation.stepIndex - b.violation.stepIndex ||
      SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source],
  );
  for (const c of candidates) if (c.source !== "loop") ctx.entitiesSeenByOthers.add(c.key.entity);

  for (const c of candidates) {
    if (select(ctx, c)) {
      ctx.outcome = { kind: "violation", ...c };
      return true;
    }
  }
  if (runaway !== undefined) {
    ctx.outcome = { kind: "halted" };
    return true;
  }
  return false;
}

/** Applies the stop rule to one candidate; may defer an eligible Loop_Check candidate. */
function select(ctx: InternalContext, c: Candidate): boolean {
  const rule = ctx.rule;
  if (rule.kind === "target") {
    if (c.keyString === rule.key) return true;
    ctx.rejectedKeys.add(c.keyString);
    return false;
  }
  if (rule.known.has(c.keyString)) {
    ctx.rejectedKeys.add(c.keyString);
    return false;
  }
  if (c.source !== "loop") return true;
  // Loop_Check (Requirement 4.4, D-10): never for an entity with another finding, and
  // only at the end of the Run, if no other monitor reported the entity meanwhile.
  if (rule.entitiesWithFinding.has(c.key.entity)) {
    ctx.rejectedKeys.add(c.keyString);
    return false;
  }
  if (!ctx.pendingLoops.some((p) => p.keyString === c.keyString)) ctx.pendingLoops.push(c);
  return false;
}

/**
 * Ends the Run: with the "new" rule, selects the first deferred Loop_Check candidate
 * whose entity no other monitor reported during the Run. Idempotent.
 */
export function finishRun(runCtx: RunContext): RunContext {
  const ctx = internal(runCtx);
  if (ctx.outcome.kind === "violation" || ctx.outcome.kind === "error") return ctx;
  for (const p of ctx.pendingLoops) {
    if (ctx.entitiesSeenByOthers.has(p.key.entity)) {
      ctx.rejectedKeys.add(p.keyString);
      continue;
    }
    ctx.outcome = { kind: "violation", ...p };
    return ctx;
  }
  return ctx;
}

/** Plain execution of a command list with the same semantics as fc.modelRun + EnvCmd (D-1). */
export function executeRun(env: RunEnv, simSeed: number, rule: StopRule, commands: readonly EnvCommand[]): RunContext {
  const ctx = createRunContext(env, simSeed, rule);
  for (const command of commands) {
    if (applyAndCheck(ctx, command)) break;
  }
  return finishRun(ctx);
}

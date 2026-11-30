# Design Document: explorer (M4)

## Overview

The explorer is Frankenstein part ④. It drives the simulator (②) and the environment model (③) with generated environment command sequences, checks every settled state against the house spec (⑤), and turns each new violation into a shrunk, replayable, locally minimal counterexample and a `Finding`.

```
explore(input)
  └─ Segment k (fc.check, seed_k, numRuns = runs left)
       └─ Run: fc.commands → fc.modelRun
            └─ per command: sim.apply → new steps → MonitorRunner.feed + LoopCheck.onStep
                 └─ first violation with a new key? → Run fails, key becomes the target
       └─ fast-check shrinks toward the target key
  └─ store counterexample (seed, path, commands, trace, violation)
  └─ local-minimality check
  └─ next Segment with the runs that are left
  └─ merge findings, assemble InvestigationResult
```

Requirements: `.kiro/specs/explorer/requirements.md` (Requirements 1 to 14, decisions X-01 to X-15, all decided).

### Constraints carried from the requirements

- Code in `packages/engine/src/explore/`, tests in `packages/engine/test/explore/`.
- `types.ts`, `src/sim/`, `src/env/` and `src/spec/` are imported and not changed. Other edits: the re-export block in `src/index.ts`; `fast-check` moved to `dependencies` at `4.11.0`, lockfile updated.
- No `Date.now`, `Math.random`, `performance`, DOM, network or `throw` in `src/explore/`. One `try`/`catch`, around `fc.check` in `replay` (Requirement 12.4).
- Results are bounds. No string says "safe", "proves", "proven" or "guaranteed".

## X-05 experiment

Run during design with fast-check 4.11.0 on a toy `fc.commands` model (commands add a number; the property fails when the sum reaches 100), seeds 1, 42, 7, 123456 and 99. The experiment files were deleted afterwards.

| Replay call | Result |
|---|---|
| `fc.check(prop, { seed, path: counterexamplePath })` | Throws `Unable to replay, got wrong path=…` for all 5 seeds |
| Same, with `fc.commands(…, { replayPath })` | Reproduces the shrunk command list for all 5 seeds |
| Same, with `replayPath` and `endOnFailure: true` | Calls the predicate exactly once, on exactly the shrunk command list; stable across calls |

Two further observations:

- The commands' replay path is printed in the counterexample's `toString()` as `/*replayPath="…"*/`. The value also has a `metadataForReplay()` method, but it is not in fast-check's public typings, so the design reads the string form and a test pins that format (Testing Strategy).
- The last predicate call during shrinking is not the counterexample (it is a candidate that passed). The explorer therefore re-executes `RunDetails.counterexample` with `runCommands` rather than keeping the last call's data (D-11).

Consequences, reflected in the requirements:

- `Counterexample.path` carries the counterexample path, the replay path and the target key (format in "Replay path format").
- `replay` uses `replayPath` and `endOnFailure: true`.
- fast-check throws for a path that does not fit, so `replay` wraps `fc.check` in the one allowed `try`/`catch`.

## Decisions

All X-01 to X-15 defaults from the requirements apply. Design decisions added here:

| ID | Decision | Reason |
|---|---|---|
| D-1 | A Run stops at the first command whose feed produces a violation selected by the current stop rule. The stop rule is "new and eligible key" while searching, and "the target key" while shrinking, replaying and checking minimality. | One per-command function (`applyAndCheck`), with `finishRun` at the end, serves all four uses, through `runCommands` for generated sequences and `executeRun` for plain lists, so the stored commands, the replayed commands and the minimality re-runs agree by construction. |
| D-2 | The search/shrink phase is the closure's `target`: undefined while searching, set at the first failure of the Segment. Every predicate call after that is a shrink candidate. | fast-check calls the predicate for shrink candidates only after the first failure, and stops generating new runs then. No fast-check internals are needed. |
| D-3 | Commands use `check(model)` returning `!model.stopped` to skip everything after the stop, so no command throws. The property returns `false` when the Run failed. | fast-check's `modelRun` signals failure by exceptions unless the predicate returns a boolean; `src/explore/` may not throw. |
| D-4 | `executeRun` reads violations from `MonitorRunner.current()` (cumulative) after each feed, adds the Loop_Check's and the runaway's, and picks the first selected one by `(time, stepIndex, source)` with source order runner, Loop_Check, runaway. | Requirement 4.2. A tie between the oscillation monitor and the Loop_Check on the same flip goes to the oscillation monitor, so the Loop_Check is only the target when nothing else saw the entity. |
| D-5 | A spec monitor's key uses its index in the input `Monitor[]`, found with `indexOf` on the `Violation.monitor` reference. | The runner copies the array but keeps the monitor objects, so references match. Identical monitor objects listed twice share the first index, which merges two copies of the same sentence. |
| D-6 | A `SimError` or a runner feed error stops exploration: the property passes every later call without simulating, and `explore` returns `run_failed`. | Requirement 3.6. Generated commands are valid, so this means an engine defect. |
| D-7 | The deadline is checked before every Run, every shrink candidate and every minimality re-run. After it passes, Runs pass without simulating and are not counted, and shrink candidates pass, which ends shrinking with the best counterexample so far. | Requirement 9.2 and X-04, without fast-check's clock-based options. |
| D-8 | Segment seeds: `seed_0 = budget.seed`; `seed_k = mix32(budget.seed + k * 0x9E3779B9)` for k ≥ 1, where `mix32` is the 32-bit murmur3 finaliser on signed 32-bit integers. | Pure, deterministic, spreads seeds. This narrows Requirement 1.4: `budget.seed` must be an integer in the signed 32-bit range, which is the range fast-check seeds use; a value outside it is `invalid_budget`. |
| D-9 | The explorer's internal-error prefix is `EXPLORER_INTERNAL_ERROR_PREFIX = "internal explorer error"`. | The steering rule asks for an internal-error prefix; the parser's `INTERNAL_ERROR_PREFIX` text says "parser", which would mislabel explorer errors. |
| D-10 | Under the `new` stop rule, an eligible Loop_Check candidate does not stop the Run. It is kept as pending, the Run continues, and `finishRun` selects the first pending candidate whose entity no runner or runaway candidate reported during the Run. Under the `target` rule the Loop_Check key stops the Run at once, like any other key. | Requirement 4.4 says "a violation from another monitor in the same Run". The Loop_Check fires at the 5th flip, which is often before a FLIP rule's limit (for example 10 flips in 1 minute on the Hollow House), so stopping at once would make the Loop_Check the target and waste a shrink on a finding that `mergeFindings` later drops. |
| D-11 | Commands of a generated sequence are read only by running the sequence: `runCommands(env, seed, rule, cmds)` runs it with `fc.modelRun` on a fresh `RunContext`, calls `finishRun`, and the commands are `ctx.applied`. The sequence is typed `Iterable<fc.Command<RunModel, RunContext>>` and is never iterated to read commands. | Iterating an `fc.commands` value yields fast-check's internal command wrappers, not the `EnvCmd` objects (found by Property 12, seed -804405273; kept as a regression test). Running the sequence uses only public API and gives exactly the commands that were executed, up to and including the one that stopped the Run. |

## Architecture

```mermaid
flowchart TB
  subgraph explore["src/explore"]
    E[explore.ts<br/>segments, budget, deadline, merge]
    C[commands.ts<br/>arbitrary + fc.Command]
    T[targets.ts<br/>X-11]
    R[run.ts<br/>executeRun, stop rules]
    K[keys.ts<br/>X-09]
    L[loopCheck.ts<br/>Requirement 10]
    CA[causal.ts<br/>X-13]
    F[findings.ts<br/>X-13, merge]
    P[path.ts<br/>replay path]
    RP[replay.ts]
    S[seeds.ts<br/>D-8]
  end
  SIM[src/sim createSimulator]
  ENV[src/env createEnvironmentModel]
  SPEC[src/spec createMonitorRunner, ghostClassOf, timeline]
  FC[fast-check 4.11.0]
  E --> C --> T
  E --> R
  C --> R
  R --> SIM
  R --> ENV
  R --> SPEC
  R --> L
  R --> K
  E --> F --> CA
  F --> SPEC
  E --> P
  RP --> P
  RP --> C
  RP --> R
  E --> FC
  RP --> FC
  E --> S
```

### Module layout

| File | Contents |
|---|---|
| `src/explore/types.ts` | `ExploreInput`, `ExploreOptions`, `ExploreResult`, `ExploreError`, `ExploreStats`, `ExploreProgress`, `ReplayInput`, `ReplayResult`, `ViolationKey`. Types only. |
| `src/explore/defaults.ts` | `DEFAULT_BUDGET`, `ADVANCE_DELTAS`, `COMMAND_WEIGHTS`, `ENGINE_VERSION`, `EXPLORER_INTERNAL_ERROR_PREFIX`. |
| `src/explore/validate.ts` | `resolveBudget(partial)`: defaults and validation (Requirement 1.2, 1.4). |
| `src/explore/targets.ts` | `commandTargets(ir, layout)` (X-11). |
| `src/explore/commands.ts` | `EnvCmd` (an `fc.Command`), `weightedKinds`, `commandArbitraries(targets)`, `commandsArbitrary(targets, maxCommands, replayPath?)`, `runCommands` (D-11). |
| `src/explore/loopCheck.ts` | `createLoopCheck`, `isLoopCheckViolation`, `LOOP_CHECK_MIN_FLIPS`, `LOOP_CHECK_SENTENCE_PREFIX`. |
| `src/explore/keys.ts` | `violationKey(v, trace, monitors)`, `keyString`, `entityOf`. |
| `src/explore/run.ts` | `createRunContext`, `applyAndCheck`, `finishRun`, `executeRun`, stop rules. |
| `src/explore/causal.ts` | `involvedAutomations(trace, violation, key, monitors)`. |
| `src/explore/findings.ts` | `buildFinding`, `mergeFindings`, ghost labels. |
| `src/explore/path.ts` | `formatPath`, `parsePath`, `readReplayPath`. |
| `src/explore/seeds.ts` | `segmentSeed(base, k)`. |
| `src/explore/explore.ts` | `explore`. |
| `src/explore/replay.ts` | `replay`. |
| `src/explore/index.ts` | Public surface. |

`src/index.ts` gains the values `explore`, `replay`, `createLoopCheck`, `isLoopCheckViolation`, `DEFAULT_BUDGET`, `ENGINE_VERSION`, `LOOP_CHECK_MIN_FLIPS` and the corresponding types.

## Components and Interfaces

### Types (`src/explore/types.ts`)

```ts
import type { EnvError } from "../env";
import type { SimError } from "../sim";
import type { Assumptions, Budget, EnvCommand, IR, InvestigationResult, Layout, Monitor,
  TimeMs, TraceStep, Violation } from "../types";

export interface ExploreOptions {
  assumptions?: Assumptions;          // default DEFAULT_ASSUMPTIONS
  budget?: Partial<Budget>;           // defaults DEFAULT_BUDGET
  initialStates?: Record<string, string>;
  /** Milliseconds, monotonic. Without it there is no timeout (X-04). */
  clock?: () => number;
  /** Called after each Run (Requirement 9.6). Its return value is ignored. */
  onProgress?: (p: ExploreProgress) => void;
}

export interface ExploreInput {
  ir: IR;
  monitors: Monitor[];                // HouseSpec.monitors, already parsed
  layout: Layout;
  options?: ExploreOptions;
}

export interface ExploreProgress { sequences: number; findings: number; numRuns: number }

export interface ExploreStats {
  segments: number;
  runLimits: number;                  // X-10
  shrinkCandidates: number;
  minimalityReruns: number;
  duplicateViolations: number;        // Runs whose only violations had known keys
  runsSkippedAfterDeadline: number;
}

export type ExploreError =
  | { code: "invalid_budget"; field: keyof Budget; value: unknown }
  | { code: "simulator_rejected"; error: SimError }
  | { code: "environment_rejected"; error: EnvError }
  | { code: "run_failed"; detail: string; seed: number; commands: EnvCommand[] };

export type ExploreResult =
  | { ok: true; result: InvestigationResult; stats: ExploreStats }
  | { ok: false; error: ExploreError };

/** X-09. `entity` is the entity id, or the sorted comma-joined automation ids for a runaway. */
export interface ViolationKey { monitorKey: string; entity: string }

export interface ReplayInput extends ExploreInput { seed: number; path: string }

export type ReplayResult =
  | { ok: true; commands: EnvCommand[]; trace: TraceStep[]; violation: Violation; time: TimeMs }
  | { ok: false; error: { code: "invalid_path" | "replay_mismatch" | "internal"; message: string } };
```

`ExploreError.run_failed.detail` carries the `SimError` code or the runner's feed message.

### Defaults (`src/explore/defaults.ts`)

```ts
export const DEFAULT_BUDGET: Readonly<Budget> = Object.freeze({ numRuns: 300, maxCommands: 20, timeoutMs: 8_000, seed: 42 });
/** 03 §3.4, in this order so shrinking moves toward 1 s (X-01). */
export const ADVANCE_DELTAS: readonly (number | "to_next_timer")[] = [1_000, 5_000, 30_000, 120_000, 600_000, "to_next_timer"];
export const COMMAND_WEIGHTS = { Advance: 4, Motion: 3, SetAmbient: 2, Door: 2, ManualToggle: 1, Presence: 1, FireOpaque: 1 } as const;
export const ENGINE_VERSION = "0.0.0";      // equals packages/engine/package.json (test)
export const EXPLORER_INTERNAL_ERROR_PREFIX = "internal explorer error";
```

`resolveBudget` fills missing fields from `DEFAULT_BUDGET` and checks: `numRuns` and `maxCommands` positive safe integers; `timeoutMs` finite and `>= 0`; `seed` an integer in `[-2^31, 2^31 - 1]`. The first failing field, in the order numRuns, maxCommands, timeoutMs, seed, is returned.

### Targets (`src/explore/targets.ts`)

```ts
export interface CommandTargets {
  motionAreas: string[];   // Areas with >= 1 motion sensor, Layout order, each id once
  ambientAreas: string[];  // Areas with >= 1 lux sensor
  doors: string[];         // layout doors, Layout order, each once
  lights: string[];        // layout lights, each once
  persons: string[];       // person.<name> ids in the IR (triggers, conditions, actions), name only, IR order
  opaque: Array<{ automationId: string; triggerIndex: number }>; // IR order
}
export function commandTargets(ir: IR, layout: Layout): CommandTargets;
```

### Commands (`src/explore/commands.ts`)

```ts
export interface RunModel { stopped: boolean }
export type CommandSequence = Iterable<fc.Command<RunModel, RunContext>>;

/** One EnvCommand as an fc.Command. `check` skips everything after the stop (D-3). */
export class EnvCmd implements fc.Command<RunModel, RunContext> {
  constructor(readonly command: EnvCommand) {}
  check(m: Readonly<RunModel>): boolean { return !m.stopped; }
  run(m: RunModel, ctx: RunContext): void { if (applyAndCheck(ctx, this.command)) m.stopped = true; }
  toString(): string;    // compact, e.g. "SetAmbient(living,dark)", "Advance(30s)"
}

export function weightedKinds(t: CommandTargets): Array<{ kind: CommandKind; weight: number }>;
export function commandArbitraries(t: CommandTargets): Array<fc.Arbitrary<EnvCmd>>;
/** fc.commands with { maxCommands, size: "max", replayPath? }. */
export function commandsArbitrary(t: CommandTargets, maxCommands: number, replayPath?: string): fc.Arbitrary<CommandSequence>;
/** D-11: fresh RunContext, fc.modelRun, finishRun. The commands are ctx.applied. */
export function runCommands(env: RunEnv, simSeed: number, rule: StopRule, cmds: CommandSequence): RunContext;
```

`size: "max"` lets sequence lengths range up to `maxCommands`; with fast-check's default size they stay much shorter, and "up to K commands" would not be reached in practice.

`commandArbitraries` returns a single-element array holding one weighted `fc.oneof` (X-01), so the kind weights apply. The oneof is built from an exported `weightedKinds(targets)` list of `{ kind, weight }`, so a test can check the weights exactly instead of measuring sampled frequencies. Kinds without targets are left out. Deltas come from `fc.constantFrom(...ADVANCE_DELTAS)`, targets from `fc.constantFrom(...targets)` and booleans from `fc.boolean()`.

### Loop check (`src/explore/loopCheck.ts`)

```ts
export const LOOP_CHECK_MIN_FLIPS = OSCILLATION_MAX_FLIPS + 1;      // 5 (X-07)
export const LOOP_CHECK_SENTENCE_PREFIX = "Built-in loop check:";

export interface LoopCheck {
  /** Steps in trace order (index order, non-decreasing time). */
  onStep(step: TraceStep): void;
  /** Reported violations, in the order they were reported. */
  violations(): Violation[];
  /** Entity of each reported violation, same order. */
  entities(): string[];
}
export function createLoopCheck(): LoopCheck;
export function isLoopCheckViolation(v: Violation): boolean;   // monitor === "oscillation" && sentence starts with the prefix
```

State per entity: flip count and the set of `cause.causedByStep` values since the last Stimulus_Step, and whether the entity was reported. On a Stimulus_Step (`isStimulusStep`) every count and set is cleared. On an Automation_Flip (`isAutomationFlip`) of entity E that is not yet reported: count + 1, add `causedByStep` (a step without `causedByStep` counts as its own run, keyed by its own index). When count ≥ `LOOP_CHECK_MIN_FLIPS` and the set has at least 2 elements, report:

```ts
{ sentence: `${LOOP_CHECK_SENTENCE_PREFIX} ${E} flipped ${count} times from automation writes with no outside command in between (no time window)`,
  monitor: "oscillation", stepIndex: step.index, time: step.time }
```

The check reads no monitor list, so it runs for entities with a FLIP rule and for entities the oscillation monitor skips (Requirement 10.4). M7 creates its own `LoopCheck` and feeds it the re-verification trace.

### Keys (`src/explore/keys.ts`)

```ts
export function entityOf(v: Violation, trace: readonly TraceStep[], loopEntity?: string): string;
export function violationKey(v: Violation, source: "runner" | "loop" | "runaway", trace: readonly TraceStep[],
  monitors: readonly Monitor[], extra: { loopEntity?: string; runawayIds?: string[] }): ViolationKey;
export function keyString(k: ViolationKey): string;   // `${monitorKey}@${entity}`
```

| Source | `monitorKey` | `entity` |
|---|---|---|
| runner, `Stability` | `spec:<i>` (D-5) | `monitor.entityId` |
| runner, `Invariant` | `spec:<i>` | `monitor.forbidden.entityId` |
| runner, `Response` | `spec:<i>` | `monitor.required.entityId` |
| runner, `"oscillation"` | `oscillation` | `trace[stepIndex].effect.entityId` |
| loop | `loop` | the Loop_Check's entity |
| runaway | `runaway` | sorted `involvedAutomationIds`, joined with `,` |

### Runs (`src/explore/run.ts`)

```ts
export interface RunEnv {
  ir: IR; layout: Layout; monitors: Monitor[]; assumptions: Assumptions;
  initialStates?: Record<string, string>;
}

export type StopRule =
  | { kind: "new"; known: ReadonlySet<string>; entitiesWithFinding: ReadonlySet<string> }
  | { kind: "target"; key: string };

export type RunOutcome =
  | { kind: "open" }                                    // no stop yet
  | { kind: "violation"; key: ViolationKey; violation: Violation; source: "runner" | "loop" | "runaway" }
  | { kind: "run_limit" }                               // runaway, no automation involved (X-10)
  | { kind: "halted" }                                  // runaway whose key the stop rule rejected
  | { kind: "error"; detail: string };

export interface RunContext {
  readonly sim: Simulator;
  readonly applied: EnvCommand[];
  outcome: RunOutcome;
  /** Keys seen but rejected by the stop rule (for duplicateViolations). */
  readonly rejectedKeys: Set<string>;
}

/** Fresh Simulator, Environment_Model, Monitor_Runner and Loop_Check (Requirement 3.1). */
export function createRunContext(env: RunEnv, simSeed: number, rule: StopRule): RunContext;

/** Applies one command, feeds the new steps, updates `outcome`. Returns true when the Run stops. */
export function applyAndCheck(ctx: RunContext, command: EnvCommand): boolean;

/** Plain execution of a list with the same semantics as fc.modelRun + EnvCmd (D-1). */
export function executeRun(env: RunEnv, simSeed: number, rule: StopRule, commands: readonly EnvCommand[]): RunContext;
```

`createRunContext` cannot fail for inputs `explore` already checked: `explore` calls `createSimulator` and `createEnvironmentModel` once up front and returns their errors (Requirement 1.5). Both are deterministic, so later calls with the same inputs succeed. A failure there anyway is reported as `outcome: { kind: "error" }`.

## Algorithms

### `applyAndCheck(ctx, command)`

```text
if ctx.outcome.kind != "open": return true
before = sim.trace.length
r = sim.apply(command); ctx.applied.push(command)
if !r.ok: outcome = error(r.error.code); return true
steps = sim.trace.slice(before)
f = runner.feed(steps, sim.now)
if f.kind == "error": outcome = error(f.message); return true
for s in steps: loop.onStep(s)

candidates = []
for v in f.result.violations: candidates.push(runner source)
for (v, e) in loop: candidates.push(loop source, entity e)
if r.outcome.kind == "runaway":
  if involvedAutomationIds is empty: outcome = run_limit; return true      (X-10)
  candidates.push(runaway source, violation {
    sentence: "Runaway loop: " + ids.join(", ") + " exceeded the cascade bound of " + bound + " events at one instant",
    monitor: "runaway_loop", stepIndex: lastStepIndex, time })
sort candidates by (time, stepIndex, source order runner < loop < runaway)    (D-4)
for c in candidates:
  k = keyString(c.key)
  if selected(rule, c, candidates): outcome = violation(c); return true
  else ctx.rejectedKeys.add(k)
if r.outcome.kind == "runaway": outcome = halted; return true
return false
```

`selected` for `{ kind: "target" }`: `k === rule.key`. For `{ kind: "new" }`: `k` not in `known`; a `loop` candidate whose entity is not in `entitiesWithFinding` is never selected here but kept as pending, and `finishRun` selects it at the end of the Run if no runner or runaway candidate reported its entity during the Run (Requirement 4.4, D-10). A runaway whose key is rejected still ends the Run as `halted`, because the simulator refuses further commands after a runaway; the Run counts as explored and gives no finding.

### `explore(input)`

```text
budget = resolveBudget(options.budget) or return invalid_budget
assumptions = options.assumptions ?? DEFAULT_ASSUMPTIONS
check createSimulator(ir, …) and createEnvironmentModel(layout, assumptions); return their errors
targets = commandTargets(ir, layout)
start = clock?.()
timeUp() = clock defined and clock() - start >= budget.timeoutMs
known = {}, entitiesWithFinding = {}, stored = [], sequences = 0, k = 0, seeds = []

while sequences < budget.numRuns and not timedOut and not fatal:
  seed = segmentSeed(budget.seed, k); seeds.push(seed)
  target = undefined
  prop = fc.property(commandsArbitrary(targets, budget.maxCommands), (cmds) => {
    if fatal: return true
    if target is undefined:                                   (search)
      if timeUp(): timedOut = true; stats.runsSkippedAfterDeadline++; return true
      sequences++
      ctx = runCommands(env, seed, { kind: "new", known, entitiesWithFinding }, cmds)   (D-10, D-11)
      onProgress?.({ sequences, findings: stored.length, numRuns })
      if ctx.outcome is error: fatal = …; return true
      if ctx.outcome is run_limit: stats.runLimits++
      if ctx.outcome is violation: target = ctx.outcome.keyString; return false
      if ctx.rejectedKeys not empty: stats.duplicateViolations++
      return true
    else:                                                     (shrink, D-2)
      if timeUp(): timedOut = true; return true                (D-7)
      stats.shrinkCandidates++
      ctx = runCommands(env, seed, { kind: "target", key: target }, cmds)
      return !(ctx.outcome is violation)
  })
  d = fc.check(prop, { seed, numRuns: budget.numRuns - sequences })
  k++
  if fatal: return run_failed
  if !d.failed: continue    (the Segment used all its runs, or the deadline passed)
  replayPath = readReplayPath(String(d.counterexample[0]))
  ctx = runCommands(env, seed, { kind: "target", key: target }, d.counterexample[0])   (D-1, D-11)
  cex = { seed, path: formatPath(d.counterexamplePath, replayPath, target),
          commands: ctx.applied, trace: ctx.trace() copy, violation: ctx.outcome.violation, assumptions }
  if not timedOut and localMinimality(cex): cex.locallyMinimal = true
  stored.push({ key, source, cex }); known.add(target)
  if source != "loop": entitiesWithFinding.add(key.entity)

findings = mergeFindings(stored)      (drop loop findings for entities with another finding; discovery order)
return { ok: true, result: { findings, bound: { sequences, maxCommands, seeds, timedOut }, budget,
         assumptions, layout, coverage: ir.coverage, engineVersion: ENGINE_VERSION }, stats }
```

A Segment that ends without a failure has used `budget.numRuns - sequences` runs, so the loop exits. A Segment that fails used `d.numRuns` search runs, already counted in `sequences`. Without a timeout, the loop ends exactly when `sequences === budget.numRuns` (Requirement 9.1, X-03).

The property is the same function object for the whole Segment, and fast-check evaluates it synchronously inside `fc.check`, so the closure's `target` and counters are only touched by one Segment at a time.

### Local minimality (X-14)

```text
for i in 0 .. cex.commands.length - 1:
  if timeUp(): return false          (check did not run to the end; locallyMinimal stays unset)
  stats.minimalityReruns++
  ctx = executeRun(env, cex.seed, { kind: "target", key }, cex.commands without index i)
  if ctx.outcome is violation: return false
return true
```

### Replay path format

```
fcx1|<encodeURIComponent(counterexamplePath)>|<encodeURIComponent(replayPath)>|<encodeURIComponent(keyString)>
```

`fcx1` versions the format. `parsePath` returns `invalid_path` for a wrong prefix, a wrong number of parts, a counterexample path that is not `\d+(:\d+)*`, or a part that fails to decode. `readReplayPath` reads `/\/\*replayPath="([^"]*)"\*\//` from the counterexample's string form; a missing match is an internal error (fast-check changed its format), caught by the format test.

### `replay(input)`

```text
parse path or return invalid_path
budget, assumptions, targets as in explore
seen = undefined
prop = fc.property(commandsArbitrary(targets, budget.maxCommands, replayPath), (cmds) => {
  seen = runCommands(env, input.seed, { kind: "target", key }, cmds)          (D-11)
  return !(seen.outcome is violation)
})
try { d = fc.check(prop, { seed: input.seed, path: counterexamplePath, numRuns: budget.numRuns, endOnFailure: true }) }
catch (e) { return fast-check replay error ? invalid_path : internal(EXPLORER_INTERNAL_ERROR_PREFIX + message) }
if !d.failed or seen.outcome is not violation: return replay_mismatch
return { ok: true, commands: seen.applied, trace: seen.sim.trace copy, violation: seen.outcome.violation }
```

The catch recognises fast-check's replay error by its message prefix `Unable to replay`. With `endOnFailure: true` the predicate runs exactly once (X-05 experiment), so `seen` is the replayed case.

### Causal chain (X-13)

```text
anchor(v, key):
  Stability, oscillation, loop, runaway: v.stepIndex
  Invariant: latest j <= v.stepIndex with trace[j].effect = (forbidden.entityId -> forbidden.state)
  Response:  latest j <= v.stepIndex with trace[j].effect.entityId == required.entityId, or none

chain(j):                         walk back, never revisiting a step
  while j is a valid index and trace[j].cause exists and j not visited:
    add trace[j].cause.automationId at position j
    j = trace[j].cause.causedByStep

writers(E):                       only for Stability, oscillation and loop findings
  every step j <= v.stepIndex with trace[j].effect.entityId == E and trace[j].cause:
    add trace[j].cause.automationId at position j

involvedAutomationIds = distinct ids ordered by the smallest step index at which each was added
```

A state step written by a run points to the run's `automation` step. That step points to the step that triggered it: a state step, a timer step or the `FireOpaque` env step. The walk ends at a step without a cause: an env step, a sensor report, a state step written by the environment, or a timer step. For the lux loop the chain from a flip reaches the triggering automation and stops at the sensor's state step (the environment carries the light→lux link), and the writers of `light.living` add the other automation. So both lux-loop automations are included and nothing else (Requirement 14.14). For a `Response` violation where the required entity was never written, there is no anchor and no flipping entity, so the list is empty; M6's causal annotation is the place to explain absent responses.

### Findings (`src/explore/findings.ts`)

```ts
const GHOST_LABEL: Record<GhostClass, string> = {
  poltergeist: "Poltergeist", phantom: "Phantom", unmet_response: "Unmet response", runaway: "Runaway loop",
};
// id:    `${ghostClass}:${keyString(key)}`
// title: runaway ? `Runaway loop: ${ids.join(", ")}` : `${GHOST_LABEL[ghostClass]} on ${key.entity}`
```

`mergeFindings` keeps discovery order and drops a `loop` finding when another stored finding has the same entity (Requirement 8.6).

## Data Models

Per-exploration state, inside `explore`: the resolved budget and assumptions, `targets`, `known: Set<string>`, `entitiesWithFinding: Set<string>`, `stored: Array<{ key; source; counterexample }>`, `sequences`, `seeds`, `timedOut`, `fatal` and `stats`.

Per-Run state, inside `RunContext`: one `Simulator`, one Environment_Model (a fresh `createEnvironmentModel` result), one `MonitorRunner` created with `sim.snapshot().states` before the first command, one `LoopCheck`, the applied command list and the outcome.

## Error Handling

| Situation | Handling |
|---|---|
| Bad budget field | `invalid_budget` before anything runs. |
| IR rejected by the simulator | `simulator_rejected` with the `SimError`. |
| Layout or assumptions rejected by the environment model | `environment_rejected` with the `EnvError`. |
| `SimError` or feed error during a Run | `run_failed` with the detail, segment seed and applied commands (D-6). |
| Runaway with no automation involved | Run limit: Run stops, counted, no finding. |
| Deadline passes | `timedOut: true`; findings so far returned; shrinking ends early; minimality not checked. |
| Replay path malformed or not fitting | `invalid_path`. |
| Replay case does not reach the key | `replay_mismatch`. |
| Unexpected exception from `fc.check` in replay | `internal` with `EXPLORER_INTERNAL_ERROR_PREFIX`. |

## Correctness Properties

Each property is a Vitest test in `packages/engine/test/explore/`. PBT properties use fast-check with the shared configuration and print seed and path on failure. Properties that call `explore` inside a property use a small outer `numRuns` (10), noted in each test, because each outer case runs a full exploration.

### Property 1: lux loop found on the M3 house (Req 14.1 to 14.4, MWP-7), example
`explore` on the Lux_Loop_House with no sentences, default budget, seed 42: one `poltergeist` finding for `light.living`; counterexample with ≤ 6 commands; `locallyMinimal: true`; an independent removal check confirms it; `replay` from its seed and path in a fresh call returns equal commands, trace and violation; `simulate(ir, commands, { seed })` reproduces the trace (Requirement 5.4).

### Property 2: explorer-level counterfactual (Req 14.5, MWP-5b), example
Same with `environmentEnabled: false`: no finding; `bound.sequences === 300`.

### Property 3: slowed loop caught only by the Loop_Check (Req 10, 14.7), example
Lux_Loop_House with `for: "00:02:00"` on the too-bright trigger and the sentence `THE HOUSE SHALL NOT light.living FLIP MORE THAN 10 TIMES IN 1 minute`: a finding for `light.living` whose violation satisfies `isLoopCheckViolation`; `runMonitors` with the parsed sentence on that finding's trace reports no violation for `light.living`.

### Property 4: Loop_Check unit cases (Req 10, 14.8), example and PBT
Hand-built traces: 5 flips from 2+ runs with gaps from 1 ms to 10 hours are reported at the 5th flip; a Stimulus_Step after the 4th flip resets; 5 flips from one run are not reported; flips without a `cause` are not counted; `Advance` steps do not reset; an entity is reported once. PBT: on random traces (`size: "max"`, writes weighted toward one entity), the Loop_Check agrees with a brute-force reference that recounts from the last stimulus at every step. The cases where the check fires are covered by fixed example traces checked against the same reference; the generated count is logged only.

**Rule for every property in this design** (testing-and-security steering): no test asserts that a random generator produced at least one case of something. Such a case gets a fixed example test, and generator counts are logged with `console.info` for information only.

### Property 5: findings are unique per key, chain is minimal (Req 8.1, 8.7, 14.14), example and PBT
No two findings share a key. Lux-loop `involvedAutomationIds` are exactly the two lux-loop automations; on a house that adds an automation writing `switch.fan` during the counterexample, that automation is absent.

### Property 6: shrunk counterexamples are locally minimal (PB-11, Req 14.9), PBT, outer numRuns 10
For generated distractor houses with a planted lux loop: every stored counterexample with `locallyMinimal: true` loses its key when any single command is removed (checked with `executeRun`).

### Property 7: planted ghost found (PB-9, Req 14.10), PBT, outer numRuns 10
For generated distractor houses (from the simulator's `houseArb`, on its own Areas) plus one planted lux loop in a separate Area, or one planted `single`-mode premature-off automation with its `WHILE … SHALL be on` sentence: `explore` with the default budget finds the planted key. Two fixed example houses (one per planted ghost, seed 42) are also checked, and the count of cases with distractor findings is logged only.

### Property 8: determinism (PB-3, Req 12.1, 14.11), PBT, outer numRuns 10
Two `explore` calls with the same inputs and no clock give deep-equal results.

### Property 9: timeout (Req 9.2, 14.12), example
A test clock that returns 0 for its first N reads and then `timeoutMs`: `bound.timedOut` is true, `sequences < numRuns`, and every finding replays.

### Property 10: exact bound (Req 9.1, 14.13), example and PBT
With no possible finding, `sequences === numRuns` for several `numRuns`; with findings and no timeout, `sequences === numRuns` and equals a test-side counter (the test wraps `onProgress`).

### Property 11: replay robustness (Req 6.3), example
A malformed path, a path with a changed counterexample path, and a path with another key each return a failure value and do not throw.

### Property 12: generated commands are valid (Req 2), PBT
For generated houses, every command the arbitrary produces is accepted by `createSimulator(...).apply`, uses only the X-11 targets and the 03 §3.4 deltas, and no `FireOpaque` names a non-opaque trigger.

## Testing Strategy

### Test files (`packages/engine/test/explore/`)

| File | Covers |
|---|---|
| `defaults.test.ts` | `DEFAULT_BUDGET`, `ADVANCE_DELTAS`, `ENGINE_VERSION` equals `package.json`, `resolveBudget` defaults and each invalid field. |
| `targets.test.ts` | X-11 for layouts with and without sensors, doors, lights, persons and opaque triggers. |
| `commands.property.test.ts` | Property 12; the exported `weightedKinds(targets)` list checked exactly; `toString` forms; sampled kind frequencies logged only. |
| `seeds.test.ts` | `segmentSeed`: seed 0 is the base, values are 32-bit signed integers, distinct for k = 0..1000. |
| `loopCheck.test.ts`, `loopCheck.property.test.ts` | Property 4. |
| `keys.test.ts` | Every row of the key table. |
| `run.test.ts` | `applyAndCheck`/`executeRun`: stop rules, runaway with and without automations, run limit, error outcome, loop eligibility. |
| `causal.test.ts` | Anchors per monitor kind and the chain on hand-built traces, including a cycle guard. |
| `path.test.ts` | `formatPath`/`parsePath` round trip; rejects malformed paths; `readReplayPath` on fast-check's real `toString()` output (format pin). |
| `explore.luxloop.test.ts` | Properties 1, 2, 5 (lux loop part). |
| `explore.slowloop.test.ts` | Property 3. |
| `explore.budget.test.ts` | Properties 9, 10. |
| `replay.test.ts` | Property 11. |
| `explore.planted.property.test.ts` | Properties 6, 7. |
| `explore.determinism.property.test.ts` | Property 8. |
| `mwp6.test.ts` | Hollow House (on `main`): both P0 ghosts with seed 42 within 10 s (timed in the test with `performance.now`, which test code may use). Quiet House: `describe.skip("pending P0-11", …)` until its fixture is on `main`, then 0 findings. |
| `purity.test.ts` | Static scan of `src/explore/` (Requirement 12.4): banned tokens, and exactly one `try`, in `replay.ts`. Reuses `test/env/helpers/stripComments.ts`. |
| `claims.test.ts` | No forbidden word in any string literal of `src/explore/` or in titles and sentences the explorer produces. |

### Helpers (`packages/engine/test/explore/helpers/`)

- `houses.ts`: the Lux_Loop_House from `test/env/helpers/luxLoopHouse.ts`; its slowed variant (YAML with `for: "00:02:00"`); the planted-premature-off automation (`mode: single`, motion `to: on` → `light.turn_on`, `delay`, `light.turn_off`) with its sentence; `plantedHouseArb` combining `houseArb` distractors with a planted ghost in an Area named `attic`, which `houseArb` never uses.
- `clock.ts`: a scripted test clock.

### Gates

- `pnpm -F engine test` and `pnpm verify` pass.
- `pnpm -F engine exec node -e "require.resolve('fast-check')"` resolves from `dependencies`; `pnpm install --frozen-lockfile` passes after the lockfile update.

## Limitations to disclose

- Exploration is bounded: N sequences of up to K commands, under the stated assumptions. "No violation found" is a bound, not a proof.
- Only the first new violation of a Run gets a counterexample; other new violations in that Run are found by later Runs, if the budget allows.
- The Loop_Check flags 5 automation flips from 2 or more runs with no outside command. An intended automation that keeps flipping an entity forever with no outside event (for example a deliberate blinker that retriggers itself) would be reported.
- `involvedAutomationIds` follows recorded cause links. Links through the environment (light → lux) are not cause links, which is why writers of the flipping entity are added for flip findings. An unmet response with no write to the required entity has an empty list until M6.
- The commands' replay path is read from fast-check's printed form. A fast-check upgrade that changes it fails the format test before it fails a user.

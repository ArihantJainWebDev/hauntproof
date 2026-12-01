# Design Document: causal-annotation (M6)

## Overview

The Annotator turns one `Counterexample` into a `TraceAnnotation`: one `StepAnnotation` per trace step, plus an explanation of the violation and, for a `Response` rule, of the missing response. It reads the frozen trace, the IR, the layout and the assumptions. It recomputes nothing the simulator decided. It derives the facts the trace leaves implicit (initial states, room lux, the environment's links, which leaf a condition result belongs to, flip counts) with the engine's own functions, and writes one English line per step from fixed templates.

The function is pure and synchronous. In the app it will run in the engine worker (A-15, M8b), so it has no DOM, clock, randomness or exception handling, and its output is plain JSON-safe data.

Requirements: `.kiro/specs/causal-annotation/requirements.md` (Requirements 1 to 16, decisions A-01 to A-16, all decided; A-12, A-13 and A-16 amended).

### Constraints carried from the requirements

- Code in `packages/engine/src/annotate/`, tests in `packages/engine/test/annotate/`.
- No change to `src/types.ts`, `src/sim/`, `src/env/`, `src/spec/`, `src/explore/` or `apps/web/`. The only edit outside `src/annotate/` is a re-export block in `src/index.ts`.
- Room lux only through `areaLux`. Condition leaves only through the simulator's `inRange` and the same membership rule. Service results only through `serviceTargetState`.
- The two Hollow House P0 findings come first (Requirement 16, "Delivery order").

## Decisions

| ID | Decision | Reason |
|---|---|---|
| D-1 | One forward pass over the trace keeps a state map and a level map, and copies both when the clock moves to a later instant (`beforeInstant`). | Every per-step fact needs States_Before(i), and sensor reports need the states strictly before their instant (environment-model reconstruction rule). One copy per instant is enough for both. |
| D-2 | A small pre-pass builds three indexes: Run_Writes per automation step, Automation_Steps per `causedByStep`, and lux-changing steps per time. | Timers, `writes`, edges and report links need forward references; indexes keep the main pass linear. |
| D-3 | The input check (A-03) compares traces with a structural comparator that treats an absent field and a field set to `undefined` as equal. | A counterexample that went through `JSON.stringify` (golden file, share link) loses `undefined` fields but is the same trace. |
| D-4 | The condition walker mirrors the simulator's tree order (R-38) but takes every decision from the stored `passed` values; it recomputes leaves only to check them. | The walk then follows exactly the branches the simulator took, including opaque seeded choices, without a second evaluator deciding anything. |
| D-5 | The `for:` waited entity is read from the stored description with one anchored pattern, `^(state\|numeric_state) (\S+) held for (\d+) ms \(for: wait expired\)$`, then checked against the IR and the trace. | The trace has no other record of which entity a wait watched. Two entities of one trigger can change at the same instant, so a trace search alone can pick the wrong one. This is the only parse of a stored description (Requirement 4.10). |
| D-6 | An area id resolves to the first layout area with that id. A light can belong to several areas; a lux sensor to the first area that lists it. | Same rule as the simulator and the environment model (environment-model D-1). |
| D-7 | Text is built only in `text.ts`. Every User_Text value goes through one function, `u(value)`, that returns it unchanged. | The wording property (A-14) replaces each `u(...)` value with a mask by reading the same inputs, and the source scan checks the template literals in one file. |
| D-8 | Lines use 1-based step numbers; index fields are 0-based. | The UI numbers rows from 1 ("caused by step N+1" in `CausalRow`). |
| D-9 | Times print as `t = <ms/1000> s` with `String()` (65000 → "t = 65 s", 2500 → "t = 2.5 s"). Durations use `printDuration` from `src/spec/print.ts`, lower-cased ("2 SECONDS" → "2 seconds"). | Uses the house-spec printer so "1 minute" matches the sentence the user wrote. |
| D-10 | Runaway automations are the ids of Automation_Steps with outcome `started` or `restarted` at the violation instant, in order of first appearance. | This is the definition of the simulator's `startedThisInstant`, which produced the sentence, rebuilt from the trace. |
| D-11 | The golden file is pretty-printed at the top level, and each step annotation is one compact JSON line inside its array. | The lux-loop counterexample has 1,205 steps. One line per step keeps the file reviewable and diffs local to the steps that changed. |

## Architecture

```mermaid
flowchart LR
  subgraph input
    CX[Counterexample<br/>trace, commands, seed,<br/>violation, assumptions]
    IR[IR]
    L[Layout]
  end
  subgraph annotate["src/annotate"]
    V[validate] --> S[setup:<br/>initial states,<br/>replay check]
    S --> P[pre-pass indexes]
    P --> F[forward pass:<br/>fold, automation,<br/>effect, lux, report, flips]
    F --> X[violation +<br/>unmet response]
    X --> T[text: lines]
  end
  CX --> V
  IR --> S
  L --> S
  S -- "createSimulator / simulate" --> SIM[src/sim]
  S -- "createEnvironmentModel" --> ENV[src/env]
  F -- "areaLux" --> ENV
  F -- "inRange, serviceTargetState" --> SIM
  X -- "evalCondition, printDuration,<br/>timeline predicates" --> SPEC[src/spec]
  X -- "isLoopCheckViolation,<br/>LOOP_CHECK_MIN_FLIPS" --> EXP[src/explore]
  T --> OUT[TraceAnnotation]
```

### Module layout

| File | Contents |
|---|---|
| `src/annotate/types.ts` | Output and input types (below). Types only. |
| `src/annotate/annotate.ts` | `annotateCounterexample`: runs the stages in order and assembles the result. |
| `src/annotate/validate.ts` | `checkTrace(trace, violation)`: the `invalid_trace` checks of Requirement 1.3. |
| `src/annotate/setup.ts` | Builds the simulator for Initial_States, re-runs `simulate`, and `firstDifference(a, b)` (D-3). |
| `src/annotate/indexes.ts` | The pre-pass of D-2. |
| `src/annotate/fold.ts` | `StateFold`: current states, levels and `beforeInstant` copies (D-1). |
| `src/annotate/trigger.ts` | `triggerText` and `triggerEntityId` (Requirement 4.2 to 4.5). |
| `src/annotate/conditions.ts` | The condition walker (D-4). |
| `src/annotate/causes.ts` | Effect causes, `writes`, edges, timer classification. |
| `src/annotate/lux.ts` | Lux entries, `roomLux`, reports. Calls `areaLux` only. |
| `src/annotate/flips.ts` | The three flip counters of Requirement 8. |
| `src/annotate/violation.ts` | `ViolationExplanation` per source. |
| `src/annotate/response.ts` | `UnmetResponseExplanation`. |
| `src/annotate/text.ts` | `u()`, formatting helpers and every template. |
| `src/annotate/index.ts` | Public surface of the folder. |

`src/index.ts` gains:

```ts
export { ANNOTATION_VERSION, annotateCounterexample } from "./annotate";
export type {
  AnnotateError, AnnotateInput, AnnotateResult, AutomationAnnotation, ConditionAnnotation,
  EdgeAnnotation, EffectAnnotation, EffectCause, FlipAnnotation, LuxChangeAnnotation,
  ReportAnnotation, ResponderAnnotation, StepAnnotation, StepWhat, TimerAnnotation,
  TraceAnnotation, UnmetResponseExplanation, ViolationExplanation,
} from "./annotate";
```

None of these names exists in `src/types.ts` or the other re-exports.

## Components and Interfaces

### Types (`src/annotate/types.ts`)

```ts
import type { AutomationMode, CausalLink, Counterexample, EnvCommand, IR, Layout, TimeMs, TraceChannel } from "../types";
import type { EnvError } from "../env";
import type { SimError } from "../sim";

export const ANNOTATION_VERSION = 1 as const;

export interface AnnotateInput {
  ir: IR;
  layout: Layout;
  counterexample: Counterexample;
  /** The `initialStates` option the explorer was given, if any (the worker passes none). */
  initialStates?: Record<string, string>;
}

export type AnnotateError =
  | { code: "invalid_trace"; message: string }
  | { code: "environment_rejected"; error: EnvError }
  | { code: "simulator_rejected"; error: SimError }
  /** The inputs do not reproduce the stored trace (A-03). */
  | { code: "trace_mismatch"; firstDifferentIndex: number; storedLength: number; replayedLength: number };

export type AnnotateResult = { ok: true; annotation: TraceAnnotation } | { ok: false; error: AnnotateError };

export interface TraceAnnotation {
  version: typeof ANNOTATION_VERSION;
  initialStates: Record<string, string>;
  /** steps[i] describes trace[i]. */
  steps: StepAnnotation[];
  violation: ViolationExplanation;
  /** Present only for a Response violation. */
  unmetResponse?: UnmetResponseExplanation;
  /** Approximations and fallbacks, in the order they arose. */
  notes: string[];
}

export interface StepAnnotation {
  index: number;
  time: TimeMs;
  channel: TraceChannel;
  /** One plain-English line, no markup, 1-based step references. */
  line: string;
  what: StepWhat;
  automation?: AutomationAnnotation;
  effect?: EffectAnnotation;
  /** One entry per area whose modelled lux this step can change; [] otherwise. */
  lux: LuxChangeAnnotation[];
  /** Modelled lux of every layout area (first occurrence of each id) after this step. */
  roomLux: Record<string, number | null>;
  report?: ReportAnnotation;
  edge?: EdgeAnnotation;
  flips?: FlipAnnotation;
  violation?: { sentence: string; why: string };
}

export type StepWhat =
  | { kind: "env_command"; command: EnvCommand }
  | { kind: "sensor_report"; entityId: string; value: number }
  | { kind: "timer"; timerId: string; timer: TimerAnnotation }
  | { kind: "state_change" }
  | { kind: "automation" };

export type TimerAnnotation =
  | { kind: "wait_expiry"; automationId: string; automationStep: number }
  | { kind: "delay_end"; automationId: string; runStartStep: number; resumedStep: number }
  | { kind: "unclassified" };

export interface AutomationAnnotation {
  automationId: string;
  alias: string | null;
  mode: AutomationMode;
  modeApproximated: boolean;
  triggerIndex: number;
  triggerKind: "state" | "numeric_state" | "opaque";
  /** Entity the trigger text names; null only for an opaque trigger. */
  triggerEntityId: string | null;
  triggerText: string;
  recordedTriggerDescription: string;
  conditions: ConditionAnnotation[];
  /** False when the stored results could not be paired with the IR (fallback, Req 4.8). */
  conditionsExact: boolean;
  outcome: CausalLink["runOutcome"];
  outcomeText: string;
  causedByStep: number | null;
  /** Run_Writes whose causedByStep is this step, in trace order. */
  writes: number[];
}

export interface ConditionAnnotation {
  /** Simulator condition path: "0", "1", "2.0", ... */
  path: string;
  text: string;
  evaluated: boolean;
  passed: boolean | null;
  observed: string | null;
  recordedDescription: string | null;
}

export type EffectCause =
  | { kind: "automation"; automationId: string; automationStep: number }
  | { kind: "environment"; step: number }
  | { kind: "none" };

export interface EffectAnnotation {
  entityId: string;
  old: string | null;
  new: string;
  cause: EffectCause;
}

export interface LuxChangeAnnotation {
  areaId: string;
  before: number | null;
  after: number | null;
}

export interface ReportAnnotation {
  sensorId: string;
  areaId: string | null;
  value: number;
  modelledLux: number | null;
  matches: boolean;
  /** False for a zero report interval (Req 7.5). */
  exact: boolean;
  reflectsSteps: number[];
  delayMs: number | null;
}

export interface EdgeAnnotation {
  automationId: string;
  fromEntityId: string | null;
  toEntityId: string;
}

export interface FlipAnnotation {
  source: "stability" | "oscillation" | "loop_check";
  entityId: string;
  count: number;
  /** Flips allowed: maxFlips, OSCILLATION_MAX_FLIPS, or LOOP_CHECK_MIN_FLIPS - 1. */
  limit: number;
  windowMs: number | null;
  /** Loop check only: distinct runs among the counted flips. */
  runs?: number;
}

export interface ViolationExplanation {
  source: "stability" | "oscillation" | "loop_check" | "invariant" | "response" | "runaway";
  sentence: string;
  stepIndex: number;
  time: TimeMs;
  entityId: string | null;
  anchorStep: number | null;
  why: string;
}

export interface ResponderAnnotation {
  automationId: string;
  alias: string | null;
  verdict: "never_triggered" | "condition_failed" | "ran";
  step: number | null;
  text: string;
}

export interface UnmetResponseExplanation {
  openedAtStep: number | null;
  openedAt: TimeMs;
  deadline: TimeMs;
  required: { entityId: string; state: string };
  stateAtDeadline: string | null;
  responders: ResponderAnnotation[];
  text: string;
}
```

### Entry point (`src/annotate/annotate.ts`)

```ts
/**
 * Explains every step of a counterexample (Requirements 1 to 12). Pure, never throws.
 * Inputs must be the ones the explorer used; otherwise the result is trace_mismatch.
 */
export function annotateCounterexample(input: AnnotateInput): AnnotateResult;
```

## Algorithms

### Stages

```text
annotateCounterexample({ ir, layout, counterexample: cx, initialStates }):
  1. checkTrace(cx.trace, cx.violation)                -> invalid_trace          (Req 1.3)
  2. setup:
     model  = createEnvironmentModel(layout, cx.assumptions)       -> environment_rejected
     opts   = { seed: cx.seed, layout, initialStates,
                bounds: { cascadeBound, horizonMs } from cx.assumptions }
     sim    = createSimulator(ir, opts)                              -> simulator_rejected
     init   = sim.snapshot().states                                  (Req 1.5)
     model2 = createEnvironmentModel(layout, cx.assumptions)         // fresh per run
     replay = simulate(ir, cx.commands, { ...opts, environment: model2.model })
     d = firstDifference(cx.trace, replay.trace); if d: trace_mismatch (Req 1.6)
  3. idx = buildIndexes(cx.trace, layout)                             (D-2)
  4. forward pass (below) -> steps without `line`, notes
  5. violation = explainViolation(...); unmet = explainUnmet(...) when Response
  6. lines: steps[i].line = lineFor(i, ...); violating step gets its suffix
  7. return { ok: true, annotation }
```

The simulator from step 2 is only read for its snapshot; `simulate` builds its own.

### Pre-pass indexes (`indexes.ts`)

- `writesOf: number[][]`: for each state step `j` with `cause`, push `j` to `writesOf[cause.causedByStep]`.
- `automationStepsCausedBy: number[][]`: for each Automation_Step `j` with `causedByStep = k`, push `j` to `automationStepsCausedBy[k]`.
- `automationById: Map<string, number>`: first IR index of each automation id.
- `areasOfLight: Map<string, number[]>`: ascending layout area indexes per light id (D-6).
- `areaOfSensor: Map<string, number>`: first area index per lux sensor.
- `areaIndexById: Map<string, number>`: first area index per area id.

Lux-changing steps per time are filled during the forward pass (`luxChangesAt: Map<time, Array<{ step, areaIndex }>>`), because they need the lux values.

### Forward pass

```text
fold = StateFold(init)                    // states: Record, levels: (AmbientLevel|undefined)[]
prevTime = trace[0].time; beforeInstant = fold.copy()
counters = flipCounters(violation, trace)  // Requirement 8, or none
for i in 0..n-1:
  s = trace[i]
  if s.time > prevTime: beforeInstant = fold.copy(); prevTime = s.time
  ann = { index: i, time: s.time, channel: s.channel, lux: [] }
  switch on channel:
    env:        what = env_command
                if SetAmbient and area known: lux entry with levels before/after; fold.setLevel(...)
    sensor:     what = sensor_report; report = reportFor(s, beforeInstant or fold (I = 0), luxChangesAt)
    timer:      what = timer; timer = classifyTimer(i, idx)
    automation: what = automation; automation = automationFor(s, fold.states, ir, idx)
    state:      statesBefore = fold.states
                effect = { ..., cause: causeOf(i) }
                if s.cause: edge = { automationId, fromEntityId: triggerEntityId of step cause.causedByStep, toEntityId }
                if light in areasOfLight: lux entries from before/after (fold applied once)
                fold.apply(s.effect)
  for each lux entry with before !== after: luxChangesAt[s.time].push({ step: i, areaIndex })
  ann.roomLux = for every area: Modelled_Lux(area, fold.states, fold.level(area))
  if counters: ann.flips = counters.onStep(s)
```

`fold.states` is a plain record mutated in place; `copy()` is a shallow copy of the record and the level array. Modelled_Lux returns `null` when `environmentEnabled` is false or `areaLux` returns `undefined` (Requirement 6.6, 6.7).

`automationFor` is called with the fold's states before the automation step itself, which is States_Before(i): automation steps carry no effect, and every write committed before the run's evaluation already has its state step earlier in the trace (A-ORD (a)).

### Trigger text (`trigger.ts`)

The IR trigger is `ir.automations[automationById(cause.automationId)].triggers[cause.triggerIndex]`.

| Trigger, event | `triggerText` | `triggerEntityId` |
|---|---|---|
| `state`, `StateChanged` | `state <e> changed <old> → <new>` + ` (to: a or b)` / ` (from: x)` / ` (from: x, to: a)` when set; `old` null prints `(no state)` | event entity |
| `numeric_state`, `StateChanged`, only `above` | `numeric_state <e> crossed above <A> (now <new>)` | event entity |
| only `below` | `numeric_state <e> crossed below <B> (now <new>)` | event entity |
| both | `numeric_state <e> entered the range above <A> and below <B> (now <new>)` | event entity |
| neither (parser allows it) | `numeric_state <e> changed to <new>` | event entity |
| `state`, `TimerFired` | `state <e> stayed <state> for <for> (for: <for>)`, `<state>` from States_Before(i); with only `from` set: `state <e> stayed away from <from> for <for> (for: <for>; now <state>)` | entity from D-5 |
| `numeric_state`, `TimerFired` | `numeric_state <e> stayed <range> for <for> (for: <for>; now <value>)` (in-range changes do not restart the wait, so the range is what held) | entity from D-5 |
| opaque, `EnvCommand` (`FireOpaque`) | `unmodelled trigger (<reason>) fired by the explorer's FireOpaque command` | `null` |

Thresholds print with `printThreshold`. The D-5 check: the parsed entity is in `trigger.entityIds`, the parsed `n` equals `trigger.for`, and some state step `j < i` with time `t − n` has an effect on that entity. If any part fails, `triggerText` is the stored description, `triggerEntityId` is the parsed entity when it is in `entityIds` (else the first entity of the trigger), and a note names the step.

### Condition walker (`conditions.ts`)

```text
walk(conds: Condition[], basePath, entries, cursor, states, out, mode):
  // mode "eval": leaves consume entries; mode "skip": leaves are listed as not evaluated
  top level: for k in 0..len-1:
     r = node(conds[k], `${k}`, mode)
     if mode == eval and r == false: mode = skip          // implicit AND stops
node(c, path, mode):
  leaf (state | numeric_state | opaque):
     if mode == skip: out.push({ path, evaluated: false, passed: null, observed: null, recorded: null }); return null
     e = entries[cursor++]; if e undefined: fail
     observed = states[c.entityId] ?? null   (opaque: null)
     if c is state:   recomputed = c.state.includes(observed ?? "")
     if c is numeric: recomputed = inRange(observed, c.above, c.below)
     if c not opaque and recomputed != e.passed: fail
     out.push({ path, evaluated: true, passed: e.passed, observed, recorded: e.description }); return e.passed
  and: for each child (path.i): r = node(child, mode); if mode == eval and r == false: mode = skip
       return (all evaluated children true) when it ran, else null
  or:  stop (switch to skip) at the first child that returns true; result = any true
  not: stop at the first child that returns true; result = !(any true)
after the walk: if cursor != entries.length: fail
on fail: conditionsExact = false; conditions = entries mapped to { path: String(k), text: description,
         evaluated: true, passed, observed: null, recordedDescription: description }; note
```

Combinators return their boolean when evaluated and `null` when skipped, so a skipped subtree marks all its leaves `evaluated: false`. A `state` leaf on an absent entity compares against `""` (R-39b); `observed` is then `null`.

Leaf text, built in `text.ts`:

| Leaf | Evaluated | Not evaluated |
|---|---|---|
| `state` | `<e> is <observed>, needs <s1 or s2>: passed\|failed` | `<e> needs <s1 or s2>: not evaluated` |
| `numeric_state` | `<e> is <observed>, needs above A and below B: passed\|failed` | `<e> needs …: not evaluated` |
| opaque | `opaque condition (seeded choice): passed\|failed` | `opaque condition: not evaluated` |

An absent observed value prints as `(no state)`.

### Outcome text

| `runOutcome` | `outcomeText` |
|---|---|
| `started` | `run started` |
| `restarted` | `restarted: the previous run was stopped (mode: restart)` |
| `ignored_already_running` | `ignored: already running (mode: single)`, or `(mode: queued, simulated as single)` / `(mode: parallel, simulated as single)` when `modeApproximated` |
| `skipped_conditions_failed` | `did not run: condition N failed`, N = 1-based index of the top-level condition at which the walker switched to skip mode (the implicit AND stopped there). With fallback conditions (no pairing), N is omitted: `did not run: a condition failed` |

### Effect causes, edges and timers (`causes.ts`)

- `causeOf(i)`: with `trace[i].cause`, `{ kind: "automation", automationId, automationStep: cause.causedByStep }`. Without, scan down from `i − 1` while `time` is equal; the first step on channel `env` or `sensor` gives `{ kind: "environment", step }`; none gives `{ kind: "none" }`.
- Edge `fromEntityId`: the `triggerEntityId` already computed for the automation step `cause.causedByStep` (the forward pass reaches it first, because `causedByStep < i`).
- `classifyTimer(i)`:
  1. If `automationStepsCausedBy[i]` is not empty, `wait_expiry` with its first entry.
  2. Else if `trace[i + 1]` has the same time, is a state step with a `cause`, and `cause.causedByStep < i`, `delay_end` with `runStartStep = cause.causedByStep`, `resumedStep = i + 1`.
  3. Else `unclassified`.

### Lux and reports (`lux.ts`)

`modelled(areaIndex, states, level)` is the only caller of `areaLux`:

```ts
const v = enabled ? areaLux(layout.areas[areaIndex], level, (id) => states[id], assumptions) : undefined;
return v === undefined ? null : v;
```

`reportFor(step i, T, sensor)`, with `I = Report_Interval`:

```text
a = areaOfSensor(sensor)
if a undefined: { areaId: null, modelledLux: null, matches: false, exact: I > 0, reflectsSteps: [], delayMs: null }
if I > 0: m = modelled(a, beforeInstant.states, beforeInstant.level(a))
          r = luxChangesAt[T - I] filtered to area a, as step indexes
          exact = true; delayMs = I
else:     m = modelled(a, fold.states, fold.level(a))     // state at report index, approximate
          r = luxChangesAt[T] filtered to area a with step < i
          exact = false; delayMs = 0; note (once per trace)
matches = m === value && r.length > 0
```

`beforeInstant` is the fold at the end of the last instant before `T`, which is exactly "the steps with time strictly before T". `luxChangesAt[T − I]` is complete when the report at `T` is reached, because `T − I < T`.

### Flip counters (`flips.ts`)

Selected from the violation (Requirement 8):

| Source | Entity | State kept | `count` after step i |
|---|---|---|---|
| Stability | `monitor.entityId` | ascending flip times | flips with time in `(t_i − windowMs, t_i]` |
| Oscillation (`monitor === "oscillation"`, not loop check) | `trace[stepIndex].effect.entityId` | flip times since last Stimulus_Step | those with time in `(t_i − 60 000, t_i]` |
| Loop check (`isLoopCheckViolation`) | entity named in the violation step's effect | flips and run keys since last Stimulus_Step | number of flips; `runs` = distinct keys |

A flip is `isAutomationFlip(step) && flipOf(step, entity)` from `src/spec/timeline.ts`. A Stimulus_Step clears the oscillation and loop state. The loop-check run key is `cause.causedByStep`, or `−1 − step.index` when it is absent, as `createLoopCheck` keys it. Old Stability and oscillation times are dropped from the front, so each counter is amortised O(1) per step. The counter is recomputed against time `t_i` on every step, including steps that are not flips, so the window slides between flips.

### Violation (`violation.ts`)

Source: `"runaway_loop"` → runaway; `"oscillation"` → loop check if `isLoopCheckViolation`, else oscillation; otherwise the monitor kind.

| Source | `entityId` | `anchorStep` | `why` template |
|---|---|---|---|
| stability | `monitor.entityId` | `stepIndex` | `flip N of M allowed in D` |
| oscillation | violation step's effect entity | last Stimulus_Step ≤ stepIndex, or null | `flip N of 4 allowed in 1 minute with no outside command since step K` / `… since the start of the trace` |
| loop_check | violation step's effect entity | last Stimulus_Step ≤ stepIndex, or null | `flip N with no outside command since step K, from R separate runs; this check has no time window` |
| invariant | `forbidden.entityId` | last step ≤ stepIndex with effect `forbidden.entityId → forbidden.state` | `<guard> and <entity> has been <state> since step K (t = T); the rule allows D, and the deadline passed at t = X` |
| response | `required.entityId` | `openedAtStep` | `<entity> was not <state> within D of step K (t = T); at the deadline (t = X) it was <stateAtDeadline>` |
| runaway | null | `stepIndex` | `more than <cascadeBound> events at t = X, from <ids joined by ", ">` (D-10) |

N, M, R come from the flip counter at `stepIndex`. A guard or trigger condition prints as its atoms joined by " and ": `<e> is <s>`, `<e> is not <s>`, `<e> is above <v>`, `<e> is below <v>` (thresholds through `printThreshold`). When the invariant anchor is not found the `why` drops "since step K (t = T)" and a note says so.

### Unmet response (`response.ts`)

```text
m = Response monitor; deadline = v.time; openedAt = deadline - m.withinMs
truth = evalCondition(m.trigger, init); openedAtStep = null
for i in order, states = States_After(i) (a second fold, or recorded during the forward pass):
  now = evalCondition(m.trigger, states)
  if s.time == openedAt and now and not truth and openedAtStep == null: openedAtStep = i
  truth = now
stateAtDeadline = state of m.required.entityId after the last step with time <= deadline
responders = IR automations, in order, with a service action whose entityIds include
             m.required.entityId and m.required.state ∈ { serviceTargetState(svc, "on"),
             serviceTargetState(svc, "off") }  (covers toggle; non-toggle ignores `current`)
window = Automation_Steps j with j > (openedAtStep ?? -1) and time <= deadline
for each responder: steps = window steps of that automation
   ran              if any outcome in {started, restarted, ignored_already_running}; step = first such
   condition_failed if any skipped_conditions_failed; step = first such
   never_triggered  otherwise; step = null
```

The forward pass records `evalCondition` truth per step only when the violation is a Response, so no second fold is needed.

Responder texts:

- `ran`: `"<name>" ran at step K: <outcomeText>`.
- `condition_failed`: `"<name>" fired at step K but did not run: condition N failed (<checks>)`, with the same checks as the step line.
- `never_triggered`: `"<name>" never fired between step K and the deadline`.

`text`: `<entity> was not <state> within D of step K. Automations that can set it: <responder texts joined by "; ">.`, or `<entity> was not <state> within D of step K. No automation in these automations sets <entity> to <state>.`

### Line templates (`text.ts`)

`<name>` is `"<alias>"` with double quotes, or the id. `<area>` is the layout area name, or the id when the area is not in the layout. `<lux>` is appended to a state or `SetAmbient` line for each `lux` entry with at least one number: ` <area> modelled lux <before> → <after>.` (`null` prints as `not set`).

| Step | Line |
|---|---|
| `Motion` | `Motion detected in <area>.` / `Motion cleared in <area>.` |
| `Presence` | `<person> arrives home.` / `<person> leaves home.` |
| `Door` | `<entity> opened.` / `<entity> closed.` |
| `SetAmbient` | `Ambient light in <area> set to <level>.<lux>` |
| `ManualToggle` | `<light> toggled by hand.` |
| `FireOpaque` | `The explorer fires unmodelled trigger <n> of <name>.` |
| `Advance` | `Time advances <duration>.` / `Time advances to the next timer.` |
| sensor report, matched | `<sensor> reports <value>, <delay> after <reflected> (step K).` where `<reflected>` is `<light> turned on\|off`, `<entity> changed to <new>`, or `ambient light in <area> was set to <level>` |
| sensor report, `exact: false`, matched | `<sensor> reports <value> at the same instant as <reflected> (step K); zero report interval, approximate.` |
| sensor report, not matched | `<sensor> reports <value>; this cannot be traced to a modelled change (modelled lux: <m>).` |
| timer `wait_expiry` | `The for: wait of <name> ended.` |
| timer `delay_end` | `A delay in <name> ended (run started at step K).` |
| timer `unclassified` | `Timer <id> fired; no state changed at this step.` |
| automation, run started or restarted | `<name> fired: <triggerText>; <summary>; <outcomeText>.` with `<summary>` = `no conditions`, `1 condition passed` or `N conditions passed` (N top-level conditions) |
| automation, `skipped_conditions_failed` | `<name> was triggered (<triggerText>) but <outcomeText> (<checks>).`, where `<checks>` are the evaluated leaves under condition N without their `: failed` / `: passed` verdict, joined by "; " |
| automation, `ignored_already_running` | `<name> was triggered (<triggerText>) but was <outcomeText>.` |
| state, automation cause | `<name> turned <entity> on\|off.` for `on`/`off`, `<name> locked\|unlocked <entity>.`, else `<name> set <entity> to <new>.`; then `<lux>` |
| state, environment cause | `<entity>: <old> → <new>, from the <Motion\|Presence\|Door\|ManualToggle> command (step K).` or `…, from the sensor report (step K).`; then `<lux>` |
| state, no cause | `<entity>: <old> → <new>.`; then `<lux>` |
| violating step | the line above, then ` Violates the rule: <why>.` |

Every template string lives in `text.ts`, and every inserted User_Text value is wrapped in `u()` (D-7).

## Worked examples (Hollow House, seed 42, default budget)

These traces are explorer output observed while writing this design (`explore` on `fixtures/samples/hollow-house/`, Hauntproof output, not an HA result). The lines are what the templates above produce from them; the golden file (Requirement 16) pins the real output.

### Hallway phantom (7 steps, violation at step index 6, time 65 000 ms)

Commands: `Motion(hallway, on)`, `Advance(2 min)`. No `SetAmbient`, so every hallway lux value is `null` and no lux text appears.

| i | t (ms) | Step | Line |
|---|---|---|---|
| 0 | 0 | env Motion | `Motion detected in Hallway.` |
| 1 | 0 | state motion off → on | `binary_sensor.hallway_motion: off → on, from the Motion command (step 1).` |
| 2 | 0 | automation | `"Hallway motion light" fired: state binary_sensor.hallway_motion changed off → on (to: on); no conditions; run started.` |
| 3 | 0 | state light on | `"Hallway motion light" turned light.hallway on.` |
| 4 | 0 | env Advance | `Time advances 2 minutes.` |
| 5 | 60 000 | timer t1 | `A delay in "Hallway motion light" ended (run started at step 3).` (`delay_end`, rule 2) |
| 6 | 60 000 | state light off | `"Hallway motion light" turned light.hallway off. Violates the rule: binary_sensor.hallway_motion is on and light.hallway has been off since step 7 (t = 60 s); the rule allows 5 seconds, and the deadline passed at t = 65 s.` |

`writes` of step 2 is `[3, 6]`. Edges at steps 3 and 6 go from `binary_sensor.hallway_motion` to `light.hallway`. `flips` is absent (Invariant).

### Lux-loop poltergeist (1,205 steps, violation at step index 48, time 22 000 ms)

Commands: `SetAmbient(living_room, dark)`, `Motion(living_room, on)`, `Advance(10 min)`. Counterexample seed 939911724 (the segment seed). `sensor.living_room_lux` starts as `unknown`.

| i | t (ms) | Step | Line (abridged where marked) |
|---|---|---|---|
| 0 | 0 | env SetAmbient | `Ambient light in Living room set to dark. Living room modelled lux not set → 5.` |
| 1 | 0 | env Motion | `Motion detected in Living room.` |
| 2 | 0 | state motion off → on | `binary_sensor.living_room_motion: off → on, from the Motion command (step 2).` |
| 3 | 0 | automation, skipped | `"Living room dark and motion light on" was triggered (state binary_sensor.living_room_motion changed off → on (to: on)) but did not run: condition 2 failed (sensor.living_room_lux is unknown, needs below 50).` |
| 4 | 0 | env Advance | `Time advances 10 minutes.` |
| 5 | 2 000 | report 5 | `sensor.living_room_lux reports 5, 2 seconds after ambient light in Living room was set to dark (step 1).` |
| 6 | 2 000 | state sensor unknown → 5 | `sensor.living_room_lux: unknown → 5, from the sensor report (step 6).` |
| 7 | 2 000 | automation | `"Living room dark and motion light on" fired: numeric_state sensor.living_room_lux crossed below 50 (now 5); 2 conditions passed; run started.` |
| 8 | 2 000 | state light on | `"Living room dark and motion light on" turned light.living_room on. Living room modelled lux 5 → 355.` |
| 9 | 4 000 | report 355 | `sensor.living_room_lux reports 355, 2 seconds after light.living_room turned on (step 9).` |
| 11 | 4 000 | automation | `"Living room too bright light off" fired: numeric_state sensor.living_room_lux crossed above 300 (now 355); no conditions; run started.` |
| 12 | 4 000 | state light off | `"Living room too bright light off" turned light.living_room off. Living room modelled lux 355 → 5.` |
| 48 | 22 000 | state light on | `… turned light.living_room on. Living room modelled lux 5 → 355. Violates the rule: flip 11 of 10 allowed in 1 minute.` |

Flip count at step 48: automation flips of `light.living_room` at 2 000, 4 000, …, 22 000 ms (steps 8, 12, 16, …, 48), 11 of them in `(−38 000, 22 000]`. The trace continues to 600 000 ms with one flip every 2 seconds, and `flips` keeps sliding with the window. Step 3's condition texts are `binary_sensor.living_room_motion is on, needs on: passed` and `sensor.living_room_lux is unknown, needs below 50: failed`.

## Error Handling

| Situation | Result |
|---|---|
| Empty trace, bad index, decreasing time, violation index outside the trace | `invalid_trace` with the first problem (1-based step in the message). |
| Layout or assumptions rejected | `environment_rejected` with the `EnvError`. |
| IR or options rejected | `simulator_rejected` with the `SimError`. |
| Inputs do not reproduce the trace | `trace_mismatch` with the first differing index and both lengths. |
| `cause.automationId` not in the IR, or `triggerIndex` out of range | Not expected after the replay check passed. Handled without throwing: `triggerText` is the stored description, `triggerEntityId` is the event's entity (or `null` for a non-`StateChanged` event), `conditions` fall back as in Requirement 4.8, and a note names the step. |
| Condition pairing fails | `conditionsExact: false`, stored descriptions, note (Requirement 4.8). |
| `for:` entity check fails | Stored description, note (Requirement 4.4). |
| Report that does not match the model | `matches: false`, line says so (Requirement 7.4). |
| Zero report interval | `exact: false`, note (Requirement 7.5). |
| No window-opening step for a Response | `openedAtStep: null`, note (Requirement 10.2). |

No path throws. Every lookup is a guarded map or array read, and arithmetic is on finite trace and IR numbers.

## Correctness Properties

Property tests use `fcConfig` from `test/helpers/fc.ts` (100 runs, verbose) and log the seed and path on failure. Generated counterexamples come from `counterexampleOf(house, commands, seed, assumptions)` in the test helpers: it runs `simulate` with a fresh environment model and wraps the trace with a violation from `runMonitors` when monitors are given and one fires, otherwise a synthetic `oscillation` violation at the last step (the annotator explains whatever violation it gets, and these properties are about the steps).

| # | Property | Requirements | Generator |
|---|---|---|---|
| P1 | Two annotations of the same input are deep-equal. | 2.5, 14.1 | `envRunArb` |
| P2 | `steps.length === trace.length`, and `index`, `time`, `channel` match; JSON round-trip and `structuredClone` give deep-equal values. | 2.2, 2.4, 14.6 | `envRunArb` |
| P3 | Every non-opaque Automation_Step has a `triggerEntityId` that appears in `triggerText` and `line`, with an effect on it at some step `j ≤ i`. | 4.5, 14.2 | `houseWithCommandsArb` (state, numeric and `for:` triggers, opaque fires) |
| P4 | With Report_Interval ≥ 1, every report has `matches: true`, `exact: true`, `modelledLux === value`, `delayMs === Report_Interval`, and the last reflected step's `after` for the area equals `value`. | 7.2 to 7.4, 14.3 | `envRunArb` filtered to intervals ≥ 1, plus `delayEqualsIntervalRunArb` |
| P5 | Every Automation_Step has `conditionsExact: true`. | 4.7, 4.8, 14.4 | `houseWithCommandsArb` (nested `and`/`or`/`not`, opaque conditions) |
| P6 | With User_Text masked, no text field contains a forbidden word. | 12.1, 14.5 | `envRunArb`; plus a fixed example house with `lock.safe_room` and the alias "Guaranteed lamp", which must pass only because of the masking |
| P7 | The flip counts equal a brute-force count (rescan of the prefix) at every step, for all three sources. | 8.1 to 8.3, 14.7 | `traceArb` from `test/spec/helpers/traceGen.ts`, with each source's violation |
| P8 | Changing one field of one stored step gives `trace_mismatch` with `firstDifferentIndex` ≤ that index. | 1.6, 14.8 | `envRunArb` plus a mutation choice |
| P9 | Every state step without a cause has `environment` cause at a lower index with equal time on channel `env` or `sensor`, or `none`. | 5.3 | `envRunArb` |
| P10 | `roomLux` changes between consecutive steps only for areas with a `lux` entry, and equals that entry's `after`. | 6.2, 6.5 | `envRunArb` |

## Testing Strategy

### Test files (`packages/engine/test/annotate/`)

| File | Covers |
|---|---|
| `hollowHouse.golden.test.ts` | Requirement 16: `explore` at seed 42, annotate both P0 findings, compare with `fixtures/golden/hollow-house.annotations.json`, plus the assertions of 16.4 to 16.6. |
| `validate.test.ts` | `invalid_trace` cases, `environment_rejected`, `simulator_rejected`, `trace_mismatch` example. |
| `trigger.test.ts` | Every row of the trigger table, the D-5 fallback. |
| `conditions.test.ts` | Flat, nested `and`/`or`/`not`, short-circuit, opaque, absent entity, pairing failure. |
| `causes.test.ts` | Environment cause rule, `writes`, edges, the three timer classes. |
| `lux.test.ts` | Light in two areas, `SetAmbient` before/after, no ambient, environment disabled, report linkage, zero interval, sensor outside the layout. |
| `flips.test.ts` | Fixed examples for each source, including the window sliding between flips. |
| `violation.test.ts` | One example per source, invariant anchor not found. |
| `response.test.ts` | No responder; responder with a failed condition; responder that ran; responder never triggered; `toggle` responder. |
| `text.test.ts` | Every template row, 1-based step numbers, durations and times. |
| `fixtures.test.ts` | Requirement 15.1 to 15.3: S1 (Lux_Loop_House from `test/env/helpers/luxLoopHouse.ts`), S2 single and restart, S3 (YAML in `test/sim/fixtures/`, violations from `runMonitors` with a matching Invariant rule, or a synthetic one where the scenario has no rule). |
| `*.property.test.ts` | P1 to P10. |
| `purity.test.ts` | Static scan of `src/annotate/` for `Date.now`, `Math.random`, `performance`, `window`, `document`, `fetch`, `XMLHttpRequest`, `WebSocket`, `throw`, `try`, `catch`; string literals for the forbidden words; no `ambientLux[` and no `contributionLux` read anywhere in `src/annotate/` (a cheap guard against a second lux formula; P4 is the behavioural check). Uses the comment-stripping helper of `test/env/helpers/stripComments.ts`. |
| `exports.test.ts` | Public entry point exports and types compile. |

### Golden file

`fixtures/golden/hollow-house.annotations.json`, written only by `hollowHouse.golden.test.ts` under `UPDATE_GOLDEN=1` (PowerShell: `$env:UPDATE_GOLDEN='1'; pnpm -F engine exec vitest --run test/annotate/hollowHouse.golden.test.ts; Remove-Item env:UPDATE_GOLDEN`). Payload:

```json
{
  "label": "Hauntproof output, not an HA result",
  "fixture": "hollow-house",
  "budget": { "seed": 42, "numRuns": 300, "maxCommands": 20, "timeoutMs": 8000 },
  "findings": [
    { "id": "...", "involvedAutomationIds": [...], "seed": 939911724, "commands": [...],
      "annotation": { "version": 1, "initialStates": {...}, "violation": {...}, "notes": [...],
                      "steps": [
                        {...one compact line per step...}
                      ] } }
  ]
}
```

Findings are listed lux loop first, then hallway, whatever order `explore` returns them in. The test renders with D-11, compares as text, and on a difference also reports the first differing step index so a reviewer knows where to look. Its size is recorded in the tasks file once generated; no size is claimed here. `fixtures/semantics/README.md`-style regeneration instructions go in the test's header comment.

## Delivery order

Requirement 16 puts the two Hollow House P0 findings first. The tasks will follow this order:

1. Types, `validate`, `setup` (Initial_States, replay check), indexes and `StateFold`.
2. The step features both findings use: env and timer `what` (with `delay_end`), state effects and environment causes, edges, automation steps (state and `numeric_state` trigger text, conditions, outcomes, `writes`), lux entries and `roomLux`, reports with `I > 0`, the Stability flip counter.
3. Violation explanations for Stability and Invariant; line templates for every step kind those traces contain.
4. `hollowHouse.golden.test.ts` and the golden file, with the assertions of 16.4 to 16.6, plus `purity.test.ts` and the re-export.
5. The rest: `for:` wait text, opaque triggers, `unclassified` timers, zero report interval, the oscillation and loop-check counters, Response and runaway explanations, the unmet-response explanation, fixture examples (S1, S2, S3, hand-built houses), and properties P1 to P10.

## UI switch-over for M8b (not in M6)

| UI today | Engine field |
|---|---|
| `eventLabels[i].label` (`eventLabel`) | `steps[i].line` |
| `step.lux` (never set) | `steps[i].lux` (an array) |
| `projection.lux`, `RoomProjection.lux` with `luxSource` | `steps[i].roomLux`, always modelled |
| entity states folded from the prefix, "not reported" for untouched entities | `annotation.initialStates` plus the existing fold |
| `CausalRow` why section | `steps[i].automation` (`triggerText`, `conditions[].text`, `outcomeText`) |
| `OUTCOME` map | `steps[i].automation.outcomeText` |
| no cause for environment writes | `steps[i].effect.cause` |
| `activeEdge` | `steps[i].edge` |
| `cycleEvidence`, `flipsUpTo` | `steps[i].flips` |
| violation row shows the sentence | `steps[stepIndex].violation.why` |
| `monitorSource` | `annotation.violation.source` |

## Limitations to disclose

- The annotation explains the simulated trace under the stated assumptions (A-ORD, A-ORD-2, A-ORD-3, R-26 initial states, the environment parameters). Same-instant order is Hauntproof's assumption, not Home Assistant behaviour.
- Room lux is modelled with `areaLux`, not measured. For a zero report interval the report link is approximate.
- Condition values, timer classes and the `for:` entity are reconstructed from the trace and the IR; when the reconstruction does not fit, the annotation falls back to the stored text and says so in `notes`.
- The unmet-response explanation gives one of three verdicts per automation. It does not say whether a run wrote the required state in time or whether a later step undid it.
- Text is English only.

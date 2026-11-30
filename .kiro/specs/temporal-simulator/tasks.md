# Implementation Plan: Temporal Simulator (M2)

## Overview

This plan builds the temporal simulator in TypeScript inside `@hauntproof/engine`, following the module layout of `design.md`. Source files go under `packages/engine/src/sim/` and tests under `packages/engine/test/sim/`. The order is: simulator-only types, pure helpers, trigger matchers, conditions, actions, modes and the command resolver, then the simulator loop in `simulator.ts`, the environment port and public exports, then simulator-level semantics tests and properties, the S2 and S3 fixtures, the 1,000-run determinism gate, and integration.

Every task and sub-task in this plan is required, including every unit test and every property-based test.

Rules that apply to every task:

- The frozen types in `packages/engine/src/types.ts` are imported and never changed. Simulator-only types live in `packages/engine/src/sim/types.ts`.
- Engine code under `src/sim/` uses no `Date.now()`, no `Math.random()`, no DOM and no network. It has no `try`/`catch`: expected failures are returned as `SimError` values.
- Ordering decisions (queue keys and the order of simultaneous trigger matches) live only in `sim/ordering.ts`.
- Code comments, test names and messages describe A-ORD, A-ORD-2, A-ORD-3 and every Inferred or Assumption register row as assumptions, never as Home Assistant facts.
- Unit tests that cover a register row carry its ID (R-xx, A-ORD, A-ORD-2, A-ORD-3) in the test name.
- Property tests use fast-check through `fcConfig` from `packages/engine/test/helpers/fc.ts`. fast-check prints its seed and path on failure. Each property test also puts the simulator seed passed to `createSimulator` in its failure message, because both seeds are needed to replay.
- No result is invented. Simulator fixture results are Hauntproof results only. The real-HA columns of `fixtures/semantics/README.md` stay empty until M9.

## Tasks

- [x] 1. Define simulator-only types and constants
  - Create `packages/engine/src/sim/types.ts` with the interfaces and types from the design's Components and Interfaces section: `SimulatorOptions`, `Simulator`, `ApplyResult`, `QuiescentOutcome`, `RunawayOutcome`, `SimError`, `SimWarning`, `SimulationResult`, `SimSnapshot`, `EnvContext`, `ReportHandle`, `EnvironmentPort`, `OrderingPolicy`, `QueueEvent`, `QueueToken`, `WaitHold`, `WaitRecord`, `TimerRecord`, `WaitIndexKey`, `TransitionContext`, `TriggerAction`, `NumericStep`, `NumericClass`, `WriteIntent`, plus the internal `Run` and `EntityState` shapes
  - Export `DEFAULT_CASCADE_BOUND = 1_000` and `DEFAULT_HORIZON_MS = 24 * 60 * 60 * 1000`
  - Import `IR`, `Automation`, `EnvCommand`, `TraceStep`, `Layout`, `Assumptions`, `TimeMs`, `SimEvent` and `CausalLink` from `../types`; redefine none of them
  - _Requirements: 1.3, 1.4, 1.5_

- [x] 2. Implement pure helpers
  - [x] 2.1 Implement `sim/seededChoice.ts`
    - `seededChoice(seed, key, occurrence)` using a 32-bit FNV-1a hash of `key`, mixed with `seed` and `occurrence` through a murmur3-style finaliser; result is the low bit
    - Pure, stateless, no global state, no `Math.random()`
    - _Requirements: 7.7, 12.3, 12.4, 12.5_

  - [x] 2.2 Write unit tests for `seededChoice` in `test/sim/seededChoice.test.ts`
    - Same inputs give the same output; changing the key does not depend on other keys; changing the occurrence can change the result; both values `true` and `false` occur over a range of occurrences
    - Name the tests with R-24
    - _Requirements: 7.7, 12.5_

  - [x] 2.3 Implement `sim/queue.ts`
    - Binary min-heap keyed by the policy key `(time, order)` with tombstone cancellation: `push`, `cancel`, `peekTime`, `popLive`
    - `peekTime` and `popLive` discard tombstones from the head so a cancelled entry never moves the clock
    - _Requirements: 2.1, 2.6, 3.1_

  - [x] 2.4 Write unit tests for the event queue in `test/sim/queue.test.ts`
    - Ordering by `(time, seq)`; FIFO among equal times ("A-ORD (b): …"); tombstones skipped by `peekTime`; a cancelled entry is never returned and its time is never reported by `peekTime`
    - _Requirements: 2.6, 3.1, 3.3_

  - [x] 2.5 Implement `sim/store.ts`
    - State map of `EntityState` with `attributes` fixed to `{}` (R-02)
    - `defaultStateFor(entityId)`: `light`, `switch`, `input_boolean`, `binary_sensor` → `off`; `lock` → `unlocked`; `person` → `not_home`; everything else → `unknown` (R-26)
    - Initialisation helper that takes the entity ids from the IR (triggers, conditions, service actions), the layout and `initialStates`, sorts them, applies `initialStates` over the defaults, and emits nothing
    - _Requirements: 1.6, 1.7, 4.5_

  - [x] 2.6 Write unit tests for the state store in `test/sim/store.test.ts`
    - "R-26: …" one test per domain default and one for the `unknown` fallback; `initialStates` overrides a default; "R-02: attributes are always empty"; initialisation order is sorted and independent of input order
    - _Requirements: 1.6, 1.7, 4.5_

  - [x] 2.7 Implement `sim/ordering.ts`
    - `OrderingPolicy` and `AOrdFifo`: `keyFor(now, seq)` returns `[now, seq]`; `orderMatches` returns matches unchanged in IR order (automation index, then trigger index)
    - Module comment states that A-ORD (b) and A-ORD-3 are assumptions, that A-ORD-2 lives in `advanceRun`, and that this is the only module that orders matches
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5_

  - [x] 2.8 Write unit tests for the ordering policy in `test/sim/ordering.test.ts`
    - "A-ORD (b): keyFor gives FIFO keys at one instant"; "A-ORD-3: orderMatches keeps IR order"; "R-20: …" and "R-22: a timer and a state event at one instant are ordered by seq only"
    - _Requirements: 3.1, 3.2, 3.3_

  - [x] 2.9 Implement `sim/numeric.ts`
    - `parseHaFloat`, `classifyNumeric` and `inRange` exactly as in the design's "Numeric classification" pseudocode: anchored regular expression with ASCII whitespace trim, single underscores between digits, fraction, exponent, case-insensitive `nan`, `inf`, `infinity`; `Number()` applied only to strings that passed the pattern
    - `classifyNumeric` returns `no_match` for `null`, `unknown`, `unavailable`; `error` when `parseHaFloat` returns `undefined`; strict thresholds (`v >= below` or `v <= above` reject); NaN matches
    - _Requirements: 6.7, 6.8_

  - [x] 2.10 Write unit tests for numeric parsing in `test/sim/numeric.test.ts`
    - "R-40: …" accepted forms `" 42 "`, `"+1.5"`, `"-.5"`, `"5."`, `"1e3"`, `"1_000"`, `"nan"`, `"NaN"`, `"inf"`, `"-Infinity"`; rejected as `error` `""`, `"0x10"`, `"1__0"`, `"_1"`, `"1_"`, `"abc"`; `no_match` for `null`, `unknown`, `unavailable`
    - "R-10: a value equal to the threshold does not match" for `above` and `below`; "R-40: nan matches" every threshold
    - _Requirements: 6.7, 6.8_

  - [x] 2.11 Implement `sim/triggers/waitHold.ts`
    - `waitHolds(hold, current)`: `stays` holds while `current === heldValue`; `not_returned` holds while `current !== heldValue`; `in_range` holds only while `classifyNumeric` returns `match`
    - _Requirements: 5.2, 5.3, 5.4, 6.6_

  - [x] 2.12 Implement `sim/timers.ts`
    - `TimerRegistry` over the event queue: `startWait`, `startDelay`, `waitsFor`, `waitsOnEntity`, `getWait`, `cancelWait`, `cancelDelay`, `take`, `list`
    - Timer ids `t1`, `t2`, … from one per-simulator counter shared by waits and delays; waits indexed by `WaitIndexKey` (`automationIndex:triggerIndex:entityId`) and by entity, in start order
    - `startWait` never cancels or replaces another wait; cancelling removes the queue entry and both index entries; `take` on a wait also removes its index entries
    - _Requirements: 2.6, 5.1, 5.7, 9.3_

  - [x] 2.13 Write unit tests for the timer registry in `test/sim/timers.test.ts`
    - Ids are sequential and shared across kinds; starting a second wait for the same key keeps the first; `cancelWait` and `cancelDelay` remove the queue entry (the queue's `peekTime` no longer reports it); `waitsOnEntity` only lists waits on that entity ("R-07: …"); `take` consumes the record
    - _Requirements: 2.6, 5.1, 5.7_

- [x] 3. Checkpoint: pure helpers
  - Run `pnpm -F engine test` and `pnpm typecheck`. Ensure all tests pass, ask the user if questions arise.

  - [x] 3.1 Make `pnpm typecheck` cover test files
    - Add `"packages/*/test/**/*.ts"` to the `include` list of the root `tsconfig.json`
    - Add `@types/node` as a devDependency of `packages/engine` with an exact version (no `^` or `~`), and update the lockfile
    - Fix any type errors this reveals in existing tests without changing test behaviour (types and annotations only; no change to assertions, inputs or test names)
    - Run `pnpm verify` and ensure it passes
    - _Requirements: 12.1_

- [x] 4. Implement trigger matchers
  - [x] 4.1 Implement `sim/triggers/stateTrigger.ts`
    - `matchStateTrigger(t, c)` and `holdForStateTrigger(t, c)` as in the design: `from` given and `old === null` never matches (R-33); match without `for` returns `fire` with a description; match with `for` returns `start_wait` with the hold chosen by `holdForStateTrigger`; a non-match returns `none` and never asks for a cancel
    - `holdForStateTrigger`: only `from` set gives `not_returned` with the old state (R-34); otherwise `stays` with the new state (R-04, R-05, R-06)
    - _Requirements: 4.1, 4.2, 5.1, 5.3, 5.4, 5.6_

  - [x] 4.2 Write unit tests for state trigger matching in `test/sim/stateTrigger.test.ts`
    - "R-01: …" `from`/`to` matching; "R-33: absent old state never matches a trigger with from"
    - "R-04: to [a, b] without from, a → b restarts the wait" and "R-04: from x, to [a, b], a → b cancels the wait and starts none", both by combining `waitHolds` on the old wait with `matchStateTrigger` on the transition
    - "R-05: …" leave and return gives a fresh `stays` wait; "R-06: …" neither `from` nor `to` matches every change
    - "R-34: from-only wait survives on → off → unavailable and fires at start + for", "R-34: from-only wait is cancelled when the entity returns to the state it left" and "R-34: overlapping waits for from [on, dim] both fire", at the pure layer with the exact strings
    - _Requirements: 4.1, 4.2, 5.1, 5.2, 5.3, 5.4, 5.5, 5.8_

  - [x] 4.3 Write unit tests for wait holds in `test/sim/waitHold.test.ts`
    - `waitHolds` for `stays`, `not_returned` and `in_range` (including `no_match` and `error` values failing `in_range`)
    - `holdForStateTrigger` for each combination of `from` set or unset and `to` set or unset
    - _Requirements: 5.2, 5.3, 5.4, 6.6_

  - [x] 4.4 Implement `sim/triggers/numericTrigger.ts`
    - `matchNumericTrigger(t, c, armed)` exactly as in the design: reads `c.new` only; `error` leaves `armed` unchanged with no action; `no_match` returns `armed: true`; `match` on a disarmed entity does nothing; `match` on an armed entity disarms and fires, or starts an `in_range` wait when `for` is set
    - _Requirements: 4.4, 6.1, 6.2, 6.3, 6.4, 6.5_

  - [x] 4.5 Write unit tests for numeric trigger matching in `test/sim/numericTrigger.test.ts`
    - "R-08: …" the old value is never read (same result for any `c.old`); the `above: 300` worked cases from the design: initial `unknown` (400 fires, 350 nothing, 280 arms, 330 fires); initial `"400"` not armed
    - "R-09: abc between two in-range values does not cause a second fire"; "R-09: abc after an out-of-range value leaves the entity armed, so the next in-range value fires"
    - "R-10: a value equal to the threshold does not match" (300 arms and does not fire); "R-40: nan matches" and fires on an armed entity
    - "R-11: in-range changes during a for wait do not restart it"; "R-11: abc during a for wait cancels it, and the next in-range value starts no wait unless re-armed"; "R-11: numeric in_range wait is cancelled on leaving the range and not restarted by in-range changes"; the `unavailable` re-arm case, using `matchNumericTrigger` with `waitHolds`
    - _Requirements: 4.4, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8_

- [x] 5. Implement conditions, actions, modes and the command resolver
  - [x] 5.1 Implement `sim/conditions.ts`
    - `evaluateConditions(automation, ctx)` with `ctx` giving `getState`, `seed`, `automationId` and a `nextOccurrence(key)` callback owned by the simulator; returns `{ passed, results }`
    - Top-level list as an implicit AND, left to right with short-circuit; `and` stops at the first failure, `or` at the first pass, `not` is true when no child is true (R-38)
    - `state` leaf compares against `""` for an absent entity (R-39b); `numeric_state` leaf passes only on `inRange` (R-39a)
    - Opaque leaf key `"<automationId>#<conditionPath>"` with paths like `2.0`; draws only when evaluated; records `{ description: "opaque condition (seeded choice)", passed }` (R-24)
    - Every evaluated leaf appends one `{ description, passed }`; reads state only, writes nothing
    - _Requirements: 7.1, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8_

  - [x] 5.2 Write unit tests for conditions in `test/sim/conditions.test.ts`
    - `state`, `numeric_state`, `and`, `or`, `not`, opaque
    - "R-38: …" left-to-right short-circuit and result recording (a later leaf after a failure is not recorded and draws no seeded choice)
    - "R-39a: …" `unknown` and `unavailable` give false, `"abc"` fails the leaf, a missing entity fails the leaf, and a failed leaf under `not` counts as not true
    - "R-39b: a state condition on an absent entity fails"
    - "R-24: …" the same key and occurrence give the same result; the path key format is as specified
    - _Requirements: 7.3, 7.4, 7.5, 7.6, 7.7, 7.8_

  - [x] 5.3 Implement `sim/actions.ts`
    - Service mapping (R-28): `turn_on` → `on`, `turn_off` → `off`, `toggle` → `off` if `on` else `on`, `lock.lock` → `locked`, `lock.unlock` → `unlocked`, decided by the service's domain; brightness not modelled
    - Returns write intents per entity in `entityIds` order, or an `unsupported_service` warning with no write
    - `delay` returns the target time `now + duration`, including duration 0 (R-18); opaque action returns an `opaque_action_skipped` warning (R-25)
    - _Requirements: 8.1, 8.3, 8.5, 8.6_

  - [x] 5.4 Implement `sim/modes.ts`
    - `effectiveMode(automation)`: `queued` and `parallel` map to `single` (R-19)
    - A run table `Map<automationIndex, Run>` holding live runs only, with `live`, `start`, `remove` and `byId`, and a per-simulator run id counter
    - `decideFire(conditionsPassed, hasLiveRun, mode)` returning `skipped_conditions_failed`, `ignored_already_running`, `restarted` or `started`, with conditions checked before the mode (R-14)
    - _Requirements: 9.1, 9.2, 9.3, 9.5, 9.6, 9.7_

  - [x] 5.5 Write unit tests for the mode decision in `test/sim/modes.decision.test.ts`
    - "R-14: a failing condition under single is skipped_conditions_failed, never ignored_already_running"; "R-14: under restart a failing condition does not restart"; "R-15: …"; "R-16: …"; "R-19: queued and parallel are simulated as single"; the run table never holds two runs for one automation
    - _Requirements: 9.1, 9.2, 9.3, 9.5, 9.6, 9.7_

  - [x] 5.6 Implement `sim/commandResolver.ts`
    - `resolveCommand(cmd, layout, getState)` per R-27: `Motion` sets every `motionSensors` entity of the area to `on`/`off`; `Door` sets the entity to `on` (open) or `off`; `Presence` sets `person.<name>` to `home`/`not_home`; `ManualToggle` flips `on`/`off`
    - `SetAmbient`, `Advance` and `FireOpaque` yield no writes; an unknown area returns `{ ok: false, error: { code: "unknown_area", area } }`
    - _Requirements: 13.2, 15.2_

  - [x] 5.7 Write unit tests for the command resolver in `test/sim/commandResolver.test.ts`
    - "R-27: …" one test per command kind; writes come in layout order; `unknown_area` for `Motion` with an area missing from the layout; `SetAmbient`, `Advance` and `FireOpaque` give no writes
    - _Requirements: 13.2, 15.2_

- [x] 6. Checkpoint: matchers and semantics modules
  - Run `pnpm -F engine test` and `pnpm typecheck`. Ensure all tests pass, ask the user if questions arise.

- [x] 7. Implement the simulator loop in `sim/simulator.ts`
  - [x] 7.1 Implement `createSimulator`
    - Return `{ ok: false, error: { code: "duplicate_automation_id", automationId } }` when two automations share an `id`; otherwise `{ ok: true, sim }`; never throw
    - Resolve bounds from `options.bounds` with `DEFAULT_CASCADE_BOUND` and `DEFAULT_HORIZON_MS`; default `ordering` to `AOrdFifo`
    - Build the state store (task 2.5), then the `numeric_state` armed table in IR order: add a key only where `classifyNumeric(initialState, above, below) === "no_match"` (R-09)
    - Build the entity id → `(automationIndex, triggerIndex)` index once, in IR order
    - Hold the simulator fields: `now = 0`, `seq` counter, `instantCount`, `eventsThisApply`, `maxThisApply`, `startedThisInstant`, `halted`, opaque occurrence counters, trace and warnings
    - No reload or restart event exists (R-32)
    - Add the `invalid_duration` variant `{ code: "invalid_duration"; automationId: string; path: string; value: number }` to `SimError` in `sim/types.ts`. After the duplicate-id check and before building any state, check every trigger `for:` and `delay` duration in IR order (automation index ascending; within an automation, triggers by index, then actions by index) and return `{ ok: false, error: { code: "invalid_duration", automationId, path, value } }` for the first one that is negative or not finite (`NaN`, `Infinity`, `-Infinity`), with `path` `triggers.<i>.for` or `actions.<j>.delay`; zero is valid (R-18); never throw. This protects PB-4
    - _Requirements: 1.1, 1.2, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10_

  - [x] 7.2 Implement trace emission and `commitWrite`
    - `emit` appends a `TraceStep` with `index` equal to its position and `time = now`; steps are never modified or removed
    - `commitWrite(entityId, next, cause?)` as in the design: no step and no event when the state is unchanged (R-03); unknown entity created with `old: null` plus a `write_unknown_entity` warning (R-29); write applied at once (A-ORD (a)); one `state` step with `effect`, with `cause` only when a run wrote it; one `StateChanged` queued with `ordering.keyFor(now, nextSeq())` (A-ORD (b))
    - _Requirements: 3.1, 4.3, 8.7, 11.1, 11.2, 11.4, 11.5, 11.7_

  - [x] 7.3 Implement `moveClock`, `drainInstant` and `advanceTo`
    - `moveClock(to)` resets `instantCount` and `startedThisInstant` only when `to > now` (R-30)
    - `drainInstant` as in the design: refuses the event that would exceed `cascadeBound` at this instant, counting across `apply` calls; sets `halted = "runaway"` and returns a `RunawayOutcome` with `time`, `eventsProcessed`, `lastStepIndex` and `involvedAutomationIds`; a dispatch error halts with `internal_invariant`
    - `advanceTo(target)` jumps from event to event up to `min(target, horizonMs)`, drains each instant, then moves to the limit; reports `horizonReached` (R-31); never decreases `now`
    - _Requirements: 2.1, 2.2, 2.4, 2.5, 10.1, 10.2, 10.3, 10.4_

  - [x] 7.4 Implement `apply`, validation, `finish`, `dispatch`, `onEnvCommand` and the environment context
    - `apply` returns `{ ok: false, error: { code: "halted", reason } }` after a halt; validates the command before emitting anything (unknown area for `Motion` or `SetAmbient`, `unknown_automation`, `not_an_opaque_trigger`, `negative_advance`); resets `eventsThisApply` and `maxThisApply` but not `instantCount`
    - `Advance`: emit the `env` step, target `now + deltaMs` or, for `to_next_timer`, the time of the next live scheduled event of any kind (timer or sensor report, R-41; no live scheduled event leaves the clock unchanged), call `advanceTo`
    - Other commands: queue an `EnvCommand` at `now` and drain the instant; `finish` builds `QuiescentOutcome` with the half-open step range, `eventsProcessed`, `maxSameInstantEvents` and `horizonReached`
    - `dispatch` handles `EnvCommand`, `SensorReport` (emit `sensor` step, then `commitWrite(entityId, String(value))`), `StateChanged` and `TimerFired`
    - `onEnvCommand` emits the `env` step, calls `environment?.onEnvCommand`, commits the resolved writes in order, and for `FireOpaque` calls `handleFire` for the named opaque trigger with the env step as cause
    - `EnvContext`: `now`, `getState`, `scheduleSensorReport(at, entityId, value)` clamping `at` to `now` and returning a handle, `cancelSensorReport(handle)` removing the queue entry
    - _Requirements: 2.5, 2.7, 10.5, 13.1, 13.2, 13.3, 13.4, 13.5, 14.2, 14.3, 14.4, 15.1, 15.2, 15.3, 15.5, 16.1, 16.3_

  - [x] 7.5 Implement `onStateChanged` with the R-36 step order
    - (1) `environment?.onStateChanged`; (2) copy `waitsOnEntity(entityId)` and cancel each wait whose `waitHolds` fails for the new state; (3) match triggers through the entity index, skipping opaque triggers, updating the armed flag from `matchNumericTrigger` and starting new waits without cancelling any; (4) call `handleFire` for each `fire` match in `ordering.orderMatches` order, one call per matching trigger (R-35)
    - Waits started in step 3 are not checked against the event that started them
    - _Requirements: 3.2, 4.1, 4.2, 4.4, 5.1, 5.2, 5.7, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 9.8, 11.6, 14.1, 16.2_

  - [x] 7.6 Implement `onTimerFired`, `handleFire`, `advanceRun` and runaway involvement
    - `onTimerFired`: `timers.take(id)`; an unknown id returns `{ code: "internal_invariant" }`. Do not add a test-only export or hook for the `internal_invariant` path; emit the `timer` step; a wait calls `handleFire` with conditions evaluated at expiry (R-13); a delay resumes the waiting run through `advanceRun`
    - `handleFire` as in the design: evaluate conditions once (task 5.1), decide with `decideFire` (task 5.4), emit exactly one `automation` step with one `runOutcome` and `causedByStep`; on restart cancel the old run's delay timer, mark it `stopped` and remove it before starting the new run (R-16, R-17); record the automation id in `startedThisInstant` in first-start order
    - `handleFire` returns `SimError | undefined`. When `runs.start(...)` returns `undefined` (the automation still has a live run, an engine defect), return `{ code: "internal_invariant", detail }` and halt, with the same handling as the unknown-timer-id path in `onTimerFired`; `onStateChanged`, `onTimerFired` and the `FireOpaque` path in `onEnvCommand` pass the error up to `drainInstant`. Do not add a test-only export or hook for this path either
    - `advanceRun` executes actions inline up to the first `delay` (A-ORD-2), commits service writes with the run's cause link (`causedByStep` = the run's automation step), schedules the delay timer (including duration 0, R-18) and yields, records warnings for opaque actions and unsupported services, and removes the run when finished
    - _Requirements: 3.7, 7.1, 7.2, 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 10.3, 11.3, 11.4, 13.6_

  - [x] 7.7 Implement the read-only accessors
    - `now`, `trace`, `warnings`, `getState(entityId)` and `snapshot()` returning `now`, `halted`, `states`, `activeRuns` (at most one per automation) and `pendingTimers` from `timers.list()`
    - Add `list()` to the run table in `sim/modes.ts` and use it for `snapshot().activeRuns`: `list(automationCount)` loops `i = 0 .. automationCount - 1` and returns each live run in ascending automation index order, without `.sort(` and without relying on the map's insertion order (which is wrong after a restart); `createRunTable()` keeps its signature; `snapshot()` calls `runs.list(ir.automations.length)`
    - _Requirements: 9.6, 15.1_

  - [x] 7.8 Write unit tests for IR duration validation and the run table list in `test/sim/simulator.validate.test.ts`
    - `invalid_duration` for a negative `delay`, a negative `for:`, and `NaN`, `Infinity` and `-Infinity` for each, with the offending automation id and path; `createSimulator` never throws; zero durations are accepted (R-18); with two bad durations, the first in IR order is reported
    - `list()` returns live runs in ascending automation index order, including after a restart (remove then start) of a lower-index automation; it never returns two runs for one automation
    - _Requirements: 1.10, 9.6_

  - [x] 7.9 Halt with `internal_invariant` on an orphaned delay timer
    - In `onTimerFired` in `sim/simulator.ts`, when a delay timer fires and its run is not live, is not `waiting`, or is waiting on a different `delayTimerId`, return `{ code: "internal_invariant", detail }` so `drainInstant` halts, instead of skipping it
    - Do not add a test-only export or hook for this path; it is unreachable from the public API
    - Run `pnpm -F engine test` and `pnpm typecheck`; existing tests must pass unchanged
    - _Requirements: 13.6_

- [x] 8. Environment port, test helpers and public exports
  - [x] 8.1 Create simulator test helpers in `packages/engine/test/sim/helpers/`
    - `houseGen.ts`: fast-check arbitraries that build IRs directly (not via YAML) with `state` and `numeric_state` triggers, `for:`, conditions including opaque ones, service and `delay` actions, and modes `single`, `restart`, `queued`, `parallel`, plus a matching `Layout`; generated `delay` and `for:` durations are always finite and non-negative, so generated IRs never hit `invalid_duration`
    - `commands.ts`: an arbitrary for valid `EnvCommand` lists against a generated layout, including `Advance` values from the explorer set and `to_next_timer`
    - `stubPort.ts`: a scripted, deterministic stub `EnvironmentPort` that turns `SetAmbient` and scripted steps into `scheduleSensorReport` calls; no M3 physics
    - `seed.ts`: a helper that formats the simulator seed into assertion messages
    - _Requirements: 12.1, 12.2, 14.1, 14.2, 14.3_

  - [x] 8.2 Write unit tests for the environment port in `test/sim/environmentPort.test.ts`
    - `onStateChanged` is called when a `StateChanged` is dequeued and before trigger matching; `onEnvCommand` is called when an `EnvCommand` is dequeued
    - `scheduleSensorReport` with an earlier time is clamped to `now`; a cancelled report never produces a `sensor` step; a processed report writes `String(value)` with no cause
    - With no port the S2-shaped automation still runs
    - _Requirements: 11.5, 14.1, 14.2, 14.3, 14.4_

  - [x] 8.3 Wire the public exports
    - `sim/index.ts`: export `createSimulator`, `simulate`, `AOrdFifo`, `DEFAULT_CASCADE_BOUND`, `DEFAULT_HORIZON_MS` and the public simulator types
    - `simulate(ir, commands, options)`: create the simulator, apply commands in order, stop at the first error or runaway, return `{ trace, warnings, last, finalState }` with the earlier trace intact; a creation error is returned as `last`
    - Re-export from `packages/engine/src/index.ts` next to `parseAutomations`
    - _Requirements: 1.1, 15.4_

  - [x] 8.4 Write unit tests for `apply` outcomes and `simulate` in `test/sim/apply.test.ts`
    - `QuiescentOutcome` reports the half-open step range, `eventsProcessed`, `maxSameInstantEvents` and `horizonReached` for simple commands
    - `simulate` stops at the first error and at a runaway, keeping the earlier trace; imports go through `@hauntproof/engine` exports
    - _Requirements: 15.1, 15.4, 15.5_

- [x] 9. Checkpoint: simulator loop wired
  - Run `pnpm -F engine test` and `pnpm typecheck`. Ensure all tests pass, ask the user if questions arise.

- [x] 10. Test creation, time, trace shape and errors
  - [x] 10.1 Write unit tests for simulator creation in `test/sim/simulator.create.test.ts`
    - `duplicate_automation_id` with the offending id; default bounds are 1,000 and 24 h; `initialStates` overrides the R-26 defaults; initialisation adds no trace step; "R-09: an in-range initial value is not armed and does not fire" and "R-09: an unknown initial value arms, so the first in-range value fires" through `initialStates`; "R-32: no reload event exists"
    - _Requirements: 1.1, 1.2, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9_

  - [x] 10.2 Write a static purity test in `test/sim/purity.test.ts`
    - Read every file under `packages/engine/src/sim/` as text and strip comments (`//` line comments and `/* … */` block comments) before scanning, so text such as "no try/catch" in a comment does not match
    - Match whole words only, using patterns such as `/\bDate\.now\b/`, `/\bMath\.random\b/`, `/\btry\s*\{/`, `/\bcatch\s*\(/`, `/\bwindow\b/`, `/\bdocument\b/`, `/\bfetch\s*\(/` and `/\bXMLHttpRequest\b/`, so words such as "entry" or "retry" do not match
    - Assert no `.sort(` outside `ordering.ts`
    - Include a self-check: the scanner flags a sample string containing `try {` and does not flag `// no try/catch` or `const entry = 1`
    - _Requirements: 3.4, 12.3, 12.4, 13.1_

  - [x] 10.3 Write property test for non-decreasing time in `test/sim/time.property.test.ts`
    - **Property 2: non-decreasing time (PB-4)**
    - For generated houses and command lists, `trace[i].time <= trace[i+1].time`, `trace[i].index === i`, and `sim.now` never decreases between `apply` calls; failure message includes the simulator seed
    - **Validates: Requirements 2.2, 2.3**

  - [x] 10.4 Write property test for writes in `test/sim/writes.property.test.ts`
    - **Property 12: writes are changes**
    - Every `state` step has `effect.old !== effect.new`; a service call setting an entity to its current value adds no step (R-03); failure message includes the simulator seed
    - **Validates: Requirements 11.2, 4.3**

  - [x] 10.5 Write property and unit tests for trace shape in `test/sim/trace.test.ts`
    - **Property 16: shape**
    - Every `automation` step has a `cause` with one of the four `runOutcome` values; every run-written `state` step has `cause.causedByStep` pointing to an `automation` step at an earlier or equal index; environment-written `state` steps have no cause; no step exists for starting or cancelling a timer
    - Check on the S2 automation by example and on generated houses as a fast-check property with the simulator seed in the failure message
    - **Validates: Requirements 11.3, 11.4**
    - _Requirements: 11.1, 11.5, 11.7_

  - [x] 10.6 Write test for cancelled timers in `test/sim/cancellation.test.ts`
    - **Property 11: cancellation never advances the clock**
    - After a `restart` cancels a delay set for `t + D`, `Advance("to_next_timer")` moves to the next live scheduled event and never to `t + D` unless a live scheduled event exists there; with no live scheduled event the clock stays put
    - Include a case where a pending sensor report is the next live entry, named "R-41: …"
    - **Validates: Requirements 2.6**
    - _Requirements: 2.5, 2.7_

  - [x] 10.7 Write tests for errors as values in `test/sim/errors.test.ts`
    - **Property 17: error as value**
    - Unknown area for `Motion`, `SetAmbient` with an unknown area, `FireOpaque` on a missing automation, `FireOpaque` on a non-opaque trigger and a negative `Advance` each return `ok: false` with the matching code and leave the trace length and snapshot unchanged; the simulator accepts a valid command afterwards
    - No test-only hook or extra export is added to production code to reach Requirement 13.6
    - The timer registry's `take` in `sim/timers.ts` is part of that module's designed exports and returns `undefined` for an unknown id. Unit-test it directly in this file and name the test "R-13.6: take returns undefined for an unregistered timer id"
    - The `internal_invariant` paths themselves live only inside the `createSimulator` closure: `onTimerFired` for an unknown timer id, `onTimerFired` for an orphaned delay timer (task 7.9), and `handleFire` when `runs.start` returns `undefined`. Write a short comment in `test/sim/errors.test.ts` stating that all three paths of Requirement 13.6 are unreachable from the public API and are intentionally untested. Requirement 13.6 is recorded here as intentionally untested end to end
    - **Validates: Requirements 13.2, 13.3, 13.4, 13.5**

  - [x] 10.8 Write test for the horizon in `test/sim/horizon.test.ts`
    - **Property 18: horizon**
    - `Advance` beyond 24 h leaves `now === horizonMs`, reports `horizonReached: true`, processes no event scheduled after the horizon, and returns `quiescent` (not a finding)
    - **Validates: Requirements 2.4**

- [x] 11. Test actions and modes at the simulator level
  - [x] 11.1 Write unit tests for actions in `test/sim/actions.test.ts`
    - "R-28: …" each service mapping, including `toggle` both ways; "R-03: a write of the current value adds no step"; unsupported service records a warning and changes nothing; "R-25: an opaque action is skipped with a warning and the run continues"; "R-18: delay 0 continues in FIFO order, not inline"; "R-29: a write to an unseen entity creates it with old null"; "A-ORD-2: a run applies all actions up to its first delay before any other event is processed" (also named R-21)
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7_

  - [x] 11.2 Write unit tests for modes in `test/sim/modes.test.ts`
    - "R-14: …" failing conditions under `single` and `restart`; "R-15: …" re-trigger under `single` ignored with no state change; "R-16: restart removes the pending delay timer from snapshot().pendingTimers"; "R-17: a stopped run executes no further action"; "R-19: …" `queued` and `parallel` behave as `single`; "R-35: one event matching two triggers of a single automation with no delay runs it twice"
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.7, 9.8_

  - [x] 11.3 Write property test for `single` mode in `test/sim/modes.property.test.ts`
    - **Property 3: `single` mode (PB-5)**
    - For every command prefix of a generated house, `snapshot().activeRuns` has at most one run per automation; for `single` automations, `started` occurs only with no active run and `ignored_already_running` only with one; failure message includes the simulator seed
    - **Validates: Requirements 9.2, 9.6**

  - [x] 11.4 Add property test for `restart` cancellation to `test/sim/modes.property.test.ts`
    - **Property 4: `restart` cancels the old run (PB-6)**
    - When an automation step has `runOutcome: "restarted"` at time `t`, no `state` step caused by the old run's automation step has time `> t`, and the old run's delay timer is absent from `snapshot().pendingTimers` right after the restart; failure message includes the simulator seed
    - **Validates: Requirements 9.3, 9.4**

  - [x] 11.5 Add property test for condition-before-mode to `test/sim/modes.property.test.ts`
    - **Property 14: condition before mode**
    - A `restart` automation whose condition fails at re-trigger leaves the previous run's delay timer in place and records `skipped_conditions_failed`; failure message includes the simulator seed
    - **Validates: Requirements 9.1, 9.5**

- [x] 12. Test waits, numeric triggers, conditions and opaque nodes at the simulator level
  - [x] 12.1 Write unit tests for waits in `test/sim/simulator.waits.test.ts`
    - The R-34 cases end to end through the stub port from task 8.1, with numeric state strings (for example `"1"` for on, `"2"` for off, `"3"` for unavailable or dim)
    - "R-05: leaving and returning restarts the for timer"; "R-07: a change of one entity leaves waits on another entity alone"; "R-36: a new wait is not checked against the event that started it"; "R-37: a for expiry and a cancelling change at the same instant: the trigger fires"; "R-13: conditions of a for trigger are evaluated at expiry"
    - _Requirements: 3.7, 5.2, 5.4, 5.5, 5.6, 5.7, 5.8, 7.2, 11.6_

  - [x] 12.2 Write property test for from-only waits in `test/sim/waits.property.test.ts`
    - **Property 20: from-only `for:` wait (R-34, R-04)**
    - Over random state timelines for from-only `for:` triggers, compare fire times with a brute-force reference that checks each wait's window directly; include the three listed cases (`from: on` with off → unavailable, `from: on` returning, `from: [on, dim]` giving two `started` steps at t5 and t7); failure message includes the simulator seed
    - **Validates: Requirements 5.4, 5.8**

  - [x] 12.3 Write unit tests for numeric triggers in `test/sim/simulator.numeric.test.ts`
    - The R-09 and R-11 cases end to end where the simulator can produce the values: initial values through `initialStates` (including `"abc"`), later values through the stub port; `String(NaN)` is `"NaN"` and matches
    - Mid-run `"abc"`, `unknown` and `unavailable` stay covered at the pure layer in task 4.5
    - _Requirements: 1.8, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6_

  - [x] 12.4 Write property test for crossing in `test/sim/numeric.property.test.ts`
    - **Property 5: crossing only (PB-7)**
    - Simulator layer: with the stub port turning `SetAmbient` and scripted values into sensor reports, between two consecutive firings of a `numeric_state` trigger without `for` some written value classifies as `no_match`; `error` values do not count; with `for`, a fire at `T` implies the value written at `T - for` (the write that started the wait) matched while the entity was armed, and every value written in the half-open window `[T - for, T)` after that start write matches; a write at exactly `T` is not constrained (R-37), and with `for: 0` only the start write is checked
    - Pure layer: random value sequences through `matchNumericTrigger` and `waitHolds`, including threshold-equal values, `unknown`, `unavailable`, `"abc"` and `"nan"`
    - Failure message includes the simulator seed
    - **Validates: Requirements 6.1, 6.2, 6.3, 6.5**

  - [x] 12.5 Write test for conditions once in `test/sim/conditionsOnce.test.ts`
    - **Property 13: conditions once**
    - After a fire, change a condition entity during the run's `delay`; the run's `conditions[]` is unchanged and no second condition record appears for that run
    - **Validates: Requirements 7.1**

  - [x] 12.6 Write unit tests for opaque triggers and conditions in `test/sim/opaque.test.ts`
    - "R-23: an opaque trigger fires only through FireOpaque"; an opaque trigger is never matched by state or numeric changes; the `automation` step's event is the `EnvCommand` and `causedByStep` points to the env step
    - "R-24: an opaque condition result appears in conditions[] as opaque condition (seeded choice)"
    - _Requirements: 7.7, 7.8, 15.3, 16.1, 16.2, 16.3_

  - [x] 12.7 Write property test for opaque determinism in `test/sim/opaque.property.test.ts`
    - **Property 15: opaque determinism**
    - The same seed gives the same choice at the same key and occurrence; removing a command that does not reach a given opaque key does not change that key's choices; failure message includes the simulator seed
    - **Validates: Requirements 12.5**

- [x] 13. Test the cascade bound and ordering-policy robustness
  - [x] 13.1 Write unit and property tests for the cascade bound in `test/sim/cascade.test.ts` and `test/sim/cascade.property.test.ts`
    - **Property 6: cascade bound (PB-8, R-30)**
    - Unit: the planted zero-delay loop (A: light on turns switch on, B: switch on turns light off, and so on) returns `runaway` when the 1,001st event would be processed, then `apply` returns `{ code: "halted", reason: "runaway" }`
    - Unit: "R-30: commands at the same instant share one count" with a small `cascadeBound` set through `bounds`; first assert each command's own event count, then show that together they reach `runaway`; variants with `Advance(0)` and `Advance("to_next_timer")` with no live scheduled event still give `runaway`; an `Advance` to a later instant resets the count
    - Property: over random pairs of automations that write each other's triggers, events per instant never exceed `cascadeBound` unless a `runaway` was returned, and `maxSameInstantEvents <= cascadeBound`; failure message includes the simulator seed
    - **Validates: Requirements 10.1, 10.2, 10.4**
    - _Requirements: 10.5_

  - [x] 13.2 Write property test for runaway report content in `test/sim/runaway.property.test.ts`
    - **Property 7: runaway report content (REQ-S2)**
    - For each `runaway` outcome from the same generator as task 13.1, `lastStepIndex < trace.length`, `involvedAutomationIds` equals the automations with a `started` or `restarted` automation step at the runaway instant, in first-start order, without duplicates, every id belongs to the IR, and it is empty only when no such step exists; include a fixed regression example from the Property 7 counterexample (cascadeBound 1, one `ManualToggle`) expecting an empty list; failure message includes the simulator seed
    - **Validates: Requirements 10.3**

  - [x] 13.3 Write property test for ordering-policy robustness in `test/sim/ordering.property.test.ts`
    - **Property 19: ordering-policy robustness**
    - Inject a test-only LIFO policy; for valid generated inputs `simulate` returns no `SimError`, time is non-decreasing, and the same inputs with the same policy give an identical trace; the test asserts nothing about outcomes matching `AOrdFifo`; failure message includes the simulator seed
    - **Validates: Requirements 3.6**

- [x] 14. Checkpoint: simulator semantics and properties
  - Run `pnpm -F engine test` and `pnpm typecheck`. Ensure all tests pass, ask the user if questions arise.

- [ ] 15. Semantics fixtures S2 and S3 (Hauntproof results only)
  - [ ] 15.1 Write the S2 `single` fixture test in `test/sim/fixtures.s2.single.test.ts`
    - **Property 8: premature off (S2, `single`)**
    - Add the fixture YAML `test/sim/fixtures/s2-single.yaml`: trigger motion `to: "on"`; actions light on, `delay` 10 s, light off; `mode: single`; run it through `parseAutomations`, then `createSimulator` with a layout mapping the hall motion sensor
    - Commands: `Motion on`, `Advance 3 s`, `Motion off`, `Advance 4 s`, `Motion on`, `Advance 20 s`. Expect the light `off` step at `time === 10_000` with motion `on` at that time, and the t7 automation step with `runOutcome: "ignored_already_running"`
    - These are Hauntproof simulator results only. No real-HA result exists; the real-HA columns of `fixtures/semantics/README.md` stay empty until M9
    - **Validates: Requirements 17.1**
    - _Requirements: 9.2_

  - [ ] 15.2 Write the S2 `restart` fixture test in `test/sim/fixtures.s2.restart.test.ts`
    - **Property 9: delayed off (S2, `restart`)**
    - Add the fixture YAML `test/sim/fixtures/s2-restart.yaml`, identical to S2 `single` except `mode: restart`; run it through `parseAutomations`, then the simulator, with the same commands
    - Expect the t7 automation step with `runOutcome: "restarted"`, no light `off` step at t10, and the light `off` step at `time === 17_000`
    - These are Hauntproof simulator results only. No real-HA result exists; the real-HA columns of `fixtures/semantics/README.md` stay empty until M9
    - **Validates: Requirements 17.2**
    - _Requirements: 9.3, 9.4_

  - [ ] 15.3 Write the S3 fixture test in `test/sim/fixtures.s3.test.ts`
    - **Property 10: S3, `for` reset**
    - Add the fixture YAML `test/sim/fixtures/s3.yaml`: trigger door `to: "on"`, `for: 5 s`; action turns an alarm `input_boolean` on; run it through `parseAutomations`, then the simulator
    - Commands: `Door open`, `Advance 3 s`, `Door closed`, `Advance 1 s`, `Door open`, `Advance 10 s`. Expect exactly one automation step, at `time === 9_000`, and none at `5_000`
    - These are Hauntproof simulator results only. No real-HA result exists; the real-HA columns of `fixtures/semantics/README.md` stay empty until M9
    - **Validates: Requirements 17.3, 5.5**

- [ ] 16. Write the 1,000-run determinism gate in `test/sim/determinism.property.test.ts`
  - **Property 1: determinism (PB-3, REQ-S1, MWP-4(b))**
  - Using the generators from task 8.1, run `simulate(ir, cs, o)` twice and assert `JSON.stringify`-equal traces, warnings and final states; also with the deterministic stub port attached, and with options rebuilt from the same seed
  - Spread `fcConfig` and override `numRuns: 1000` in this file only
  - The failure message includes the simulator seed next to fast-check's seed and path, so a failure is replayable from `{seed, path}` plus the simulator seed
  - **Validates: Requirements 12.1, 12.2, 12.3, 12.4**
  - _Requirements: 17.6_

- [ ] 17. Integration
  - [ ] 17.1 Write parse-to-simulate integration tests in `test/sim/integration.test.ts`
    - Run legacy (`trigger`/`platform`, `service`, singular keys) and modern renderings of the S2 and S3 automations through `parseAutomations` and `simulate`; assert identical traces (a PB-1 consequence at the simulator level)
    - _Requirements: 12.1, 15.4_

  - [ ] 17.2 Add golden traces for S2 and S3 in `fixtures/semantics/`
    - Write `S2-single.trace.json`, `S2-restart.trace.json` and `S3.trace.json` only from real simulator output, through an explicit update flag in a golden test (`test/sim/golden.test.ts`); never hand-edit them; the test compares the current output with the stored files
    - Label each golden trace file exactly "Hauntproof output, not an HA result"
    - Update `fixtures/semantics/README.md` to list these files, each entry labelled exactly "Hauntproof output, not an HA result"; the README's real-HA columns stay empty until M9
    - _Requirements: 12.1, 17.1, 17.2, 17.3_

  - [ ] 17.3 Add the skipped Hollow House smoke test in `test/sim/hollowHouse.test.ts`
    - Mirror the existing skipped `test/parse/hollowHouse.test.ts`: the test stays skipped with a reason pointing at the P0-11 fixture; add no fabricated fixture
    - _Requirements: 15.4_

- [ ] 18. Final checkpoint
  - Run `pnpm -F engine test` and `pnpm typecheck`. Ensure all tests pass, ask the user if questions arise.

## Notes

- Every task and sub-task is required. None may be skipped.
- Each task references requirement criteria for traceability; property tests cite their design property, PB ID where one exists, and the design's Validates line.
- The engine's `test` script is already `vitest --run`, so checkpoints run `pnpm -F engine test` without adding `--run`.
- The environment model (M3) and the explorer (M4) are out of scope. Only the stub `EnvironmentPort` in `test/sim/helpers/stubPort.ts` stands in for M3.
- Sub-tasks that write to the same file (11.3, 11.4 and 11.5 in `modes.property.test.ts`) are placed in different waves.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "2.3", "2.5", "2.7", "2.9"] },
    { "id": 2, "tasks": ["2.2", "2.4", "2.6", "2.8", "2.10", "2.11", "2.12"] },
    { "id": 3, "tasks": ["2.13"] },
    { "id": 4, "tasks": ["3.1"] },
    { "id": 5, "tasks": ["4.1", "4.4", "5.1", "5.3", "5.4", "5.6"] },
    { "id": 6, "tasks": ["4.2", "4.3", "4.5", "5.2", "5.5", "5.7"] },
    { "id": 7, "tasks": ["6"] },
    { "id": 8, "tasks": ["7.1"] },
    { "id": 9, "tasks": ["7.2"] },
    { "id": 10, "tasks": ["7.3"] },
    { "id": 11, "tasks": ["7.4"] },
    { "id": 12, "tasks": ["7.5"] },
    { "id": 13, "tasks": ["7.6"] },
    { "id": 14, "tasks": ["7.7"] },
    { "id": 15, "tasks": ["7.8", "8.1", "8.3"] },
    { "id": 16, "tasks": ["7.9", "8.2", "8.4"] },
    { "id": 17, "tasks": ["9"] },
    { "id": 18, "tasks": ["10.1", "10.2", "10.3", "10.4", "10.5", "10.6", "10.7", "10.8", "11.1", "11.2", "11.3", "12.1", "12.2", "12.3", "12.4", "12.5", "12.6", "12.7", "13.1", "13.3"] },
    { "id": 19, "tasks": ["11.4", "13.2"] },
    { "id": 20, "tasks": ["11.5"] },
    { "id": 21, "tasks": ["14"] },
    { "id": 22, "tasks": ["15.1", "15.2", "15.3", "16"] },
    { "id": 23, "tasks": ["17.1", "17.2", "17.3"] },
    { "id": 24, "tasks": ["18"] }
  ]
}
```

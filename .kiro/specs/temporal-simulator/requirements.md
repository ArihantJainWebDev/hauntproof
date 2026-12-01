# Requirements Document

## Introduction

The temporal simulator (milestone M2) replays a list of environment commands against the IR produced by `parseAutomations`, on Home Assistant timing semantics. It owns a virtual clock, an entity state store, `state` and `numeric_state` triggers (including `for:`), conditions evaluated once at trigger time, service and `delay` actions, and the modes `single` and `restart`. It produces an append-only `TraceStep[]` with the causal links that milestone M6 will use, stops a runaway cascade at the cascade bound, and halts time at the 24 h horizon.

These requirements are derived from the approved design at `.kiro/specs/temporal-simulator/design.md`, including its Semantics Register (R-01 to R-42, A-ORD, A-ORD-2, A-ORD-3), the Components and Interfaces, the Algorithmic Pseudocode, the Correctness Properties (Property 1 to Property 20) and the Testing Strategy. Supporting sources: `docs/planning/02_FINAL_PRODUCT_REQUIREMENTS.md` (REQ-S1, REQ-S2, MWP-4), `docs/planning/03_FINAL_TECHNICAL_ARCHITECTURE.md` §3.2, `docs/planning/07_TESTING_AND_VALIDATION_PLAN.md` (PB-3 to PB-8), and the steering files `.kiro/steering/ha-semantics.md`, `architecture-and-tech.md` and `testing-and-security.md`.

### Semantic status of each behaviour

The design's Semantics Register labels every rule Verified, Verified (HA source), Inferred, Assumption or Bound. These requirements keep that distinction:

- Criteria derived from **Inferred** or **Assumption** rows (including A-ORD, A-ORD-2, A-ORD-3) state that the Simulator follows the named assumption and cite its ID. They do not state or imply that Home Assistant behaves that way.
- Criteria derived from **Verified** or **Verified (HA source)** rows describe the modelled behaviour and cite the R-ID. No Home Assistant scenario has been run against the Simulator yet, so no criterion claims agreement with real Home Assistant or any test result.
- **Bound** rows (the cascade bound, the horizon) are Hauntproof limits with no Home Assistant counterpart and are phrased as such.

The words "proves", "safe", "guaranteed" and "fully compatible" are not used.

### Scope

In scope (M2): the event queue keyed `(time, seq)`, the event-jump virtual clock, `state` and `numeric_state` triggers with `for:`, conditions evaluated once at trigger time, service and `delay` actions, the modes `single` and `restart` (with `queued` and `parallel` approximated as `single`), the cascade bound, the 24 h horizon, opaque triggers fired only through a `FireOpaque` command, opaque conditions resolved through a keyed seeded choice, the trace output with causal links, errors returned as values, and the two ports (`EnvironmentPort` and the command-driven `Simulator.apply` entry point).

Out of scope: the environment model (M3) and the explorer (M4). Only the port interfaces those milestones plug into are in scope. These requirements do not specify lux physics, sensor report intervals, deadbands, exploration budgets, counterexample shrinking, local-minimality checks, or the creation of ghosts or findings. The Simulator returns a `RunawayOutcome`; turning it into the `RunawayLoop` ghost is the explorer's job (M4).

### Constraints

- The Simulator consumes the frozen types in `packages/engine/src/types.ts` unchanged (`IR`, `Automation`, `EnvCommand`, `TraceStep`, `Layout`, `Assumptions`, `TimeMs`, `SimEvent`, `CausalLink`). This spec does not change those types. Simulator-only types live under `packages/engine/src/sim/`.
- The Simulator is pure TypeScript with no DOM, no network, no `Date.now()` and no `Math.random()`. All variation comes from the seed and the command list.

## Glossary

- **Simulator**: The pure TypeScript component in `@hauntproof/engine` (under `packages/engine/src/sim/`) that replays commands against an IR and produces a trace. One instance represents one simulated run.
- **IR**: The `IR` value produced by `parseAutomations`, holding `automations`, `coverage` and `diagnostics`. The Simulator's input.
- **Virtual_Instant**: A single value of the virtual clock. Several events may be processed at one Virtual_Instant before the clock advances.
- **Event_Jump_Clock**: The virtual clock advances directly to the time of the next queued event, so long `for:` and `delay` values cost no extra work.
- **Event_Queue**: A min-heap of queued events ordered by the key `(time, seq)`, where `seq` is a monotone per-Simulator counter. Supports cancellation of entries.
- **Cascade_Bound**: A Hauntproof limit of 1,000 events processed at one Virtual_Instant, counted across `apply` calls and reset only when the clock advances. The event that would be number 1,001 is refused.
- **Horizon**: A Hauntproof limit of 24 simulated hours from time zero, past which the clock never advances.
- **Run**: One execution of an automation's actions. A Run is `running` only while one event is being dispatched; between events a live Run is `waiting`. At most one live Run exists per automation.
- **Wait**: A pending `for:` timer of a trigger, with a hold predicate that decides whether the Wait survives a later state change. Each Wait belongs to one `(automation, trigger, entity)`.
- **Armed_Flag**: A per-`(automation, trigger, entity)` boolean used by `numeric_state` triggers to decide crossing. Crossing is never decided by comparing old and new values.
- **A-ORD**: The ordering assumption of `docs/planning/03` §3.2: immediate state application, FIFO enqueue of same-instant events keyed `(time, seq)`, and Runs starting in queue order. An assumption, never a Home Assistant fact.
- **A-ORD-2**: The assumption that a Run executes inline (synchronously) up to its first non-zero `delay`. Separate from A-ORD.
- **A-ORD-3**: The assumption that when one event matches several triggers, Runs start in IR order (automation index, then trigger index). Separate from A-ORD.
- **Opaque_Trigger**: An unsupported trigger represented as an opaque node. It fires only through a `FireOpaque` command, so the non-deterministic choice stays inside the seeded command stream.
- **Opaque_Condition**: An unsupported condition represented as an opaque node. It is resolved by a keyed seeded choice and its result is recorded in the trace.
- **Seeded_Choice**: A stateless keyed boolean whose value depends only on `(seed, key, occurrence)`, used to resolve Opaque_Conditions without `Math.random()`.
- **Trace_Step**: One entry of the `TraceStep[]`, carrying `index`, `time`, `channel`, `event`, optional `effect` and optional `cause`. The trace is append-only.
- **RunawayOutcome**: The result the Simulator returns when the Cascade_Bound is reached: the Simulator halts and reports the instant, the events processed, the last step index and the automations involved.
- **EnvironmentPort**: The optional hook through which the environment model (M3) observes state changes and commands and schedules sensor reports. M2 supplies no implementation.
- **SimError**: A returned error value (never thrown) describing an expected failure such as an invalid command, a duplicate automation id, or an internal invariant breach.

## Requirements

### Requirement 1: Create a simulator from an IR

**User Story:** As an engine developer, I want to build a simulator from a parsed IR with options, so that I can replay commands deterministically.

#### Acceptance Criteria

1. WHEN `createSimulator` is called with an IR and options, THE Simulator SHALL return either a success value carrying a Simulator instance or a failure value carrying a SimError, and SHALL NOT throw.
2. WHEN the IR contains two automations that share the same `id`, THE Simulator SHALL return a failure value with SimError code `duplicate_automation_id` and the offending id.
3. THE Simulator SHALL consume the frozen types in `packages/engine/src/types.ts` unchanged and SHALL define any simulator-only types under `packages/engine/src/sim/`.
4. WHEN options omit the cascade bound, THE Simulator SHALL use a default Cascade_Bound of 1,000 events per Virtual_Instant.
5. WHEN options omit the horizon, THE Simulator SHALL use a default Horizon of 24 simulated hours.
6. WHEN the Simulator initialises the state store, THE Simulator SHALL set each entity referenced by the IR or the layout, and each entry of `initialStates`, to its initial state, applying the domain defaults of assumption R-26 where `initialStates` gives no value, and SHALL emit no Trace_Step for this initialisation.
7. WHEN `initialStates` provides a value for an entity, THE Simulator SHALL use that value in place of the domain default of assumption R-26 for that entity.
8. WHEN the Simulator finishes initialising the state store, THE Simulator SHALL initialise the Armed_Flag of each `numeric_state` trigger and each of its entities, in IR order, setting the flag only where the entity's initial state classifies as `no_match`, following R-09.
9. THE Simulator SHALL NOT model a reload or restart event, so Wait and `delay` timers are never lost through reload, following R-32 (a Home Assistant behaviour that is not modelled here).
10. IF the IR contains a `delay` action duration or a trigger `for:` duration that is negative or not finite (`NaN`, `Infinity` or `-Infinity`), THEN THE Simulator SHALL return, without throwing and before building any state, a failure value with SimError code `invalid_duration` carrying the automation id, the path of the offending duration (`triggers.<i>.for` or `actions.<j>.delay`) and the value, reporting only the first offending duration in IR order (automation index ascending; within an automation, triggers by index, then actions by index), and SHALL accept a duration of zero (R-18).

### Requirement 2: Advance virtual time by event jumps within the horizon

**User Story:** As an engine developer, I want time to jump to the next event and stop at the horizon, so that long delays are cheap and every run terminates.

#### Acceptance Criteria

1. WHEN the Simulator advances the clock, THE Simulator SHALL move it directly to the time of the next live queued event, following the Event_Jump_Clock model.
2. THE Simulator SHALL keep virtual time non-decreasing across every event and every `apply` call (PB-4).
3. WHEN a Trace_Step is appended, THE Simulator SHALL set its `time` no earlier than the `time` of the previous Trace_Step and SHALL set its `index` equal to its position in the trace.
4. WHEN an `Advance` command would move the clock past the Horizon, THE Simulator SHALL stop the clock at the Horizon, process no event scheduled after the Horizon, and report that the Horizon was reached without treating it as a finding.
5. WHEN an `Advance` command carries `to_next_timer` and the Event_Queue holds no live scheduled event (timer or sensor report), THE Simulator SHALL leave the clock unchanged and SHALL NOT reset the per-instant event count, following R-30 and assumption R-41.
6. WHEN a timer is cancelled, THE Simulator SHALL remove its Event_Queue entry so that a cancelled timer never causes the clock to stop at its former time (Property 11).
7. WHEN an `Advance` command carries `to_next_timer` and the Event_Queue holds a live entry, THE Simulator SHALL move the clock to the time of the earliest live entry of any kind (a Wait timer, a `delay` timer, or a sensor report scheduled through the EnvironmentPort), following assumption R-41.

### Requirement 3: Order same-instant events by the A-ORD ordering policy

**User Story:** As an engine developer, I want one isolated, swappable ordering policy, so that findings that depend on ordering assumptions are explicit and testable.

#### Acceptance Criteria

1. WHEN the Simulator enqueues a new event at the current Virtual_Instant, THE Simulator SHALL key it `(time, seq)` with a monotone `seq` counter so that same-instant events are processed first-in-first-out, following assumption A-ORD part (b).
2. WHEN one event matches several triggers, THE Simulator SHALL start the Runs in IR order (automation index ascending, then trigger index ascending), following assumption A-ORD-3.
3. WHEN a same-instant timer event and a same-instant state event are both queued, THE Simulator SHALL order them by `seq` only, not by event kind, following assumption R-22 (which follows A-ORD part (b)).
4. THE Simulator SHALL confine every ordering decision to the single ordering-policy module and SHALL NOT compare `seq` values or sort trigger matches anywhere else.
5. THE Simulator SHALL keep `Assumptions.ordering` fixed at the value `"A-ORD-fifo"`, and the shipped build SHALL offer only the default ordering policy.
6. WHERE a test injects a different ordering policy, THE Simulator SHALL still return no SimError for valid inputs, keep time non-decreasing, and produce a deterministic trace for the same inputs and the same policy (Property 19).
7. WHEN a `for:` expiry and a cancelling state change fall on the same Virtual_Instant, THE Simulator SHALL process the expiry first so the trigger fires, following assumption R-37.

### Requirement 4: Match state triggers on transitions

**User Story:** As a user, I want state triggers to fire on the transitions Home Assistant reacts to, so that the simulation matches my automations.

#### Acceptance Criteria

1. WHEN an entity transitions and the trigger has `from` and/or `to` set, THE Simulator SHALL match the trigger only when the old state is in `from` (if `from` is set) and the new state is in `to` (if `to` is set), following R-01.
2. IF a `state` trigger sets `from` and the transitioning entity has no previous state, THEN THE Simulator SHALL NOT match the trigger, following R-33.
3. WHEN an entity is set to its current state, THE Simulator SHALL produce no state-change event and no Trace_Step for it, following R-03.
4. THE Simulator SHALL decide `numeric_state` trigger matching from the new value only and SHALL NOT read the old value, following R-08.
5. THE Simulator SHALL keep the entity attribute map empty for every entity, so a `state` trigger with neither `from` nor `to` cannot fire on an attribute-only change, following R-02 (a Home Assistant behaviour that is not modelled here).

### Requirement 5: Handle state triggers with a `for:` wait

**User Story:** As a user, I want `for:` waits to start, hold and cancel the way Home Assistant does, so that timed triggers fire at the right moment.

#### Acceptance Criteria

1. WHEN a `state` trigger with a `for:` greater than 0 matches a transition, THE Simulator SHALL start a new Wait of the `for:` duration and SHALL NOT cancel any other Wait when starting it, following R-04.
2. WHEN a state change occurs, THE Simulator SHALL cancel every pending Wait on that entity whose hold predicate fails for the new state, following R-04.
3. WHERE a `state` trigger sets `to` (with or without `from`), or sets neither `from` nor `to`, THE Simulator SHALL hold its Wait while the entity keeps the state that started the Wait, following R-04 and R-06.
4. WHERE a `state` trigger sets only `from`, THE Simulator SHALL hold its Wait while the entity has not returned to the state it left, so changes to other states neither cancel the Wait nor start a replacement, following R-34.
5. WHEN an entity with a single matching `to` state leaves that state and later returns, THE Simulator SHALL cancel the first Wait on leaving and start a fresh full-duration Wait on returning, following R-05.
6. WHEN a Wait expires, THE Simulator SHALL fire the trigger, following R-04.
7. THE Simulator SHALL keep each Wait bound to one `(automation, trigger, entity)` so a change of one entity never affects a Wait on another entity, following R-07.
8. WHERE a `state` trigger sets only `from` with several listed states, THE Simulator SHALL allow its Waits for the same `(trigger, entity)` to overlap and SHALL fire each Wait that reaches its expiry, following R-34.
9. WHEN a `state` trigger with `for: 0` matches a transition, THE Simulator SHALL fire it exactly as the same trigger without `for:`, following R-42.

### Requirement 6: Match numeric_state triggers by an armed model

**User Story:** As a user, I want numeric triggers to fire only on a crossing, so that a value staying in range does not fire repeatedly.

#### Acceptance Criteria

1. WHEN a `numeric_state` trigger sees a value that classifies as `no_match` (out of range, `unknown`, or `unavailable`), THE Simulator SHALL set that trigger's Armed_Flag for the entity, following R-08.
2. WHEN a `numeric_state` trigger without `for:` or with `for: 0` sees an in-range value while its Armed_Flag is set, THE Simulator SHALL fire the trigger and clear the Armed_Flag, following R-08.
3. WHILE a `numeric_state` trigger's Armed_Flag is clear, THE Simulator SHALL take no action on a further in-range value, following R-08.
4. WHEN a `numeric_state` trigger sees a value that classifies as `error` (a non-numeric value such as `"abc"`), THE Simulator SHALL leave the Armed_Flag unchanged and take no further action, following R-09.
5. WHEN a `numeric_state` trigger with a `for:` greater than 0 sees an in-range value while armed, THE Simulator SHALL clear the Armed_Flag and start a Wait whose hold is "in range" instead of firing, following R-11.
6. WHILE a `numeric_state` `for:` Wait is pending, THE Simulator SHALL cancel it when the value leaves the range, becomes `unknown`, becomes `unavailable`, or classifies as `error`, and SHALL NOT restart it on an in-range change, following R-11.
7. THE Simulator SHALL classify a value as `no_match` when `below` is set and the value is at least `below`, or when `above` is set and the value is at most `above`, so a value equal to a threshold does not match, following R-10.
8. THE Simulator SHALL parse numeric state strings with a grammar that mirrors Python `float()` for the forms listed in assumption R-40 (sign, decimal digits with single underscores, optional fraction and exponent, and `nan`/`inf`/`infinity`), rejecting `""` and `"0x10"`, so that `"nan"` classifies as a match against every threshold, following assumption R-40.

### Requirement 7: Evaluate conditions once at trigger time

**User Story:** As a user, I want conditions checked once when the trigger fires, so that the run reflects the house state at that moment.

#### Acceptance Criteria

1. WHEN a trigger matches, THE Simulator SHALL evaluate the automation's conditions exactly once and SHALL NOT re-evaluate them later during the Run, following R-12.
2. WHEN a `for:` trigger's Wait expires, THE Simulator SHALL evaluate the conditions at the expiry instant rather than when the Wait started, following R-13.
3. THE Simulator SHALL evaluate conditions left to right with short-circuit, stopping the top-level AND and each `and` at the first failing child and each `or` at the first passing child, following assumption R-38.
4. THE Simulator SHALL treat a `not` condition as true when no child is true, following assumption R-38.
5. WHEN a `numeric_state` condition reads `unknown`, `unavailable`, a non-numeric value, or a missing entity, THE Simulator SHALL treat that leaf as false and continue evaluation as for any other false leaf, following R-39a (the propagation through `and`, `or`, `not` and the top-level list being an assumption).
6. WHEN a `state` condition reads an absent entity, THE Simulator SHALL compare against the empty string so the leaf fails, following assumption R-39b.
7. WHEN the Simulator evaluates an Opaque_Condition, THE Simulator SHALL resolve it with a Seeded_Choice keyed by the automation id and the condition path, drawing from the seed only for opaque nodes actually evaluated, following R-24.
8. WHEN the Simulator evaluates any condition leaf, THE Simulator SHALL record its description and pass or fail result for the trace, including one entry per evaluated Opaque_Condition.

### Requirement 8: Execute service and delay actions

**User Story:** As a user, I want service calls and delays to change state predictably and with their assumptions named, so that I can see how the simulated house reacts.

#### Acceptance Criteria

1. WHEN a Run executes a service action, THE Simulator SHALL set each targeted entity to the state implied by the service (`turn_on` to on, `turn_off` to off, `toggle` to the opposite of the current state, `lock.lock` to locked, `lock.unlock` to unlocked), following assumption R-28.
2. WHEN a Run reaches a `delay` action with a non-zero duration, THE Simulator SHALL schedule a timer at the current time plus the delay duration and suspend the Run until that timer fires, following the Run lifecycle design section (`advanceRun` in `sim/simulator.ts`) and the S2 fixtures (criteria 17.1 and 17.2).
3. WHEN a `delay` action has a duration of zero, THE Simulator SHALL continue the Run inline to its next action without scheduling a timer, without yielding and without adding a trace step, following R-18.
4. WHEN a Run starts, THE Simulator SHALL execute its actions inline up to its first non-zero `delay`, processing no other queued event in between, following assumption A-ORD-2 (also referenced as R-21).
5. WHEN a Run reaches an opaque action, THE Simulator SHALL treat it as a no-op, record a warning, and continue the Run, following R-25.
6. WHEN a service action names an unsupported service, THE Simulator SHALL record a warning and make no state change for it.
7. WHEN a Run writes to an entity that the state store has never seen, THE Simulator SHALL create it with no previous state, following assumption R-29.

### Requirement 9: Apply modes single and restart

**User Story:** As a user, I want single and restart modes to resolve re-triggers consistently, with each assumption named, so that re-triggers are handled predictably.

#### Acceptance Criteria

1. WHEN a trigger matches, THE Simulator SHALL check the automation's conditions before applying its mode, so a failing condition yields a "conditions failed" outcome and never an "already running" outcome, following R-14.
2. IF an automation in `single` mode is re-triggered while a Run is live and its conditions pass, THEN THE Simulator SHALL ignore the re-trigger with outcome `ignored_already_running` and make no state change, following R-15.
3. WHEN an automation in `restart` mode is re-triggered with passing conditions while a Run is live, THE Simulator SHALL stop the live Run, remove its pending `delay` timer from the queue, and start a new Run with outcome `restarted`, following R-16.
4. WHEN a Run is stopped by a restart, THE Simulator SHALL execute no further action from that stopped Run, following assumption R-17 (Property 4, PB-6).
5. IF an automation in `restart` mode is re-triggered but its conditions fail, THEN THE Simulator SHALL leave the live Run and its pending `delay` timer in place, following R-14.
6. THE Simulator SHALL hold at most one live Run per automation at any time (PB-5).
7. WHERE an automation's mode is `queued` or `parallel`, THE Simulator SHALL simulate it as `single`, following assumption R-19.
8. WHEN one event matches two triggers of the same `single`-mode automation and the first Run finishes inline with no `delay`, THE Simulator SHALL run the automation twice at that instant, following assumption R-35.

### Requirement 10: Stop and report a runaway cascade

**User Story:** As a user, I want an endless same-instant loop to be stopped and reported, so that the investigation terminates and names the loop.

#### Acceptance Criteria

1. WHILE events are processed at one Virtual_Instant, THE Simulator SHALL count them across all `apply` calls and SHALL reset the count only when the clock advances to a later instant, following R-30.
2. IF the event that would be number 1,001 at one Virtual_Instant is reached, THEN THE Simulator SHALL refuse to process it, halt, and return a RunawayOutcome, following REQ-S2 and the Cascade_Bound (PB-8). (Source REQ-S2: when a single cascade exceeds 1,000 internal events within one simulated instant the system shall stop the cascade and report a runaway-loop ghost; the Simulator's part is stopping and returning the RunawayOutcome, which the explorer later turns into the ghost.)
3. WHEN the Simulator returns a RunawayOutcome, THE Simulator SHALL include the instant time, the events processed at that instant, a last step index that is a valid index into the trace, and a list of involved automation ids that names, in first-start order and without duplicates, every automation whose run was started or restarted at that Virtual_Instant since the clock last advanced (counting across `apply` calls), with every id belonging to the IR; the list SHALL be empty exactly when no automation started or restarted at that Virtual_Instant, meaning environment events alone (EnvCommand, sensor reports, the state changes they cause, and timer expiries that start no run) reached the Cascade_Bound (Property 7).
4. WHEN two or more commands applied at the same Virtual_Instant together exceed the Cascade_Bound while each alone stays below it, THE Simulator SHALL return a RunawayOutcome on the command that reaches the bound, and an `Advance` of zero between them SHALL NOT reset the count while an `Advance` to a later instant SHALL reset it, following R-30.
5. AFTER the Simulator has halted on a runaway, WHEN a further command is applied, THE Simulator SHALL return a failure value with SimError code `halted` and reason `runaway`.

### Requirement 11: Produce an append-only trace with causal links

**User Story:** As a developer of the monitors and replay UI, I want a trace with causes, so that later milestones can explain why each step happened.

#### Acceptance Criteria

1. THE Simulator SHALL append Trace_Steps in order and SHALL NOT modify or remove a Trace_Step once appended.
2. WHEN the Simulator writes a state change, THE Simulator SHALL append exactly one `state` Trace_Step whose `effect` records the entity, old and new values, only when the old and new values differ, following R-03 (Property 12).
3. WHEN an automation matches a trigger, THE Simulator SHALL append exactly one `automation` Trace_Step carrying a cause with exactly one run outcome drawn from `started`, `restarted`, `ignored_already_running` and `skipped_conditions_failed`.
4. WHEN a state change is written by a Run, THE Simulator SHALL set that `state` step's cause so that `causedByStep` points to an `automation` step at an earlier or equal index (Property 16).
5. WHEN a state change is written by the environment (a command or a sensor report), THE Simulator SHALL append the `state` step with no cause.
6. WHEN the Simulator processes a state change, THE Simulator SHALL run the fixed step order of assumption R-36: the environment port, then cancelling failing Waits on the entity, then trigger matching and Armed_Flag updates, then starting Runs in A-ORD-3 order.
7. THE Simulator SHALL NOT append a Trace_Step for a service action that changes nothing, for starting a timer, or for cancelling a timer.

### Requirement 12: Produce identical traces for identical inputs

**User Story:** As a user replaying a finding, I want the same inputs to give the same trace every time, so that a counterexample is reproducible.

#### Acceptance Criteria

1. WHEN two runs use the same IR, the same options, the same seed and the same command list, THE Simulator SHALL produce traces, warnings and final states that are byte-identical under JSON serialisation, following REQ-S1 (M2's part) and MWP-4(b) (PB-3). (Source REQ-S1: when two runs use the same configuration, house spec, seed and budget the system shall produce identical traces and findings.)
2. WHEN a deterministic EnvironmentPort is attached, THE Simulator SHALL still produce byte-identical traces for the same inputs (PB-3).
3. THE Simulator SHALL draw all nondeterminism from the seed and the command list only.
4. THE Simulator SHALL use no `Date.now()`, no `Math.random()`, no DOM and no network.
5. WHEN the Simulator resolves the same Opaque_Condition key and occurrence under the same seed, THE Simulator SHALL return the same Seeded_Choice, and removing an unrelated command SHALL NOT change the choice for other keys (Property 15).

### Requirement 13: Return expected failures as values

**User Story:** As a UI developer, I want the simulator to return errors instead of throwing, so that the worker never crashes on bad input.

#### Acceptance Criteria

1. THE Simulator SHALL contain no `try`/`catch` and SHALL return every expected failure as a SimError value rather than throwing.
2. IF a `Motion` or `SetAmbient` command names an area that is not in the layout (or no layout is given), THEN THE Simulator SHALL return a failure value with SimError code `unknown_area` and the area, and SHALL leave the trace unchanged.
3. IF a `FireOpaque` command names a missing automation or a trigger that is not opaque, THEN THE Simulator SHALL return a failure value with the matching SimError and SHALL leave the trace unchanged.
4. IF an `Advance` command carries a numeric delta that is negative or not a number (`NaN`), THEN THE Simulator SHALL return a failure value with SimError code `negative_advance` and SHALL leave the trace unchanged.
5. WHEN a command is invalid, THE Simulator SHALL validate it before emitting any Trace_Step, so a rejected command leaves no half-applied state (Property 17).
6. IF a queued timer refers to a timer that does not exist, a `delay` timer fires whose Run is not live, is not `waiting`, or is waiting on a different `delayTimerId` (an orphaned `delay` timer), or the run table refuses to start a Run because the automation already has a live Run, THEN THE Simulator SHALL return a failure value with SimError code `internal_invariant` and halt, without throwing or catching.

### Requirement 14: Expose the environment port for M3

**User Story:** As the author of the environment model, I want a narrow deterministic hook, so that M3 can add sensor behaviour without changing the simulator loop.

#### Acceptance Criteria

1. WHERE an EnvironmentPort is supplied, THE Simulator SHALL call its state-change hook when a state-change event is dequeued, before triggers are matched.
2. WHERE an EnvironmentPort is supplied, THE Simulator SHALL call its command hook when an environment command is dequeued.
3. THE Simulator SHALL offer the port a context that can read current state and schedule a sensor report at a time no earlier than the current time, clamping an earlier time to the current time.
4. WHEN no EnvironmentPort is supplied, THE Simulator SHALL run with no sensor modelling and still satisfy every other requirement.

### Requirement 15: Apply commands and run to quiescence

**User Story:** As the explorer author, I want one entry point that applies a command and settles the house, so that M4 can drive the simulator one command at a time.

#### Acceptance Criteria

1. WHEN `apply` is called with a command, THE Simulator SHALL process events until no live event remains at the current Virtual_Instant (or the clock advances for an `Advance`), then return the outcome.
2. WHEN a `Motion`, `Presence`, `Door` or `ManualToggle` command is applied, THE Simulator SHALL resolve it to entity writes using the layout mapping of assumption R-27 and commit each write in order.
3. WHEN a `FireOpaque` command is applied, THE Simulator SHALL start the firing path for the named Opaque_Trigger, following R-23.
4. WHEN `simulate` is called with a command list, THE Simulator SHALL apply the commands in order and stop at the first error or runaway, leaving the trace from earlier commands intact.
5. WHEN a command completes without a runaway, THE Simulator SHALL report the half-open range of Trace_Step indexes it added, the events it processed, the largest cumulative per-instant count reached, and whether the Horizon was reached.

### Requirement 16: Fire opaque triggers only through a command

**User Story:** As a user, I want unsupported triggers represented without inventing behaviour, so that any firing is a deliberate, replayable choice.

#### Acceptance Criteria

1. THE Simulator SHALL fire an Opaque_Trigger only in response to a `FireOpaque` command, following R-23.
2. THE Simulator SHALL NOT match an Opaque_Trigger against ordinary state or numeric_state changes.
3. WHEN an Opaque_Trigger fires through a `FireOpaque` command, THE Simulator SHALL keep the resulting non-deterministic choice inside the seeded command stream, following R-23.

### Requirement 17: Pass the semantics fixtures and the M2 gate

**User Story:** As a reviewer, I want the key semantics scenarios and the determinism gate to pass on the build, so that I can trust the simulator before the environment model and explorer are added.

#### Acceptance Criteria

1. WHEN scenario S2 runs in `single` mode (motion on at t0, off at t3, on at t7, `delay` 10 s), THE Simulator SHALL set the light off at t10 with motion on and record the t7 re-trigger as `ignored_already_running`, satisfying MWP-4(a) for single and restart (Property 8).
2. WHEN scenario S2 runs in `restart` mode with the same commands, THE Simulator SHALL record the t7 re-trigger as `restarted`, write no light-off at t10, and set the light off at t17, satisfying MWP-4(a) for restart cancelling a pending `delay` (Property 9).
3. WHEN scenario S3 runs (`state` trigger with `for: 5 s`; open at t0, close at t3, open at t4), THE Simulator SHALL produce exactly one trigger firing, at t9, and none at t5, satisfying MWP-4(a) for the `for:` timer reset (Property 10).
4. THE Simulator SHALL fire a `numeric_state` trigger only on a crossing, satisfying MWP-4(a) for "numeric_state fires only on crossing" (covered by Requirement 6).
5. THE Simulator SHALL evaluate conditions once at trigger time, satisfying MWP-4(a) for "conditions are evaluated once at trigger time" (covered by Requirement 7.1).
6. THE Simulator SHALL satisfy the determinism property (Requirement 12.1) across at least 1,000 generated runs for the M2 gate (MWP-4(b)).

## Traceability

### Design correctness properties to criteria

| Property | Title | Criteria |
|---|---|---|
| Property 1 | Determinism | 12.1, 12.2, 12.3, 12.4 |
| Property 2 | Non-decreasing time | 2.2, 2.3 |
| Property 3 | `single` mode | 9.2, 9.6 |
| Property 4 | `restart` cancels the old run | 9.3, 9.4 |
| Property 5 | Crossing only | 6.1, 6.2, 6.3, 6.5 |
| Property 6 | Cascade bound | 10.1, 10.2, 10.4 |
| Property 7 | Runaway report content | 10.3 |
| Property 8 | Premature off (S2 single) | 17.1 |
| Property 9 | Delayed off (S2 restart) | 17.2 |
| Property 10 | S3 `for` reset | 17.3, 5.5 |
| Property 11 | Cancellation never advances the clock | 2.6 |
| Property 12 | Writes are changes | 11.2, 4.3 |
| Property 13 | Conditions once | 7.1 |
| Property 14 | Condition before mode | 9.1, 9.5 |
| Property 15 | Opaque determinism | 12.5 |
| Property 16 | Shape | 11.3, 11.4 |
| Property 17 | Error as value | 13.2, 13.3, 13.4, 13.5 |
| Property 18 | Horizon | 2.4 |
| Property 19 | Ordering-policy robustness | 3.6 |
| Property 20 | From-only `for:` wait | 5.4, 5.8 |

### PB numbers to criteria

| PB | Criteria |
|---|---|
| PB-3 | 12.1, 12.2 |
| PB-4 | 2.2, 1.10 |
| PB-5 | 9.6 |
| PB-6 | 9.4 |
| PB-7 | 6.1, 6.2, 6.3 |
| PB-8 | 10.2 |

### Source requirements to criteria

| Source | Criteria |
|---|---|
| REQ-S1 (M2 part) | 12.1 |
| REQ-S2 (stop and return RunawayOutcome) | 10.2 |
| MWP-4(a) `state` `for:` reset | 17.3, 5.5 |
| MWP-4(a) `numeric_state` crossing only | 17.4, 6.1, 6.2, 6.3 |
| MWP-4(a) conditions once | 17.5, 7.1 |
| MWP-4(a) `single` ignores re-triggers | 17.1, 9.2 |
| MWP-4(a) `restart` cancels a pending `delay` | 17.2, 9.3 |
| MWP-4(b) byte-identical trace | 12.1 |
| M2 gate: S2, S3 fixtures pass | 17.1, 17.2, 17.3 |
| M2 gate: determinism for 1,000 runs | 17.6 |

### Register rows to criteria

| Row | Status | Criteria |
|---|---|---|
| A-ORD | Assumption | 3.1, 3.3 |
| A-ORD-2 | Assumption | 8.4 |
| A-ORD-3 | Assumption | 3.2 |
| R-01 | Verified | 4.1 |
| R-02 | Verified in HA, not modelled | 4.5 |
| R-03 | Verified | 4.3, 11.2 |
| R-04 | Verified (HA source); Inferred (listener order) | 5.1, 5.2, 5.3 |
| R-05 | Verified (HA source) | 5.5, 17.3 |
| R-06 | Verified (HA source) | 5.3 |
| R-07 | Verified (HA source) | 5.7 |
| R-08 | Verified (HA source) | 6.1, 6.2, 6.3, 4.4 |
| R-09 | Verified (HA source) | 1.8, 6.4 |
| R-10 | Verified (HA source) | 6.7 |
| R-11 | Verified (HA source) | 6.5, 6.6 |
| R-12 | Verified | 7.1 |
| R-13 | Verified (HA source) | 7.2 |
| R-14 | Verified (HA source) | 9.1, 9.5 |
| R-15 | Verified | 9.2 |
| R-16 | Verified | 9.3 |
| R-17 | Inferred | 9.4 |
| R-18 | Verified (HA source) | 8.3 |
| R-19 | Assumption | 9.7 |
| R-20 | Assumption | 3.2 |
| R-21 | Assumption | 8.4 |
| R-22 | Assumption | 3.3 |
| R-23 | Design decision | 15.3, 16.1, 16.2, 16.3 |
| R-24 | Design decision | 7.7 |
| R-25 | Design decision | 8.5 |
| R-26 | Assumption | 1.6, 1.7 |
| R-27 | Assumption | 15.2 |
| R-28 | Inferred | 8.1 |
| R-29 | Assumption | 8.7 |
| R-30 | Bound | 10.1, 10.4, 2.5 |
| R-31 | Bound | 2.4 |
| R-32 | Verified in HA, not modelled | 1.9 |
| R-33 | Verified (HA source) | 4.2 |
| R-34 | Verified (HA source) | 5.4, 5.8 |
| R-35 | Inferred | 9.8 |
| R-36 | Assumption | 11.6 |
| R-37 | Assumption | 3.7 |
| R-38 | Inferred | 7.3, 7.4 |
| R-39a | Verified (HA source); Assumption (propagation) | 7.5 |
| R-39b | Assumption | 7.6 |
| R-40 | Verified (HA source); Assumption (grammar) | 6.8 |
| R-41 | Assumption | 2.5, 2.7 |
| R-42 | Verified (HA source) | 5.9, 6.2 |

Note: Requirement 10 criterion 10.4 covers a runaway produced by the combined cascade of several same-instant commands; criterion 10.5 covers the `halted` failure returned after a runaway.

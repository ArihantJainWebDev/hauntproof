# Requirements Document

## Introduction

The explorer is milestone M4 in `docs/planning/08_IMPLEMENTATION_ROADMAP.md` and scope item P0-06 in `docs/planning/04_FINAL_MVP_SCOPE_AND_TIME_BUDGET.md`: Frankenstein part ④. It plays many possible evenings in the simulated house. It generates environment command sequences with fast-check model-based commands, runs each one on the temporal simulator (M2) with the environment model (M3) attached, and feeds the trace to the house-spec monitors (M5) after every command. When a sequence breaks the house spec, fast-check shrinks it to a short, replayable counterexample, the explorer checks that the counterexample is locally minimal, and the violation becomes a finding. The result is an `InvestigationResult` that states the explored bound, never a proof.

Sources: `docs/planning/03_FINAL_TECHNICAL_ARCHITECTURE.md` §3.4; `docs/planning/02_FINAL_PRODUCT_REQUIREMENTS.md` MWP-6, MWP-7, MWP-10(c), REQ-X1; `docs/planning/04` P0-06; `docs/planning/08` M4 (PB-9, PB-11); `docs/planning/07_TESTING_AND_VALIDATION_PLAN.md` §2; the frozen `Finding`, `Counterexample`, `Violation`, `Budget`, `ExploredBound` and `InvestigationResult` types in `packages/engine/src/types.ts`; `createSimulator` and `simulate` in `packages/engine/src/sim/`; `createEnvironmentModel` in `packages/engine/src/env/`; `parseHouseSpec`, `createMonitorRunner` and `ghostClassOf` in `packages/engine/src/spec/`; `.kiro/specs/temporal-simulator/design.md` (the runaway outcome and its `involvedAutomationIds`); `.kiro/specs/environment-model/`.

### Constraints

- Code lives in `packages/engine/src/explore/`. Tests live in `packages/engine/test/explore/`.
- This feature does not change `packages/engine/src/types.ts`, `src/sim/`, `src/env/` or `src/spec/`. It imports from them. The only other edits are the re-export block in `packages/engine/src/index.ts` and moving `fast-check` from `devDependencies` to `dependencies` in `packages/engine/package.json` (same pinned version, 4.11.0) with the lockfile updated.
- Pure TypeScript. No `Date.now()`, `Math.random()`, DOM, network, `throw`, `try` or `catch` in `src/explore/`. Time comes only from a clock function the caller injects. Expected failures are returned as values.
- Results are bounds. No output says a house is "safe", "proven" or "guaranteed". A run with no finding is reported as "no violation found in N sequences of up to K commands under these assumptions".

### Out of scope

Fix templates and re-verification (M7; this feature only provides the loop check M7 reuses); causal annotation of traces (M6); the web worker and its protocol (M8b); PB-10 (clean generated houses produce 0 findings); performance measurement for the README (the MWP-6 timing is measured once the P0-11 fixtures exist); `queued`/`parallel` semantics (approximated as `single` by the simulator).

### Fixture status

The P0-11 Hollow House and Quiet House are Arihant's work and are landing on `main` soon. In those fixtures the lux loop is in the living room and the `single`-mode premature-off ghost breaks a `WHILE` rule on the hallway (`binary_sensor.hallway_motion` / `light.hallway`), so the two P0 ghosts break different sentences and give separate findings. The Invariant monitor counts only forbidden states entered by an automation write. The 3-automation draft currently in `fixtures/samples/hollow-house/` is not a design input.

Until the P0-11 fixtures are on `main`, the MWP-6 acceptance tests are written as skipped tests marked "pending P0-11" (Requirement 14.6), and the explorer is shown to find the lux loop on the M3 lux-loop test house (Requirement 14.1 to 14.4).

## Open questions and proposed defaults

The sources fix the command set, the budget defaults, the output shape and the shrink-then-check-minimality flow. They leave the questions below open. Each has a default, which the requirements adopt and cite by ID. Changing a choice changes only the criteria that cite it.

**Status: decided.** All defaults were accepted. X-03 and X-13 were amended as written below.

**X-01: how the command arbitrary chooses commands and `Advance` deltas.**
Proposed default: one weighted `fc.oneof` over the command kinds that have at least one valid target, with weights Advance 4, Motion 3, SetAmbient 2, Door 2, ManualToggle 1, Presence 1, FireOpaque 1 (the weights of the simulator's test generator, which reach cascades and lux reports). The `Advance` delta is drawn uniformly from `fc.constantFrom(1 s, 5 s, 30 s, 2 min, 10 min, "to_next_timer")` in that order, so shrinking moves a delta toward 1 s. Targets (X-11) are drawn uniformly. No other delta is ever generated (03 §3.4).

**X-02: `to_next_timer` with nothing scheduled.**
Proposed default: a valid command with no precondition. The simulator emits its `env` step and leaves the clock unchanged (temporal-simulator R-30, R-41), so it is a no-op. Shrinking removes it from a counterexample, and the local-minimality check would catch one that survived (removing it keeps the violation, so the counterexample is not locally minimal). Filtering it with a model precondition would need the model to mirror the simulator's queue, which adds a second source of truth for no gain.

**X-03: how findings from different runs are merged.**
Proposed default:
- A violation's key is `(monitor key, entity)` (X-09). A finding is recorded once per key, from the first run in exploration order that produces that key. Later runs that produce only known keys pass.
- A run fails on its first violation, in the runner's sort order (time, step index, monitor order), whose key is not yet known. That key becomes the run's target. During shrinking, a candidate fails only if it produces the target key, so the shrunk counterexample shows the same ghost the run found. Other new keys in the same run are not recorded from it; later runs find them.
- Exploration proceeds in segments. Segment 0 runs fast-check with `Budget.seed`; after a failure is shrunk and checked, the next segment starts with a seed derived deterministically from `Budget.seed` and the segment number, with the runs still left in the budget.
- `budget.numRuns` is the total number of Runs across all segments. `ExploredBound.sequences` is the number of Runs actually executed (each failing Run counts once; shrink candidates and local-minimality re-runs do not count), so "No violation found in N sequences" states N exactly. Without a timeout, `sequences` equals `numRuns`.
- Loop-check keys follow Requirement 10.6: a loop-check violation never becomes a target for an entity that already has a finding, or another violation in the same run, from any other monitor; and after exploration, a loop-check finding is dropped if another finding exists for the same entity.
- Findings are listed in discovery order.

**X-04: the timeout.**
Proposed default: the caller injects `clock: () => number` (milliseconds, for example `performance.now` in the worker). The explorer reads it at the start and computes a deadline of start + `Budget.timeoutMs`. It checks the deadline before each run and before each shrink candidate. Once it passes: remaining runs are not simulated and do not count as explored, shrinking keeps the best counterexample so far, the local-minimality check is not run (so `locallyMinimal` stays unset), and the result has `bound.timedOut: true`. Without a clock there is no timeout. The explorer never enables fast-check's own time options (`interruptAfterTimeLimit`, `skipAllAfterTimeLimit`), because those read the system clock.

**X-05: the replay path.**
`Counterexample.path` is one string. fast-check reports a counterexample path and, for `fc.commands`, a separate commands replay path. Settled by experiment (design, "X-05 experiment"): under fast-check 4.11.0, `{seed, counterexamplePath}` alone throws "Unable to replay" for a shrunk `fc.commands` counterexample, and adding the commands' `replayPath` reproduces it. So `path` carries both, plus the violation key the run was shrunk toward, in the format fixed in the design, and the explorer exports a function that replays from `{seed, path}` (Requirement 6).

**X-06: the simulator seed.**
The simulator needs a seed for opaque conditions. Proposed default: every run in a segment uses the segment's fast-check seed as the simulator seed, which is also `Counterexample.seed`. So `simulate(ir, counterexample.commands, { seed: counterexample.seed, … })` reproduces the stored trace without fast-check, which M6 and M7 rely on.

**X-07: the loop check's threshold.**
The check has no time window. Proposed default: an entity is in a self-sustaining loop when it has more than `OSCILLATION_MAX_FLIPS` (4) Automation_Flips, that is at least 5, since the last Stimulus_Step, coming from at least two distinct automation runs (distinct `cause.causedByStep`). The two-run condition keeps a single run that blinks a light (on, delay, off, delay, …) from counting as a loop: such a sequence is finite and was started by one event. The check reports at the flip that reaches the threshold.

**X-08: how a loop-check violation is encoded.**
`Violation.monitor` is a frozen union (`Monitor | "oscillation" | "runaway_loop"`). Proposed default: a loop-check violation uses `monitor: "oscillation"`, so `ghostClassOf` gives `poltergeist`, and a fixed sentence that starts with `Built-in loop check:` and names the entity and the flip count. The explorer keys it as `loop` (X-09), separate from the windowed oscillation monitor's `oscillation` key. The module exports a predicate that tells loop-check violations apart for M7.

**X-09: the entity and key of a violation.**
`Violation` has no entity field. Proposed default:
- `Stability`: `entityId`; `Invariant`: `forbidden.entityId`; `Response`: `required.entityId`. Key `spec:<monitor index>`.
- Built-in oscillation: the `effect.entityId` of the trace step at `stepIndex` (the oscillation evaluator reports at the entity's flip). Key `oscillation`.
- Loop check: its entity. Key `loop`.
- Runaway: no entity; the key is `runaway` with the sorted, comma-joined `involvedAutomationIds`.

**X-10: runaway outcomes.**
Proposed default: a `RunawayOutcome` with non-empty `involvedAutomationIds` fails the run with a violation `{ monitor: "runaway_loop", sentence: "Runaway loop: …" naming the automations, stepIndex: lastStepIndex, time }`. An empty list is a run limit (environment events alone reached the cascade bound): the run stops applying commands, counts as explored, is not a failure, and is counted in a `runLimits` statistic.

**X-11: valid command targets for a layout.**
Proposed default: `Motion` for Areas with at least one motion sensor; `SetAmbient` for Areas with at least one lux sensor; `Door` for layout doors; `ManualToggle` for layout lights (each once); `Presence` for the `person.*` entity ids that the IR references, with the `person.` prefix removed; `FireOpaque` for each opaque trigger in IR order. Commands with no target are not generated. Targets are listed in Layout or IR order, so generation is deterministic.

**X-12: inputs and outputs.**
Proposed default: `explore(input)` takes the parsed `IR`, the house spec `Monitor[]`, a `Layout`, and options: `assumptions` (default `DEFAULT_ASSUMPTIONS`), `budget` (default numRuns 300, maxCommands 20, timeoutMs 8000, seed 42), `initialStates`, `clock`, and an optional `onProgress` callback for the worker's live counters (05 screen 1, step 5). Parsing YAML and the house spec is the caller's job, so the explorer never sees a diagnostic. It returns `{ ok: true, result: InvestigationResult, stats }` or `{ ok: false, error }`. `stats` carries counts that do not fit the frozen types (run limits, shrink runs, discarded duplicate keys).

**X-13: finding fields.**
Decided: `id` is `<ghostClass>:<key>:<entity>` (deterministic); `title` is `"<Ghost label> on <entity>"` (for example "Poltergeist on light.living_room"), or `"Runaway loop: <ids>"`.
`involvedAutomationIds` are the automations on the causal chain of the violation: start at the violation's anchor step and follow `cause.causedByStep` back, collecting each `cause.automationId`, until a step has no `cause`. For an oscillation, loop-check or `Stability` (FLIP) finding, also include every automation that wrote the flipping entity in the counterexample trace. An automation that only wrote other entities in the trace is never included. The anchor step and the order of the list are fixed in the design.

**X-14: local minimality.**
Proposed default: for each index `i` of the stored command list, re-run the list without command `i` on a fresh simulator, environment model and monitor runner, with the same simulator seed and initial states. The check passes when no such run produces the target key. A one-command counterexample is checked against the empty list.

**X-15: engine version.**
Proposed default: an exported `ENGINE_VERSION` constant equal to the engine's `package.json` version (today `0.0.0`), checked by a test, used for `InvestigationResult.engineVersion`.

## Glossary

- **Explorer**: The component in `packages/engine/src/explore/` described here.
- **Run**: One generated command sequence, executed on a fresh Simulator, Environment_Model and Monitor_Runner. Shrink candidates are not counted as runs.
- **Segment**: One call to `fc.check` with one seed. Exploration is a series of Segments (X-03).
- **Simulator**: `createSimulator` from `src/sim/`.
- **Environment_Model**: `createEnvironmentModel` from `src/env/`, one fresh instance per Run.
- **Monitor_Runner**: `createMonitorRunner` from `src/spec/`, one fresh instance per Run, with the built-in oscillation monitor on.
- **Automation_Flip**, **Stimulus_Step**: as defined in `src/spec/timeline.ts`: a step that changes an entity from one non-null state to a different one and carries a `cause`; a step on channel `env` whose command is not `Advance`.
- **Loop_Check**: The window-independent self-sustaining-loop check of Requirement 10.
- **Violation_Key**: The `(monitor key, entity)` pair of X-09.
- **Target_Key**: The Violation_Key a failing Run is shrunk toward (X-03).
- **Run_Limit**: A runaway outcome with empty `involvedAutomationIds` (X-10).
- **Explored_Bound**: The frozen `ExploredBound`: sequences explored, maximum commands per sequence, seeds used, whether the timeout was reached.

## Requirements

### Requirement 1: Start an exploration

**User Story:** As the worker author, I want one entry point that takes a parsed house and returns an investigation result, so that the web app can hold a séance without knowing the engine's internals.

#### Acceptance Criteria

1. WHEN `explore` is called, THE Explorer SHALL return either a success value carrying an `InvestigationResult` and statistics, or a failure value carrying an error, and SHALL NOT throw (X-12).
2. WHEN options omit the budget or some of its fields, THE Explorer SHALL use `numRuns` 300, `maxCommands` 20, `timeoutMs` 8000 and `seed` 42 for the missing fields (03 §3.4, MWP-6).
3. WHEN options omit the assumptions, THE Explorer SHALL use `DEFAULT_ASSUMPTIONS` from `src/env/`.
4. IF `numRuns` or `maxCommands` is not a positive integer, `timeoutMs` is negative or not finite, or `seed` is not an integer, THEN THE Explorer SHALL return a failure value naming the field and value.
5. IF `createSimulator` rejects the IR, or `createEnvironmentModel` rejects the layout or assumptions, THEN THE Explorer SHALL return a failure value carrying that error, before any Run.
6. THE Explorer SHALL pass `assumptions.cascadeBound` and `assumptions.horizonMs` to the Simulator as its bounds and `assumptions` to the Environment_Model.

### Requirement 2: Generate valid environment commands

**User Story:** As a user, I want the explorer to try the things that happen in a real house, so that the ghosts it finds could happen to me.

#### Acceptance Criteria

1. THE Explorer SHALL generate command sequences with `fc.commands` and execute them with `fc.modelRun`, with at most `budget.maxCommands` commands per sequence (03 §3.4).
2. THE Explorer SHALL generate only the commands `Motion`, `Presence`, `Door`, `SetAmbient`, `ManualToggle`, `FireOpaque` and `Advance`, each with a target that is valid for the layout and IR as defined in X-11, so that the Simulator never rejects a generated command.
3. THE Explorer SHALL generate `Advance` deltas only from 1 s, 5 s, 30 s, 2 min, 10 min and `to_next_timer` (03 §3.4, X-01).
4. THE Explorer SHALL choose command kinds with the weights of X-01 and SHALL omit a kind that has no valid target.
5. THE Explorer SHALL generate `FireOpaque` only for triggers that are opaque in the IR, and SHALL never generate a command that starts an automation directly (03 §3.4).
6. WHEN a generated `Advance(to_next_timer)` finds nothing scheduled, THE Explorer SHALL treat it as a valid command whose effect is the Simulator's (clock unchanged) and SHALL NOT skip or replace it (X-02).

### Requirement 3: Execute and check each Run

**User Story:** As an engine developer, I want every command checked against the house spec as soon as it settles, so that a violation is caught at the first command that causes it.

#### Acceptance Criteria

1. WHEN a Run starts, THE Explorer SHALL create a fresh Simulator (with the layout, initial states, bounds and the segment seed as simulator seed, X-06), a fresh Environment_Model, a fresh Monitor_Runner (with the house spec monitors and the Simulator's states before the first command as initial states) and a fresh Loop_Check.
2. WHEN a command has been applied and the Simulator has returned, THE Explorer SHALL feed the trace steps added by that command and the Simulator's current time to the Monitor_Runner and to the Loop_Check (03 §3.4).
3. WHEN a command's feed yields a violation whose key is new (X-03), THE Explorer SHALL fail the Run and SHALL apply no further command in it.
4. WHEN the Simulator returns a runaway outcome with non-empty `involvedAutomationIds`, THE Explorer SHALL treat it as a `runaway_loop` violation as defined in X-10.
5. WHEN the Simulator returns a runaway outcome with empty `involvedAutomationIds`, THE Explorer SHALL stop the Run without a failure, count it as explored, and count it as a Run_Limit (X-10).
6. IF the Simulator or the Monitor_Runner returns an error value during a Run, THEN THE Explorer SHALL stop exploring and return a failure value carrying the error, the segment seed and the commands applied so far.

### Requirement 4: Identify violations

**User Story:** As a user, I want one finding per broken rule and device, so that the same ghost is not reported many times.

#### Acceptance Criteria

1. THE Explorer SHALL assign every violation a Violation_Key as defined in X-09.
2. WHEN a Run produces several violations with new keys, THE Explorer SHALL take the first in the Monitor_Runner's order (time, step index, monitor order), with Loop_Check and runaway violations ordered by time and step index among them, as the Run's Target_Key (X-03).
3. WHILE a failing Run is being shrunk, THE Explorer SHALL count a shrink candidate as failing only when it produces the Target_Key (X-03).
4. THE Explorer SHALL NOT take a Loop_Check violation as a Target_Key for an entity that already has a finding from another monitor, or that has a violation from another monitor in the same Run (X-03, Requirement 10.6).

### Requirement 5: Shrink and store the counterexample

**User Story:** As a user, I want the shortest story in which my rules fight, so that I can follow it step by step (REQ-X1).

#### Acceptance Criteria

1. WHEN a Run fails, THE Explorer SHALL let fast-check shrink the command sequence and SHALL keep the smallest failing candidate fast-check reports (REQ-X1).
2. WHEN shrinking ends, THE Explorer SHALL store a `Counterexample` with the segment seed, the replay path (X-05), the commands that were applied up to and including the violating command, the full trace up to the end of that command, the Target_Key's violation, and the `assumptions` used.
3. THE Explorer SHALL set `Violation.stepIndex` to an index into the stored trace and `Violation.time` to that step's time.
4. THE Explorer SHALL make `simulate(ir, counterexample.commands, { seed: counterexample.seed, layout, initialStates, environment: fresh model, bounds })` produce a trace equal to `counterexample.trace` (X-06).

### Requirement 6: Replay from seed and path

**User Story:** As a judge, I want a stored counterexample to replay in a fresh session, so that I can see the ghost myself (MWP-7b).

#### Acceptance Criteria

1. THE Explorer SHALL export a replay function that takes the same inputs as `explore` plus a seed and a path and returns the regenerated command list, its trace and its violation, without throwing.
2. WHEN the replay function is called with the `seed` and `path` of a stored counterexample and the same inputs, THE replay SHALL return commands, trace and violation equal to the stored ones (MWP-7b).
3. IF the path cannot be parsed, does not fit the generated value (fast-check reports "Unable to replay"), or does not lead to a case that produces the stored violation key, THEN THE replay function SHALL return a failure value saying so, without throwing (Requirement 12.4).

### Requirement 7: Check local minimality

**User Story:** As a user, I want every step of the story to matter, so that I am not chasing steps that change nothing (MWP-7c).

#### Acceptance Criteria

1. WHEN a counterexample has been stored and the deadline has not passed, THE Explorer SHALL re-run its command list once without each single command, as defined in X-14.
2. WHEN none of those re-runs produces the Target_Key, THE Explorer SHALL set `locallyMinimal: true` on the counterexample.
3. WHEN at least one re-run still produces the Target_Key, or the check did not run, THE Explorer SHALL leave `locallyMinimal` unset (types.ts: "Set only when the local-minimality check ran and passed").
4. THE Explorer SHALL NOT count local-minimality re-runs as explored sequences.

### Requirement 8: Build findings

**User Story:** As a user, I want each ghost labelled with its class and the automations involved, so that I know what kind of problem it is.

#### Acceptance Criteria

1. THE Explorer SHALL produce at most one `Finding` per Violation_Key across all Runs and Segments (X-03).
2. THE Explorer SHALL set each finding's `ghostClass` with `ghostClassOf` from `src/spec/`.
3. THE Explorer SHALL set `id`, `title` and `involvedAutomationIds` as defined in X-13, and `violation` and `counterexample` from the stored counterexample.
4. THE Explorer SHALL report a runaway outcome with non-empty `involvedAutomationIds` as a finding of class `runaway`, and SHALL NOT report a Run_Limit as a finding (X-10).
5. THE Explorer SHALL list findings in discovery order.
6. WHERE a Loop_Check finding exists for an entity that also has a finding from another monitor, THE Explorer SHALL drop the Loop_Check finding from the result (X-03, Requirement 10.6).
7. THE Explorer SHALL NOT include in `involvedAutomationIds` an automation that is neither on the violation's causal chain nor, for an oscillation, loop-check or `Stability` finding, a writer of the flipping entity in the counterexample trace (X-13).

### Requirement 9: Respect the budget and report the bound

**User Story:** As a user, I want the search to stop on time and tell me how far it got, so that I know what "no ghost found" means.

#### Acceptance Criteria

1. THE Explorer SHALL execute at most `budget.numRuns` Runs in total across all Segments, not counting shrink candidates or local-minimality re-runs, and WHEN no timeout occurs SHALL execute exactly `budget.numRuns` Runs (X-03).
2. WHERE a clock is supplied, THE Explorer SHALL read it at the start, stop exploring once `clock() - start >= budget.timeoutMs` as defined in X-04, and set `bound.timedOut` to true.
3. WHERE no clock is supplied, THE Explorer SHALL apply no timeout and SHALL NOT read any clock.
4. THE Explorer SHALL NOT call `Date.now()`, `performance.now()` or any other clock itself, and SHALL NOT enable fast-check options that read the clock (X-04).
5. THE Explorer SHALL report `bound.sequences` as the number of Runs actually executed (X-03), `bound.maxCommands` as `budget.maxCommands`, and `bound.seeds` as the seeds of the Segments that ran, in order.
6. WHERE `onProgress` is supplied, THE Explorer SHALL call it after each Run with the sequences explored so far and the number of findings, and SHALL NOT let it change the exploration.
7. WHEN no finding is produced, THE result SHALL still carry the bound, so the UI can say "No violation found in N sequences of up to K commands under these assumptions" (02 §8).

### Requirement 10: Window-independent loop check

**User Story:** As a user, I want a loop to count as a loop however slowly it flips, so that a fix that only slows it down is not reported as fixed (MWP-10c).

#### Acceptance Criteria

1. THE Explorer SHALL provide the Loop_Check as a standalone, exported online check in `src/explore/`, with an interface that takes trace steps in order and reports violations, so that re-verification (M7) can use it without the explorer.
2. THE Loop_Check SHALL report an entity when it has at least `OSCILLATION_MAX_FLIPS + 1` Automation_Flips since the last Stimulus_Step, from at least two distinct automation runs, with no time window (X-07).
3. WHEN a Stimulus_Step (an `env` step whose command is not `Advance`) occurs, THE Loop_Check SHALL reset the flip count of every entity.
4. THE Loop_Check SHALL run for every entity, including entities that have a `Stability` (FLIP) monitor in the house spec and entities the windowed oscillation monitor skips.
5. THE Loop_Check SHALL encode its violations as defined in X-08 and SHALL export a predicate that identifies them.
6. THE Explorer SHALL NOT report a Loop_Check violation as a second finding for an entity that is reported by another monitor (Requirement 4.4, Requirement 8.6).
7. THE Loop_Check SHALL report each entity at most once, at the step that reaches the threshold.

### Requirement 11: Assemble the investigation result

**User Story:** As the UI author, I want everything the report needs in one value, so that export and the Assumptions drawer show what was simulated.

#### Acceptance Criteria

1. THE Explorer SHALL return an `InvestigationResult` with `findings`, `bound`, the `budget` actually used (with defaults filled), the `assumptions`, the `layout`, the IR's `coverage`, and `engineVersion` set to `ENGINE_VERSION` (X-15).
2. THE Explorer SHALL return statistics with the number of Run_Limits, shrink candidates evaluated, local-minimality re-runs and violations discarded because their key was already known (X-12).
3. No string the Explorer produces SHALL contain the words "safe", "proves", "proven" or "guaranteed".

### Requirement 12: Determinism and purity

**User Story:** As an engine developer, I want the same inputs to give the same investigation, so that a reported ghost can always be shown again (REQ-S1, PB-3).

#### Acceptance Criteria

1. WHEN `explore` is called twice with the same IR, monitors, layout, assumptions, budget and initial states, and no clock (or a clock that never reaches the deadline), THE two results SHALL be deep-equal.
2. THE Explorer SHALL pass an explicit seed to every fast-check call, so fast-check never draws a seed from the clock or `Math.random`.
3. THE Explorer SHALL derive Segment seeds from `budget.seed` and the Segment number with a pure integer function (X-03).
4. THE code under `src/explore/` SHALL NOT call `Date.now`, `Math.random`, `performance`, DOM or network APIs, and SHALL NOT use `throw`. It SHALL use `try`/`catch` in exactly one place: directly around the `fc.check` call of the replay function, because fast-check throws for a path that does not fit the generated value (an expected failure for a wrong or tampered path). That catch SHALL turn the error into a failure value whose message starts with `INTERNAL_ERROR_PREFIX` unless it is fast-check's replay error (testing-and-security steering, third-party exception).

### Requirement 13: Ship fast-check as a runtime dependency

**User Story:** As the worker author, I want the engine's runtime dependencies declared, so that the production bundle includes fast-check.

#### Acceptance Criteria

1. THE engine `package.json` SHALL list `fast-check` under `dependencies` at exactly `4.11.0` and SHALL no longer list it under `devDependencies`.
2. THE lockfile SHALL be updated to match, with no other dependency change.

### Requirement 14: Acceptance tests

**User Story:** As a reviewer, I want the milestone's claims checked by automated tests, so that MWP-6 and MWP-7 are shown by the suite and not by assertion.

Property tests use fast-check through the shared test configuration and print the seed and path on failure.

#### Acceptance Criteria

1. **Lux loop found (M3 house).** WHEN `explore` runs on the Lux_Loop_House of `test/env/helpers/luxLoopHouse.ts` with no house-spec sentence, default assumptions and the default budget with seed 42, THE result SHALL contain a `poltergeist` finding for `light.living`.
2. **Short counterexample (MWP-7a).** THE counterexample of criterion 1 SHALL have at most 6 commands.
3. **Replay (MWP-7b).** Replaying the counterexample of criterion 1 from its seed and path in a fresh call SHALL reproduce its commands, trace and violation.
4. **Local minimality (MWP-7c).** THE counterexample of criterion 1 SHALL have `locallyMinimal: true`, and a test SHALL confirm independently that removing each command makes the violation disappear.
5. **Counterfactual at explorer level (MWP-5b).** WHEN criterion 1 is repeated with `environmentEnabled: false`, THE result SHALL contain no finding.
6. **MWP-6.** A test SHALL check "Hollow House, seed 42, default budget: the lux loop and the `single`-mode premature-off ghost are both found, within 10 s" and a test SHALL check "Quiet House: 0 findings". Each test SHALL run once its P0-11 fixture is on `main`, and until then SHALL exist as a skipped test with the note "pending P0-11". (The Hollow House landed on `main` before the tasks were written; the Quiet House had not.)
7. **Slowed loop (Requirement 10, MWP-10c groundwork).** WHEN `explore` runs on a variant of the Lux_Loop_House whose "too bright" trigger has `for: 2 minutes`, with the house-spec sentence `THE HOUSE SHALL NOT light.living FLIP MORE THAN 10 TIMES IN 1 minute`, THE result SHALL contain a finding for `light.living` produced by the Loop_Check, and a direct test SHALL show that, on that finding's trace, neither the FLIP rule nor the windowed oscillation monitor reports `light.living`.
8. **Loop check unit cases.** Tests SHALL show: 5 flips from at least two runs with no stimulus are reported at any spacing (including flips hours apart); a stimulus resets the count; 5 flips from a single run are not reported; flips without a `cause` are not counted.
9. **Shrunk counterexamples are locally minimal (PB-11).** FOR ALL generated houses with a planted lux loop, every counterexample the Explorer stores with `locallyMinimal: true` SHALL lose its Target_Key when any single command is removed.
10. **Planted ghost found (PB-9).** FOR ALL generated distractor houses (automations on other Areas) with one planted lux loop, or one planted `single`-mode premature-off bug together with its `WHILE … SHALL be on` sentence, THE Explorer with the default budget SHALL find the planted ghost.
11. **Determinism (PB-3).** FOR ALL generated houses, two `explore` calls with the same inputs and no clock SHALL give deep-equal results.
12. **Timeout.** WHEN a test clock passes the deadline after a given number of reads, THE result SHALL have `bound.timedOut: true`, `bound.sequences` below `numRuns`, and every finding it does contain SHALL still replay from its seed and path.
13. **Budget.** WHEN `numRuns` is N and no finding is possible, THE result SHALL have `bound.sequences` equal to N and no finding. WHEN findings are found and no timeout occurs, `bound.sequences` SHALL still equal N, and a test-side counter of executed Runs SHALL equal it.
14. **Causal chain.** FOR the lux-loop finding of criterion 1, `involvedAutomationIds` SHALL equal both lux-loop automations, and on a house that adds an unrelated automation which writes another entity during the counterexample, that automation SHALL NOT appear.

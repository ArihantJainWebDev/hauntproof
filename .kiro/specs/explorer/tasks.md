# Implementation Plan: Explorer (M4)

## Overview

This plan builds the explorer in TypeScript inside `@hauntproof/engine`, following the module layout of `design.md`. Source files go under `packages/engine/src/explore/` and tests under `packages/engine/test/explore/`. The order is: the runtime dependency and the pure foundations (types, defaults, budget validation, segment seeds, command targets, replay-path format); the Loop_Check and violation keys; then commands and run execution; the causal chain and findings; then `explore`, `replay` and the public exports with the lux-loop, slowed-loop, budget and replay tests; and finally the generated-house properties, the MWP-6 acceptance tests and the static scans.

Every task and sub-task in this plan is required, including every unit test and every property-based test.

Rules that apply to every task:

- `packages/engine/src/types.ts`, `src/sim/`, `src/env/` and `src/spec/` are imported and not modified. The only edits outside `src/explore/` are the re-export block in `packages/engine/src/index.ts` (task 9.4) and the dependency move in `packages/engine/package.json` with its lockfile update (task 1.1). `apps/web` is not touched.
- Code under `src/explore/` has no `throw`, no `Date.now()`, no `Math.random()`, no `performance`, no DOM and no network or file access. It has exactly one `try`/`catch`, around `fc.check` in `replay.ts` (Requirement 12.4). Expected failures are `ExploreError` or `ReplayResult` failure values.
- Every fast-check call in `src/explore/` passes an explicit `seed` and never uses `interruptAfterTimeLimit`, `skipAllAfterTimeLimit` or other clock-based options.
- No message, comment or test name says a house is "safe", "proven" or "guaranteed". Results are bounds.
- Property tests use fast-check through `fcConfig` from `packages/engine/test/helpers/fc.ts` (100 runs, `verbose: 1`) unless the design gives a smaller outer `numRuns`, so fast-check prints the seed and path on failure. Each property test is tagged `Feature: explorer, Property N: ...` in its test name.
- If a property test fails, the failure, the seed and the shrunk counterexample are reported to the user before anything is fixed.
- No test asserts that a random generator produced at least one case of something (testing-and-security steering). Such a case is covered by a fixed example test, and generator counts are logged with `console.info` for information only. This applies to every property test in this plan.
- Checkpoints run `pnpm -F engine test`, then `pnpm verify` from the repository root. Known failure until Arnav fixes it: `apps/web/test/buildOutput.test.ts` "ships the OFL licence of every self-hosted font" (Windows path separator in the test). It is reported and not fixed. Any other failure, in the engine or the web app, is real and is reported.

## Tasks

- [x] 1. Add the runtime dependency and the pure foundations
  - [x] 1.1 Move `fast-check` to the engine's runtime dependencies
    - In `packages/engine/package.json`, move `"fast-check": "4.11.0"` from `devDependencies` to `dependencies`; change nothing else
    - Run `pnpm install --offline` (fall back to `pnpm install --prefer-offline`) so `pnpm-lock.yaml` lists `fast-check` under the engine importer's `dependencies` at `4.11.0`; confirm with `git diff` that no other dependency changed
    - _Requirements: 13.1, 13.2_
  - [x] 1.2 Implement `src/explore/types.ts`
    - `ExploreOptions`, `ExploreInput`, `ExploreProgress`, `ExploreStats`, `ExploreError`, `ExploreResult`, `ViolationKey`, `ReplayInput`, `ReplayResult` as in the design; types only
    - _Requirements: 1.1, 3.6, 6.1, 11.2, X-09, X-12_
  - [x] 1.3 Implement `src/explore/defaults.ts` and `src/explore/validate.ts`
    - `defaults.ts`: `DEFAULT_BUDGET` (frozen), `ADVANCE_DELTAS` in the order 1 s, 5 s, 30 s, 2 min, 10 min, `to_next_timer`, `COMMAND_WEIGHTS`, `ENGINE_VERSION = "0.0.0"`, `EXPLORER_INTERNAL_ERROR_PREFIX`
    - `validate.ts`: `resolveBudget(partial)` fills defaults and returns the first invalid field in the order numRuns, maxCommands, timeoutMs, seed: `numRuns`/`maxCommands` positive safe integers, `timeoutMs` finite and `>= 0`, `seed` an integer in `[-2^31, 2^31 - 1]` (D-8)
    - _Requirements: 1.2, 1.4, 2.3, 11.1, X-01, X-15_
  - [x] 1.4 Implement `src/explore/seeds.ts`
    - `segmentSeed(base, k)`: `base` for k = 0, otherwise the murmur3 32-bit finaliser of `(base + k * 0x9E3779B9) | 0`, as a signed 32-bit integer (D-8)
    - _Requirements: 12.3, X-03_
  - [x] 1.5 Implement `src/explore/targets.ts`
    - `commandTargets(ir, layout)`: motion Areas (at least one motion sensor), ambient Areas (at least one lux sensor), doors, lights (each once, Layout order), persons (`person.<name>` ids referenced by IR triggers, conditions and service actions, in IR order, name only, each once), opaque triggers (IR order) (X-11)
    - _Requirements: 2.2, 2.5, X-11_
  - [x] 1.6 Implement `src/explore/path.ts`
    - `formatPath(counterexamplePath, replayPath, key)` gives `fcx1|<enc>|<enc>|<enc>` with `encodeURIComponent`; `parsePath(path)` returns the three parts or an `invalid_path` reason (wrong prefix, wrong part count, counterexample path not `\d+(:\d+)*`, a part that does not decode); `readReplayPath(text)` reads `/*replayPath="…"*/` from a commands value's string form, or returns undefined. `decodeURIComponent` throws on bad input, so `parsePath` checks each part against `^(?:[^%]|%[0-9A-Fa-f]{2})*$` before decoding instead of catching
    - _Requirements: 6.1, 6.3, X-05_
  - [x] 1.7 Write unit tests for defaults and budget validation in `test/explore/defaults.test.ts`
    - `DEFAULT_BUDGET` values and frozenness; `ADVANCE_DELTAS` exact list and order; `COMMAND_WEIGHTS`; `ENGINE_VERSION` equals the `version` in `packages/engine/package.json`
    - `resolveBudget`: empty input gives the defaults; a partial input keeps its fields; each invalid case (`numRuns` 0, -1, 1.5, `NaN`; `maxCommands` 0; `timeoutMs` -1, `Infinity`, `NaN`; `seed` 1.5, `2^31`, `-2^31 - 1`) names the field and value; `timeoutMs` 0 and `seed` `-2^31` and `2^31 - 1` are accepted; with several invalid fields the first in order is reported
    - _Requirements: 1.2, 1.4, X-15_
  - [x] 1.8 Write unit tests for segment seeds in `test/explore/seeds.test.ts`
    - `segmentSeed(b, 0) === b` for several bases including `-2^31` and `2^31 - 1`; every value for k = 1..1000 is a signed 32-bit integer; the values for k = 0..1000 with base 42 are pairwise distinct; the function is pure (same inputs, same output)
    - _Requirements: 12.3_
  - [x] 1.9 Write unit tests for command targets in `test/explore/targets.test.ts`
    - A layout with motion-only, lux-only and empty Areas; repeated lights and doors listed once; persons from triggers, conditions (including nested `and`/`or`/`not`) and service actions, without duplicates; opaque triggers in IR order with their indexes; an empty layout and IR give empty lists
    - _Requirements: 2.2, 2.5, X-11_
  - [x] 1.10 Write unit tests for the replay-path format in `test/explore/path.test.ts`
    - `formatPath`/`parsePath` round-trip for keys and replay paths containing `|`, `:`, `%`, `,`, `@` and non-ASCII; rejects a missing prefix, `fcx2`, too few or too many parts, `12:x:3`, an empty counterexample path and a bad percent escape, each with a reason
    - Format pin: build a real failing `fc.commands` property under fast-check 4.11.0 with a fixed seed, take `String(RunDetails.counterexample[0])`, and check that `readReplayPath` extracts a non-empty replay path that replays the same command list with `endOnFailure: true`
    - _Requirements: 6.1, 6.3, X-05_

- [x] 2. Build the Loop_Check and violation keys
  - [x] 2.1 Implement `src/explore/loopCheck.ts`
    - `LOOP_CHECK_MIN_FLIPS = OSCILLATION_MAX_FLIPS + 1`, `LOOP_CHECK_SENTENCE_PREFIX`, `createLoopCheck()` with `onStep`, `violations()`, `entities()`, and `isLoopCheckViolation(v)`, exactly as the design: per-entity flip count and set of `cause.causedByStep` since the last Stimulus_Step (`isStimulusStep`), counting only `isAutomationFlip` steps, report at the step where the count reaches `LOOP_CHECK_MIN_FLIPS` with at least two distinct runs, once per entity, no time window; violation `{ sentence, monitor: "oscillation", stepIndex, time }`
    - Imports `isAutomationFlip` and `isStimulusStep` from `../spec/timeline` and `OSCILLATION_MAX_FLIPS` from `../spec`
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.7, X-07, X-08_
  - [x] 2.2 Implement `src/explore/keys.ts`
    - `entityOf`, `violationKey(v, source, trace, monitors, extra)` and `keyString` (`<monitorKey>@<entity>`) for every row of the design's key table; spec monitor index by `indexOf` on the `Violation.monitor` reference (D-5); runaway entity is the sorted ids joined with `,`
    - _Requirements: 4.1, X-09_
  - [x] 2.3 Write unit tests for the Loop_Check in `test/explore/loopCheck.test.ts`
    - Hand-built traces: 5 automation flips from two alternating runs reported at the 5th flip, with gaps of 1 ms, 2 min and 10 hours; 4 flips not reported; a `Motion` env step after the 4th flip resets so the next 4 flips are not reported; an `Advance` env step does not reset; 5 flips from one run (same `causedByStep`) not reported; flips without `cause` not counted; state steps with `old: null` not counted; two entities counted independently; an entity reported once even after 20 flips; the violation's sentence starts with the prefix, names the entity and the count, has `monitor: "oscillation"`, the 5th flip's index and time; `isLoopCheckViolation` is true for it and false for a windowed oscillation violation and for a spec monitor violation
    - _Requirements: 10.2, 10.3, 10.5, 10.7, 14.8_
  - [x] 2.4 Write property test for the Loop_Check in `test/explore/loopCheck.property.test.ts`
    - Property 4 (PBT part): on random traces (`size: "max"`, writes weighted toward one entity) of automation flips (runs, causes present or absent, `old` null or not), stimulus env steps and `Advance` env steps with non-decreasing times, the Loop_Check's reported (entity, stepIndex) pairs equal those of the brute-force reference in `test/explore/helpers/loopReference.ts`, which recounts flips and distinct runs since the last stimulus at every step; generated counts logged with `console.info` only
    - Fixed examples in the same file, each checked against the reference: 5 alternating automation flips from 2 runs with no outside command; the same flips hours apart; a stimulus in the middle that resets the count; a stimulus that leaves fewer than 5 flips on each side
    - _Requirements: 10.2, 10.3, 10.7, 14.8_
  - [x] 2.5 Write unit tests for violation keys in `test/explore/keys.test.ts`
    - One case per key-table row: `Stability`, `Invariant` and `Response` monitors from `parseHouseSpec` sentences give `spec:<i>` with the right entity; two different monitors give different indexes; the oscillation violation's entity comes from the trace step at `stepIndex`; a loop violation uses the given entity; a runaway key sorts the automation ids; `keyString` joins with `@`
    - _Requirements: 4.1, X-09_

- [x] 3. Checkpoint: foundations
  - Run `pnpm -F engine test`, then `pnpm verify` from the repository root. Ensure all tests pass except the known `apps/web/test/buildOutput.test.ts` font-licence failure, which is reported and not fixed; any other failure is real. Ask the user if questions arise.

- [x] 4. Build commands and run execution
  - [x] 4.1 Implement `src/explore/run.ts`
    - `RunEnv`, `StopRule`, `RunOutcome` (`open`, `violation`, `run_limit`, `halted`, `error`), `RunContext`, `createRunContext` (fresh Simulator with layout, initial states, bounds from assumptions and the given simulator seed; fresh Environment_Model; Monitor_Runner over `sim.snapshot().states`; fresh Loop_Check), `applyAndCheck`, `finishRun` and `executeRun` exactly as the design's pseudocode, including candidate ordering (D-4), loop eligibility and deferral to `finishRun` (Requirement 4.4, D-10), runaway and run-limit handling (X-10) and `rejectedKeys`
    - _Requirements: 1.6, 3.1 to 3.6, 4.2, 4.3, 4.4, 5.3, X-06, X-10_
  - [x] 4.2 Implement `src/explore/commands.ts`
    - `RunModel`, `EnvCmd` (`check` returns `!m.stopped`; `run` calls `applyAndCheck` and sets `stopped`; compact `toString`), `weightedKinds(targets)`, `commandArbitraries(targets)` as one weighted `fc.oneof` with `COMMAND_WEIGHTS`, kinds without targets left out, `Advance` deltas from `fc.constantFrom(...ADVANCE_DELTAS)`, and `commandsArbitrary(targets, maxCommands, replayPath?)` over `fc.commands` with `size: "max"`, typed `Iterable<fc.Command<RunModel, RunContext>>`
    - `runCommands(env, seed, rule, cmds)`: fresh `RunContext`, `fc.modelRun`, `finishRun`; the only way generated commands are read (`ctx.applied`), never by iterating the sequence (D-11)
    - _Requirements: 2.1 to 2.6, X-01, X-02, D-3_
  - [x] 4.3 Write property test for generated commands in `test/explore/commands.property.test.ts`
    - Property 12: for generated houses (`houseArb` from `test/sim/helpers/houseGen.ts`), every generated sequence run with `runCommands` and a never-matching stop rule ends without an error outcome, and every command in `ctx.applied` uses only X-11 targets and the `ADVANCE_DELTAS` and never names a non-opaque trigger in `FireOpaque`; at most `maxCommands` commands
    - Regression test `bugfix: commands are read by running them`: the shrunk counterexample of the first Property 12 failure (seed -804405273; one Area `kitchen`, automation `a0` with a state trigger on `binary_sensor.kitchen_motion` and `delay: 0`) as a fixed house, with sampled sequences run through `runCommands`, and a fixed `EnvCmd` list whose `ctx.applied` equals the list
    - Unit checks in the same file: `commandArbitraries` builds its weighted oneof from an exported `weightedKinds(targets)` list, and that list is checked exactly (kinds with targets, with the `COMMAND_WEIGHTS` weights, in a fixed order); a layout with no doors, persons or opaque triggers gives a list without those kinds; for each kind, one fixed command maps to the expected `EnvCommand` and `toString`; kind frequencies over 5,000 seeded samples are logged with `console.info` only, never asserted
    - _Requirements: 2.1 to 2.6, 14.12 (generation part), X-01, X-11_
  - [x] 4.4 Write unit tests for runs in `test/explore/run.test.ts`
    - On the Lux_Loop_House: `executeRun` with a `new` rule stops at the first command that produces the oscillation violation and records the applied commands up to it; with a `target` rule for another key it does not stop; `rejectedKeys` records a known key
    - Runaway: a two-automation ping-pong house (each turns the other's light on and off) gives a `runaway` violation keyed by both ids; a house where only environment events reach a tiny `cascadeBound` gives `run_limit`; a runaway whose key is known gives `halted`
    - Loop eligibility: on the slowed lux loop with a FLIP rule that is violated in the same Run, the target is the FLIP rule's key, not the Loop_Check's; with `entitiesWithFinding` containing the entity, a Loop_Check violation is rejected
    - `executeRun` and an `fc.modelRun` over the same `EnvCmd` list give equal traces and outcomes
    - _Requirements: 3.1 to 3.5, 4.2, 4.3, 4.4, X-10, D-1, D-4_

- [x] 5. Build the causal chain and findings
  - [x] 5.1 Implement `src/explore/causal.ts`
    - `involvedAutomations(trace, violation, key, source, monitors)`: anchor per monitor kind, backward walk over `cause.causedByStep` with a visited set, writers of the flipping entity for `Stability`, oscillation and loop findings, distinct ids ordered by the smallest step index at which each was added (X-13)
    - _Requirements: 8.3, 8.7, X-13_
  - [x] 5.2 Implement `src/explore/findings.ts`
    - `GHOST_LABEL`, `buildFinding(stored, monitors)` with `ghostClassOf`, id `<ghostClass>:<keyString>`, title as in the design, `involvedAutomationIds` from `causal.ts`; `mergeFindings(stored)` keeping discovery order and dropping a `loop` finding whose entity has another finding
    - _Requirements: 8.1 to 8.7, 10.6, 11.3, X-03, X-13_
  - [x] 5.3 Write unit tests for the causal chain in `test/explore/causal.test.ts`
    - Hand-built traces: a state step → automation step → state step chain; a timer step ends the walk; a `FireOpaque` env step ends it; an `Invariant` anchor is the step that entered the forbidden state, not the deadline step; a `Response` with no write to the required entity gives an empty list; writers of the flipping entity are added for `Stability`, oscillation and loop findings and not for `Invariant`; an automation that only wrote another entity is never included; a malformed `causedByStep` cycle terminates
    - _Requirements: 8.7, X-13_
  - [x] 5.4 Write unit tests for findings in `test/explore/findings.test.ts`
    - Ghost class per source through `ghostClassOf`; id and title formats including the runaway title; `mergeFindings` keeps discovery order, keeps a loop finding when no other finding shares its entity, and drops it when one does
    - _Requirements: 8.1 to 8.6, 10.6_

- [x] 6. Checkpoint: runs, causal chain and findings
  - Run `pnpm -F engine test`, then `pnpm verify` from the repository root. Ensure all tests pass except the known `apps/web/test/buildOutput.test.ts` font-licence failure; any other failure is real. Ask the user if questions arise.

- [x] 7. Implement `explore` and `replay`
  - [x] 7.1 Implement `src/explore/explore.ts`
    - `explore(input)` exactly as the design's pseudocode: budget and input validation, up-front `createSimulator` and `createEnvironmentModel` checks, Segments with `segmentSeed`, the search/shrink closure (D-2), deadline checks (D-7), `onProgress`, counterexample storage with `executeRun` re-execution and `formatPath`, local minimality (X-14), `known` and `entitiesWithFinding`, `mergeFindings`, `InvestigationResult` and `ExploreStats`
    - _Requirements: 1.1 to 1.6, 3.1 to 3.6, 4.1 to 4.4, 5.1 to 5.4, 7.1 to 7.4, 8.1 to 8.7, 9.1 to 9.7, 11.1 to 11.3, 12.1 to 12.3_
  - [x] 7.2 Implement `src/explore/replay.ts`
    - `replay(input)` exactly as the design: `parsePath`, `commandsArbitrary` with the replay path, `fc.check` with `seed`, `path`, `endOnFailure: true` inside the one `try`/`catch`, fast-check's "Unable to replay" mapped to `invalid_path`, any other exception to `internal` with `EXPLORER_INTERNAL_ERROR_PREFIX`, `replay_mismatch` when the case does not reach the key
    - _Requirements: 6.1, 6.2, 6.3, 12.4_
  - [x] 7.3 Write the lux-loop tests in `test/explore/explore.luxloop.test.ts`
    - Property 1: `explore` on the Lux_Loop_House, no sentences, default budget: one `poltergeist` finding for `light.living`; at most 6 commands; `locallyMinimal: true`; an independent removal check with `executeRun`; `replay` with the finding's seed and path in a fresh call returns equal commands, trace and violation; `simulate(ir, commands, { seed, layout, environment: fresh model })` reproduces the trace; print the shrunk commands and the counterexample length
    - Property 2: the same with `environmentEnabled: false` gives no finding and `bound.sequences === 300`
    - Property 5 (lux part): `involvedAutomationIds` are exactly the two lux-loop automations; on a variant that adds an automation turning `switch.fan` on when motion turns on, that automation is absent
    - _Requirements: 5.4, 6.2, 7.2, 8.7, 14.1 to 14.5, 14.14_
  - [x] 7.4 Write the slowed-loop test in `test/explore/explore.slowloop.test.ts`
    - Property 3: the Lux_Loop_House with `for: "00:02:00"` on the too-bright trigger and the sentence `THE HOUSE SHALL NOT light.living FLIP MORE THAN 10 TIMES IN 1 minute`: a finding for `light.living` whose violation satisfies `isLoopCheckViolation`; `runMonitors` with the parsed sentence on that finding's trace reports nothing for `light.living`; print the flip times in the counterexample
    - _Requirements: 10.4, 10.6, 14.7_
  - [x] 7.5 Write the budget and timeout tests in `test/explore/explore.budget.test.ts`
    - Property 9: a scripted clock (`test/explore/helpers/clock.ts`) that passes the deadline after N reads gives `timedOut: true`, `sequences < numRuns`, `runsSkippedAfterDeadline > 0`, and every finding replays; with no clock the clock is never read
    - Property 10: on a house with no possible finding, `sequences === numRuns` for `numRuns` 1, 7 and 300; on the Lux_Loop_House with no timeout, `sequences === numRuns` and equals the count of `onProgress` calls; `bound.seeds[0] === budget.seed`; `onProgress` that mutates its argument does not change the result
    - Validation errors: `invalid_budget`, `simulator_rejected` (duplicate automation id) and `environment_rejected` (negative contribution) are returned before any Run
    - _Requirements: 1.4, 1.5, 9.1 to 9.7, 14.12, 14.13_
  - [x] 7.6 Write the replay robustness tests in `test/explore/replay.test.ts`
    - Property 11: a malformed path, a path whose counterexample path is changed, a path with a different key, and a valid path with different inputs (another layout) each return a failure value with the expected code and do not throw
    - _Requirements: 6.3, 12.4_

- [x] 8. Checkpoint: explore and replay
  - Run `pnpm -F engine test`, then `pnpm verify` from the repository root. Ensure all tests pass except the known `apps/web/test/buildOutput.test.ts` font-licence failure; any other failure is real. Ask the user if questions arise.

- [x] 9. Generated-house properties, acceptance tests, exports and scans
  - [x] 9.1 Implement `test/explore/helpers/houses.ts` and `test/explore/helpers/clock.ts`
    - `houses.ts`: the Lux_Loop_House (re-exported from `test/env/helpers/luxLoopHouse.ts`), its slowed variant, the planted premature-off automation (`mode: single`, motion `to: on` → `light.turn_on`, `delay`, `light.turn_off`) with its `WHILE … SHALL NOT … IS off FOR LONGER THAN …` sentence, and `plantedHouseArb` combining `houseArb` distractors with one planted ghost in an Area `attic`
    - `clock.ts`: a scripted clock that counts reads
    - _Requirements: 14.7, 14.9, 14.10, 14.12_
  - [x] 9.2 Write property tests on planted houses in `test/explore/explore.planted.property.test.ts`
    - Property 6 (PB-11), outer `numRuns` 10: every stored counterexample with `locallyMinimal: true` loses its key when any single command is removed; the number of counterexamples checked is logged with `console.info` only (the lux-loop example of task 7.3 covers a counterexample that is checked)
    - Property 7 (PB-9), outer `numRuns` 10: the planted ghost's key is found with the default budget; how many cases had distractor findings too is logged with `console.info` only
    - Fixed examples for "the planted ghost is reached": one distractor house with a planted lux loop and one with a planted premature-off automation, each explored with seed 42, each checked to contain the planted key
    - _Requirements: 7.2, 14.9, 14.10_
  - [x] 9.3 Write property test for determinism in `test/explore/explore.determinism.property.test.ts`
    - Property 8, outer `numRuns` 10: two `explore` calls with the same inputs and no clock give deep-equal results
    - _Requirements: 12.1, 14.11_
  - [x] 9.4 Re-export the explorer API from `packages/engine/src/index.ts` and implement `src/explore/index.ts`
    - Values `explore`, `replay`, `createLoopCheck`, `isLoopCheckViolation`, `DEFAULT_BUDGET`, `ENGINE_VERSION`, `LOOP_CHECK_MIN_FLIPS`, `LOOP_CHECK_SENTENCE_PREFIX` and the public types; nothing else in `src/index.ts` changes; a test in `test/explore/exports.test.ts` imports them from `../../src/index`
    - _Requirements: 6.1, 10.1, 11.1_
  - [x] 9.5 Write the MWP-6 acceptance tests in `test/explore/mwp6.test.ts`
    - Hollow House (`fixtures/samples/hollow-house/`): parse the YAML, `house.ears` and `layout.json`; `explore` with seed 42 and the default budget finds a poltergeist (or loop-check) finding for `light.living_room` and a phantom finding for `light.hallway`; the wall time measured in the test with `performance.now` is at most 10 s, and is printed
    - Quiet House: `describe.skip` with the note "pending P0-11" until `fixtures/samples/quiet-house/` is on `main`; when present, `explore` finds 0 findings
    - _Requirements: 14.6_
  - [x] 9.6 Write the static scans in `test/explore/purity.test.ts` and `test/explore/claims.test.ts`
    - `purity.test.ts`: with `test/env/helpers/stripComments.ts`, every file in `src/explore/` has no `Date.now`, `Math.random`, `performance`, `window`, `document`, `fetch`, `XMLHttpRequest`, `WebSocket`, `throw`, `interruptAfterTimeLimit` or `skipAllAfterTimeLimit`; exactly one `try` and one `catch` in total, both in `replay.ts`; every `fc.check` call passes `seed`
    - `claims.test.ts`: no string literal in `src/explore/` and no title, sentence or error message produced in the lux-loop, slowed-loop and budget tests contains "safe", "proves", "proven" or "guaranteed"
    - _Requirements: 9.4, 11.3, 12.2, 12.4_

- [x] 10. Final checkpoint
  - Run `pnpm -F engine test`, then `pnpm verify` from the repository root. Ensure all tests pass except the known `apps/web/test/buildOutput.test.ts` font-licence failure; any other failure is real. Ask the user if questions arise.

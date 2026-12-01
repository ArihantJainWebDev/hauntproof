# Implementation Plan: Causal Annotation (M6)

## Overview

This plan builds the Annotator in TypeScript inside `@hauntproof/engine`, following the module layout of `design.md`. Source files go under `packages/engine/src/annotate/` and tests under `packages/engine/test/annotate/`. The order is the design's delivery order: first everything the two Hollow House P0 findings at seed 42 need, pinned by the golden annotation file; then the remaining step kinds and monitor sources; then the fixture examples; then the correctness properties.

Every task and sub-task in this plan is required, including every unit test and every property-based test.

Rules that apply to every task:

- `packages/engine/src/types.ts`, `src/sim/`, `src/env/`, `src/spec/`, `src/explore/` and `apps/web/` are not modified. The only edit outside `src/annotate/` is the re-export block in `packages/engine/src/index.ts` (task 2.11).
- Code under `src/annotate/` has no `try`/`catch`, no `throw`, no `Date.now()`, no `Math.random()`, no DOM, no network or file access. Expected failures are `AnnotateError` values.
- Lux comes only from `areaLux`. Condition leaves use `inRange` and the simulator's membership rule. Service results use `serviceTargetState`.
- No text the Annotator produces, and no string literal in `src/annotate/`, says "safe", "safety", "prove", "proves", "proven", "guarantee" or "guaranteed".
- Tests never assert that a random generator produced at least one case of something. Such cases are covered by fixed examples; generator counts are logged for information only.
- Property tests use fast-check through `fcConfig` from `packages/engine/test/helpers/fc.ts` (100 runs, `verbose: 1`), so fast-check prints the seed and path on failure. Each property test is tagged `Feature: causal-annotation, Property N: ...` in its test name.
- If a property test fails, the failure, the seed and the shrunk counterexample are reported to the user before anything is fixed, and work waits for the user's answer.
- Test titles and golden files that show engine output say "Hauntproof output, not an HA result".
- Checkpoints run `pnpm -F engine test` and `pnpm verify` from the repository root. `main` passes completely, so any failure is real and is reported.

## Tasks

- [x] 1. Foundation
  - [x] 1.1 Implement `src/annotate/types.ts`
    - `ANNOTATION_VERSION`, `AnnotateInput`, `AnnotateError`, `AnnotateResult`, `TraceAnnotation`, `StepAnnotation`, `StepWhat`, `TimerAnnotation`, `AutomationAnnotation`, `ConditionAnnotation`, `EffectCause`, `EffectAnnotation`, `LuxChangeAnnotation`, `ReportAnnotation`, `EdgeAnnotation`, `FlipAnnotation`, `ViolationExplanation`, `ResponderAnnotation`, `UnmetResponseExplanation`, as in the design
    - _Requirements: 1.1, 2.1, 2.3_
  - [x] 1.2 Implement `src/annotate/validate.ts`
    - `checkTrace(trace, violation)`: empty trace; `index` differs from position; time decreases; `violation.stepIndex` not an integer inside the trace. Messages use 1-based step numbers
    - _Requirements: 1.3_
  - [x] 1.3 Implement `src/annotate/setup.ts`
    - `deepEqualData(a, b)` treating an absent field and `undefined` as equal; `firstDifference(stored, replayed)`
    - `setup(input)`: `createEnvironmentModel` (error → `environment_rejected`), `createSimulator` without environment (error → `simulator_rejected`) and its `snapshot().states`; `simulate` on the commands with a fresh model; `trace_mismatch` on a difference
    - _Requirements: 1.2, 1.4, 1.5, 1.6_
  - [x] 1.4 Implement `src/annotate/indexes.ts` and `src/annotate/fold.ts`
    - Indexes of design D-2: Run_Writes per automation step, Automation_Steps per `causedByStep`, automation by id, areas per light, area per lux sensor, area by id (first occurrence, D-6)
    - `StateFold`: null-prototype state record, ambient level per area index, `apply(effect)`, `setLevel`, `copy()` (D-1)
    - _Requirements: 4.1, 6.2, 6.3, 6.5_
  - [x] 1.5 Write unit tests for validation and setup in `test/annotate/validate.test.ts`
    - Each `invalid_trace` case; `environment_rejected` for a negative report interval; `simulator_rejected` for duplicate automation ids; `trace_mismatch` for a changed step and for a truncated trace; `firstDifference` and `deepEqualData` with absent versus `undefined` fields; Initial_States equal `snapshot().states` and include an `initialStates` override
    - _Requirements: 1.3, 1.4, 1.5, 1.6_
  - [x] 1.6 Write unit tests for the fold and indexes in `test/annotate/fold.test.ts`
    - `apply`, `setLevel`, `copy` independence; an entity id `__proto__` is stored as data; a light in two areas is indexed under both; first-occurrence area ids
    - _Requirements: 6.2, 6.3, 6.5_

- [x] 2. Step features the Hollow House P0 findings need
  - [x] 2.1 Implement the formatting helpers in `src/annotate/text.ts`
    - `u()` (D-7), `stepRef` (1-based, D-8), `fmtTime` and `fmtDuration` (D-9, zero as "0 seconds"), `nameOf(automation)`, `areaName`, lux number formatting with `String`
    - _Requirements: 11.2, 11.7, 11.8_
  - [x] 2.2 Implement `src/annotate/trigger.ts` for `state` and `numeric_state` triggers on a `StateChanged` event
    - Rows of the design's trigger table for `state` (with `from`/`to`) and `numeric_state` (above, below, both, neither); `triggerEntityId` from the event; any other case falls back to the stored description with a note
    - _Requirements: 4.2, 4.3, 4.5, 4.10_
  - [x] 2.3 Implement the condition walker in `src/annotate/conditions.ts`
    - Tree walk in the simulator's order and short-circuit (R-38) driven by stored results; observed values from States_Before(i); recomputation with `inRange` and membership; opaque leaves keep the stored result; leaf texts; the failing top-level condition; fallback with `conditionsExact: false` and a note when pairing, a recomputed result or the outcome disagree
    - _Requirements: 4.6, 4.7, 4.8_
  - [x] 2.4 Implement the outcome text
    - The four `runOutcome` texts, `modeApproximated` variants, "did not run: condition N failed" with N the failing top-level condition, "did not run: a condition failed" in fallback mode
    - _Requirements: 4.9_
  - [x] 2.5 Implement `src/annotate/causes.ts`
    - `causeOf(i)` (automation, environment, none); `writes`; edges from the automation step's `triggerEntityId`; timer classification (`wait_expiry`, `delay_end`, `unclassified`)
    - _Requirements: 3.5, 4.1, 5.1, 5.2, 5.3, 5.4_
  - [x] 2.6 Implement `src/annotate/lux.ts`
    - `modelled()` as the only caller of `areaLux`; lux entries for light state steps and `SetAmbient`; `roomLux` for every area; reports with Report_Interval of at least 1 ms (`beforeInstant`, `luxChangesAt[T − I]`, `matches`, `delayMs`); `null` everywhere and a note when the environment model is disabled
    - _Requirements: 6.1 to 6.7, 7.1 to 7.4_
  - [x] 2.7 Implement the Stability flip counter in `src/annotate/flips.ts`
    - Automation_Flips of the rule's entity in `(t_i − windowMs, t_i]`, on every step
    - _Requirements: 8.1, 8.4_
  - [x] 2.8 Implement `src/annotate/violation.ts` for Stability and Invariant
    - Source detection for all six sources; `why` for `stability` and `invariant` (anchor as in `involvedAutomations`, guard printing); the other sources get a placeholder `why` naming the sentence until tasks 5.5 to 5.7
    - _Requirements: 9.1, 9.2, 9.5_
  - [x] 2.9 Implement the line templates in `src/annotate/text.ts`
    - Every env command, sensor report (matched and not matched), timer class, automation step (run and skipped), state step (automation, environment, no cause) with lux text, and the violating-step suffix
    - _Requirements: 11.1 to 11.8, 12.3_
  - [x] 2.10 Implement `annotateCounterexample` in `src/annotate/annotate.ts`
    - Stages of the design: validate, setup, indexes, forward pass, violation, lines; optional fields omitted, never `undefined`
    - _Requirements: 1.1, 2.1 to 2.5, 3.1 to 3.5_
  - [x] 2.11 Implement `src/annotate/index.ts` and the re-export block in `src/index.ts`
    - _Requirements: 13.4_
  - [x] 2.12 Write unit tests for triggers in `test/annotate/trigger.test.ts`
    - `state` with no filter, `to`, `from`, both, several `to` states, old state `null`; `numeric_state` above, below, both, neither; fallback for a trigger index out of range
    - _Requirements: 4.2, 4.3, 4.5_
  - [x] 2.13 Write unit tests for conditions and outcomes in `test/annotate/conditions.test.ts`
    - Flat list, first failure stops the top level, nested `and`/`or`/`not` with short-circuit, opaque leaf, absent entity, `numeric_state` on `unknown`; fallback when an entry is missing, when an entry is left over, and when a recomputed result differs; every outcome text including `modeApproximated`
    - _Requirements: 4.6 to 4.9_
  - [x] 2.14 Write unit tests for causes, edges and timers in `test/annotate/causes.test.ts`
    - Environment cause from a `Motion` step and from a sensor report; `none` when no env or sensor step shares the time; `writes` of a run with a delay; edge `fromEntityId`; `delay_end` classification
    - _Requirements: 3.5, 5.1 to 5.4_
  - [x] 2.15 Write unit tests for lux and reports in `test/annotate/lux.test.ts`
    - Light step lux before/after; `SetAmbient` before/after; no ambient gives `null`; a light in two areas gives two entries; `roomLux` for every area; report linked to a light change and to a `SetAmbient`; a report that does not match (edited layout contribution in a hand-built trace) gives `matches: false`; environment disabled gives `null` and a note
    - _Requirements: 6.1 to 6.7, 7.1 to 7.4_
  - [x] 2.16 Write unit tests for the Stability counter and the Stability and Invariant explanations in `test/annotate/violation.test.ts`
    - Window sliding between flips; manual toggles not counted; `why` texts; Invariant anchor; anchor not found gives a note
    - _Requirements: 8.1, 9.1, 9.2, 9.5_
  - [x] 2.17 Write unit tests for the line templates in `test/annotate/text.test.ts`
    - Each template row of the design, 1-based step references, durations, times, alias versus id naming
    - _Requirements: 11.1 to 11.8_

- [x] 3. Hollow House P0 findings, golden file and static checks
  - [x] 3.1 Write `test/annotate/hollowHouse.golden.test.ts`
    - Run `explore` on `fixtures/samples/hollow-house/` with the default budget (seed 42); annotate the lux-loop poltergeist and the hallway phantom; render with D-11; write `fixtures/golden/hollow-house.annotations.json` only under `UPDATE_GOLDEN=1`; otherwise compare as text and name the first differing step
    - Assertions of Requirement 16.4 to 16.6: lux-loop `why` "flip 11 of 10 allowed in 1 minute", every report matched with `delayMs` 2000, the first motion-triggered step's lux condition failing with observed `unknown`, light steps moving `living_room` lux between 5 and 355; hallway timer `delay_end` in `hallway-motion-light`, the Invariant `why`, hallway lux `null`; every line non-empty and every automation step `conditionsExact: true`
    - _Requirements: 16.1 to 16.6_
  - [x] 3.2 Generate the golden file and record its size here
    - Generated with `UPDATE_GOLDEN=1`: 896,898 bytes, 1,334 lines (lux loop 1,205 steps, hallway 7 steps). Hauntproof output, not an HA result
    - _Requirements: 16.3_
  - [x] 3.3 Write `test/annotate/purity.test.ts`
    - Static scan of `src/annotate/` for the banned APIs, `ambientLux[` and `contributionLux`, and forbidden words in string literals; imports only from `../types`, `../sim`, `../sim/*`, `../env`, `../spec`, `../spec/*`, `../explore` and files in `src/annotate/`
    - _Requirements: 6.1, 12.2, 13.1 to 13.3_
  - [x] 3.4 Write `test/annotate/exports.test.ts`
    - The public entry point exports `annotateCounterexample` and `ANNOTATION_VERSION`; the types compile from `@hauntproof/engine`
    - _Requirements: 13.4_

- [x] 4. Checkpoint: Hollow House findings annotated
  - Run `pnpm -F engine test`, then `pnpm verify` from the repository root. Report any failure.

- [x] 5. Remaining step kinds and monitor sources
  - [x] 5.1 Add the `for:` wait expiry trigger text (D-5) to `trigger.ts`, with unit tests
    - Anchored parse of the stored description; checks against `entityIds`, `for` and the trace; fallback with a note
    - _Requirements: 4.4, 4.10_
  - [x] 5.2 Add the opaque trigger text to `trigger.ts`, with unit tests
    - `FireOpaque` text, `triggerEntityId: null`, `FireOpaque` env line
    - _Requirements: 4.5_
  - [x] 5.3 Write unit tests for `wait_expiry` and `unclassified` timers
    - _Requirements: 3.5_
  - [x] 5.4 Add the zero report interval and sensors outside the layout to `lux.ts`, with unit tests
    - `exact: false`, same-instant reflected steps, one note; `areaId: null` case
    - _Requirements: 7.5, 7.6_
  - [x] 5.5 Add the oscillation and loop-check counters and explanations, with unit tests
    - Counting of Requirement 8.2 and 8.3 (stimulus reset, 60-second window for oscillation, no window and run keys for the loop check); `why` texts of Requirement 9.3 and 9.4
    - _Requirements: 8.2, 8.3, 9.3, 9.4_
  - [x] 5.6 Add the runaway explanation, with unit tests
    - Automations started or restarted at the instant (D-10)
    - _Requirements: 9.7_
  - [x] 5.7 Implement `src/annotate/response.ts` and the Response `why`, with unit tests in `test/annotate/response.test.ts`
    - `openedAtStep`, `deadline`, `stateAtDeadline`, responders (including `toggle`), the three verdicts, texts; no responder; responder with a failed condition; responder that ran; responder never triggered; `openedAtStep` null with a note
    - _Requirements: 9.6, 10.1 to 10.8_

- [x] 6. Fixture examples in `test/annotate/fixtures.test.ts`
  - [x] 6.1 S1: the Lux_Loop_House trace has "why" data on every step
    - _Requirements: 15.1, 15.5_
  - [x] 6.2 S2 `single` and `restart`, and S3
    - _Requirements: 15.2, 15.3, 15.5_
  - [x] 6.3 Hand-built houses
    - Response with no responder, with a responder whose condition failed, with a responder that ran; manual toggle; light in two areas; nested `or` with short-circuit; zero report interval
    - The manual toggle and nested `or` run in `fixtures.test.ts`; the Response cases are in `response.test.ts`, the light in two areas in `lux.test.ts` and the zero interval in `luxZero.test.ts`, so each is checked once
    - _Requirements: 15.4, 15.5_

- [x] 7. Checkpoint: all features
  - Run `pnpm -F engine test`, then `pnpm verify` from the repository root. Report any failure.
  - First run: the explorer's determinism property (`test/explore/explore.determinism.property.test.ts`) hit vitest's 5 s default under parallel load (it passes alone in 1.83 s); reported, and on the user's decision `testTimeout: 30_000` was set in `packages/engine/vitest.config.ts`. Re-run: engine 168 files / 1,776 tests and web 20 / 252 pass; `pnpm verify` exit 0

- [x] 8. Correctness properties
  - [x] 8.1 Write the test helper `test/annotate/helpers/counterexample.ts`
    - `counterexampleOf(house, commands, seed, assumptions, monitors?)`: `simulate` with a fresh model; violation from `runMonitors` when monitors are given and one fires, otherwise a synthetic `oscillation` violation at the last step; `userTexts(input)` for masking
    - _Requirements: 14.9_
  - [x] 8.2 Property 1: determinism
    - _Requirements: 2.5, 14.1_
  - [x] 8.3 Property 2: shape, JSON round trip and `structuredClone`
    - _Requirements: 2.2, 2.4, 14.6_
  - [x] 8.4 Property 3: the trigger text names an entity that changed at or before the step
    - _Requirements: 4.5, 14.2_
  - [x] 8.5 Property 4: lux values match every sensor report for report intervals of at least 1 ms
    - _Requirements: 7.2 to 7.4, 14.3_
  - [x] 8.6 Property 5: condition results pair exactly
    - _Requirements: 4.7, 4.8, 14.4_
  - [x] 8.7 Property 6: no forbidden words outside User_Text, plus the fixed `lock.safe_room` example
    - _Requirements: 12.1, 14.5_
  - [x] 8.8 Property 7: flip counts equal a brute-force reference for all three sources
    - _Requirements: 8.1 to 8.3, 14.7_
  - [x] 8.9 Property 8: a changed stored step gives `trace_mismatch`
    - _Requirements: 1.6, 14.8_
  - [x] 8.10 Property 9: environment causes
    - _Requirements: 5.3_
  - [x] 8.11 Property 10: `roomLux` changes only where a lux entry says so
    - _Requirements: 6.2, 6.5_

- [x] 9. Final checkpoint
  - Run `pnpm -F engine test`, then `pnpm verify` from the repository root. Report the engine and web test counts and the result.
  - Result: engine 172 files / 1,787 tests and web 20 files / 252 tests pass; `pnpm verify` exit 0

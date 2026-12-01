# Implementation Plan

## Overview

The tasks follow the user's process in order (bugfix.md, "Process rules set by the user"): failing tests first, preservation baseline, fix, test rewrites, new properties, documentation, re-verification, final checkpoint. Paths starting with `test/` or `src/` are relative to `packages/engine`. Run commands from the repository root. Do not commit at any point. Leave all changes in the working tree.

Out of scope for every task: nothing under `validation/` is modified, and R-18 and R-42 are not added to `validation/REPORT.md`. Task 8 checks this with `git status`.

Steering rules that apply to every task: every property logs its fast-check seed (`fcConfig` from `test/helpers/fc.ts` prints seed and path on failure; a fixed seed is also logged with `console.info`), simulator seeds go through `simSeedMessage` (`test/sim/helpers/seed.ts`), no test asserts that a generator produced at least one case of something (generator counts are logged for information only), and no test or source change catches an exception and turns it into a result.

## Tasks

- [x] 1. Write the bug condition exploration tests (before the fix)
  - **Property 1: Bug Condition** - Zero durations behave as absent
  - **CRITICAL**: Tests (a), (b) and (c) MUST FAIL on the unfixed code. The failure confirms the bug exists.
  - **DO NOT attempt to fix the test or the code when it fails**
  - **NOTE**: The tests encode the expected behaviour. They validate the fix when they pass in task 7.
  - **GOAL**: Surface counterexamples that show a 0 ms timer (a delay timer or a `for:` wait) as the cause
  - **Scoped PBT Approach**: The bug is deterministic, so each test is a concrete case with a hand-built IR. Same-instant order is fixed by scripted reports from `test/sim/helpers/stubPort.ts` (two reports at the same time give two same-instant writes in list order).
  - Create `packages/engine/test/sim/bugfix-zero-durations.test.ts`, named like `test/parse/bugfix-csp-jitless.test.ts`
  - Bug condition (design, "Bug Condition"): `isBugCondition(X)` holds when some automation has a `state` or `numeric_state` trigger with `for = 0`, or a `delay` action with `duration = 0`
  - Expected behaviour (design, Property 1): the result for X JSON-equals the result for `erase(X.ir)` (every `delay: 0` action removed, every `for: 0` key deleted). Add `erase` as a test helper in this file.
  - (a) Same-instant `mode: restart` cascade with `delay: 0`: automation `r`, `mode: restart`, `state` trigger on `sensor.probe` with neither `from` nor `to`; actions `light.turn_on light.hall`, `delay: 0`, `switch.turn_on switch.fan`, `delay: 10 s`, `light.turn_off light.hall`; two stub reports write `sensor.probe` to 1 and then 2 at t = 1 s
    - Assert: the `switch.fan` state step's `cause.causedByStep` is the first automation step; the second automation step is `restarted`; no `timer` step at t = 1 s; after the command exactly one pending delay timer, at 11 s; the light turns off at 11 s, caused by the second automation step; the trace JSON-equals the trace for `erase(ir)`
  - (b) `state` trigger `for: 0` with a same-instant change away: trigger `state sensor.probe to: ["1"] for: 0` turns `input_boolean.marker` on; initial `"4"`; reports 1 then 2 at t = 1 s
    - Assert: one automation step at t = 1 s with `runOutcome: "started"`, caused by the `state` step that wrote 1; `triggerDescription` equals the no-`for:` twin's (`state sensor.probe 4 -> 1`); no `timer` step and no pending timer; the trace JSON-equals the trace with `for` removed
  - (c) `numeric_state` trigger `for: 0` with a same-instant change away, armed-flag rule kept: trigger `numeric_state sensor.living_lux above: 300 for: 0`; initial `unknown` (armed); reports 600 and 5 at t = 1 s, 650 at t = 2 s, 700 at t = 3 s
    - Assert: fire times `[1000, 2000]`; the firings are caused by the `state` steps of 600 and 650; 700 does not fire (disarmed, PB-7); no `timer` step; the trace JSON-equals the no-`for` twin's
    - Add the disarmed case in the same describe block: initial `"400"` (in range, so not armed, R-09), one report of 600, assert no firing. It passes on the unfixed and the fixed code and pins the armed-flag rule on the disarmed path.
  - Run `pnpm -F @hauntproof/engine exec vitest --run test/sim/bugfix-zero-durations.test.ts` on the UNFIXED code
  - **EXPECTED OUTCOME**: (a), (b) and (c) FAIL; the disarmed case passes
  - Record the real failure output for each failing test (assertion message, expected and received values) in the task result. Expected counterexamples from the design:
    - (a): the `switch.fan` write is caused by the second automation step, and `timer` steps appear at t = 1 s
    - (b): no automation step at all, because the change to 2 cancelled the 0 ms wait
    - (c): fire times `[2000]` instead of `[1000, 2000]`, and the firing at 2 s is caused by a `timer` step
  - **STOP RULE**: if any of (a), (b) or (c) does not fail on the unfixed code, stop and report to the user with the real output. Do not proceed to task 2 or any later task.
  - If a test fails for a reason other than a 0 ms timer (for example the stub reports are not processed in list order), stop and re-hypothesise the root cause before task 3
  - Mark the task complete when the tests are written, run, and the failure output is recorded
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 2.1, 2.2, 2.3, 2.4, 2.5_

- [x] 2. Record the preservation baseline (before any fix)
  - **Property 2: Preservation** - Absent and positive durations are unchanged
  - **IMPORTANT**: Follow the observation-first methodology. Observe the unfixed code on inputs where `isBugCondition(X)` is false (no zero `for:` and no zero `delay` anywhere in the IR).
  - Create the temporary, uncommitted file `packages/engine/test/sim/zz-zero-durations-baseline.scratch.test.ts`
    - Run fast-check with a fixed seed, logged with `console.info`, for 300 runs of `houseWithCommandsArb()` (`test/sim/helpers/commands.ts`)
    - Map each generated house so every zero `for:` and every zero `delay` becomes 1 000 ms, so `isBugCondition` is false for every case
    - For each case run `simulate` without the stub port and with it (`freshStubPort` as in `test/sim/determinism.property.test.ts`)
    - Print one SHA-256 digest over the JSON of all results (trace, warnings, final state, last `ApplyResult`)
  - Run `pnpm -F @hauntproof/engine exec vitest --run test/sim/zz-zero-durations-baseline.scratch.test.ts` on the UNFIXED code. Record the digest and the fast-check seed from the real output.
  - Write the pure-layer differential property (design, "Preservation Checking" item 2) in a new file `packages/engine/test/sim/bugfix-zero-durations.property.test.ts`, using `fcConfig`
    - Reference functions copy the original decision rule verbatim: fire when `for === undefined`, otherwise `start_wait` with `for`; for `delay`, `{ kind: "delay", until: now + duration }`
    - Property: for random triggers with `for` absent or drawn from {1, 500, 1 000, 60 000}, random `from`/`to` lists, random transitions (including `null` old states and the R-40 value pool) and random armed flags, `matchStateTrigger`, `matchNumericTrigger` and `stepAction` (delay greater than 0) deep-equal the reference. No input in this property has a zero duration, so `isBugConditionAt` is false for every call
    - Run `pnpm -F @hauntproof/engine exec vitest --run test/sim/bugfix-zero-durations.property.test.ts` on the UNFIXED code. Record the pass result, the number of runs and the fast-check seed from the real output
    - This file is kept, not deleted. Task 5 adds further properties to it, and task 7.3 re-runs this property after the fix
  - Run the existing suites on the UNFIXED code and record the pass/fail counts from the real output: `pnpm -F @hauntproof/engine test` and `pnpm golden`. They are the oracle for zero-free behaviour: S3 fires at t9 (`S3.trace.json`), the R-04, R-05, R-34 and R-37 cases in `simulator.waits.test.ts` and `waits.property.test.ts`, S2 `single`/`restart`, PB-5 and PB-6, Property 5 (armed-flag rule) in `numeric.property.test.ts`, and the Hollow and Quiet House gates
  - **EXPECTED OUTCOME**: the scratch test passes and prints the digest; the pure-layer differential property passes; the existing suites pass except the three task 1 tests that fail on purpose
  - Run `git status --porcelain -- validation` and `git diff --stat -- validation` and record both outputs verbatim (they may be non-empty, because another person may be changing `validation/REPORT.md` in the working tree). Task 8 compares against them
  - Do not stage or commit the scratch file
  - Mark the task complete when the digest, the seeds, the differential property's pass result, the pass counts and the two `validation/` outputs are recorded
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.11, 3.12, 3.13, 3.14_

- [ ] 3. Implement the fix for zero durations

  - [x] 3.1 Add the shared zero-duration predicate
    - Create `packages/engine/src/sim/duration.ts` with `effectiveWaitMs(ms: TimeMs | undefined): TimeMs | undefined`, returning `ms` when `ms !== undefined && ms > 0`, otherwise `undefined`
    - Return a value, not a type predicate (a predicate `ms is number` would narrow 0 to `undefined`)
    - Use the doc comment from design change 1: it cites HA commit e8ded26 (script.py `if not delay` lines 1454–1457, state.py lines 231–233, numeric_state.py line 234) and register rows R-18 and R-42, and notes that `createSimulator` rejects negative and non-finite durations first
    - No `Date.now()`, no `Math.random()`, no DOM or network use
    - _Bug_Condition: isBugConditionAt(call) from design (for = 0, or delay duration = 0)_
    - _Expected_Behavior: a zero duration behaves as absent (design Property 1)_
    - _Preservation: durations greater than 0 pass through unchanged (design Property 2)_
    - _Requirements: 2.1, 2.3, 2.4, 3.10_

  - [x] 3.2 Use `effectiveWaitMs` in `matchStateTrigger`
    - In `src/sim/triggers/stateTrigger.ts`, replace the `t.for === undefined` check and the `start_wait` line (lines 30–31) with `const forMs = effectiveWaitMs(t.for)`: fire with `describeState(c)` when it is `undefined`, otherwise `start_wait` with `forMs` and `holdForStateTrigger(t, c)`
    - The fire description stays the no-`for:` one, so `annotate/trigger.ts` needs no change
    - Update the doc comment (lines 17–24) and the module header to name R-42
    - _Bug_Condition: matchStateTrigger(t, c) where t.for = 0 AND transitionMatches(t, c)_
    - _Expected_Behavior: same result as the trigger without `for` (design Property 1, pure layer)_
    - _Preservation: identical results for `for` absent or greater than 0, hold rules R-04, R-05, R-06, R-34 unchanged_
    - _Requirements: 2.3, 3.3, 3.6_

  - [x] 3.3 Use `effectiveWaitMs` in `matchNumericTrigger`, armed check first
    - In `src/sim/triggers/numericTrigger.ts`, keep `if (!armed) return ...` (line 45) before any duration check, as in HA numeric_state.py lines 229–232
    - Replace the `t.for === undefined` test (line 46) with `const forMs = effectiveWaitMs(t.for)`: fire when `undefined`, otherwise `start_wait` with `forMs`. Both branches keep `armed: false`
    - Update the doc comment (lines 27–33): "`match` while armed: disarm and fire, or start an `in_range` wait when `for` is greater than 0 (R-08, R-11, R-42)"
    - _Bug_Condition: matchNumericTrigger(t, c, armed) where t.for = 0 AND classifyNumeric(c.new, t.above, t.below) = "match" AND armed_
    - _Expected_Behavior: same result as the trigger without `for`; a disarmed in-range value does nothing (design Properties 1 and 3)_
    - _Preservation: armed-flag rule (R-08, R-09, PB-7) and `in_range` waits for `for` greater than 0 (R-11, R-13) unchanged_
    - _Requirements: 2.4, 2.5, 3.4, 3.5_

  - [x] 3.4 Make a zero `delay` continue inline
    - In `src/sim/actions.ts`, add the variant `| { kind: "continue" }` to `ActionStep` (lines 51–54), documented as "a zero `delay`: no timer, no yield; the run goes on to its next action (R-18)"
    - In `stepAction` (line 138): `const waitMs = effectiveWaitMs(action.duration); return waitMs === undefined ? { kind: "continue" } : { kind: "delay", until: delayUntil(action, ctx.now) };`. `delayUntil` stays.
    - In `advanceRun` in `src/sim/simulator.ts` (`switch (step.kind)`, lines 665–679), add `case "continue": break;` with a comment that a zero delay adds no timer, no yield and no `waiting` status. `advanceRun` contains no zero check of its own.
    - Leave `isValidDuration` and `findInvalidDuration` (lines 87–90) unchanged
    - Do not change the parser (`src/parse/triggers.ts`), the IR (it keeps `for: 0` and a `delay` of duration 0), or `src/fix/templates/forStabilisation.ts` (a `for: 0` trigger still counts as already having `for:`)
    - Run `pnpm typecheck` so every exhaustive switch over `ActionStep` handles the new variant
    - _Bug_Condition: stepAction(action, ctx) where action.kind = "delay" AND action.duration = 0_
    - _Expected_Behavior: stepAction returns { kind: "continue" }; no TimerFired event, no yield, no `timer` step (design Property 1)_
    - _Preservation: a `delay` greater than 0 still schedules `now + duration` and yields; restart cancellation (R-16, R-17, S2), A-ORD, A-ORD-3, the cascade bound, PB-5 and PB-6 unchanged_
    - _Requirements: 2.1, 2.2, 3.1, 3.2, 3.8, 3.9, 3.10, 3.11_

- [x] 4. Rewrite (not delete) the tests that encode the old behaviour
  - [x] 4.1 Rewrite the R-18 test in `test/sim/actions.test.ts`
    - Rename the test at lines 181–227 to "R-18 (HA source): delay 0 continues inline, without a timer"
    - Expected channels: env, state (door), automation (A), state (light), state (switch), automation (B), state (marker). The switch write is caused by step 2. `stateStepIndex(SWITCH) < stateStepIndex(MARKER)`. 5 events processed. No pending timers or active runs. The trace equals the trace of the IR without the delay action.
    - Drop "yield point" from the describe title and the line 23 comment
    - _Requirements: 2.1, 3.2_

  - [x] 4.2 Rewrite the `for: 0` cases in `test/sim/numeric.property.test.ts`
    - Lines 455–500: rename to "R-42, PB-7: with for: 0 the trigger fires on the matching change, as without for:" and move it from the "R-37" describe block into a new "R-42" block. Assert one firing at t = 0, caused by the `state` step that wrote 600; no `timer` step; writes still `["0=600", "0=5"]`; `fire.index < cancel.index`; the trace equals the no-`for` twin's
    - Lines 415–452 (R-37 shrunk counterexample): keep the IR and the assertions as recorded; add a one-line comment that trigger 1's `for: 0` behaves as no `for:` (R-42)
    - `checkWithFor` (lines 283–308): extract the body of `checkWithoutFor` (lines 237–278) into a per-trigger helper and also apply it to triggers with `for === 0` (cause is a sensor write; a `no_match` value between consecutive firings). `FOR_VALUES` (line 77) keeps 0, so random `for: 0` cases check design Property 3
    - _Requirements: 2.4, 2.5, 3.5, 3.6_

  - [x] 4.3 Update the run model in `test/sim/modes.property.test.ts`
    - `runInline` (lines 113–124): skip a `delay` whose duration is 0 and stop only at a duration greater than 0. Write the `action.duration > 0` check in the test; do not import `effectiveWaitMs`, so the reference stays independent of the code it checks
    - Comments at lines 20–23, 86 and 530: cite R-18 as verified from HA source
    - _Requirements: 2.1, 2.2, 3.1, 3.11_

  - [x] 4.4 Update the zero-duration cases in `test/sim/horizon.test.ts`
    - Line 195: expected `timerSteps` become `processed && c.timerAt > c.startAt ? [c.timerAt] : []`, matching the `expectedEvents` rule at line 203
    - Add fixed examples "a zero delay schedules no timer" and "for: 0 fires on the matching change": no `timer` step, light state as for a processed timer, no pending timers. The generator reaches zero only by chance, so these fixed examples carry the case
    - _Requirements: 2.1, 2.3_

  - [x] 4.5 Include `for: 0` in `test/sim/waits.property.test.ts`
    - Lines 155–157: `forMs` becomes `fc.constantFrom(0, 500, 1_000, 2_000, 3_000, 5_000)`; replace the R-37 comment with one citing R-42
    - Add the fixed `from`-only example next to the R-34 cases: `from: ["1"], for: 0`, 1 → 2 and 2 → 1 at one instant, exactly one firing on 1 → 2
    - _Requirements: 2.3, 3.3_

  - [x] 4.6 Update the generator comments in `test/sim/helpers/cascadeGen.ts` and `test/sim/helpers/houseGen.ts`
    - `cascadeGen.ts` lines 37–41: keep `forArb` and `delayArb` values; comments become "`for: 0` behaves as no `for:` (R-42)" and "`delay: 0` continues inline (R-18)"
    - `houseGen.ts` lines 8, 31, 33: keep `FOR_MS` and `DELAY_MS` values; comment becomes "zero included: no wait, R-18 and R-42"
    - _Requirements: 2.1, 2.3, 3.11_

- [x] 5. Add the design's properties and fixed examples
  - [x] 5.1 Write the erased-twin equivalence property
    - **Property 1: Bug Condition** - Zero durations behave as absent (erased-twin equivalence)
    - Add it to `packages/engine/test/sim/bugfix-zero-durations.property.test.ts` (created in task 2) using `fcConfig` and `simSeedArb`. Leave the task 2 differential property unchanged
    - Generator: draw a house from `houseWithCommandsArb()`, insert `{ kind: "delay", duration: 0 }` at a drawn position of a drawn automation, and set `for: 0` on a drawn `state` or `numeric_state` trigger when the house has one, so every case satisfies `isBugCondition` by construction. Log the number of planted `for: 0` triggers for information only; do not assert on it
    - For each case, with and without the stub port (`freshStubPort` as in `determinism.property.test.ts`), assert `simulate(ir)` JSON-equals `simulate(erase(ir))` on trace, warnings, final state and last `ApplyResult`. The failure message names the first differing trace index, as `firstTraceDifference` does in the determinism test, and includes `simSeedMessage`
    - _Requirements: 2.1, 2.2, 2.3, 2.4_

  - [x] 5.2 Write the pure-layer fix-checking property
    - **Property 1: Bug Condition** - Zero durations behave as absent (pure layer)
    - In `bugfix-zero-durations.property.test.ts`, next to the task 2 differential property (which stays unchanged): for random triggers with `for: 0`, random `from`/`to` lists, random transitions (including `null` old states and the R-40 value pool) and random armed flags, the `matchStateTrigger` and `matchNumericTrigger` result deep-equals the result for the same trigger without `for`; `stepAction` on `delay: 0` returns `{ kind: "continue" }`
    - _Requirements: 2.1, 2.3, 2.4, 2.5_

  - [x] 5.3 Add the pure-function examples to `bugfix-zero-durations.test.ts`
    - `effectiveWaitMs`: `undefined` for `undefined` and 0; the value for 1 and 60 000
    - `stepAction`: `delay: 0` gives `{ kind: "continue" }`; `delay: 5 000` at `now = 2 000` gives `{ kind: "delay", until: 7 000 }`
    - `matchStateTrigger` with `for: 0` gives `fire` with the no-`for:` description
    - `matchNumericTrigger` with `for: 0`: armed and in range gives `{ armed: false, fire }`; disarmed and in range gives `{ armed: false, none }`; `no_match` gives `{ armed: true, none }`; `"abc"` keeps the flag and gives `none`
    - _Requirements: 2.1, 2.3, 2.4, 2.5, 3.5_

  - [x] 5.4 Add the parser, validation and fix-template examples (design Property 4)
    - In `test/parse` (unless an existing test already covers them): `for: 0` and `for: "00:00:00"` on a `state` and a `numeric_state` trigger parse to `for: 0`; `delay: 0` and `delay: "00:00:00"` parse to a `delay` of duration 0
    - Keep `simulator.validate.test.ts` "R-18: accepts a zero delay and a zero for: on both trigger kinds" unchanged; negative and non-finite durations still give `invalid_duration` without throwing
    - In `test/fix/forStabilisation.test.ts`: `denYaml({ onLuxFor: "00:00:00", offLuxFor: "00:00:00" })` with `loopTrace()` gives the "already has a for: key" reason
    - _Requirements: 3.8, 3.9, 3.10_

  - [x] 5.5 Add the integration tests
    - YAML to trace: the YAML form of case (a) (`mode: restart`, `delay: 0` written as `0` and as `"00:00:00"`) goes through `parseAutomations` to IR to `simulate`; the trace equals the hand-built IR's trace from task 1
    - Lux loop with `for: 0`: a copy of the Hollow House lux-loop automations with `for: "00:00:00"` on both lux triggers, explored with seed 42 and the default budget; the lux-loop finding's counterexample `commands` and `trace` equal those of the unmodified YAML (compare only those fields, because source line numbers differ)
    - _Requirements: 2.1, 2.2, 2.3, 3.8_

- [x] 6. Update the documentation to the fixed behaviour
  - [x] 6.1 Update `.kiro/specs/temporal-simulator/design.md`
    - A-ORD-2 (line 45) and R-21 (line 87): "up to its first non-zero `delay`"
    - R-18 (line 84): status "Verified (HA source)"; decision, reason (script.py lines 1446–1457 at e8ded26) and "Isolated in" (`sim/actions.ts` `stepAction`, `sim/duration.ts`) as worded in design change 6
    - New row R-42 after R-41 (line 108), worded as in design change 6, citing state.py lines 231–233 and numeric_state.py lines 229–255 at e8ded26
    - R-37 (line 103): replace "With `for: 0`, plain queue order decides." with "With `for: 0` no wait is started (R-42), so the case does not arise."
    - Pseudocode at lines 851 and 936: use `effectiveWaitMs(t.for)`
    - "Running actions" (lines 1058–1080): the `delay` branch continues when `a.duration` is 0; postcondition "`waiting` with exactly one pending delay timer of a non-zero `delay`"
    - Property 5 (line 1121): replace the `for: 0` sentence with "A trigger with `for: 0` behaves as a trigger without `for` (R-42), so the without-`for` rule applies to it."
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5_

  - [x] 6.2 Update `.kiro/specs/temporal-simulator/requirements.md`
    - Glossary A-ORD-2 (line 43) and criterion 8.4 (line 166): "up to its first non-zero `delay`"
    - 8.3 (line 165): "WHEN a `delay` action has a duration of zero, THE Simulator SHALL continue the Run inline to its next action without scheduling a timer, without yielding and without adding a trace step, following R-18."
    - 5.1 (line 118) and 6.5 (line 137): "with a `for:` greater than 0"
    - 6.2 (line 134): "without `for:` or with `for: 0`"
    - New criterion 5.9: "WHEN a `state` trigger with `for: 0` matches a transition, THE Simulator SHALL fire it exactly as the same trigger without `for:`, following R-42."
    - Traceability table: R-18 becomes "Verified (HA source) | 8.3"; add "R-42 | Verified (HA source) | 5.9, 6.2"
    - _Requirements: 2.1, 2.3, 2.4_

  - [x] 6.3 Update `.kiro/steering/ha-semantics.md` with HA source citations at commit e8ded26
    - `state` + `for` row (line 17): "`for: 0` behaves exactly like no `for:`" (state.py lines 231–233, `if not time_delta: call_action(); return`)
    - `numeric_state` row (line 18): "With `for: 0` the trigger fires as without `for`, after the armed check" (numeric_state.py lines 229–255)
    - "Delay and wait" (line 37): "A zero `delay` neither waits nor yields; the run continues with its next action" (script.py `_async_step_delay`, lines 1446–1457)
    - Cascade ordering (line 43): "A-ORD-2 (a run executes inline up to its first non-zero `delay`)"
    - Link each citation to the GitHub URL pinned to commit e8ded26fca255866f03899bc0e75f8c372c18ff9, as in the design's Overview table
    - _Requirements: 2.1, 2.3, 2.4_

  - [x] 6.4 Update `.kiro/steering/architecture-and-tech.md`
    - Line 67 (A-ORD-2): "a run executes inline (synchronously) up to its first non-zero `delay`". Change only this phrase
    - _Requirements: 2.1, 3.2_

  - [x] 6.5 Update the code comments in `src/sim/actions.ts` and `src/sim/simulator.ts`
    - `actions.ts` module header R-18 bullet (lines 14–17): "R-18 (verified, HA source): a `delay` of 0 neither waits nor yields; the run continues to its next action. A `delay` greater than 0 yields until `now + duration`; the caller schedules that timer." The `delayUntil` doc becomes "for a duration greater than 0"
    - `simulator.ts`: drop "R-18 for duration 0" (line 675); rewrite the `advanceRun` doc bullet (lines 646–648) and "up to its first `delay`" (line 636) to "first non-zero `delay`"; rewrite the header bullet (lines 18–19) as in design change 5. Keep the "Zero is valid (R-18)" comment on `isValidDuration`
    - Comment changes only. No behaviour change in this task
    - _Requirements: 2.1, 3.2_

  - [x] 6.6 Disclose the `for_stabilisation` gap for `for: 0` in `.kiro/steering/limitations.md` and the README
    - Add one sentence to `.kiro/steering/limitations.md`, "Assumptions to disclose" (next to the hysteresis and `for:` bullet, line 57), and one to the `README.md` "Limits and assumptions" section (the Assumptions list, lines 147–155). Suggested wording: "A trigger with `for: 0` behaves like a trigger without `for:`, but the `for:` stabilisation fix treats it as already having `for:` and does not patch it."
    - Follow the claims policy (`.kiro/steering/product.md`, `limitations.md`): no "safe", "guaranteed", "fixed" or "verified" wording, and no numbers
    - In the same README Assumptions list, "Cascade ordering (A-ORD)" bullet (line 152): change "A run executes synchronously up to its first `delay`" to "A run executes synchronously up to its first non-zero `delay`", matching task 6.4 and design change 6. Change only this phrase
    - Do not change `src/fix/templates/forStabilisation.ts`
    - _Requirements: 2.1, 3.2, 3.9_

- [x] 7. Re-verify the fix and the preservation baseline
  - [x] 7.1 Verify the bug condition exploration tests now pass
    - **Property 1: Expected Behavior** - Zero durations behave as absent
    - **IMPORTANT**: Re-run the SAME tests from task 1. Do not write new tests or change their assertions
    - Run `pnpm -F @hauntproof/engine exec vitest --run test/sim/bugfix-zero-durations.test.ts test/sim/bugfix-zero-durations.property.test.ts`
    - **EXPECTED OUTCOME**: all tests PASS, including (a), (b) and (c) that failed in task 1. Report the pass counts from the real output
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5_

  - [x] 7.2 Verify the preservation digest matches, then delete the scratch test
    - **Property 2: Preservation** - Absent and positive durations are unchanged
    - **IMPORTANT**: Re-run the SAME scratch test from task 2 with the same fixed seed. Do not change it
    - Run `pnpm -F @hauntproof/engine exec vitest --run test/sim/zz-zero-durations-baseline.scratch.test.ts`
    - **EXPECTED OUTCOME**: the digest equals the one recorded in task 2. Report both digests. If they differ, stop and report the difference; do not adjust the test
    - Delete `packages/engine/test/sim/zz-zero-durations-baseline.scratch.test.ts` and confirm with `git status --porcelain` that it is gone
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7_

  - [x] 7.3 Verify the pure-layer differential property still passes
    - **Property 2: Preservation** - Absent and positive durations are unchanged (pure layer)
    - **IMPORTANT**: Re-run the SAME differential property from task 2. Do not change it or its reference functions. It is kept in the working tree, not deleted
    - Run `pnpm -F @hauntproof/engine exec vitest --run test/sim/bugfix-zero-durations.property.test.ts -t "<the differential property's test name>"`
    - **EXPECTED OUTCOME**: the property PASSES on the fixed code, as it did in task 2. Report the pass result and the logged fast-check seed from the real output. If it fails, stop and report the counterexample; do not adjust the test
    - _Requirements: 3.3, 3.4, 3.5_

- [x] 8. Checkpoint - Run the final gates and report each result
  - Run `pnpm golden` and report the pass/fail counts. Quiet House shows 0 ghosts; Hollow House shows the lux feedback loop and the `single`-mode premature-off ghost
  - Run `pnpm -F @hauntproof/engine exec vitest --run test/sim/golden.test.ts` without `UPDATE_GOLDEN` (S2 and S3 golden traces are not part of `pnpm golden`)
  - Run `git status --porcelain -- fixtures packages/engine/test` and `git diff --stat -- fixtures` and confirm no golden or fixture file changed
  - Run the 1,000-run determinism gate: `pnpm -F @hauntproof/engine exec vitest --run test/sim/determinism.property.test.ts` (PB-3); report the result and the logged fast-check seed
  - Run the four M7 acceptance tests: `pnpm -F @hauntproof/engine exec vitest --run test/fix/acceptance.restartMode.test.ts test/fix/acceptance.motionClear.test.ts test/fix/acceptance.hysteresis.test.ts test/fix/acceptance.forStabilisation.test.ts`; confirm the `for:`-only lux fix is still reported as not fixed
  - Run `git status --porcelain -- validation` and `git diff --stat -- validation` and confirm each output is identical to the output recorded in task 2 (not that it is empty): this fix changed nothing under `validation/`, and R-18 and R-42 were not added to `validation/REPORT.md`. If either output differs, report both versions to the user; do not edit or revert any file under `validation/`
  - Run `pnpm verify` last (typecheck, then all tests)
  - Report each command with its real pass/fail output. Do not fill in any number by hand
  - Do not commit. Leave the changes in the working tree. Ask the user if questions arise
  - _Requirements: 3.11, 3.12, 3.13, 3.14_

## Notes

### Out of scope (not tasks)

This follows from the design and is not part of this fix.

- **Nothing under `validation/` is modified.** The `validation/` report lists register rows not validated against real HA (`.kiro/specs/ha-agreement/requirements.md` 15.6). R-18 and R-42 are not added to `validation/REPORT.md`, because that would touch the validation package and its claims tests. Task 8 confirms that `git status --porcelain -- validation` and `git diff --stat -- validation` match the outputs recorded in task 2.

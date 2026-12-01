# Implementation Plan: Fix and re-verify (M7, P0-08)

## Overview

Implementation is in TypeScript, as the design specifies. The work builds `packages/engine/src/fix/` in this order: types and constants first, then the pure foundations (input validation, YAML editing, diff, patched-IR check), then the three core templates and the proposal step, then re-verification (ghost identity, replay check, fresh explorations, verdict, verdict text, `reverifyFix`). After that come the Hollow House acceptance tests and a deterministic report built from real runs. The droppable `motion_clear_off` group comes last.

Scope rules that apply to every task:

- Source code goes only in `packages/engine/src/fix/`. The one edit outside it is the re-export block in `packages/engine/src/index.ts` (task 7.17). Do not edit `packages/engine/src/types.ts`, `src/sim/`, `src/env/`, `src/spec/`, `src/explore/`, `src/annotate/`, `src/parse/` or `apps/web/`. Read-only imports from them are allowed.
- Tests go in `packages/engine/test/fix/`. Property tests use fast-check with `fcConfig` from `packages/engine/test/helpers/fc.ts` (at least 100 runs, verbose, seed and path printed on failure). Each one carries the tag `Feature: fix-and-reverify, Property <n>: <text>`.
- If a property test fails: STOP. Report the failure, the fast-check seed and the shrunk counterexample to the user before changing any code or test.
- If an acceptance test result differs from the design: STOP. Report the actual result, the seeds and any shrunk counterexample to the user before changing anything. Do not change the test, the expected verdict, the budget or the seed.
- Never assert that a random generator produced at least one case of something. Cover such cases with fixed example tests and log generator counts for information only.
- No `Date.now()`, `performance`, `Math.random()`, DOM or network in `src/fix/`. The only `try/catch` is the one in `yamlEdit.ts` around the `yaml` library call.
- No task is optional.

## Tasks

- [x] 1. Set up the fix module types, constants and test generators
  - [x] 1.1 Create `src/fix/types.ts` and `src/fix/constants.ts`
    - In `types.ts`, define `TemplateName`, `FixInput`, `FixProgress`, `FixTarget`, `NotApplicable`, `FixProposal`, `ProposalEntry`, `FixReport`, `FixError`, `ProposeResult` and `ReverifyResult` exactly as in the design's Components and Interfaces section. Import the frozen types (`FixResult`, `FixTemplateId`, `ReverifyOutcome`, `ExploredBound`, `Finding`, `Counterexample`, `Budget`, `Assumptions`, `IR`, `Layout`, `Monitor`, `TraceStep`) from `../types` and never redefine them. Import `ExploreError` from `../explore`.
    - Define `FIX_INTERNAL_ERROR_PREFIX = "internal fix error"`.
    - In `constants.ts`, define `HYSTERESIS_MARGIN_LUX = 50`, `FOR_STABILISATION_MS = 60_000`, `FOR_STABILISATION_TEXT = "00:01:00"` and `FRESH_SEED_XOR = 0x7F4A7C15`.
    - _Requirements: 1.1, 1.2, 14.3, F-03, F-05, F-06, F-16_
  - [x] 1.2 Create shared fast-check generators in `test/fix/arbitraries.ts`
    - Write generators for automation YAML documents in legacy (`trigger`/`platform`/`service`) and modern (`triggers`/`trigger`/`action`) syntax, with and without comments, in all three input shapes (top-level list, single mapping, `automation:` key with a list).
    - Write generators for layouts with areas, lux sensors, motion sensors and lights (with and without `contributionLux`), for `Assumptions` with varied `ambientLux`, for `numeric_state` lux triggers with `above`/`below` on both sides of the hysteresis value, and for counterexample traces with flips caused by different triggers.
    - Export a `logCounts(label, counts)` helper that prints generator case counts for information only and never asserts on them.
    - _Requirements: 16.1, 16.7_

- [x] 2. Build input validation, YAML editing, diff and patched-IR checks
  - [x] 2.1 Implement `src/fix/input.ts`
    - Implement `irEqualIgnoringRanges`, which removes every `range`/`SourceRange` field and then deep-compares.
    - Implement `validateInput`. It checks in this order: `finding_not_in_findings` (1.6), then `finding_not_in_ir` naming the first missing id (1.4), then `source_mismatch` by comparing `parseAutomations(yaml)` with `ir` ignoring ranges (1.3). Errors are returned as values.
    - _Requirements: 1.3, 1.4, 1.6, 14.3_
  - [x] 2.2 Write unit tests for `validateInput` in `test/fix/input.test.ts`
    - Write one fixed example per error value, and a test showing that the validation order holds when several errors apply at once.
    - Write a test for `irEqualIgnoringRanges`: two IRs that differ only in source ranges compare equal, and IRs that differ in any other field compare unequal.
    - _Requirements: 1.3, 1.4, 1.6, 16.6_
  - [x] 2.3 Implement `src/fix/yamlEdit.ts`
    - Normalise `\r\n` to `\n` on input (D-FIX-1). Wrap `parseDocument` with a `LineCounter`. Detect the key style of a target automation (legacy vs modern). Provide document-level edit helpers: set a mapping key, add a key to a trigger node, replace a scalar, and remove or append sequence items.
    - Put the only `try/catch` in `src/fix/` directly around the `yaml` edit/serialise call. It returns `{ code: "internal", message }` with a message starting with `FIX_INTERNAL_ERROR_PREFIX`.
    - _Requirements: 6.1, 6.2, 6.3, 6.6, F-12_
  - [x] 2.4 Write unit tests for `yamlEdit.ts` in `test/fix/yamlEdit.test.ts`
    - Test that CRLF input round-trips to LF output. Test that the Hollow House file serialises back byte-for-byte after LF normalisation. Test key-style detection on legacy and modern fixtures.
    - Trigger the `internal` error through an injected throwing operation and assert the prefix.
    - _Requirements: 6.1, 6.3, 6.6, 16.6_
  - [x] 2.5 Implement `src/fix/diff.ts`
    - Implement `computeDiff(original, patched)`: a Myers line diff that emits a unified diff with headers `--- a/automations.yaml` / `+++ b/automations.yaml`, hunk headers `@@ -<old start>,<old count> +<new start>,<new count> @@`, 1-based line numbers and 3 context lines. The output must be readable by the algorithm in `apps/web/src/features/fixes/applyDiff.ts`, which this task reads but does not edit.
    - _Requirements: 7.1, 7.2, 7.3, F-13_
  - [x] 2.6 Write unit tests for `computeDiff` in `test/fix/diff.test.ts`
    - Fixed examples: a single-line change, an insertion at the start of the file, a deletion at the end of the file, two hunks that merge because their context overlaps, and identical texts (empty diff).
    - Re-implement or copy the `applyUnifiedDiff` algorithm into the test helper without importing from `apps/web`, then assert that applying each diff reproduces the patched text.
    - _Requirements: 7.1, 7.2, 7.3, 7.4_
  - [x] 2.7 Implement `src/fix/patchedIr.ts`
    - Implement `comparePatchedIr(originalIr, expectedEditIr, patchedIr, templateName)`. It returns `patch_mismatch` naming the first differing automation id when the automations differ ignoring ranges, or when `patchedIr` has an error diagnostic that `originalIr` does not have.
    - _Requirements: 6.4, 6.5, F-14_
  - [x] 2.8 Write unit tests for `comparePatchedIr` in `test/fix/patchedIr.test.ts`
    - Fixed examples: equal IRs return ok; a changed automation returns `patch_mismatch` with that automation's id; a new error diagnostic returns `patch_mismatch`; an error diagnostic already present in the original IR is not reported.
    - _Requirements: 6.5, 16.6_

- [x] 3. Checkpoint: foundations
  - Run `pnpm -F @hauntproof/engine test` and ensure all tests pass. Ask the user if questions arise.

- [x] 4. Implement the three core templates
  - [x] 4.1 Create `src/fix/templates/registry.ts` and `src/fix/text.ts`
    - In `registry.ts`, define the `Template` interface. Its members are `name`, `frozenId`, `propose(ctx)` returning a `ProposalEntry` or `{ error }`, and `editIr(ir, target)` producing the Expected_Edit_IR.
    - Also in `registry.ts`, define `TemplateCtx` and the shared target-selection helper: first matching automation in `involvedAutomationIds` order, then lowest trigger index, with only involved automations as candidates. Export an empty `TEMPLATE_ORDER` placeholder for now; task 5.1 fills it.
    - In `text.ts`, define the banned-word list (`safe`, `proves`, `proven`, `guaranteed`), a `checkBannedWords` guard, and helpers that render ids and HA keys verbatim.
    - _Requirements: 2.3, 2.4, 8.4, 13.7, F-10_
  - [x] 4.2 Implement `src/fix/templates/restartMode.ts`
    - Applicability: an involved automation in `single` mode (or `queued`/`parallel` approximated as single) with at least one `delay` action. Return Not_Applicable when the mode is already `restart`, with a reason saying so, and when no involved automation matches, naming the rule.
    - Edit: set or add `mode: restart` on the target.
    - When the counterexample trace has an `ignored_already_running` `CausalLink` for the target, cite that step index in the rationale.
    - Add the fixed rationale and assumes strings to `text.ts`, including the caveat "may cut a sequence short that should finish". Set `template: "restart_mode"`.
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 8.1, 8.2, 8.3, F-08_
  - [x] 4.3 Write unit tests for `restart_mode` in `test/fix/restartMode.test.ts`
    - Write an applicability table over the `single`, `restart`, `queued` and `parallel` modes, with and without a `delay` action.
    - Test that the rationale cites the ignored-run step index when the trace has one and omits the citation when it does not. Test the mode-already-restart reason and the no-match reason.
    - _Requirements: 3.1, 3.3, 3.4, 16.6_
  - [x] 4.4 Implement `src/fix/templates/hysteresis.ts`
    - Applicability: a `numeric_state` trigger with an `above` value on an Area lux sensor, in an involved automation that has a `light.turn_off` action on a light in the same Area.
    - Compute `Highest_Ambient_Lux + Area_Light_Sum + HYSTERESIS_MARGIN_LUX`. Read `Highest_Ambient_Lux` (with its level name) from the input `Assumptions`. Compute `Area_Light_Sum` with `effectiveContribution` over every light in the Area.
    - Return Not_Applicable when the current `above` is at or above the computed value (the reason states both thresholds), and when an existing `below` is at or below the computed value (the reason says the range would be empty).
    - Edit: set `above` to the computed value. Add the rationale and assumes strings to `text.ts`. The assumes list includes the margin, the highest ambient level and its name, each light's contribution, and the caveat "depends on the modelled contribution; real sensors and other lights may differ". Set `template: "hysteresis"`.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 8.1, 8.2, 8.3, F-04, F-05_
  - [x] 4.5 Write property test for hysteresis in `test/fix/hysteresis.property.test.ts`
    - **Property 7: Hysteresis threshold and applicability**
    - **Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.6**
    - Use fast-check with `fcConfig` so the seed and path print on failure. Log the counts of applicable and not-applicable cases for information only.
    - If this property fails: STOP and report the failure, the seed and the shrunk counterexample to the user before changing anything.
  - [x] 4.6 Write unit tests for hysteresis in `test/fix/hysteresis.test.ts`
    - Fixed examples: each Not_Applicable reason (threshold already high enough, empty range, no matching trigger); a layout light without `contributionLux` uses `Assumptions.defaultLightContributionLux`; the Hollow House living room computes 600 + 350 + 50 = 1000.
    - _Requirements: 4.3, 4.5, 4.6, 4.7, 15.7, 16.6_
  - [x] 4.7 Implement `src/fix/templates/oscillation.ts` and `src/fix/templates/forStabilisation.ts`
    - In `oscillation.ts`, find every `state`/`numeric_state` trigger of an involved automation whose `CausalLink` appears on two or more Automation_Flips (`isAutomationFlip` from `src/spec/timeline.ts`) of the Oscillating_Entity in the counterexample trace.
    - In `forStabilisation.ts`, return Not_Applicable for a non-poltergeist finding (the reason says the template targets flapping devices), when no oscillating trigger exists, and when every oscillating trigger already has a `for:`. Each reason names its case.
    - Edit: add `for: "00:01:00"` to every oscillating trigger that has no `for:`, in the target's key style.
    - Add the rationale and assumes strings to `text.ts`. The rationale says that adding `for:` often only slows a loop and that re-verification checks it with the window-independent loop check. Set `template: "for_stabilisation"`.
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 8.1, 8.2, 8.3, F-06, F-07_
  - [x] 4.8 Write property test for oscillating-trigger selection in `test/fix/oscillation.property.test.ts`
    - **Property 8: Oscillating-trigger selection for `for_stabilisation`**
    - **Validates: Requirements 5.1, 5.2, 5.3, 5.4**
    - Use fast-check with `fcConfig` so the seed and path print on failure. Log the selected-trigger counts for information only.
    - If this property fails: STOP and report the failure, the seed and the shrunk counterexample to the user before changing anything.
  - [x] 4.9 Write property test for written durations in `test/fix/durations.property.test.ts`
    - **Property 18: Written durations round-trip through the parser**
    - **Validates: Requirements 5.2, 17.2**
    - Parse each automation that `for_stabilisation` patched and check that its `for:` milliseconds equal the Expected_Edit_IR value. Use fast-check with `fcConfig` so the seed and path print on failure.
    - If this property fails: STOP and report the failure, the seed and the shrunk counterexample to the user before changing anything.
  - [x] 4.10 Write unit tests for `for_stabilisation` in `test/fix/forStabilisation.test.ts`
    - Fixed examples: each Not_Applicable reason; the motion trigger that fired once is not patched; the rationale contains the "often only slows a loop" wording and the loop-check sentence.
    - _Requirements: 5.3, 5.4, 5.5, 16.6_

- [x] 5. Implement the proposal step and its properties
  - [x] 5.1 Implement `src/fix/propose.ts` and fill `TEMPLATE_ORDER`
    - Set `TEMPLATE_ORDER = [restartMode, hysteresis, forStabilisation]` in `registry.ts`. Keep it as a plain array so that task 12.2 can append `motionClearOff` without touching the other entries.
    - `proposeFixes(input)` does the following:
      - Runs `validateInput` first.
      - For each template, in order: propose the edit, produce Patched_YAML through `yamlEdit.ts`, set Patched_IR to `parseAutomations(Patched_YAML)`, compare it with `editIr` through `comparePatchedIr`, compute the diff, and fill rationale and assumes.
      - Returns one entry per template.
      - Returns `{ ok: false, error }` only for `patch_mismatch` or `internal`.
    - Store Patched_YAML and Patched_IR in the proposal.
    - _Requirements: 1.2, 2.1, 2.2, 2.4, 2.5, 6.1, 6.4, 6.5, 6.7, 7.1, 8.1, 8.2, F-02, F-11, F-14_
  - [x] 5.2 Write property test for the patch round trip in `test/fix/patch.roundtrip.property.test.ts`
    - **Property 1: Patch round trip to the intended IR**
    - **Validates: Requirements 3.2, 4.2, 5.2, 6.1, 6.4, 16.1, 17.2**
    - Use fast-check with `fcConfig` so the seed and path print on failure. Log the applicable count per template for information only.
    - If this property fails: STOP and report the failure, the seed and the shrunk counterexample to the user before changing anything.
  - [x] 5.3 Write property test for comment preservation in `test/fix/patch.comments.property.test.ts`
    - **Property 2: Comments survive patching**
    - **Validates: Requirements 6.2, 16.2**
    - Use fast-check with `fcConfig` so the seed and path print on failure.
    - If this property fails: STOP and report the failure, the seed and the shrunk counterexample to the user before changing anything.
  - [x] 5.4 Write property test for key style in `test/fix/patch.keystyle.property.test.ts`
    - **Property 3: Edits use the target's key style**
    - **Validates: Requirements 6.3**
    - Use fast-check with `fcConfig` so the seed and path print on failure.
    - If this property fails: STOP and report the failure, the seed and the shrunk counterexample to the user before changing anything.
  - [x] 5.5 Write property test for the diff round trip in `test/fix/diff.property.test.ts`
    - **Property 4: Diff round trip and line numbering**
    - **Validates: Requirements 7.1, 7.2, 7.3, 7.4, 16.3**
    - Use the test-local `applyUnifiedDiff` copy from task 2.6. Use fast-check with `fcConfig` so the seed and path print on failure.
    - If this property fails: STOP and report the failure, the seed and the shrunk counterexample to the user before changing anything.
  - [x] 5.6 Write property test for idempotence in `test/fix/idempotence.property.test.ts`
    - **Property 5: Idempotence of each template**
    - **Validates: Requirements 2.5, 16.4**
    - Use fast-check with `fcConfig` so the seed and path print on failure.
    - If this property fails: STOP and report the failure, the seed and the shrunk counterexample to the user before changing anything.
  - [x] 5.7 Write property test for proposal entries in `test/fix/proposal.property.test.ts`
    - **Property 6: Proposal entries are complete, ordered, and scoped**
    - **Validates: Requirements 2.1, 2.3, 2.4**
    - Use fast-check with `fcConfig` so the seed and path print on failure.
    - If this property fails: STOP and report the failure, the seed and the shrunk counterexample to the user before changing anything.
  - [x] 5.8 Write property test for rationale and assumes content in `test/fix/text.property.test.ts`
    - **Property 10: Rationale and assumes content**
    - **Validates: Requirements 8.1, 8.2, 8.3, 8.4**
    - Use fast-check with `fcConfig` so the seed and path print on failure.
    - If this property fails: STOP and report the failure, the seed and the shrunk counterexample to the user before changing anything.
  - [x] 5.9 Write unit tests for `proposeFixes` in `test/fix/propose.test.ts`
    - Test that validation errors return before any template runs.
    - Test `patch_mismatch` through an injected faulty template whose `editIr` disagrees with its YAML edit.
    - Test that a template whose rule matches nothing returns a Not_Applicable reason naming the rule.
    - On the Hollow House lux-loop and hallway-phantom findings, test that each applicable patch changes only the intended lines (F-12).
    - _Requirements: 1.3, 1.4, 1.6, 2.2, 6.5, 16.6, F-12_

- [x] 6. Checkpoint: proposal step
  - Run `pnpm -F @hauntproof/engine test` and ensure all tests pass. Ask the user if questions arise.

- [x] 7. Implement re-verification
  - [x] 7.1 Implement `src/fix/identity.ts`
    - Compute `Ghost_Identity` from a `Finding` id (class before the first `:`, entity after `@`). Compute it from a `Violation` through the explorer key table (`src/explore/keys.ts`) and `ghostClassOf`.
    - Treat any poltergeist key (`spec:<i>`, `oscillation`, `loop`) on the same entity as the same identity.
    - _Requirements: 11.1, 11.2, F-17_
  - [x] 7.2 Write property test for ghost identity in `test/fix/identity.property.test.ts`
    - **Property 12: Ghost identity is well defined**
    - **Validates: Requirements 11.1, 11.2**
    - Use fast-check with `fcConfig` so the seed and path print on failure.
    - If this property fails: STOP and report the failure, the seed and the shrunk counterexample to the user before changing anything.
  - [x] 7.3 Implement `src/fix/replayCheck.ts`
    - Build a `RunEnv` from Patched_IR and the input monitors, layout and assumptions. Call `executeRun(env, counterexample.seed, { kind: "target", key: SENTINEL }, counterexample.commands)` with a sentinel key that cannot occur (D-FIX-2).
    - Feed the trace to a fresh `createLoopCheck()`. Classify the candidate violations by `Ghost_Identity`.
    - Compute `Replay_Divergence` as the first trace step that differs from `counterexample.trace`, or `null` when none differs.
    - Map an `executeRun` error outcome to `replay_failed` carrying the rejection code.
    - _Requirements: 9.1, 9.2, 9.3, 9.5, 9.6, 9.7, F-19_
  - [x] 7.4 Write property test for replay on the unpatched IR in `test/fix/replay.property.test.ts`
    - **Property 14: Replay reproduces the original on the unpatched IR**
    - **Validates: Requirements 9.1, 9.3, 9.6**
    - Generate planted houses in `test/fix/arbitraries.ts`, or reuse planted-house generators already exported from `test/helpers`. Explore each house to a finding, then run the replay check with Original_IR. Use fast-check with `fcConfig` so the seed and path print on failure. Log the number of houses with a finding for information only.
    - If this property fails: STOP and report the failure, the seed and the shrunk counterexample to the user before changing anything.
  - [x] 7.5 Write unit tests for the replay check in `test/fix/replayCheck.test.ts`
    - Fixed examples: on the Hollow House, the `for:` patch on the lux-loop counterexample reports a non-null divergence; `replay_failed` is returned for a patched IR that the simulator rejects; a replay with no matching identity returns `no_violation_in_bound`.
    - _Requirements: 9.3, 9.5, 9.6, 9.7, 16.6_
  - [x] 7.6 Implement `src/fix/explorations.ts`
    - Implement `freshSeed(base, j) = segmentSeed((base ^ FRESH_SEED_XOR) | 0, j)` and the Reverify_Seeds `[Budget.seed, freshSeed(1), freshSeed(2), freshSeed(3)]`.
    - Run four `explore` calls on Patched_IR with the full budget and the injected clock. Map an explorer error to `explore_failed` carrying the error and the seed.
    - Aggregate `ExploredBound` per F-20: summed `sequences`, concatenated `seeds`, `maxCommands` from the budget, `timedOut` true if any exploration timed out.
    - Fan in progress as summed sequences, current seed index, and `4 × numRuns` total.
    - _Requirements: 10.1, 10.2, 10.3, 10.5, 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, F-15, F-16, F-20_
  - [x] 7.7 Write property test for bound aggregation in `test/fix/bound.property.test.ts`
    - **Property 15: Explored-bound aggregation**
    - **Validates: Requirements 12.1, 12.2, 12.4, 12.5**
    - Use fast-check with `fcConfig` so the seed and path print on failure.
    - If this property fails: STOP and report the failure, the seed and the shrunk counterexample to the user before changing anything.
  - [x] 7.8 Write unit tests for explorations in `test/fix/explorations.test.ts`
    - Pin the fresh seeds for base 42: `247599964`, `160894484`, `-889320678`.
    - Clock fan-out example: each exploration receives the clock and its own `timeoutMs`. No-clock example: every exploration runs its full `numRuns`. Progress summing example.
    - Test that `explore_failed` carries the seed that failed.
    - _Requirements: 10.2, 10.5, 12.3, 12.5, 12.6, 16.6_
  - [x] 7.9 Implement `combineVerdict` in `src/fix/verdict.ts`
    - Classify re-verification findings as Pre_Existing_Ghosts (identity among Original_Findings, or reproduced by running their commands on Original_IR) or New_Ghosts.
    - Apply the F-18 precedence `ghost_persists` > `new_ghost_introduced` > `no_violation_in_bound` to the replay check plus the fresh explorations (Verdict) and to the fresh explorations alone (Fresh_Outcome).
    - Choose the carried counterexample per 11.6 and 11.7. Set `replayedOriginal` per 9.3, 9.4 and 9.5.
    - _Requirements: 9.4, 10.4, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 11.9, F-17, F-18_
  - [x] 7.10 Write property test for verdict combination in `test/fix/verdict.property.test.ts`
    - **Property 13: Verdict combination and precedence**
    - **Validates: Requirements 10.4, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 11.9**
    - Use fast-check with `fcConfig` so the seed and path print on failure.
    - If this property fails: STOP and report the failure, the seed and the shrunk counterexample to the user before changing anything.
  - [x] 7.11 Write unit tests for verdict precedence in `test/fix/verdict.test.ts`
    - Write one fixed example per F-18 combination: the original persists in the replay only, in a fresh exploration only, or in both; a new ghost with the original gone; only pre-existing ghosts; no findings.
    - Test that the carried counterexample is the replay's when the replay shows the ghost, and otherwise the first fresh finding's.
    - _Requirements: 11.4, 11.6, 11.7, 11.8, 16.6_
  - [x] 7.12 Implement `verdictText` in `src/fix/verdict.ts`
    - Write the fixed sentences of Requirement 13.1, 13.2 and 13.4 with N, K and S filled in. Add the minutes-and-seconds period between the last two same-state flips of the Oscillating_Entity for a poltergeist that persists. Append the time-limit sentence and the pre-existing-ghost sentence when they apply.
    - Run every rendered text through `checkBannedWords`.
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7_
  - [x] 7.13 Write property test for verdict text shape in `test/fix/verdictText.property.test.ts`
    - **Property 16: Verdict text is a bound in the required shape**
    - **Validates: Requirements 13.1, 13.2, 13.3, 13.4, 13.5, 13.6**
    - Use fast-check with `fcConfig` so the seed and path print on failure.
    - If this property fails: STOP and report the failure, the seed and the shrunk counterexample to the user before changing anything.
  - [x] 7.14 Write property test for banned words in `test/fix/bannedWords.property.test.ts`
    - **Property 11: No banned words in any rendered text**
    - **Validates: Requirements 13.7**
    - Render every template in `TEMPLATE_ORDER` and the verdict text with arbitrary and adversarial field values. Also add a fixed scan of every string literal in `src/fix/`. Use fast-check with `fcConfig` so the seed and path print on failure.
    - If this property fails: STOP and report the failure, the seed and the shrunk counterexample to the user before changing anything.
  - [x] 7.15 Implement `src/fix/reverify.ts`
    - `reverifyFix(input, proposal)` runs these steps in order:
      - `resolveBudget` first; on rejection, return `invalid_budget` with the explorer's field and start no run.
      - The replay check.
      - The four fresh explorations.
      - `combineVerdict` and `verdictText`.
    - Build the frozen `FixResult` (with `assumptions` copied from the input) and the `FixReport`: `templateName`, `patchedYaml`, `freshOutcome`, `replayDivergence`, pre-existing and new ghost lists, `verdictText`, `reverifySeeds`, `originalSeed` and `originalPath`.
    - _Requirements: 1.2, 1.5, 6.7, 8.5, 9.1, 10.1, 11.5, 14.1, 14.3, 14.4_
  - [x] 7.16 Write unit tests for `reverifyFix` in `test/fix/reverify.test.ts`
    - Test `invalid_budget` for each budget field the explorer rejects, and assert through a spy progress callback that no exploration starts.
    - Test that the report records the reverify seeds and the counterexample seed and path, and that `FixResult.assumptions` equals the input assumptions.
    - _Requirements: 1.5, 8.5, 14.4, 16.6_
  - [x] 7.17 Wire the public surface in `src/fix/index.ts` and `packages/engine/src/index.ts`
    - In `src/fix/index.ts`, export `proposeFixes`, `reverifyFix`, `FIX_INTERNAL_ERROR_PREFIX` and the M7 types.
    - Add the single re-export block to `packages/engine/src/index.ts`: `export { ... } from "./fix"` and `export type { ... } from "./fix"`. This is the only edit outside `src/fix/`.
    - Add `test/fix/exports.test.ts`, asserting the exports resolve from `@hauntproof/engine`'s entry point.
    - _Requirements: 1.2_
  - [x] 7.18 Write property test for determinism in `test/fix/determinism.property.test.ts`
    - **Property 17: Determinism**
    - **Validates: Requirements 14.1**
    - Use small generated houses and a small budget with no clock. Call `proposeFixes` and `reverifyFix` twice and deep-compare the results. Use fast-check with `fcConfig` so the seed and path print on failure.
    - If this property fails: STOP and report the failure, the seed and the shrunk counterexample to the user before changing anything.
  - [x] 7.19 Write the purity source scan in `test/fix/purity.test.ts`
    - Assert that no file in `src/fix/` uses `Date.now`, `performance`, `Math.random`, `window`, `document`, `fetch` or `XMLHttpRequest`.
    - Assert that no file has a `throw` statement, and that `yamlEdit.ts` has the only `catch`.
    - Assert that no file in `src/fix/` imports from `apps/web`.
    - _Requirements: 14.2, 14.3_

- [x] 8. Checkpoint: re-verification
  - Run `pnpm -F @hauntproof/engine test` and ensure all tests pass. Ask the user if questions arise.

- [x] 9. Hollow House acceptance tests
  - [x] 9.1 Create the acceptance helper in `test/fix/hollowHouse.helpers.ts`
    - Load the Hollow House YAML, spec and layout from `fixtures/samples/`. Run `explore` with seed 42, the default budget and no clock.
    - Select each Original_Finding by matching the `expected.json` entry's `ghostClass`, `monitorSentence` and `involvedAutomationIds` against the Finding's `ghostClass`, `violation.sentence` and `involvedAutomationIds`.
    - Build the `FixInput`, and provide a logger that prints the seed and counterexample path of every Fix_Report.
    - _Requirements: 15.4, 15.5, 15.6, F-02_
  - [x] 9.2 Write the acceptance test: lux loop + `for_stabilisation` gives `ghost_persists`
    - In `test/fix/acceptance.forStabilisation.test.ts`, propose fixes for the lux-loop finding, re-verify the `for_stabilisation` proposal, and assert Verdict `ghost_persists`. This test covers MWP-10c and release blocker 4.
    - If the result differs from the design: STOP and report the actual result, the reverify seeds and any shrunk counterexample to the user before changing anything. Do not change the test.
    - _Requirements: 15.1, 15.4, 15.5, 15.6_
  - [x] 9.3 Write the acceptance test: lux loop + `hysteresis` gives `no_violation_in_bound`
    - In `test/fix/acceptance.hysteresis.test.ts`, assert that the new `above` for `sensor.living_room_lux` equals 600 + 350 + `HYSTERESIS_MARGIN_LUX` (1000), and that the Verdict is `no_violation_in_bound` with the hallway phantom listed as a pre-existing ghost.
    - If the result differs from the design: STOP and report the actual result, the reverify seeds and any shrunk counterexample to the user before changing anything. Do not change the test.
    - _Requirements: 15.2, 15.4, 15.5, 15.6, 15.7_
  - [x] 9.4 Write the acceptance test: hallway phantom + `restart_mode` gives `ghost_persists`
    - In `test/fix/acceptance.restartMode.test.ts`, assert Verdict `ghost_persists`, matching `expectedFixOutcomes[].expectedReverification` in `fixtures/samples/expected.json`. Read `expected.json`; do not edit it.
    - If the result differs from the design: STOP and report the actual result, the reverify seeds and any shrunk counterexample to the user before changing anything. Do not change the test.
    - _Requirements: 15.3, 15.4, 15.5, 15.6_

- [x] 10. Write the deterministic Hollow House fix report from real runs
  - Create `test/fix/hollowHouse.report.test.ts` and a pure `buildFixReport(...)` helper in `test/fix/report.ts`. The helper uses the task 9.1 helper and real `proposeFixes`/`reverifyFix` runs with seed 42, the default budget and no clock.
  - For each core fix (`for_stabilisation` on the lux loop, `hysteresis` on the lux loop, `restart_mode` on the hallway phantom), print a deterministic plain-text/JSON block to stdout with:
    - the verdict;
    - the explored bound (`sequences`, `maxCommands`, `timedOut`);
    - the `replayedOriginal` outcome.
  - For the `for_stabilisation` fix, also print the virtual time of every flip of `light.living_room` in the replay-check trace. Call `replayCheck.ts` directly if the `FixResult` does not carry that trace.
  - For the `hysteresis` fix, also print the full `FixResult.diff`, the "Why this might work" text (`rationale`) and the "What it assumes" text (`assumes`).
  - The test builds the report twice and asserts both builds are equal. It asserts nothing about specific numbers beyond what tasks 9.2 to 9.4 already assert. Every printed value comes from the run; none is typed in by hand.
  - Command to view the report: `pnpm -F @hauntproof/engine exec vitest --run test/fix/hollowHouse.report.test.ts`.
  - _Requirements: 7.1, 8.1, 8.2, 12.1, 12.2, 12.4, 13.3, 14.1, 14.4, 15.5_

- [x] 11. Checkpoint: core feature complete
  - Run `pnpm -F @hauntproof/engine test` and ensure all tests pass, including the acceptance tests and the report test. Ask the user if questions arise.

- [x] 12. Motion-clear template (`motion_clear_off`, optional group, built last, droppable as a whole)
  - [x] 12.1 Implement `src/fix/templates/motionClearOff.ts`
    - Applicability: an involved automation with a `state` trigger `to: "on"` on an Area motion sensor whose action list ends with a fixed `delay` followed by `light.turn_off`/`switch.turn_off` on entities an earlier `turn_on` in the same automation turned on.
    - Return Not_Applicable for a single-mapping document, with a reason saying a new automation cannot be appended to a single mapping.
    - Edit: remove the final `delay` and `turn_off`. Append a new automation at the end of the list in the target's key style, with `id: <target id>-motion-clear-off` (adding `-2`, `-3` and so on while the id is taken), `mode: single`, a `state` trigger on the same sensor `to: "off"` with `for:` equal to the removed delay, and the removed `turn_off`.
    - Add the rationale and assumes strings to `text.ts`. The assumes list says the motion sensor reports `off` when the area is empty and that the hold duration equals the removed delay.
    - Set `template: "for_stabilisation"` and `templateName: "motion_clear_off"`.
    - _Requirements: 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 6.3, 8.1, 8.2, F-03, F-09_
  - [x] 12.2 Register `motionClearOff` as the last entry of `TEMPLATE_ORDER` in `src/fix/templates/registry.ts`
    - Change no other entry. Update the proposal-order expectations in the task 5.7 and 5.9 tests to include the fourth entry.
    - _Requirements: 2.1_
  - [x] 12.3 Write property test for motion-clear applicability in `test/fix/motionClear.property.test.ts`
    - **Property 9: Motion-clear applicability**
    - **Validates: Requirements 17.1**
    - Use fast-check with `fcConfig` so the seed and path print on failure. Log the counts of applicable and inapplicable cases for information only.
    - If this property fails: STOP and report the failure, the seed and the shrunk counterexample to the user before changing anything.
  - [x] 12.4 Extend the template generators and Property 3 to cover `motion_clear_off`
    - Add motion-clear-applicable automations to `test/fix/arbitraries.ts`, so Properties 1, 2, 4, 5, 6, 10, 11 and 18 also run on `motion_clear_off`.
    - Extend `test/fix/patch.keystyle.property.test.ts` to check the key style of the appended automation.
    - If any of these properties fails: STOP and report the failure, the seed and the shrunk counterexample to the user before changing anything.
    - _Requirements: 6.3, 16.1, 16.2, 16.3, 16.4, 17.2_
  - [x] 12.5 Write unit tests for `motion_clear_off` in `test/fix/motionClearOff.test.ts`
    - Fixed examples: the id collision suffixes `-2` and `-3`; the single-mapping Not_Applicable reason; `FixResult.template === "for_stabilisation"` with `templateName === "motion_clear_off"`; the assumes text; on the Hollow House, the hallway patch changes only the intended lines and appended automation ids do not shift other automations' ids.
    - _Requirements: 17.3, 17.4, 17.5, 17.6, 16.6, F-09_
  - [x] 12.6 Write the acceptance test: hallway phantom + `motion_clear_off` gives `no_violation_in_bound`
    - In `test/fix/acceptance.motionClear.test.ts`, use the task 9.1 helper with seed 42, the default budget and no clock. Assert Verdict `no_violation_in_bound`. Assert that the lux-loop finding, if found during this re-verification, is listed as a Pre_Existing_Ghost and not as a New_Ghost.
    - Log the seed and counterexample path.
    - If the result differs from the design: STOP and report the actual result, the reverify seeds and any shrunk counterexample to the user before changing anything. Do not change the test.
    - _Requirements: 18.1, 18.2, 15.4, 15.5, 15.6_
  - [x] 12.7 Extend the Hollow House report with the `motion_clear_off` fix
    - Add a block to `test/fix/report.ts` for the hallway phantom with `motion_clear_off`, containing the verdict, explored bound (`sequences`, `maxCommands`, `timedOut`) and `replayedOriginal`, all from the real run.
    - _Requirements: 12.1, 12.2, 12.4, 14.4, 18.1_

- [x] 13. Final checkpoint
  - Run `pnpm -F @hauntproof/engine test`, `pnpm -F @hauntproof/web test` and `pnpm verify` (typecheck, then all tests). Ensure all pass. Ask the user if questions arise.

## Notes

- No task is optional. Property tests and unit tests are required.
- Task 12 is the droppable `motion_clear_off` group. To drop it: skip task 12, keep `TEMPLATE_ORDER` at three entries, and leave out the fourth report block. No earlier task depends on it.
- Acceptance verdicts are observed engine outputs recorded in the design, not guarantees. A divergence is a release-blocker signal to report, not to tune away.
- The report in task 10 (and 12.7) prints only values produced by real runs, so it can feed the README or video without invented numbers.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "2.1", "2.3", "2.5"] },
    { "id": 2, "tasks": ["2.2", "2.4", "2.6", "2.7"] },
    { "id": 3, "tasks": ["2.8"] },
    { "id": 4, "tasks": ["3"] },
    { "id": 5, "tasks": ["4.1"] },
    { "id": 6, "tasks": ["4.2"] },
    { "id": 7, "tasks": ["4.3", "4.4"] },
    { "id": 8, "tasks": ["4.5", "4.6", "4.7"] },
    { "id": 9, "tasks": ["4.8", "4.9", "4.10"] },
    { "id": 10, "tasks": ["5.1"] },
    { "id": 11, "tasks": ["5.2", "5.3", "5.4", "5.5", "5.6", "5.7", "5.8", "5.9"] },
    { "id": 12, "tasks": ["6"] },
    { "id": 13, "tasks": ["7.1", "7.6"] },
    { "id": 14, "tasks": ["7.2", "7.3", "7.7", "7.8", "7.9"] },
    { "id": 15, "tasks": ["7.4", "7.5", "7.10", "7.11", "7.12"] },
    { "id": 16, "tasks": ["7.13", "7.14", "7.15"] },
    { "id": 17, "tasks": ["7.16", "7.17"] },
    { "id": 18, "tasks": ["7.18", "7.19"] },
    { "id": 19, "tasks": ["8"] },
    { "id": 20, "tasks": ["9.1"] },
    { "id": 21, "tasks": ["9.2", "9.3", "9.4"] },
    { "id": 22, "tasks": ["10"] },
    { "id": 23, "tasks": ["11"] },
    { "id": 24, "tasks": ["12.1"] },
    { "id": 25, "tasks": ["12.2", "12.3"] },
    { "id": 26, "tasks": ["12.4", "12.5"] },
    { "id": 27, "tasks": ["12.6", "12.7"] },
    { "id": 28, "tasks": ["13"] }
  ]
}
```

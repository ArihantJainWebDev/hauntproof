# Requirements Document

## Introduction

Fix and re-verify is milestone M7 in `docs/planning/08_IMPLEMENTATION_ROADMAP.md` and scope item P0-08 in `docs/planning/04_FINAL_MVP_SCOPE_AND_TIME_BUDGET.md`. For a finding from the explorer (M4), the Fix_Engine proposes deterministic fix templates, patches the user's automation YAML text (keeping comments), shows the change as a diff with source line numbers, and states in fixed text why the fix might work and what it assumes. The Reverifier then checks the patched automations: it replays the stored counterexample on the patched IR and runs fresh explorations with the same budget, with the window-independent loop check active on every run. The result is one of "no violation in the explored bound", "ghost persists" or "new ghost introduced", always reported with the explored bound and never as a proof.

Sources: `docs/planning/03_FINAL_TECHNICAL_ARCHITECTURE.md` §3.3 and §3.6; `docs/planning/02_FINAL_PRODUCT_REQUIREMENTS.md` MWP-9, MWP-10 and REQ-F1; `docs/planning/05_UI_UX_DESIGN_SPECIFICATION.md` screen 3 ("Fix and verify"); `docs/planning/07` PB-13 (via the testing-and-security steering file); the frozen `FixResult`, `FixTemplateId`, `ReverifyOutcome`, `ExploredBound`, `Finding`, `Counterexample`, `Budget` and `Assumptions` types in `packages/engine/src/types.ts`; `explore`, `replay`, `createLoopCheck` and `isLoopCheckViolation` in `packages/engine/src/explore/`; `areaLux`, `effectiveContribution` and `DEFAULT_ASSUMPTIONS` in `packages/engine/src/env/`; `parseAutomations` in `packages/engine/src/parse/`; `fixtures/samples/expected.json`; `apps/web/src/services/types.ts` (`FixService`) and `apps/web/src/features/fixes/applyDiff.ts` (the diff format the web app already applies).

### Constraints

- Code lives in `packages/engine/src/fix/`. Tests live in `packages/engine/test/fix/`. The only edit outside `src/fix/` is the re-export block in `packages/engine/src/index.ts`.
- This feature does not change `packages/engine/src/types.ts`, `src/sim/`, `src/env/`, `src/spec/`, `src/explore/`, `src/annotate/`, `src/parse/` or `apps/web/`. It imports from them (F-19 covers read-only imports of explorer internals).
- Pure TypeScript. No `Date.now()`, `Math.random()`, DOM or network in `src/fix/`. Time comes only from the clock the caller injects, passed through to the explorer. Expected failures are returned as values. The only allowed catch is directly around a `yaml` library call that throws for an expected reason; unexpected errors there are reported with a `FIX_INTERNAL_ERROR_PREFIX`.
- No LLM anywhere. All text ("Why this might work", "What it assumes", verdict text) comes from fixed templates filled with computed values.
- Claims policy: no output uses the words "safe", "proves", "proven" or "guaranteed". Every verdict shows the explored bound.

### Out of scope

The web `FixService` production adapter and the UI changes that pass the original YAML text (M8b, Arnav); side-by-side before/after replay (P1-2); `choose`/`if` actions (P1-6); `queued`/`parallel` semantics; editing `fixtures/samples/expected.json`; performance figures for the README.

### Release-blocker note

Release blocker 4 (testing-and-security steering, 02 MWP-10c): the `for_stabilisation` fix on the Hollow House lux loop must be reported as `ghost_persists`. Requirement 15.1 states this as an acceptance criterion. If an implementation run produces any other verdict, the implementer stops and tells the user. The test, the expected verdict, the budget and the seed are not changed to make it pass.

## Glossary

- **Fix_Engine**: the code in `packages/engine/src/fix/` that checks template applicability and produces Fix_Proposals.
- **Reverifier**: the part of the Fix_Engine that re-checks a Fix_Proposal and produces a Fix_Report.
- **Template**: one deterministic fix recipe. The Templates are `restart_mode`, `hysteresis`, `for_stabilisation` and, if built, the Motion_Clear_Template.
- **Template_Name**: the M7 name of a Template: `"restart_mode"`, `"hysteresis"`, `"for_stabilisation"` or `"motion_clear_off"`. Template_Name is wider than the frozen `FixTemplateId` (F-03).
- **Motion_Clear_Template**: the optional fourth Template, "turn off when motion clears" (Template_Name `"motion_clear_off"`, Requirements 17 and 18).
- **Original_Finding**: the `Finding` the user asks to fix.
- **Original_Findings**: every `Finding` of the investigation that produced the Original_Finding, including the Original_Finding.
- **Original_YAML**: the automation YAML text the IR was parsed from, passed in by the caller.
- **Original_IR**: the `IR` passed in by the caller, equal to `parseAutomations(Original_YAML)`.
- **Fix_Input**: the input of the Fix_Engine: Original_Finding, Original_Findings, Original_IR, Original_YAML, monitors (`HouseSpec.monitors`), Layout, Budget, Assumptions, an optional clock and an optional progress callback.
- **Fix_Target**: the automation and, where the Template edits a trigger, the trigger indexes a Template edits.
- **Patched_YAML**: the YAML text after the Template's edit, produced by editing the `yaml` library Document of Original_YAML.
- **Patched_IR**: `parseAutomations(Patched_YAML)`.
- **Expected_Edit_IR**: Original_IR with the Template's edit applied directly to the IR, used to check Patched_IR (F-14).
- **Diff**: a unified diff from Original_YAML to Patched_YAML in the format of F-13, stored in `FixResult.diff`.
- **Fix_Proposal**: the M7 wrapper for one applicable Template before re-verification: Template_Name, frozen `FixTemplateId`, Fix_Target, Patched_YAML, Patched_IR, Diff, rationale text and assumption list.
- **Not_Applicable**: the value `{ templateName, applicable: false, reason }` returned for a Template that does not apply to the Original_Finding.
- **Fix_Report**: the M7 wrapper returned by the Reverifier: the frozen `FixResult`, the Template_Name, Patched_YAML, the Fresh_Outcome, the Replay_Divergence, the lists of Pre_Existing_Ghosts and New_Ghosts, and the Verdict_Text.
- **Automation_Flip**: a trace step that flips its effect's entity and carries a `cause`, as defined by `isAutomationFlip` in `packages/engine/src/spec/timeline.ts`.
- **Oscillating_Entity**: the entity of the Original_Finding's Ghost_Identity when its ghost class is `poltergeist`.
- **Ghost_Identity**: the pair (ghost class, entity) of a finding or violation. The entity follows the explorer's key table (`src/explore/keys.ts`): `Stability` entityId, `Invariant` forbidden entityId, `Response` required entityId, built-in oscillation and loop check the flipping entity, runaway the sorted comma-joined automation ids (F-17).
- **Replay_Check**: the run of the Original_Finding's counterexample commands, in order, on Patched_IR with the counterexample's simulator seed (F-19).
- **Fresh_Exploration**: one call of the explorer's `explore` on Patched_IR with the caller's Budget and one Reverify_Seed.
- **Reverify_Seeds**: the four seeds of the Fresh_Explorations: `Budget.seed` first, then three Fresh_Seeds (F-15, F-16).
- **Fresh_Seed**: a seed derived deterministically from `Budget.seed` by the function fixed in F-16.
- **Loop_Check**: the window-independent loop check exported by the explorer (`createLoopCheck`, `isLoopCheckViolation`).
- **Pre_Existing_Ghost**: a finding found during re-verification whose Ghost_Identity differs from the Original_Finding's and that also occurs on Original_IR (F-17).
- **New_Ghost**: a finding found during re-verification whose Ghost_Identity differs from the Original_Finding's and is not a Pre_Existing_Ghost (F-17).
- **Fresh_Outcome**: the `ReverifyOutcome` computed from the Fresh_Explorations alone.
- **Verdict**: the combined `ReverifyOutcome` of the Replay_Check and the Fresh_Explorations, by the precedence of F-18. Stored in `FixResult.outcome`.
- **Replay_Divergence**: the index of the first `TraceStep` of the Replay_Check trace that differs from the Original_Finding's counterexample trace, or `null` when no step differs.
- **Explored_Bound**: the `ExploredBound` of the re-verification (F-20).
- **Verdict_Text**: the deterministic sentence that reports the Verdict with the Explored_Bound.
- **Area**: a `layout.json` area (frozen `Area` type).
- **Highest_Ambient_Lux**: the largest value in `Assumptions.ambientLux` (by default `day`, 600 lx).
- **Area_Light_Sum**: the sum of `effectiveContribution` over every light listed in an Area.
- **HYSTERESIS_MARGIN_LUX**: the named margin constant of the hysteresis Template, 50 lx (F-05).
- **FOR_STABILISATION_MS**: the named `for:` duration of the `for_stabilisation` Template, 60,000 ms (F-06).
- **Hollow_House** and **Quiet_House**: the sample houses in `fixtures/samples/`.

## Requirements

### Requirement 1: Fix input and validation

**User Story:** As the web app (via the `FixService` in M8b), I want one fix API that takes the finding, the automations as both YAML text and IR, the house spec and the investigation settings, so that the engine can patch the user's text and re-check it with the same settings that found the ghost.

#### Acceptance Criteria

1. THE Fix_Engine SHALL accept a Fix_Input containing the Original_Finding, the Original_Findings, the Original_IR, the Original_YAML, the monitors, the Layout, the Budget, the Assumptions, an optional clock and an optional progress callback (F-01).
2. THE Fix_Engine SHALL expose a proposal step that returns, for each Template, either a Fix_Proposal or a Not_Applicable value, and a separate re-verification step that takes one Fix_Proposal and the Fix_Input and returns a Fix_Report (F-02).
3. IF `parseAutomations(Original_YAML)` yields automations that differ from the Original_IR automations, ignoring source ranges, THEN THE Fix_Engine SHALL return the error value `source_mismatch` without producing any Fix_Proposal.
4. IF an automation id in `Original_Finding.involvedAutomationIds` is absent from the Original_IR, THEN THE Fix_Engine SHALL return the error value `finding_not_in_ir` naming the missing id.
5. IF the Budget is rejected by the explorer's budget validation, THEN THE Reverifier SHALL return the error value `invalid_budget` carrying the explorer's field name, without running any Replay_Check or Fresh_Exploration.
6. IF the Original_Finding is not an element of the Original_Findings, THEN THE Fix_Engine SHALL return the error value `finding_not_in_findings`.

### Requirement 2: Applicability and target selection

**User Story:** As a Home Assistant power user, I want only the fixes that fit my ghost to be offered, with a reason for each one that does not fit, so that I am not shown a fix that edits an unrelated automation.

#### Acceptance Criteria

1. WHEN the proposal step runs, THE Fix_Engine SHALL return exactly one entry per built Template, in the order `restart_mode`, `hysteresis`, `for_stabilisation`, `motion_clear_off`, each entry being a Fix_Proposal or a Not_Applicable value (F-11).
2. IF a Template's applicability rule matches no automation in `Original_Finding.involvedAutomationIds`, THEN THE Fix_Engine SHALL return a Not_Applicable value whose `reason` names the rule that was not met.
3. WHEN more than one automation or trigger matches a Template's applicability rule, THE Fix_Engine SHALL list the Template's edits in `Original_Finding.involvedAutomationIds` order, then ascending trigger index, and SHALL set the Fix_Proposal's Fix_Target to the first edit (F-10).
4. THE Fix_Engine SHALL consider only automations listed in `Original_Finding.involvedAutomationIds` as Fix_Target candidates.
5. WHEN a Template is applied to the Patched_YAML of the same Template's Fix_Proposal with the same Original_Finding, THE Fix_Engine SHALL return Not_Applicable for that Template (idempotence).

### Requirement 3: `restart_mode` template

**User Story:** As a Home Assistant power user with a motion light in `single` mode, I want a `mode: restart` patch offered, so that I can see whether re-triggering the run fixes the ghost.

#### Acceptance Criteria

1. THE Fix_Engine SHALL treat `restart_mode` as applicable to an involved automation whose mode is `single`, or `queued` or `parallel` approximated as single, and that has at least one `delay` action (F-08).
2. WHEN `restart_mode` is applied, THE Fix_Engine SHALL set the `mode` key to `restart` on every involved automation that matches 3.1, in one Fix_Proposal, adding the `mode` key when an automation has none.
3. WHERE the Original_Finding's counterexample trace contains a `CausalLink` with `runOutcome` `"ignored_already_running"` for a patched automation, THE Fix_Engine SHALL cite that trace step index in the rationale text.
4. IF no involved automation matches 3.1 and an involved automation with a `delay` action already uses `mode: restart`, THEN THE Fix_Engine SHALL return Not_Applicable for `restart_mode` with a reason stating the automation already uses `mode: restart`.
5. THE Fix_Engine SHALL set `FixResult.template` to `"restart_mode"` for this Template.

### Requirement 4: `hysteresis` template

**User Story:** As a Home Assistant power user whose light switches itself off because it makes the room bright, I want the "too bright" threshold raised above anything the room can reach with its own lights, so that the light can no longer trigger its own switch-off.

#### Acceptance Criteria

1. THE Fix_Engine SHALL treat `hysteresis` as applicable to a `numeric_state` trigger with an `above` value on a lux sensor listed in an Area's `luxSensors`, in an involved automation with a `light.turn_off` action on a light listed in the same Area.
2. WHEN `hysteresis` is applied, THE Fix_Engine SHALL set `above` on every trigger of an involved automation that matches 4.1 and is not excluded by 4.5 or 4.6, in one Fix_Proposal, each to Highest_Ambient_Lux plus the Area_Light_Sum of its own Area plus HYSTERESIS_MARGIN_LUX (F-04, F-05).
3. THE Fix_Engine SHALL compute the Area_Light_Sum over every light listed in the Area, using each light's `contributionLux` from the Layout and `Assumptions.defaultLightContributionLux` for a light without one, through the environment model's exported `effectiveContribution`.
4. THE Fix_Engine SHALL read Highest_Ambient_Lux from the Fix_Input Assumptions.
5. IF a matching trigger's current `above` is greater than or equal to the computed value, THEN THE Fix_Engine SHALL leave that trigger unchanged, and IF no matching trigger can be raised, THEN THE Fix_Engine SHALL return Not_Applicable for `hysteresis` with a reason, from the first matching trigger in the order of 2.3, stating the current and computed thresholds.
6. IF a matching trigger also has a `below` value less than or equal to the computed `above`, THEN THE Fix_Engine SHALL leave that trigger unchanged, and IF no matching trigger can be raised and the first matching trigger is in this case, THEN THE Fix_Engine SHALL return Not_Applicable for `hysteresis` with a reason stating that the new range would be empty.
7. THE Fix_Engine SHALL list HYSTERESIS_MARGIN_LUX, Highest_Ambient_Lux with its level name, and each light's contribution in every Area of a raised trigger in "What it assumes".
8. THE Fix_Engine SHALL set `FixResult.template` to `"hysteresis"` for this Template.

### Requirement 5: `for_stabilisation` template

**User Story:** As a Home Assistant power user, I want the common "add a `for:`" fix offered and checked honestly, so that I learn when it only slows a loop down.

#### Acceptance Criteria

1. THE Fix_Engine SHALL treat as an oscillating trigger every `state` or `numeric_state` trigger of an involved automation whose `CausalLink` appears on two or more Automation_Flips of the Oscillating_Entity in the Original_Finding's counterexample trace (F-07).
2. WHEN `for_stabilisation` is applied, THE Fix_Engine SHALL add `for:` with the duration FOR_STABILISATION_MS to every oscillating trigger that has no `for:` (F-06).
3. IF the Original_Finding's ghost class is not `poltergeist`, THEN THE Fix_Engine SHALL return Not_Applicable for `for_stabilisation` with a reason stating that the Template targets flapping devices.
4. IF every oscillating trigger already has a `for:`, or no oscillating trigger exists, THEN THE Fix_Engine SHALL return Not_Applicable for `for_stabilisation` with a reason naming the case.
5. THE Fix_Engine SHALL state in "Why this might work" that adding `for:` often only slows a loop and that re-verification checks with the window-independent Loop_Check.
6. THE Fix_Engine SHALL set `FixResult.template` to `"for_stabilisation"` for this Template.

### Requirement 6: Patching YAML text and the patched IR

**User Story:** As a Home Assistant power user, I want the fix applied to my own YAML text with my comments kept, so that I can paste or download the patched file.

#### Acceptance Criteria

1. WHEN a Template is applied, THE Fix_Engine SHALL produce Patched_YAML by editing the `yaml` library Document obtained with `parseDocument` from Original_YAML and serialising that Document (F-12).
2. THE Fix_Engine SHALL keep every comment of Original_YAML in Patched_YAML.
3. THE Fix_Engine SHALL write each edit in the key style the Fix_Target automation already uses: `trigger`/`platform`/`service` for legacy automations and `triggers`/`trigger`/`action` for modern ones.
4. WHEN Patched_YAML is produced, THE Fix_Engine SHALL set Patched_IR to `parseAutomations(Patched_YAML)` and store Patched_IR in `FixResult.patchedIr` (F-14).
5. IF Patched_IR automations differ from Expected_Edit_IR automations, ignoring source ranges, or Patched_IR has an error diagnostic absent from Original_IR, THEN THE Fix_Engine SHALL return the error value `patch_mismatch` for that Template naming the first differing automation id (F-14).
6. IF a `yaml` library call throws while editing or serialising, THEN THE Fix_Engine SHALL return the error value `internal` with a message starting with FIX_INTERNAL_ERROR_PREFIX.
7. THE Fix_Engine SHALL include Patched_YAML in the Fix_Proposal and the Fix_Report so the web app can export it.

### Requirement 7: Diff with source line numbers

**User Story:** As a Home Assistant power user, I want the change shown as a diff with line numbers, so that I can find it in my own file.

#### Acceptance Criteria

1. THE Fix_Engine SHALL store in `FixResult.diff` a unified diff from Original_YAML to Patched_YAML with the header lines `--- a/automations.yaml` and `+++ b/automations.yaml`, hunk headers `@@ -<old start>,<old count> +<new start>,<new count> @@`, 1-based line numbers, and 3 lines of context (F-13).
2. THE Fix_Engine SHALL number the `-` side by Original_YAML lines and the `+` side by Patched_YAML lines.
3. THE Fix_Engine SHALL compute the Diff from the two texts, so every line that serialisation changed, including any reformatting, appears in the Diff.
4. FOR ALL Fix_Proposals, applying the Diff to Original_YAML with the format of `apps/web/src/features/fixes/applyDiff.ts` SHALL produce Patched_YAML (round-trip property).

### Requirement 8: Rationale and assumption text

**User Story:** As a Home Assistant power user, I want to read why a fix might work and what it assumes, so that I can judge it against my real house.

#### Acceptance Criteria

1. THE Fix_Engine SHALL fill `FixResult.rationale` ("Why this might work") from a fixed per-Template text filled with the id and alias of every edited automation, the edited key and the old and new values of each change.
2. THE Fix_Engine SHALL fill `FixResult.assumes` ("What it assumes") from a fixed per-Template list filled with the computed values the Template used.
3. THE Fix_Engine SHALL include in `FixResult.assumes`, for every Template, the 03 §3.6 caveat of that Template: `restart_mode` "may cut a sequence short that should finish", `hysteresis` "depends on the modelled contribution; real sensors and other lights may differ", `for_stabilisation` "often only slows a loop".
4. THE Fix_Engine SHALL render entity ids, automation ids and HA keys (`mode`, `above`, `for:`) verbatim in the text.
5. THE Fix_Engine SHALL copy the Fix_Input Assumptions into `FixResult.assumptions`.

### Requirement 9: Replay of the stored counterexample

**User Story:** As a Home Assistant power user, I want the exact story that broke my house replayed on the patched automations, so that I know whether the fix stops that story.

#### Acceptance Criteria

1. WHEN re-verification runs, THE Reverifier SHALL run the Replay_Check: every command of the Original_Finding's counterexample, in order, on Patched_IR with the counterexample's seed as simulator seed, the Fix_Input monitors, Layout and Assumptions (F-19).
2. THE Reverifier SHALL feed every Replay_Check trace step to a fresh Loop_Check.
3. WHEN the Replay_Check produces a violation, or a Loop_Check violation, with the Original_Finding's Ghost_Identity, THE Reverifier SHALL set `FixResult.replayedOriginal` to `ghost_persists` with a `Counterexample` holding the Replay_Check commands, trace and violation.
4. WHEN the Replay_Check produces no violation with the Original_Finding's Ghost_Identity and produces a violation that is a New_Ghost, THE Reverifier SHALL set `FixResult.replayedOriginal` to `new_ghost_introduced` with that Finding.
5. WHEN neither case of 9.3 or 9.4 holds, THE Reverifier SHALL set `FixResult.replayedOriginal` to `no_violation_in_bound`.
6. THE Reverifier SHALL report the Replay_Divergence in the Fix_Report.
7. IF the simulator or the environment model rejects Patched_IR during the Replay_Check, THEN THE Reverifier SHALL return the error value `replay_failed` carrying the rejection code.

### Requirement 10: Fresh explorations

**User Story:** As a Home Assistant power user, I want the patched house searched again with new evenings, so that a fix that only moves the ghost is caught.

#### Acceptance Criteria

1. WHEN re-verification runs, THE Reverifier SHALL run four Fresh_Explorations on Patched_IR, one per Reverify_Seed in order, each with the Fix_Input Budget except its seed (F-15).
2. THE Reverifier SHALL derive the three Fresh_Seeds from `Budget.seed` with the function fixed in F-16.
3. THE Reverifier SHALL run the Loop_Check on every run of every Fresh_Exploration, including when no house-spec monitor reports a violation.
4. THE Reverifier SHALL compute the Fresh_Outcome from the findings of the four Fresh_Explorations with the precedence of F-18.
5. IF a Fresh_Exploration returns an error, THEN THE Reverifier SHALL return the error value `explore_failed` carrying the explorer's error and the Reverify_Seed, without a Verdict.

### Requirement 11: Ghost identity and the verdict

**User Story:** As a Home Assistant power user, I want the result to say whether my ghost is still there, whether the fix made a new one, or neither, so that I know what to do next.

#### Acceptance Criteria

1. THE Reverifier SHALL match findings across runs by Ghost_Identity (F-17).
2. THE Reverifier SHALL treat a Loop_Check violation on the Oscillating_Entity as the Original_Finding's Ghost_Identity when the Original_Finding is a poltergeist, so a slowed loop counts as the same ghost.
3. WHEN a re-verification finding has a Ghost_Identity different from the Original_Finding's, THE Reverifier SHALL classify the finding as a Pre_Existing_Ghost if its Ghost_Identity is among the Original_Findings or if running its counterexample commands on Original_IR produces the same Ghost_Identity, and as a New_Ghost otherwise (F-17).
4. THE Reverifier SHALL set the Verdict to `ghost_persists` when the Replay_Check or any Fresh_Exploration shows the Original_Finding's Ghost_Identity, otherwise to `new_ghost_introduced` when any New_Ghost exists, otherwise to `no_violation_in_bound` (F-18).
5. THE Reverifier SHALL store the Verdict in `FixResult.outcome` and the Fresh_Outcome in the Fix_Report (F-18).
6. WHEN the Verdict is `ghost_persists`, THE Reverifier SHALL carry the Replay_Check counterexample if the Replay_Check showed the ghost, otherwise the counterexample of the first Fresh_Exploration finding with the Original_Finding's Ghost_Identity.
7. WHEN the Verdict is `new_ghost_introduced`, THE Reverifier SHALL carry the first New_Ghost in Reverify_Seed order and list every New_Ghost in the Fix_Report.
8. THE Reverifier SHALL list every Pre_Existing_Ghost in the Fix_Report.
9. FOR ALL Fix_Reports with Verdict `no_violation_in_bound`, `FixResult.replayedOriginal` SHALL be `no_violation_in_bound` (PB-13 property).

### Requirement 12: Explored bound, timeout and progress

**User Story:** As a Home Assistant power user, I want to see how much was searched, so that I read the result as a bound.

#### Acceptance Criteria

1. THE Reverifier SHALL set `Explored_Bound.sequences` to the sum of `bound.sequences` of the four Fresh_Explorations (F-20).
2. THE Reverifier SHALL set `Explored_Bound.maxCommands` to `Budget.maxCommands` and `Explored_Bound.seeds` to the concatenation, in Reverify_Seed order, of each Fresh_Exploration's `bound.seeds`.
3. THE Reverifier SHALL pass the injected clock to each Fresh_Exploration, so each Fresh_Exploration has its own `Budget.timeoutMs` (F-20).
4. WHEN any Fresh_Exploration reports `bound.timedOut`, THE Reverifier SHALL set `Explored_Bound.timedOut` to true.
5. WHEN a Fresh_Exploration calls its progress callback, THE Reverifier SHALL call the Fix_Input progress callback with the sequences run so far summed across Fresh_Explorations, the index of the current Reverify_Seed, and the total planned runs (four times `Budget.numRuns`).
6. WHILE no clock is injected, THE Reverifier SHALL run every Fresh_Exploration to its full `Budget.numRuns`.

### Requirement 13: Result wording

**User Story:** As a product owner bound by the claims policy, I want every result phrased as a bound, so that the tool never claims a house is safe.

#### Acceptance Criteria

1. WHEN the Verdict is `no_violation_in_bound`, THE Reverifier SHALL set the Verdict_Text to "No violation of <sentence> in <N> sequences of ≤<K> events (seed <S> + 3 fresh seeds), under these assumptions." with N, K and S from the Explored_Bound and Budget.
2. WHEN the Verdict is `ghost_persists`, THE Reverifier SHALL set the Verdict_Text to start with "Ghost persists." followed by the violated sentence and the Explored_Bound.
3. WHEN the Verdict is `ghost_persists` for a poltergeist, THE Reverifier SHALL include in the Verdict_Text the time between the last two flips of the Oscillating_Entity into the same state in the carried counterexample, formatted in minutes and seconds.
4. WHEN the Verdict is `new_ghost_introduced`, THE Reverifier SHALL set the Verdict_Text to start with "New ghost introduced." followed by the new ghost's title, violated sentence and the Explored_Bound.
5. WHEN `Explored_Bound.timedOut` is true, THE Reverifier SHALL append to the Verdict_Text that the time limit was reached and the bound is what was explored.
6. WHEN Pre_Existing_Ghosts exist, THE Reverifier SHALL append to the Verdict_Text that other ghosts already known remain, naming their titles.
7. THE Fix_Engine SHALL produce text free of the words "safe", "proves", "proven" and "guaranteed" (checked by a test over every text template).

### Requirement 14: Determinism, purity and errors

**User Story:** As an engine maintainer, I want fix results to be reproducible from their inputs, so that a reported verdict can be replayed and audited.

#### Acceptance Criteria

1. WHEN the Fix_Engine is called twice with equal Fix_Inputs and no clock, THE Fix_Engine SHALL return deep-equal results.
2. THE Fix_Engine SHALL read time only through the injected clock passed to the explorer.
3. THE Fix_Engine SHALL return every expected failure as a value of the error union of Requirements 1, 6, 9 and 10.
4. THE Fix_Engine SHALL record the Reverify_Seeds and the Original_Finding's counterexample seed and path in the Fix_Report, so a re-verification can be replayed.

### Requirement 15: Hollow House acceptance tests

**User Story:** As a judge-facing product owner, I want the two P0 ghosts fixed and checked end to end on the sample house, so that MWP-9 and MWP-10 pass in the engine.

#### Acceptance Criteria

1. WHEN the `for_stabilisation` Template is applied to the Hollow_House lux-loop finding found with seed 42 and the default budget, THE Reverifier SHALL report the Verdict `ghost_persists` (MWP-10c, release blocker 4).
2. WHEN the `hysteresis` Template is applied to the Hollow_House lux-loop finding found with seed 42 and the default budget, THE Reverifier SHALL report the Verdict `no_violation_in_bound`.
3. WHEN the `restart_mode` Template is applied to the Hollow_House hallway phantom finding found with seed 42 and the default budget, THE Reverifier SHALL report the Verdict `ghost_persists`, matching `expectedFixOutcomes` in `fixtures/samples/expected.json`.
4. THE acceptance tests SHALL select each Original_Finding by comparing `ghostClass`, `monitorSentence` and `involvedAutomationIds` of the `fixtures/samples/expected.json` entry with the Finding's `ghostClass`, `violation.sentence` and `involvedAutomationIds` (F-02).
5. THE acceptance tests SHALL log the seed and the counterexample path of every Fix_Report they check.
6. THE acceptance tests SHALL run with no clock, so the result does not depend on machine speed.
7. THE hysteresis acceptance test SHALL assert the new `above` value equals 600 + 350 + HYSTERESIS_MARGIN_LUX for `sensor.living_room_lux` in the Hollow_House.

### Requirement 16: Property and unit tests

**User Story:** As an engine maintainer, I want properties that cover patching and verdict logic on many inputs, so that bugs outside the sample house are caught.

#### Acceptance Criteria

1. FOR ALL generated automation YAML documents in both legacy and modern syntax with comments, where a Template applies, Patched_IR automations SHALL equal Expected_Edit_IR automations ignoring source ranges (round-trip property).
2. FOR ALL generated documents where a Template applies, every comment line of Original_YAML SHALL appear in Patched_YAML (property).
3. FOR ALL generated documents where a Template applies, applying the Diff to Original_YAML SHALL produce Patched_YAML (round-trip property, Requirement 7.4).
4. FOR ALL generated documents, applying a Template twice SHALL give Not_Applicable the second time (idempotence property, Requirement 2.5).
5. THE property tests SHALL print the fast-check seed and path on failure.
6. THE tests SHALL cover each Not_Applicable reason, each error value and the verdict precedence of F-18 with fixed example tests.
7. THE property tests SHALL log generator case counts for information only, without asserting on them.

### Requirement 17: Motion_Clear_Template (optional, built last, droppable)

**User Story:** As a Home Assistant power user with a motion light that turns off on a fixed delay, I want a patch that turns the light off only after motion has cleared for that long, so that the light stays on while someone is still there.

This requirement and Requirement 18 form a separable group. Dropping them removes only these two requirements, and the `motion_clear_off` entry in Requirement 2.1; no other criterion depends on them.

#### Acceptance Criteria

1. WHERE the Motion_Clear_Template is built, THE Fix_Engine SHALL treat it as applicable to an involved automation with a `state` trigger on a motion sensor listed in an Area's `motionSensors` with `to: "on"`, whose action list ends with a fixed `delay` followed by a `light.turn_off` (or `switch.turn_off`) on entities that an earlier `turn_on` action in the same automation turned on, and whose final `delay` is the automation's only `delay` action (F-09); and IF no involved automation is applicable and an involved automation meets every other condition of this rule but has more than one `delay` action, THEN THE Fix_Engine SHALL return Not_Applicable with a reason naming the first such automation and its number of `delay` actions.
2. WHERE the Motion_Clear_Template is built, THE Fix_Engine SHALL, in one Fix_Proposal, remove the final `delay` and `turn_off` actions from every involved automation that matches 17.1 and append one new automation per patched automation, in `Original_Finding.involvedAutomationIds` order (F-10), at the end of the automation list with an `id` of `<patched id>-motion-clear-off`, `mode: single`, a `state` trigger on the same motion sensor with `to: "off"` and `for:` equal to the removed delay's duration, and the removed `turn_off` action (F-09).
3. WHERE the Motion_Clear_Template is built, IF the id `<patched id>-motion-clear-off` already exists in the Original_IR or is used by another new automation of the same Fix_Proposal, THEN THE Fix_Engine SHALL append `-2`, `-3` and so on until the id is unused.
4. WHERE the Motion_Clear_Template is built, IF Original_YAML is a single automation mapping rather than a list or an `automation:` key with a list, THEN THE Fix_Engine SHALL return Not_Applicable with a reason stating that a new automation cannot be appended to a single mapping.
5. WHERE the Motion_Clear_Template is built, THE Fix_Engine SHALL set `FixResult.template` to `"for_stabilisation"` and carry the Template_Name `"motion_clear_off"` in the Fix_Proposal and Fix_Report (F-03).
6. WHERE the Motion_Clear_Template is built, THE Fix_Engine SHALL state in "What it assumes" that the motion sensor reports `off` when the area is empty and that the hold duration equals the removed delay.

### Requirement 18: Motion_Clear_Template acceptance test (optional, droppable)

**User Story:** As a judge-facing product owner, I want the hallway phantom fix that removes the ghost demonstrated on the sample house, so that the fix drawer shows one fix that holds within the bound for that ghost.

#### Acceptance Criteria

1. WHERE the Motion_Clear_Template is built, WHEN it is applied to the Hollow_House hallway phantom finding found with seed 42 and the default budget, THE Reverifier SHALL report the Verdict `no_violation_in_bound`.
2. WHERE the Motion_Clear_Template is built, THE acceptance test SHALL assert that the lux-loop finding, when found during this re-verification, is listed as a Pre_Existing_Ghost and not as a New_Ghost.

## Decision log

Note: this list was regenerated after the original F-01 to F-20 list was lost, so numbering and wording may differ from the version first shown. Please check it during review.

Rules referred to below are the user's override rules 1 to 6 given with this spec request. An override rule wins over the default it conflicts with.

| ID | Question | Source | Final value | Status |
|---|---|---|---|---|
| F-01 | What does the fix API take as input? | `apps/web/src/services/types.ts` `FixService.propose(finding, ir, spec, budget)`; 05 screen 3 | Fix_Input: Original_Finding, Original_Findings, Original_IR, Original_YAML, monitors, Layout, Budget, Assumptions, optional clock and progress callback. The original YAML text is a required input; the web `FixService` will pass it in M8b; this spec does not change `apps/web`. The default (derive text from the IR) was replaced. | overridden by rule 5 |
| F-02 | Is proposal separate from re-verification, and which `expected.json` fields do acceptance tests compare? | Frozen `FixResult` requires `replayedOriginal`, `outcome` and `bound`; 05 screen 3 shows cards before "Re-run séance"; `fixtures/samples/expected.json` | Two steps: a cheap proposal step (Fix_Proposal or Not_Applicable per Template) and a re-verification step that returns a Fix_Report containing the `FixResult`. Acceptance tests select findings by `ghostClass`, `monitorSentence` and `involvedAutomationIds`, compare `expectedFixOutcomes[].expectedReverification` where present, and do not edit `expected.json`. | default |
| F-03 | How is the fourth Template represented when `FixTemplateId` is frozen? | `types.ts` `FixTemplateId = "restart_mode" \| "hysteresis" \| "for_stabilisation"` | `types.ts` is not changed. `FixResult.template` is `"for_stabilisation"` (the closest frozen id: the new trigger holds with `for:`); the real name `"motion_clear_off"` is carried in the Template_Name field of the Fix_Proposal and Fix_Report. The default (add a fourth id to the union) was replaced. | overridden by rule 2 |
| F-04 | How is the hysteresis `above` computed? | 03 §3.6: `ambient_max_expected + own_light_contribution + margin` | Highest_Ambient_Lux (largest `Assumptions.ambientLux`, day by default) + Area_Light_Sum over every light listed in the Area (`contributionLux`, default 350) + HYSTERESIS_MARGIN_LUX. Never from a single light. The default (the one light's own contribution) was replaced. | overridden by rule 1 |
| F-05 | What is the hysteresis margin? | 03 §3.6 "margin"; `expected.json` Quiet House note (950 + 50 = 1000 lx) | HYSTERESIS_MARGIN_LUX = 50 lx, a named constant listed in "What it assumes" as a chosen number, not a measurement. | default (named constant required by rule 1) |
| F-06 | What `for:` duration does `for_stabilisation` add? | 03 §3.6 "Add `for:`"; 05 screen 3 example "period 2 min 4 s" | FOR_STABILISATION_MS = 60,000 ms, written as `for: "00:01:00"`. Listed in "What it assumes". | default |
| F-07 | Which trigger counts as "the oscillating trigger"? | 03 §3.6 "Any numeric/state trigger that oscillates"; `src/spec/timeline.ts` Automation_Flip | Every `state` or `numeric_state` trigger of an involved automation whose `CausalLink` is on two or more Automation_Flips of the Oscillating_Entity in the counterexample. All such triggers without `for:` are patched in one proposal. A trigger that fired once (for example the motion trigger that started the loop) is not patched. | default |
| F-08 | When does `restart_mode` apply, given that the shrunk hallway counterexample may have no ignored re-trigger? | 03 §3.6 ("re-trigger was ignored inside the counterexample") vs `expected.json` (shortest case `Motion(hallway, on), Advance(2 min)`) | Applies to an involved `single` automation (or `queued`/`parallel` approximated as single) with at least one `delay` action. An `ignored_already_running` step in the counterexample is cited in the rationale when present but is not required. | default |
| F-09 | What shape and duration D does the Motion_Clear_Template use? | User request ("motion off for D → turn_off"); `src/parse/automationId.ts` (ids derived from position) | Remove the final `delay` + `turn_off` from every matching involved automation (F-10, one proposal); append one new automation per patched automation at the end of the list (so position-derived ids of other automations do not shift) with id `<patched id>-motion-clear-off`, `mode: single`, trigger `state` on the same motion sensor `to: "off"` with `for:` D, and the removed `turn_off`. D = the removed delay's duration (1 minute in the Hollow House). Same key style as the patched automation. The final `delay` must be the automation's only `delay`: with two delay/turn_off pairs, removing the final pair leaves an automation that matches again, so a second application would not be Not_Applicable (Requirement 2.5). An automation that fails only this check gets its own Not_Applicable reason naming it and its delay count. Not applicable to a single-mapping document. Built last; droppable. | default (rule 2 sets build order and droppability); only-delay condition by user decision during task 12.1 |
| F-10 | Which automation or trigger is patched when several match? | 03 §3.6 (one target per template implied); `Finding.involvedAutomationIds` | One proposal per Template. `restart_mode` patches every matching involved automation, `hysteresis` every matching trigger that can be raised (each to its own Area's value), and `for_stabilisation` every oscillating trigger (F-07). The edits are listed in `involvedAutomationIds` order, then ascending trigger index, and the Fix_Target is the first edit. Patching every match is what keeps a second application Not_Applicable (Requirement 2.5): patching only the first match left the next match as a new target. Only involved automations are candidates. | default (revised after the Property 5 counterexamples) |
| F-11 | What is returned when a Template does not apply? | Steering: expected failures are values | A Not_Applicable value `{ templateName, applicable: false, reason }`, one entry per built Template, fixed order. Nothing is thrown. | default |
| F-12 | How is YAML edited, and what happens to formatting? | User request (`parseDocument`, comments survive); `src/parse/yamlDocument.ts` | Edit the `parseDocument` Document and serialise it; comments kept; edits use the target's key style. The Diff is computed from the real texts, so any reformatting by the serialiser is visible in the Diff rather than hidden. The Hollow House patches are checked to change only the intended lines. | default |
| F-13 | Diff format and line-number convention? | 02 MWP-9 ("YAML diff with source lines"); `apps/web/src/features/fixes/applyDiff.ts` | Unified diff, `--- a/automations.yaml` / `+++ b/automations.yaml`, 1-based, `-` side numbered by the original file, `+` side by the patched file, 3 context lines; applying it with the web's existing `applyUnifiedDiff` gives Patched_YAML. | default |
| F-14 | What if re-parsing the patched YAML gives a different IR than intended? | 03 §3.1 parser; frozen `FixResult.patchedIr` | `FixResult.patchedIr` = `parseAutomations(Patched_YAML)`, the same parser the app uses. It is compared with Expected_Edit_IR (ignoring ranges); a difference or a new error diagnostic returns `patch_mismatch` for that Template instead of a proposal. | default |
| F-15 | What does re-verification run? | 03 §3.6 steps 1 to 3; 02 REQ-F1, MWP-10a | Replay_Check of the stored counterexample on Patched_IR, plus four Fresh_Explorations: `Budget.seed` and three Fresh_Seeds, the same budget each. The Loop_Check runs on every re-verification run, including when no house-spec monitor fires. | overridden by rule 3 |
| F-16 | How are the three fresh seeds derived? | `src/explore/seeds.ts` (`segmentSeed(base, k)` is already used for segments inside one exploration) | Fresh_Seed j (j = 1, 2, 3) = the murmur3 32-bit finaliser applied to `(base XOR 0x7F4A7C15) + j × 0x9E3779B9`, as a signed 32-bit integer. The XOR keeps the fresh seeds off the base exploration's own segment-seed sequence. Fixed values for base 42 are pinned in a unit test. | default |
| F-17 | How is ghost identity matched across runs, and what counts as new? | `src/explore/keys.ts` (key table), `src/explore/findings.ts` (`Finding.id` = class + key), `loopCheck.ts` (a slowed loop gets the `loop` key, not the `spec:<i>` key) | Ghost_Identity = (ghost class, entity) with the explorer's entity table. A loop-check poltergeist on the Oscillating_Entity is the same ghost as the original Stability or oscillation poltergeist. A different identity is a Pre_Existing_Ghost if it is among the Original_Findings or its commands reproduce it on Original_IR; otherwise a New_Ghost. This keeps the Hollow House hallway phantom from being reported as "new" when the lux loop is fixed, and the reverse. | default |
| F-18 | Precedence when the original persists and a new ghost appears, and what goes in `FixResult.outcome`? | Frozen `ReverifyOutcome`; `types.ts` comment on `outcome` ("Fresh seeds with the same budget"); release blocker 4 | Precedence: `ghost_persists` > `new_ghost_introduced` > `no_violation_in_bound`. `FixResult.outcome` holds the combined Verdict (Replay_Check and Fresh_Explorations), so a consumer that reads only the frozen type can never see "no violation" while the replay still shows the ghost. The fresh-only result is the Fresh_Outcome field of the Fix_Report. This departs from the wording of the `types.ts` comment, not from the type. | default |
| F-19 | How is the stored counterexample replayed on the patched IR, and how is a divergence reported? | `src/explore/replay.ts` (replays only the target key and returns no trace on mismatch); `src/explore/run.ts` `executeRun` ("so stored, replayed and re-checked command lists agree") | The Replay_Check runs the stored commands exactly, in order, with the counterexample's seed as simulator seed, through read-only imports of the explorer's `executeRun` and key functions (no change to `src/explore`), and feeds the trace to a fresh Loop_Check. No commands are added. The first differing trace step is reported as Replay_Divergence (`null` when identical). A slowed loop that the stored commands are too short to show is caught by the Fresh_Explorations (F-18). | default |
| F-20 | Explored bound and timeout across four explorations? | Frozen `ExploredBound`; 03 §3.4 (8 s timeout); `explore.ts` (injected clock, `bound.timedOut`) | `sequences` = sum of the four Fresh_Explorations' `bound.sequences` (the Replay_Check is reported in `replayedOriginal` and not counted); `maxCommands` = `Budget.maxCommands`; `seeds` = every segment seed of the four explorations in order; `timedOut` = any exploration timed out. Each exploration gets its own `Budget.timeoutMs` through the injected clock, so a re-verification can take up to four times the timeout. | overridden by rule 3 (sequences actually run) |

Rules 4 and 6 do not change a single question's default; they are stated as requirements. Rule 4 is Requirement 15.1 and the release-blocker note in the Introduction. Rule 6 is Requirement 13.

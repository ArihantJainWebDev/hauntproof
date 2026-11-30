# Implementation Plan: Sample Houses (P0-11)

## Overview

This plan authors the two fixture houses, the cross-house files and the example-based fixture tests described in `design.md`. Fixture files go under `fixtures/samples/`; tests go under `packages/engine/test/fixtures/` plus the existing `packages/engine/test/parse/hollowHouse.test.ts`. The order is: the Hollow House files and their tests, a checkpoint, the Quiet House files and the cross-house checks, the provenance file (after opening and confirming each forum thread) and the assumptions file, `expected.json` and its test, the scripted simulator smoke test, and a final checkpoint.

Every task and sub-task in this plan is required, including every test.

Rules that apply to every task:

- Nothing under `packages/engine/src/sim/`, `packages/engine/src/parse/`, `packages/engine/src/spec/`, `packages/engine/src/types.ts` or `apps/web/` is modified. Files are created or changed only under `fixtures/samples/**`, `packages/engine/test/parse/hollowHouse.test.ts` and `packages/engine/test/fixtures/**`.
- Fixture content is copied from the design's Data Models section exactly (ids, aliases, modes, thresholds, durations, sentences). Every fixture file is UTF-8 with LF line endings and a final newline, and has no comment lines.
- No fixture, provenance note, expected-ghost entry, test name or message uses the word "safe" or states a timing, run count or seed result as an outcome.
- No test runs the explorer or claims that the explorer finds or does not find a ghost. The only test that runs the simulator is the scripted smoke test of task 7.3 (fixed commands, seed 42, Hauntproof output only). Tests import only from the engine's public entry point (`packages/engine/src/index.ts` or `@hauntproof/engine`) and resolve fixture paths from the test file's own location.
- The design has no Correctness Properties section, so this plan has no property-based tests; all tests are example-based fixture tests.
- Checkpoints run `pnpm verify` from the repository root (`pnpm typecheck && pnpm test`).
- Web failures: if `pnpm verify` shows `apps/web` test failures caused by replacing the old Hollow House placeholder, do not edit `apps/web`. Report the names and files of the failing tests and their error messages so that Arnav can fix them.

## Tasks

- [x] 1. Author the Hollow House fixtures
  - [x] 1.1 Write `fixtures/samples/hollow-house/layout.json`
    - Replace the placeholder with the five-area layout of the design (`living_room`, `hallway`, `bedroom`, `kitchen`, `front_porch`), every light with a numeric `contributionLux`, `light.living_room` at 350, `sensor.living_room_lux` as the only lux sensor
    - _Requirements: 1.1, 1.3, 1.7, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.8_

  - [x] 1.2 Write `fixtures/samples/hollow-house/house.ears`
    - Replace the placeholder with exactly the three sentences of the design (Stability, Invariant, Response), one per line, no comments, no `group.*` reference
    - _Requirements: 1.3, 1.6, 1.7, 10.1, 10.2, 10.3, 10.4, 10.6, 10.7, 10.8_

  - [x] 1.3 Write `fixtures/samples/hollow-house/automations.yaml`
    - Replace the placeholder with the 13 automations of the design in the listed order: `dark-motion-light` first, `bright-light-off` second, then `living-room-vacant-off`, `hallway-motion-light`, the distractors and `night-mode-sync` last
    - Every automation starts with `- id:` at column 1 and has an `alias` and an explicit `mode`; keep the modern/legacy syntax mix exactly as in the design; no comment lines; presence only through `person.*`
    - Delete any other placeholder file left in `fixtures/samples/hollow-house/` that is not one of the three fixture files
    - _Requirements: 1.3, 1.4, 1.5, 1.7, 2.1, 2.5, 2.6, 2.7, 2.8, 2.9, 2.10, 2.11, 2.12, 3.1, 3.3, 3.4, 3.5, 3.6, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 6.1, 6.2, 6.3, 6.4, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 8.3_

- [x] 2. Write the Hollow House fixture tests
  - [x] 2.1 Create the shared fixture loader `packages/engine/test/fixtures/helpers/samples.ts`
    - `SAMPLES_DIR` resolved from this file's location (`fileURLToPath(new URL(..., import.meta.url))`) to `fixtures/samples/`
    - `HOUSES` list, initially `["hollow-house"]` (task 5.1 adds `quiet-house`); `readHouseFile(house, name)`, `readSamplesFile(name)` and `loadHouse(house)` returning the YAML text, the parsed IR from `parseAutomations`, the `house.ears` text and the parsed layout JSON
    - Helper `automationIdLines(yaml)` returning the `- id:` values in file order, and `nonBlankLines(text)`
    - This helper file is not listed in the design; it holds the fixture loading the design's tests share
    - _Requirements: 13.10_

  - [x] 2.2 Enable the skipped checks in `packages/engine/test/parse/hollowHouse.test.ts`
    - Change both `it.skip` to `it`, remove the PENDING comment, and load the real `fixtures/samples/hollow-house/automations.yaml` from disk with a path resolved from the test file
    - Assert the IR has between 12 and 25 automations inclusive and zero `error`-severity diagnostics
    - _Requirements: 2.2, 3.1, 13.1, 13.2_

  - [x] 2.3 Write `packages/engine/test/fixtures/sampleHouses.parse.test.ts`
    - For each house in `HOUSES`: 12 to 25 automations; zero `error` diagnostics; `coverage.unsupported` has exactly one item with `automationId` `night-mode-sync`; `coverage.supported < coverage.total`; every `warning`/`info` diagnostic belongs to the `night-mode-sync` `template` trigger (range inside that block)
    - Every automation has a unique `id`, an `alias` and a mode of `single` or `restart`
    - Hollow House only: the file starts with the line `- id: dark-motion-light` and the second `- id:` is `bright-light-off`
    - _Requirements: 1.4, 2.2, 2.3, 2.4, 2.5, 2.8, 3.1, 13.2, 13.3, 13.8, 13.11_

  - [x] 2.4 Write `packages/engine/test/fixtures/sampleHouses.spec.test.ts`
    - For each house in `HOUSES`: `parseHouseSpec(houseEars, collectKnownEntities(ir, layout))` returns zero `error` diagnostics and one Monitor per non-blank line (three), of kinds `Stability`, `Invariant` and `Response` in that order
    - _Requirements: 10.1, 10.6, 10.9, 13.4_

  - [x] 2.5 Write `packages/engine/test/fixtures/sampleHouses.layout.test.ts`
    - A local Layout_Shape check mirroring `parseLayout` in `apps/web/src/samples.ts` (no import from `apps/web`): `areas` array; each area has string `id` and `name`, `lights[]` with string `entityId` and numeric `contributionLux`, and string arrays `luxSensors`, `motionSensors`, `doors`
    - Area ids match `^[a-z0-9_]+$`; `sensor.living_room_lux` is the only lux sensor; every `light.*` entity, motion sensor, lux sensor and door sensor referenced by the house's IR appears in exactly one area
    - _Requirements: 4.1, 4.2, 4.5, 4.6, 4.8, 13.5_

  - [x] 2.6 Write `packages/engine/test/fixtures/isolation.test.ts`
    - For each house in `HOUSES`: `input_boolean.night_mode` is not named in `house.ears`, is referenced by no trigger or condition of any automation other than `night-mode-sync`, and is written by no other automation (checked on the IR)
    - Group scan: scan each house's `automations.yaml` and `house.ears` line by line for `group.` entity references and fail with a message naming the file and line number of each one found
    - _Requirements: 2.10, 2.12, 10.7, 13.12, 13.14_

- [x] 3. Checkpoint: Hollow House files and tests
  - Run `pnpm verify` from the repository root. Ensure all tests pass, ask the user if questions arise.

- [x] 4. Author the Quiet House fixtures
  - [x] 4.1 Write `fixtures/samples/quiet-house/layout.json`
    - Byte-identical copy of the Hollow House `layout.json`
    - _Requirements: 1.1, 1.7, 4.1, 4.7_

  - [x] 4.2 Write `fixtures/samples/quiet-house/house.ears`
    - Byte-identical copy of the Hollow House `house.ears`
    - _Requirements: 1.1, 1.6, 1.7, 10.5, 10.7_

  - [x] 4.3 Write `fixtures/samples/quiet-house/automations.yaml`
    - The 14 automations of the design: the Quiet bodies of `dark-motion-light` (motion trigger only, lux below 50 as a condition), `bright-light-off` (above 1000), `living-room-vacant-off` (identical to Hollow), `hallway-motion-light` (mode `restart`, `light.turn_on` only) and `hallway-vacant-off` (motion off `for: "00:01:00"`), followed by the nine distractors copied byte for byte from the Hollow House, with `night-mode-sync` last
    - Same ids as the Hollow House for every shared purpose; no comment lines; presence only through `person.*`
    - _Requirements: 1.1, 1.5, 1.7, 2.1, 2.5, 2.6, 2.7, 2.8, 2.9, 2.10, 2.11, 2.12, 3.2, 3.3, 3.4, 3.5, 3.6, 7.1, 8.1, 8.2, 8.3, 8.5, 9.1, 9.2, 9.3, 9.4_

- [x] 5. Extend the fixture tests to the Quiet House
  - [x] 5.1 Add `quiet-house` to `HOUSES` in `packages/engine/test/fixtures/helpers/samples.ts`
    - The parse, spec, layout and isolation tests of tasks 2.3 to 2.6 now run for both houses
    - _Requirements: 3.2, 13.3, 13.4, 13.5, 13.11, 13.12, 13.14_

  - [x] 5.2 Add the house-spec equality check to `packages/engine/test/fixtures/sampleHouses.spec.test.ts`
    - Assert the Hollow House and Quiet House `house.ears` texts are identical
    - _Requirements: 10.5, 13.7_

  - [x] 5.3 Add the layout equality check to `packages/engine/test/fixtures/sampleHouses.layout.test.ts`
    - Assert the two `layout.json` files are equal as parsed JSON
    - _Requirements: 4.7, 13.7_

  - [x] 5.4 Write `packages/engine/test/fixtures/livingRoomThreshold.test.ts`
    - For each house in `HOUSES`: the `living_room` area of `layout.json` has exactly one light, `light.living_room` with `contributionLux` 350
    - Quiet House: in the IR, `bright-light-off` has a `numeric_state` trigger on `sensor.living_room_lux` whose `above` is greater than `DAY_AMBIENT_LUX` (600, a named constant commented as coming from `03` §3.3) plus the sum of `contributionLux` of the Quiet `living_room` lights
    - _Requirements: 8.1, 8.7, 8.8, 13.15_

- [x] 6. Verify the forum provenance, write `fixtures/samples/SOURCES.md` and the assumptions file
  - [x] 6.1 Open each candidate Home Assistant community thread and record what it says
    - Search for and open (web fetch) each candidate: `https://community.home-assistant.io/t/i-turn-on-the-lights-when-the-luminance-lux-is-low-but-then/635267` for the Lux_Loop_Ghost; `https://community.home-assistant.io/t/automation-modes-solved/308361` and `https://community.home-assistant.io/t/trying-to-create-an-automation-with-three-motion-sensors/697980/55` (post 55) for the Premature_Off_Ghost
    - Read each page and confirm the content describes the ghost mechanism (light raises lux above the off threshold and the drop re-triggers the on-rule; `single` mode with a `delay` ignores new motion so the light turns off while motion continues)
    - For each confirmed thread record the exact URL as opened, the title as shown on the page, the date of the post that describes the pattern, the date the page was opened and checked (today), the verdict, and a one-sentence paraphrase
    - Never invent or guess a URL, title or date; a URL from a search summary alone is not provenance. If a thread cannot be opened or does not match, do not list it as provenance and record "No verified thread found" for that ghost when no other thread is confirmed
    - Open the other `docs/planning/SOURCES.md` §4 candidates listed in the design's candidate table (125452, 437217, 757182) and record a verdict only for those actually opened
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5_

  - [x] 6.2 Write `fixtures/samples/SOURCES.md`
    - Follow the design's structure: one table per ghost with URL, title on page, post date, opened-and-checked date, verdict and paraphrase, filled only from task 6.1; the candidate-verdict table; the note that the 50 lx margin is a chosen number and that the Quiet House `bright-light-off` cannot fire while ambient is at most 600 lx under Env_Defaults
    - Paraphrase only, at most 30 consecutive words quoted from any one thread; no placeholder text remains
    - _Requirements: 1.2, 1.7, 8.4, 11.1, 11.2, 11.3, 11.4, 11.5, 11.6_

  - [x] 6.3 Write `fixtures/samples/README.md`
    - Follow the design's "Assumptions file" section: every number listed as a chosen assumption, taken from the authored fixtures: `contributionLux` of all five lights (350, 300, 200, 300, 150) with only `living_room` used by an expectation; the 50 lx margin; the 1000 lx Quiet threshold derivation (600 day ambient + 350 own light + 50 margin) and its one-light validity condition; the Hollow 300 lx off and 50 lx on thresholds with their reasoning; the 1 min Hollow hallway delay and the 1 min Quiet hallway clear time; the FLIP 10 / 1 minute, WHILE 5 seconds and WHEN 2 minutes values
    - State the dependency on the Counted_Bad_Interval Invariant rule (D-5) and that no Response window opens at t=0 under the R-26 defaults (D-7)
    - State that every expectation is hand-derived with status `expected, not yet verified`; no claim that a ghost is found or absent, no timing, run count or seed result as an outcome, no use of the word "safe"
    - _Requirements: 1.7, 1.8, 8.4, 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7_

- [x] 7. Write `fixtures/samples/expected.json` and its test
  - [x] 7.1 Write `fixtures/samples/expected.json`
    - Use the design's JSON: `schemaVersion` 1, top-level `status` `expected, not yet verified`, two Hollow House ghosts (`hollow-lux-loop` poltergeist, `hollow-hallway-premature-off` phantom with `expectedFixOutcomes` `restart_mode` → `ghost persists` and the M7 `notes`), zero Quiet House ghosts with the `assumptions` list including the D-5 dependency and the seed 42 planned check
    - In the phantom entry, state the expected shorter sequence (`Motion(hallway, on)` held, then `Advance(2 min)`, 2 commands) and that `mode: restart` alone does not remove it because a held sensor makes no new `on` transition
    - Set each ghost's `sources` to exactly the URLs confirmed in task 6.1 and listed in `SOURCES.md`; an empty list for a ghost marked "No verified thread found"
    - _Requirements: 1.2, 1.7, 6.5, 6.6, 11.4, 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7, 12.8_

  - [x] 7.2 Write `packages/engine/test/fixtures/expectedGhosts.test.ts`
    - Schema of Requirement 12: `schemaVersion` 1, top-level `status`, `houses` with `hollow-house` and `quiet-house`; each ghost has string `id`, `ghostClass` in `poltergeist`/`phantom`/`runaway`/`unmet_response`, `monitorSentence`, `involvedAutomationIds`, `mechanism`, `sources`, `status`
    - Every `status` (top level, ghosts, fix outcomes) equals `expected, not yet verified`; every `monitorSentence` is a non-blank line of the matching `house.ears`; every `involvedAutomationIds` entry is an automation id of the matching `automations.yaml`; every `sources` URL appears in `SOURCES.md`
    - Hollow House has exactly the two ghosts of Requirement 12.3; `quiet-house.expectedGhosts` is empty and `quiet-house.assumptions` includes the D-5 dependency; the phantom has `expectedFixOutcomes` with one `restart_mode` → `ghost persists` entry and a `notes` string naming the planned M7 template
    - Neither `expected.json` nor `SOURCES.md` contains the word "safe" as a whole word (case-insensitive)
    - _Requirements: 11.4, 12.1, 12.2, 12.3, 12.4, 12.6, 12.7, 12.8, 13.6, 13.9, 13.13_

  - [x] 7.3 Write the scripted simulator smoke test `packages/engine/test/fixtures/smoke.sim.test.ts`
    - Depends on tasks 4.1, 4.2, 4.3 (Quiet House fixtures) and 5.1 (`quiet-house` in `HOUSES`); follow design Testing Strategy test 8 and the pattern of `packages/engine/test/env/counterfactual.test.ts`, but import only from the engine's public entry point (`parseAutomations`, `collectKnownEntities`, `parseHouseSpec`, `createEnvironmentModel`, `DEFAULT_ASSUMPTIONS`, `simulate`, `runMonitors`)
    - Per house: load with the task 2.1 helper, parse the `house.ears` monitors with `collectKnownEntities(ir, layout)`, build the environment with `createEnvironmentModel(layout, { ...DEFAULT_ASSUMPTIONS, environmentEnabled: true })` (fail with the error if not `ok`), and call `simulate(ir, commands, { seed: 42, layout, initialStates, environment })`
    - Define `SMOKE_INITIAL_STATES` as in the design table: both lights `off`, both motion sensors `off`, `person.alex` and `person.sam` `home`, `lock.front_door` `unlocked`, `sensor.living_room_lux` `"5"`; pass the same object to `simulate` and `runMonitors`
    - Count Automation_Flips locally (step with a `cause` and an `effect` on the entity whose `old !== new`); log every run's flip times and new states for `light.living_room` and `light.hallway`, and every violation's sentence and step index
    - Hollow, Lux_Sequence `[SetAmbient(living_room, dark), Motion(living_room, on), Advance(60 000)]`: assert more than 4 flips of `light.living_room` and at least one `runMonitors` violation whose sentence names `light.living_room`; do not assert the monitor kind or a higher flip count
    - Hollow, Hallway_Sequence `[Motion(hallway, on), Advance(3 000), Motion(hallway, off), Advance(4 000), Motion(hallway, on), Advance(120 000)]`: assert a step with a `cause` sets `light.hallway` to `off` while `binary_sensor.hallway_motion` is `on`, and `runMonitors` with observation time = final simulated time reports the Invariant (WHILE) sentence
    - Quiet, both sequences: Lux_Sequence gives at most 1 flip of `light.living_room`; `runMonitors` (default options, built-in oscillation enabled, observation time = final simulated time) reports no violation for either sequence
    - Test names and messages say "Hauntproof output"; no claim about Home Assistant, no use of the word "safe"; do not read or change `expected.json`
    - TEAM RULE: if the smoke test fails, do not change any fixture or anything under `packages/engine/src/` to make it pass. First report the observed trace verbatim (flip times and new states, every violation's sentence and step index, and the warnings of the simulation result), then stop and ask
    - _Requirements: 13.9, 13.10, 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.8, 15.9, 15.10, 15.11, 15.12, 15.13, 15.14_

- [x] 8. Final checkpoint
  - Run `pnpm verify` from the repository root. Ensure all tests pass, ask the user if questions arise.
  - If `apps/web` tests fail because the old placeholder was replaced, do not edit `apps/web`; report which tests broke so Arnav can fix them.

## Notes

- Every task and sub-task is required. None may be skipped.
- Each task references requirement criteria for traceability. There are no property-based tests because the design has no Correctness Properties section.
- `packages/engine/test/fixtures/helpers/samples.ts` (task 2.1) is not in the design's file table; it holds the fixture loading the design's tests share.
- Task 6.1 is the only task that needs network access. It must open each page; the design's candidate table and the requirements' pre-check do not replace it.
- The explorer (M4) is out of scope. The environment model (M3) is used only by the task 7.3 smoke test. Whether the explorer finds the expected ghosts is checked later by P0-13, and `expected.json` keeps the status `expected, not yet verified`.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "1.3", "2.1"] },
    { "id": 1, "tasks": ["2.2", "2.3", "2.4", "2.5", "2.6"] },
    { "id": 2, "tasks": ["3"] },
    { "id": 3, "tasks": ["4.1", "4.2", "4.3", "6.1"] },
    { "id": 4, "tasks": ["5.1", "6.2", "6.3"] },
    { "id": 5, "tasks": ["5.2", "5.3", "5.4", "7.1"] },
    { "id": 6, "tasks": ["7.2", "7.3"] },
    { "id": 7, "tasks": ["8"] }
  ]
}
```

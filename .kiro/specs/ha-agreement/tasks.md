# Implementation Plan: HA Agreement Harness (M9, P0-12)

## Overview

This plan builds the dev-time HA agreement harness in `validation/` (`@hauntproof/validation`) as two sides that meet only through files (Decision D-1 in `requirements.md` and `design.md`):

- **HA_Side**: plain Node ESM scripts under `validation/scripts/` (`.mjs`, Node 22+, built-in `fetch`/`WebSocket`, no TypeScript, no engine import, no build). Run by hand with Docker. Writes `validation/results/<scenario>/run-<n>/ha.json` plus the Raw_Capture, HA_Traces, Generated_HA_Config and a copy of the Scenario_Definition.
- **Sim_Side**: Vitest tests under `validation/test/` (with TypeScript modules under `validation/src/*.ts`) that import `@hauntproof/engine`, run the same Scenario_Definition, compare with each `ha.json`, and write `validation/REPORT.md` and `validation/summary.json`. Runs in `pnpm test`.
- **Shared_Helpers**: plain `.mjs` with JSDoc types under `validation/src/`, imported by both sides.

The order is: package scaffold, the four Scenario_Definitions (JSON + YAML), the Generator parts and the equality property, the Comparator and its properties, the Shared secrets and Run_Record helpers, the Hauntproof_Runner, verdicts and the Report, the Agreement_Test, a checkpoint, then the HA_Side libraries and `run-ha.mjs`, a second checkpoint, the real Runs, the Report, the secret scans and the final checkpoint.

Every task and sub-task in this plan is required, including every unit test and every property-based test.

TEAM RULES (apply to every task):

- **No result is written by hand.** Every value in `REPORT.md`, `summary.json`, the Run_Records and the real-HA columns of `fixtures/semantics/README.md` comes from a real Run through the harness. No expected value, verdict, count or timing is typed into any of these files. The only human input is `validation/results/<scenario>/classification.json`, written only after the user has seen the disagreement.
- **A disagreement is never removed.** If a Run disagrees, do not edit the Comparator, normalisation, a Scenario_Definition, the Generator or the Tolerance to make HA agree, and do not delete or overwrite a Run_Record. Stop and report the Diff (entity, position, HA entry, Hauntproof entry, kind) and the Run_Record path to the user first; continue only on the user's instruction.
- **Property test failures stop the work.** If a property test fails, do not change the code or the test yet. Stop and report the counterexample exactly as fast-check prints it (the seed, the path and the shrunk value; paste or screenshot the failure output), then wait for the user before fixing.
- **Never modify `packages/engine` or `apps/web`.** The Sim_Side consumes `@hauntproof/engine` only through its public exports (`parseAutomations`, `simulate`, `createEnvironmentModel`, `DEFAULT_ASSUMPTIONS` and exported types). No `.mjs` file imports the engine. Each checkpoint confirms with `git status --porcelain -- packages/engine apps/web` that both are unchanged.
- **No build step.** No `build` script, no emit, no `dist/`, no `tsx`, no type-stripping flag. HA_Side files are `.mjs` run with `node`; Sim_Side `.ts` runs only inside Vitest and is type-checked (no emit) by `validation/tsconfig.json` through the root `pnpm typecheck` (task 1.5).
- **`.d.mts` siblings.** Every task that creates a `.mjs` file under `validation/src/` or `validation/scripts/lib/` also writes its sibling `.d.mts` declaration with the exported signatures, because `.ts` files import these modules and `allowJs` is off (Requirement 1.15).
- **Docker Runs are not part of CI.** Only the `ha:run` script touches Docker, the network or the HA_Token. `pnpm test` and `.github/workflows/ci.yml` never call it. Tests may import `scripts/lib/*.mjs` only with injected fakes for `fetch`, `WebSocket`, the clock and `execFile`; no test imports `scripts/run-ha.mjs`.
- **One Stimulus_Schedule.** Stimulus times, actions and the window end are written only in `scenarios/<id>.json` `schedule`. The Driver and the Command_Mapping both read it; neither holds a wait or window constant of its own (the 30 s and 20-Flip Safety_Stop limits are the only fixed numbers on the HA_Side).
- The only root file edit is the `typecheck` line of the root `package.json` (task 1.5). Do not edit any other line of it, nor the root `.gitignore`, `.gitattributes`, `tsconfig.json` or `.github/workflows/ci.yml`. Ignore rules for the harness live in `validation/.gitignore` only.
- The HA_Token is read only from `validation/.env` and never appears in a log line, error message, console output, Run_Record, the Report, the Summary or a commit.
- Expected failures are returned as values (`{ ok: false, ... }`, Run status `failed` with a reason). The pure modules (`src/scenario.mjs` apart from file reading, `src/haConfig.mjs`, `src/commandMapping.mjs`, `src/historyScan.mjs`, `src/simParams.ts`, `src/normalise.ts`, `src/comparator.ts`, `src/verdict.ts`, `src/reportWriter.ts`) have no network, Docker, clock or randomness access.
- Property tests use fast-check 4.11.0 through `fcConfig` from `validation/test/helpers/fc.ts` (at least 100 runs, `verbose: 1`, seed printed). Each property test name is tagged `Feature: ha-agreement, Property N: <title>`.
- Checkpoints run `pnpm verify` from the repository root (`pnpm typecheck && pnpm test`). `pnpm typecheck` covers the `.ts` files of `validation/` (via `tsc --noEmit -p validation`) but not the `.mjs` files; the `.mjs` files are covered by `test/syntax.test.ts` (`node --check`) and by the tests that import them.

## Tasks

- [x] 1. Scaffold the `@hauntproof/validation` package
  - [x] 1.1 Write `validation/package.json` and update the lockfile
    - Keep `name`, `version`, `private`, `license`; add `"type": "module"`, `"engines": { "node": ">=22" }`, scripts `test` = `vitest --run`, `ha:run` = `node scripts/run-ha.mjs`, `ha:scan-results` = `node scripts/scan-results.mjs`, `ha:scan-history` = `node scripts/scan-history.mjs`, `claims:check` = `node scripts/claims-check.mjs`
    - `dependencies` `@hauntproof/engine: workspace:*`; `devDependencies` pinned exactly to `packages/engine/package.json`: `@types/node` 24.19.4, `fast-check` 4.11.0, `vitest` 5.1.2, `yaml` 2.9.1 (tests only); no `typescript`, `tsx` or `build` script
    - Run `pnpm install` from the repository root and confirm the lockfile gains only the `validation` importer entry and no new resolved version
    - _Requirements: 1.2, 1.7, 1.8, 1.9, 1.12_

  - [x] 1.2 Write `validation/vitest.config.ts` and `validation/test/helpers/fc.ts`
    - `vitest.config.ts` like `packages/engine/vitest.config.ts`: `include: ["test/**/*.test.ts"]`, `environment: "node"`
    - `fc.ts`: export `fcConfig` with `numRuns: 100`, `verbose: 1` and a `seed` taken from `FC_SEED` when set, otherwise generated once per file; export `logSeed(name)` that prints `"<name> seed=<seed>"`
    - _Requirements: 1.4, 1.6_

  - [x] 1.3 Write `validation/.gitignore` and `validation/.env.example`
    - `.gitignore`: `.env`, `ha-runtime/`, `node_modules/`, `*.log`; do not edit the root `.gitignore` or `.gitattributes`
    - `.env.example` with placeholders only: `HP_HA_TOKEN=paste-long-lived-token-here`, `HP_HA_DIGEST=sha256:` followed by 64 zeros, `HP_HA_BASE_URL=http://127.0.0.1:8123`
    - _Requirements: 12.7, 17.9, 17.10, 17.11, 17.14_

  - [x] 1.4 Write `validation/test/boundaries.test.ts` and `validation/test/syntax.test.ts`
    - `boundaries.test.ts` scans `validation/scripts/`, `validation/src/` and `validation/test/`: no `POST` to `/api/states`; no `.mjs` file imports `@hauntproof/engine` or any `.ts` file; `scripts/**` import only `node:*` and `../src/*.mjs` (or `./lib/*.mjs`); `src/*.mjs` import only `node:*` and `src/*.mjs`; `@hauntproof/engine` is imported only by package name, never by a path into `packages/engine`; no test imports `scripts/run-ha.mjs`; `validation/` contains no `dist/`
    - Also assert: `validation/tsconfig.json` has `strict: true` and `noEmit: true`, has no `allowJs` or `checkJs` key, and its `include` globs match `.ts` files only; every `.mjs` under `validation/src/` and `validation/scripts/lib/` has a sibling `.d.mts`; the root `package.json` `typecheck` script equals exactly `tsc --noEmit --strict && tsc --noEmit -p apps/web && tsc --noEmit -p validation`
    - Also scan the pure modules listed in the team rules for `fetch(`, `WebSocket`, `child_process`, `Date.now(`, `new Date(` and `Math.random(`, failing with file and line
    - `syntax.test.ts` runs `process.execPath --check <file>` through `node:child_process` for every `.mjs` under `validation/scripts/` and `validation/src/` and fails naming the file and the stderr
    - Both pass on an empty or partial tree so they guard the package from the first task on
    - _Requirements: 1.2, 1.3, 1.8, 1.9, 1.10, 1.11, 1.13, 1.14, 1.15, 7.3, 11.11_

  - [x] 1.5 Write `validation/tsconfig.json` and change the root `typecheck` script
    - `validation/tsconfig.json` as in the design: `target` ES2022, `module` ESNext, `moduleResolution` Bundler, `strict: true`, `noEmit: true`, `skipLibCheck: true`, `types: ["node"]`, `include: ["src/**/*.ts", "test/**/*.ts", "vitest.config.ts"]`; no `allowJs`, no `checkJs`
    - In the root `package.json`, change only the `typecheck` line to exactly `"typecheck": "tsc --noEmit --strict && tsc --noEmit -p apps/web && tsc --noEmit -p validation"`; this is the only root file edit of the whole plan
    - Run `pnpm typecheck` from the repository root and confirm it passes with `validation/vitest.config.ts` present (task 1.2)
    - _Requirements: 1.9, 1.13, 1.14, 1.15_

- [x] 2. Write the four Scenario_Definitions (JSON + YAML)
  - [x] 2.1 Implement `validation/src/scenario.mjs` and `validation/scenarios/index.json`
    - JSDoc typedefs `Role`, `HelperDef`, `PhysicalParameters`, `Stimulus`, `StimulusSchedule`, `ScenarioJson`, `ScenarioDefinition` exactly as in the design
    - `loadScenario(id, dir)`: read `<id>.json` and `<id>.yaml` as bytes; validate (known roles, unique Helper IDs, every stimulus `entityId` a declared Helper, `action` `input_boolean.turn_on`/`turn_off`, `atMs` strictly increasing from 0, `endMs` > last `atMs` and ≤ 30000, `seed` 42); return `{ ok: true, def: { json, automationsYaml, scenarioSha256 } }` with `scenarioSha256 = sha256(jsonBytes ‖ yamlBytes)` or `{ ok: false, error }`
    - `index.json`: `{ "p0": ["s1", "s2-single", "s2-restart", "s3"], "laterScope": ["S4", "S5", "S6a", "S6b", "S6c", "S6d", "S6e", "S6f"] }`; `listP0()` and `listLaterScope()` read it
    - _Requirements: 1.10, 5.1, 6.2, 6.15, 12.9, 18.1, 18.3_

  - [x] 2.2 Write `validation/scenarios/s1.json` and `validation/scenarios/s1.yaml`
    - `s1.yaml` byte for byte as the design's S1 YAML (automations `s1_a_light_on` and `s1_b_light_off`, `trace.stored_traces: 50`)
    - `s1.json`: Helpers `input_boolean.living_light` (light, `off`), `input_boolean.living_motion` (motion, `off`), `input_number.living_ambient` (ambient, `10`, min 0, max 1000, step 1), `input_number.living_lux` (lux, `10`, min 0, max 1000, step 1); params `ambientLux` 10, `ambientLevel` `dark`, `lightContributionLux` 350, `reportIntervalMs` 2000, `deadbandLux` 0; `schedule` `{ stimuli: [{ atMs: 0, action: "input_boolean.turn_on", entityId: "input_boolean.living_motion" }], endMs: 30000 }`; `storedTracesPerAutomation` 50; `usesLux` true; `seed` 42
    - `expectedFromHaDocs`: the S1 cell of `docs/planning/07` §3.2 quoted verbatim and labelled "expected from HA docs"
    - _Requirements: 3.1, 3.3, 3.4, 3.5, 5.2, 5.5, 5.6, 6.2_

  - [x] 2.3 Write `validation/scenarios/s2-single.json` and `validation/scenarios/s2-single.yaml`
    - YAML as the design's S2 YAML with `alias: "S2 motion light (single)"`, `mode: single`, `trace.stored_traces: 20`, delay 10 s
    - JSON: Helpers light `off`, motion `off`; `schedule` motion `turn_on` at 0, `turn_off` at 3000, `turn_on` at 7000, `endMs` 20000; `storedTracesPerAutomation` 20; `expectedFromHaDocs` the S2 cell of `07` §3.2, labelled
    - _Requirements: 3.1, 3.4, 3.5, 5.3, 5.5, 5.6, 6.2_

  - [x] 2.4 Write `validation/scenarios/s2-restart.json` and `validation/scenarios/s2-restart.yaml`
    - Same as task 2.3 except `alias: "S2 motion light (restart)"` and `mode: restart`; every other YAML byte and every JSON value other than `id` identical to the single files
    - _Requirements: 3.1, 3.4, 3.5, 5.3, 5.5, 5.6, 6.2_

  - [x] 2.5 Write `validation/scenarios/s3.json` and `validation/scenarios/s3.yaml`
    - YAML as the design's S3 YAML (`s3_door_alarm`, `for: seconds: 5`, `trace.stored_traces: 20`)
    - JSON: Helpers `input_boolean.front_door` (door, `off`, `on` = open), `input_boolean.alarm` (alarm, `off`); `usesDoor` true; `schedule` door `turn_on` at 0, `turn_off` at 3000, `turn_on` at 4000, `endMs` 12000; `storedTracesPerAutomation` 20; `expectedFromHaDocs` the S3 cell of `07` §3.2, labelled
    - _Requirements: 3.1, 3.4, 3.5, 5.4, 5.5, 5.6, 6.2_

  - [x] 2.6 Write unit tests for the definitions in `validation/test/scenarios.test.ts`
    - `loadScenario` succeeds for exactly the four P0 ids; `scenarioSha256` changes when one byte of either file changes; invalid variants (stimulus on an undeclared Helper, non-increasing `atMs`, `endMs` 30001) return error values
    - `parseAutomations(def.automationsYaml)` for each: zero `error` diagnostics, no Opaque trigger, condition or action, `coverage.supported === coverage.total`; automation `id`s unique
    - `schedule.endMs` ≤ 30000 for all; S1 30000, S2 ≥ 19000, S3 ≥ 11000; `expectedFromHaDocs` contains "expected from HA docs"
    - Single-source check: no entity ID, Physical_Parameter value, stimulus time or `endMs` of a Scenario appears as a literal in any file under `validation/src/` or `validation/scripts/`
    - _Requirements: 3.4, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 6.2, 6.15_

- [x] 3. Implement the Generator parts and the equality property
  - [x] 3.1 Implement `validation/src/commandMapping.mjs`
    - `toEnvCommands(def)`: `input_boolean.turn_on`/`turn_off` on the Helper with role `motion` → `{ kind: "Motion", area: "living", on }`; on the Helper with role `door` → `{ kind: "Door", entityId, open }`; for `usesLux`, `{ kind: "SetAmbient", area: "living", level: params.ambientLevel }` at virtual time 0 before the first stimulus; gaps between `atMs` → `{ kind: "Advance", deltaMs }`; a tail `Advance` to `schedule.endMs`
    - Entity IDs looked up from Helper roles, times read only from `schedule`; an unmapped stimulus returns `{ ok: false, error: { code: "unmapped_stimulus", stimulus } }`; a lux Scenario without `params.ambientLevel` returns `{ ok: false, error: { code: "missing_ambient_level" } }` and one with a level outside `AMBIENT_LEVEL_NAMES` (exported by `src/scenario.mjs`, no engine import) returns `{ ok: false, error: { code: "unknown_ambient_level", level } }`; nothing is thrown, and `toServiceCalls` returns the same errors
    - _Requirements: 6.9, 6.10, 6.15, 18.2_

  - [x] 3.2 Implement `validation/src/haConfig.mjs`
    - `renderHaConfig(def)` → `{ ok: true, config: { configurationYaml, automationsYaml, sensorReporterYaml? } }`, rendered as text with no YAML package; a lux Scenario missing its light, ambient or lux Helper returns `{ ok: false, error: { code: "missing_helper", role } }` and one missing `lightContributionLux` or `reportIntervalMs` returns `{ ok: false, error: { code: "missing_param", param } }` (never thrown)
    - `configurationYaml`: `http:`, `api:`, `websocket_api:`, `logger` (default `warning`; `logs:` `homeassistant.setup`, `homeassistant.config`, `homeassistant.components.automation` at `info`), `recorder` (`commit_interval: 1`), `automation: !include automations.yaml`; for `usesLux` also `automation sensor_reporter: !include sensor_reporter.yaml`; `input_boolean`/`input_number` blocks for exactly the definition's Helpers with `initial` (`on`/`off` → `true`/`false`, numbers as numbers) and `min`/`max`/`step`; no `default_config:`
    - `automationsYaml` = `def.automationsYaml` unchanged; `sensorReporterYaml` only when `usesLux`: `id: sensor_reporter`, `mode: restart`, `trace.stored_traces` from the definition, state triggers on the `light` and `ambient` Helpers, `delay` = `reportIntervalMs`, `input_number.set_value` on the `lux` Helper with value = ambient + (`lightContributionLux` if light is `on` else 0); all numbers and IDs read from the definition
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.7, 4.1, 4.2, 4.3, 4.4_

  - [x] 3.3 Implement `validation/src/simParams.ts`
    - `buildSimParams(def): SimParamsResult` with `ir = parseAutomations(def.automationsYaml)`, `commands = toEnvCommands(def)` (typed as the engine's `EnvCommand[]`), `seed: 42`, or the Command_Mapping's error value unchanged (`unmapped_stimulus`, `missing_ambient_level`, `unknown_ambient_level`)
    - Layout: one Area `living` (`id`/`name` `living`), `lights` = the `light` Helper with `contributionLux` = `lightContributionLux` (0 when absent), `motionSensors` = the `motion` Helper, `luxSensors` = the `lux` Helper when `usesLux`, `doors` = the `door` Helper when `usesDoor`
    - `initialStates` = every Helper's `initial`, including `input_boolean.alarm` for S3; `assumptions` = `DEFAULT_ASSUMPTIONS` with only `ambientLux[ambientLevel]`, `reportIntervalMs`, `deadbandLux` and `environmentEnabled` (`usesLux`) overridden
    - _Requirements: 6.1, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 6.10, 6.12_

  - [x] 3.4 Write unit tests for the Generator in `validation/test/generator.test.ts`
    - For each definition: `configuration.yaml` (parsed with `yaml`) defines exactly the declared Helpers with their `initial` values, S1 bounds 0..1000; no `default_config`; `automationsYaml === def.automationsYaml`
    - S1 has `sensor_reporter.yaml` with `mode: restart`, both triggers, 2 s delay, 350 in the formula, and its include line; S2-single, S2-restart and S3 have neither; `sensor_reporter` is absent from the Scenario_Automations string
    - Command lists: S1 `[SetAmbient dark, Motion on, Advance 30000]`; S2 `[Motion on, Advance 3000, Motion off, Advance 4000, Motion on, Advance 13000]`; S3 `[Door open, Advance 3000, Door closed, Advance 1000, Door open, Advance 8000]`; assert the cumulative offsets equal `schedule` `atMs` values and the total equals `schedule.endMs` (computed from the JSON, not typed)
    - Layout roles, `initialStates` including the alarm, effective `assumptions` (S1 `ambientLux.dark` 10, `reportIntervalMs` 2000, `deadbandLux` 0, every other field equal to `DEFAULT_ASSUMPTIONS`); a definition with a stimulus on an unmapped Helper returns `unmapped_stimulus` naming it; one unit test per other error value (`missing_ambient_level`, `unknown_ambient_level`, `missing_helper`, `missing_param`)
    - _Requirements: 3.1, 3.2, 3.3, 3.7, 4.1, 4.2, 4.4, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 6.10, 6.15_

  - [x] 3.5 Write property test for Generator single-source equality in `validation/test/generator.property.test.ts`
    - **Property 6: Generator single-source equality**
    - Arbitrary: each of the four definitions plus variants with generated Helper `initial` values (within bounds), `lightContributionLux`, `reportIntervalMs`, `ambientLux`, `ambientLevel` and Stimulus_Schedules (increasing `atMs`, `endMs` ≤ 30000); parse the rendered HA YAML with `yaml` and compare with `initialStates`, `contributionLux`, `assumptions.reportIntervalMs`, `assumptions.ambientLux[level]`; assert `automationsYaml` identity and that the stimuli (time, action, entity) and `endMs` recovered from the `EnvCommand` list equal `schedule`
    - fast-check, `fcConfig` (≥ 100 runs, seed printed)
    - **Validates: Requirements 6.11**

- [x] 4. Implement normalisation and the Comparator with its properties
  - [x] 4.1 Implement `validation/src/comparator.ts`
    - Types `SeqEntry`, `EntitySequences`, `DiffKind`, `DiffEntry`, `FlipReport`, `Comparison` as in the design
    - `compare(ha, hp, { toleranceMs: 1000, comparedWindowMs, entities, isS1, flips? })`: per entity, match when lengths are equal, values equal at each position and `|ha.offsetMs − hp.offsetMs| ≤ 1000` at each position; Diff entries per position with `missing`, `extra`, `value_mismatch` or `timing`, sorted by entity then position
    - Margin_Rule (design "Margin_Rule"): each side keeps entries with `0 ≤ offsetMs ≤ comparedWindowMs + 1000`; pair by position; drop a pair with both entries past `comparedWindowMs` and an unpaired entry past it; a pair with one entry inside and one in the margin is compared normally
    - S1: the same Margin_Rule on the Flip lists; counted Flip counts and offsets per side; disagree when the counts differ or any same-position pair differs by more than 1000 ms; `agree` only when every compared entity matches and, for S1, the Flip check passes; pure, total, never throws
    - _Requirements: 11.1, 11.3, 11.6, 11.7, 11.8, 11.9, 11.10, 11.11_

  - [x] 4.2 Implement `validation/src/normalise.ts`
    - `normaliseValue(entityId, raw)`: an `input_number` value that parses as a finite number becomes the number; everything else, including `unknown` and `unavailable`, stays the string
    - `haSequences(raw, def, driverContextIds, windowEndMs)`: from `state_changed` entries, `offsetMs = haEventTime − T0` with no jitter correction, entries with `0 ≤ offsetMs ≤ windowEndMs` only (Compared_Window plus the 1 s margin; the Comparator applies the Margin_Rule), every declared Helper, `input_number.living_ambient` changes kept only when their context matches a Driver call; `windowEndMs` comes from `ha.json`
    - `hpSequences(trace, def, windowEndMs)`: from state steps, `offsetMs = step.time`, `value = normaliseValue(effect.new)`, same range
    - `haFlips` (light changes with non-null `context.parent_id`) and `hpFlips` (light steps with `cause`, `effect.old` non-null, `effect.new !== effect.old`), offsets with `0 ≤ offsetMs ≤ windowEndMs`
    - `agreement.ts` passes `comparedWindowMs(windowEndMs)` (= `windowEndMs − 1000`) to the Comparator
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 11.8_

  - [x] 4.3 Write unit tests for normalisation in `validation/test/normalise.test.ts`
    - `"360.0"` and `"360"` on `input_number.living_lux` normalise to 360; `"on"`, `unknown`, `unavailable` stay strings; a numeric-looking value on an `input_boolean` stays a string
    - HA offsets are event time minus T0 with no correction; entries before T0 or after the window end are dropped, entries in the 1 s margin up to the window end are kept, on both sides; an ambient change without a Driver context is excluded and one with a Driver context is kept
    - Flip detection on both sides: a Driver-caused light change is not a Flip; an automation-caused one is; Flips in the margin up to the window end are kept and later ones dropped
    - _Requirements: 11.1, 11.2, 11.4, 11.5, 11.8_

  - [x] 4.4 Write unit tests for the Comparator in `validation/test/comparator.test.ts`
    - Hand-built sequences produce each Diff kind with the HA and Hauntproof entries at the position
    - Offsets 1000 ms apart match and 1001 ms apart give `timing`; drift that accumulates across intervals but stays within 1000 ms of each offset still matches
    - S1 example oscillation: equal Flip counts within tolerance agree; one extra Flip or one Flip 1001 ms late disagrees
    - Margin_Rule with `comparedWindowMs` 19000: S1 HA Flip at 18500 ms and Hauntproof Flip at 19200 ms match (`agree: true`, empty Diff, Flips agree); a pair both past the window is dropped; an unpaired entry only in the margin is dropped; an unpaired entry inside the window is still `missing`/`extra`; offsets 1001 ms apart across the cut give `timing`
    - _Requirements: 11.1, 11.3, 11.6, 11.7, 11.8, 11.9, 11.10_

  - [x] 4.5 Write shared arbitraries in `validation/test/helpers/arbitraries.ts`
    - `entitySequencesArb` (entity IDs loaded from the four definitions, strictly increasing `offsetMs` inside a window, number or string values), `matchingPairArb`, `flipListArb`, `rawCaptureArb` (`state_changed` events on the definitions' Helpers with ISO times, contexts and numeric strings such as `"360.0"`)
    - _Requirements: 11.12, 11.13, 11.14, 11.15, 11.16_

  - [x] 4.6 Write property test for Comparator reflexivity in `validation/test/comparator.reflexive.property.test.ts`
    - **Property 1: Comparator reflexivity**
    - For all generated Entity_Sequence sets, `compare(x, x)` gives `agree: true` and an empty Diff; fast-check with `fcConfig`
    - **Validates: Requirements 11.12**

  - [x] 4.7 Write property test for Comparator symmetry in `validation/test/comparator.symmetry.property.test.ts`
    - **Property 2: Comparator symmetry**
    - For all generated pairs, `compare(a, b).agree === compare(b, a).agree` and the Diff of the swap equals the original Diff with `ha`/`hp` swapped and `missing`/`extra` exchanged; fast-check with `fcConfig`
    - **Validates: Requirements 11.13**

  - [x] 4.8 Write property test for the Tolerance metamorphic relation in `validation/test/comparator.tolerance.property.test.ts`
    - **Property 3: Tolerance metamorphic**
    - For all matching sets, shifting every `offsetMs` of one side by any `d` with `|d| ≤ 1000` keeps `agree: true`; shifting one entry by more than 1000 ms (keeping order) gives a `timing` Diff entry at that position; fast-check with `fcConfig`
    - **Validates: Requirements 11.14**

  - [x] 4.9 Write property test for the S1 exact Flip count in `validation/test/comparator.flips.property.test.ts`
    - **Property 4: S1 exact Flip count**
    - For all matching S1 Flip lists, adding one Flip or removing one Flip on either side makes `agree: false`; fast-check with `fcConfig`
    - **Validates: Requirements 11.15**

- [x] 5. Implement the Shared secrets and Run_Record helpers
  - [x] 5.1 Implement `validation/src/secrets.mjs`
    - `TOKEN_RE` as in the design; `scanText(text, configuredToken?)` → `{ match, snippetRedacted? }` where the snippet never contains the matched text; `redact(text, configuredToken?)` replaces every Token_Like_String with `[REDACTED]`
    - `scanFiles(paths, token?)` and `resultsScan(root, token?)` → `Array<{ file }>` for every file (including `.gz`, decompressed) with a Token_Like_String; a missing root returns `[]`
    - _Requirements: 1.10, 17.3, 17.4, 17.6, 17.7_

  - [x] 5.2 Implement `validation/src/runRecord.mjs`
    - JSDoc typedefs `RawCaptureEntry`, `RawCapture`, `CallLogEntry`, `SafetyStopRecord`, `HaRunFile` (schema `hauntproof.ha-run/1`, fields as in the design)
    - `stableStringify` (sorted keys at every level, final newline); `writeRunFile(runDir, name, content, { token })`: serialise, run `scanText` with the configured token, on a match write nothing and return `{ ok: false, reason: "secret_in:<name>" }` without the matched text; files over 1 MB written only as `<name>.gz`
    - `readRunFile(runDir, name)` reads either form; `nextRunDir(resultsDir, scenarioId)` returns the next free `run-<n>` and never reuses one
    - `knownLimitations(def)` for lux Scenarios: E-06 recomputation only on a computed-lux change, ambient set by Ambient_Level not by number, the `ambientLux` override differing from the default 5 lx (E-01, E-05)
    - _Requirements: 1.10, 6.13, 12.1, 12.2, 12.4, 12.8, 12.10, 17.4, 17.5_

  - [x] 5.3 Implement `validation/src/historyScan.mjs`, `validation/scripts/scan-history.mjs` and `validation/scripts/scan-results.mjs`
    - Scope: the history scan covers `validation/results/` only, its current files and their git history; test sources, `.kiro/` and `tasks.meta.json` (which hold a deliberate fake token) are not scanned
    - `historyScan.mjs`: pure `scanGitText(text)` returning match count and commit or file names (never the matched text), using `TOKEN_RE`; pure `filterFilesToPrefix`, `filterGitTextToPrefix` and `scanResultsHistory` keep only paths starting with `validation/results/` (defence in depth)
    - `scan-history.mjs`: from the repository root, `execFile("git", ["ls-files", "--", "validation/results"])` for the working-tree pass and `execFile("git", ["log", "-p", "--all", "--", "validation/results"])` for the history pass, applies `scanResultsHistory`, writes `validation/secret-scan.json` with the exact commands, ISO scan date and result via `writeRunFile`'s `stableStringify`; exit 1 on a match
    - `scan-results.mjs`: runs `resultsScan` over `validation/results/` and exits 1 listing file names only
    - _Requirements: 17.6, 17.12, 17.13_

  - [x] 5.4 Write unit tests for secrets in `validation/test/secrets.test.ts`
    - A planted `ey...` JWT-shaped string and the configured token are found and the file named; clean synthetic files and base64 text without the three-segment `ey` shape pass; snippets and `redact` output never contain the token
    - The real-repository check: `resultsScan` over `validation/results/` reports nothing (passes when the directory is absent or empty) and fails naming each file with a Token_Like_String
    - _Requirements: 17.3, 17.4, 17.6_

  - [x] 5.5 Write unit tests for the Run_Record helpers in `validation/test/runRecord.test.ts`
    - Writing the same content twice into two temp dirs gives byte-identical files; key order is sorted regardless of insertion order
    - A synthetic file over 1 MB is stored only as `.gz` and reads back equal; smaller files are plain JSON
    - A planted token makes `writeRunFile` write nothing and return `secret_in:<name>` without the token; `nextRunDir` skips existing directories; lux Scenarios carry the three known limitations, non-lux Scenarios none
    - _Requirements: 6.13, 12.4, 12.8, 12.10, 17.5_

  - [x] 5.6 Write unit tests for the history scan in `validation/test/scanHistory.test.ts`
    - Scope: the history scan covers `validation/results/` current files and history only; the scope cases added in task 5.3 (fake token in `validation/test/` and `.kiro/` diffs reports 0, the same token in a `validation/results/` diff is reported, both commands carry `-- validation/results`) stay
    - Synthetic `git log -p` text with a token in a removed line of a `validation/results/` file is reported with its commit; clean text reports zero matches; the scan record holds the command, date and result and no matched text
    - _Requirements: 17.12, 17.13_

  - [x] 5.7 Write property test for the capture round trip in `validation/test/capture.roundtrip.property.test.ts`
    - **Property 5: Capture round-trip**
    - For `rawCaptureArb` values (some above the 1 MB gzip threshold), write with `writeRunFile` to a temp dir, read back with `readRunFile`, and assert `haSequences(readBack)` deep-equals `haSequences(inMemory)`; fast-check with `fcConfig`
    - **Validates: Requirements 11.16**

  - [x] 5.8 Write property test for the Results_Scan in `validation/test/secrets.property.test.ts`
    - **Property 7: Results_Scan detects planted tokens**
    - Arbitrary file contents and names in a temp dir: with a generated JWT-shaped token (or the configured token) inserted at a random position the scan reports that file; contents generated without one (a filter excluding `TOKEN_RE` and the configured value) report no match; fast-check with `fcConfig`
    - **Validates: Requirements 17.7**

- [x] 6. Implement the Hauntproof_Runner
  - [x] 6.1 Implement `validation/src/runner.ts`
    - `runHauntproof(hp)`: `createEnvironmentModel(hp.layout, hp.assumptions)` (an `EnvError` becomes a failed result with the error path), then `simulate(hp.ir, hp.commands, { seed: 42, layout, initialStates, environment })`; return `{ trace, warnings, last, finalState }`
    - _Requirements: 6.3, 6.12_

  - [x] 6.2 Write unit tests for the runner in `validation/test/runner.test.ts`
    - Test names say "Hauntproof output"; no claim about HA
    - S1: no `input_number.living_lux` step at 2000 ms with value `"10"` (OQ-12); S2-single turns the light off at 10000 ms; S2-restart at 17000 ms; S3 sets the alarm `on` at 9000 ms; virtual time reaches `schedule.endMs`
    - If any of these fails, do not change a Scenario_Definition, the Generator or anything under `packages/engine`; report the observed trace steps and warnings and stop
    - _Requirements: 6.12, 11.4_

  - [x] 6.3 Write property test for runner determinism in `validation/test/runner.property.test.ts`
    - **Property 8: Hauntproof_Runner determinism**
    - For all four Scenarios and generated variants (as in task 3.5), running `buildSimParams` then `runHauntproof` twice and serialising with `stableStringify` gives byte-identical strings; fast-check with `fcConfig`
    - **Validates: Requirements 12.5**

- [x] 7. Implement verdicts, the Report, the Summary and the claims check
  - [x] 7.1 Implement `validation/src/verdict.ts`
    - `loadRuns(resultsDir, defs)`: read every `run-<n>/ha.json` with `readRunFile`; check the `hauntproof.ha-run/1` schema (a mismatch is returned as a schema error, which the Agreement_Test turns into a failure); a `scenarioSha256` different from the current definition marks the Run not completed with reason `scenario_changed`
    - `deriveVerdicts(runs, classifications)`: `agree` when 3 Runs are `completed` and all agree; `disagree` when at least one completed Run does not agree; `not_run` when fewer than 3 completed (including no `ha.json`), listing failed or stale Runs with reasons
    - Read `results/<scenario>/classification.json` (`class`, `evidence`, `assumptionId` for `our_assumption`, `bugfixSpec` for `our_bug`); never create it
    - `Summary { scenariosRun, scenariosAgree, perScenario, disagreeOrNotRun }`; N counts only P0 Scenarios with a Complete_Run_Set (at least 3 `completed` Runs with the current Scenario_Hash) and M counts those of N with Verdict `agree`; a `not_run` Scenario and a partially-run Scenario (fewer than 3 completed Runs, even one whose Verdict is `disagree`) count in neither; later-scope Scenarios excluded from N and M
    - _Requirements: 12.9, 13.2, 13.3, 13.4, 13.5, 14.3, 15.1, 15.8, 15.9, 15.12, 18.3_

  - [x] 7.2 Implement the Report text in `validation/src/reportWriter.ts`
    - Pure, no clock: per Scenario the definition, "expected from HA docs" quotation, Image_Digest, HA_Version, Hauntproof result, HA result, Verdict, Disagreement_Class with evidence, known limitations, links to every Run_Record artifact; "not run" result cells while no Run completed
    - Semantics_Register rows per Scenario (S1: R-01, R-08 indirectly, R-12, R-21, R-28 and E-01, E-05; S2: R-01, R-03, R-15, R-16, R-17, R-21, R-27, R-28; S3: R-01, R-04, R-05, R-27); the not-validated list R-06, R-07, R-09, R-11, R-13, R-20, R-22, R-34, R-37
    - Fixed statements: semantics and coupling validated, real-world lux physics not validated; the Sensor_Reporter is replaced on the Hauntproof side by the environment model and that substitution is part of what S1 cross-checks; S1 to S3 depend on A-ORD and do not test A-ORD, A-ORD-2 or A-ORD-3; the Helper IDs vs golden-trace IDs note for S2/S3
    - For `disagree`: the HA_Trace entries and Hauntproof_Trace steps at every Diff position; all disagreements of all Run_Records stay listed, including reproduction Runs
    - Agreement sentence "Agrees with real Home Assistant on the M scenarios we tested (results in repo)" with M and N from the Summary, only when at least one Scenario has 3 completed Runs; no forbidden claim of `02` §8 or `limitations.md`; S4, S5, S6a to S6f listed as "not run (later scope)"
    - _Requirements: 4.5, 6.13, 14.2, 14.8, 14.9, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.11, 16.2, 16.4, 16.7, 18.3_

  - [x] 7.3 Implement the finalisation gates in `validation/src/reportWriter.ts`
    - `writeReport` returns `final: false` with `notFinalReasons` when the Results_Scan has a match, the history scan record is missing, has a match or has a `scanDateIso` older than the newest `ha.json` `finishedAtIso`, a `disagree` Scenario has no classification, `ha_nondeterminism` is set while the HA sides of that Scenario's Runs are identical or the HA_Traces show no timing variation, `our_assumption` lacks an assumption ID, or `our_bug` lacks a `bugfix-*` spec link
    - A not-final Report is marked "Not final" with the reasons and omits the agreement sentence; a final Report records the secret-scan command, scan date and result
    - _Requirements: 13.3, 14.3, 14.4, 14.5, 14.6, 14.7, 17.8, 17.13_

  - [x] 7.4 Implement `validation/src/claims.mjs` and `validation/scripts/claims-check.mjs`
    - `checkClaims({ readme, trustStripSources, summary })`: find every agreement number in the repository README (when present) and every "Agrees with real Home Assistant on M/N tested scenarios" string in `apps/web/src` (read only); report each number that differs from `summary.json` (first number vs `scenariosAgree`, second vs `scenariosRun`, which counts Complete_Run_Sets only), and any statement present while no Scenario has 3 completed Runs
    - `claims-check.mjs` reads the files, prints mismatches and exits 1 on any
    - _Requirements: 15.8, 16.3, 16.4, 16.8_

  - [x] 7.5 Implement `validation/src/semanticsReadme.ts`
    - Rewrite only the "Real-HA result" and "Real-HA verdict" cells of the S2-single, S2-restart and S3 rows in `fixtures/semantics/README.md` text with a link to `validation/REPORT.md` and the Verdict; return the text unchanged for a Scenario with Verdict `not_run`; leave the golden trace files and their label untouched
    - _Requirements: 16.1, 16.5, 16.6_

  - [x] 7.6 Write unit tests for verdicts and the Summary in `validation/test/verdict.test.ts`
    - Synthetic run directories: 3 completed agreeing → `agree`; one completed disagreeing → `disagree`; 2 completed + 1 failed → `not_run` with the failed reason; no `ha.json` → `not_run`; a changed `scenarioSha256` → `scenario_changed`, not completed; a malformed `ha.json` → schema error; N and M; later-scope Scenarios excluded; reproduction Runs (run-4..6) kept and counted in the disagreement list
    - N/M counting: S1 and S2-single each with 3 completed agreeing Runs, S2-restart with no `ha.json`, S3 with 2 completed Runs → `scenariosRun` 2, `scenariosAgree` 2 (not 3 or 4); a Scenario with 1 completed disagreeing Run has Verdict `disagree` but is not in N; a Scenario with 3 Runs of which one is `scenario_changed` is not in N
    - _Requirements: 12.9, 13.2, 13.3, 13.4, 13.5, 14.1, 15.8, 15.9, 15.12, 18.3_

  - [x] 7.7 Write unit tests for the Report text in `validation/test/reportWriter.test.ts`
    - No runs: every P0 Scenario present with "not run" cells, no agreement sentence, later scope listed
    - Synthetic runs: register rows, E-01/E-05, not-validated list, scope statements, Sensor_Reporter substitution statement, known limitations, artifact links, Helper-vs-golden note, Diff-position trace excerpts for a disagreement; no forbidden claim strings; two calls with the same input give identical strings
    - _Requirements: 4.5, 6.13, 14.2, 14.8, 14.9, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.11, 16.2, 16.4, 16.7, 18.3_

  - [x] 7.8 Write unit tests for the finalisation gates in `validation/test/finalise.test.ts`
    - Each refusal condition of task 7.3 gives `final: false` with its reason and a "Not final" Report without the agreement sentence; a stale history scan refuses; a valid set is final and the Report contains the scan command, date and result
    - _Requirements: 13.3, 14.4, 14.5, 14.6, 14.7, 17.8, 17.13_

  - [x] 7.9 Write unit tests for the claims check and the semantics README update in `validation/test/claims.test.ts`
    - A README number that differs from the Summary is reported; matching numbers pass; a statement with no 3-Run Scenario is reported
    - With the Summary of the N/M example in task 7.6 (Complete_Run_Sets for S1 and S2-single only): a trust-strip line "Agrees with real Home Assistant on 2/2 tested scenarios" passes; "2/3" and "2/4" are reported
    - The real-repository check: `checkClaims` over the repository README, `apps/web/src` and `validation/summary.json` (when present) reports no mismatch
    - On a copy of `fixtures/semantics/README.md`, only the real-HA cells of the S2/S3 rows change and the label "Hauntproof output, not an HA result" stays
    - _Requirements: 15.8, 16.3, 16.4, 16.5, 16.6, 16.8_

- [x] 8. Implement the Agreement_Test
  - [x] 8.1 Implement `validation/src/agreement.ts`
    - `runAgreement({ validationDir, repoRoot })`: for each P0 Scenario `loadScenario`, `buildSimParams`, `runHauntproof`; for each loaded Run with status `completed` and a matching Scenario_Hash, read `raw-capture.json`, build `haSequences`/`hpSequences`/Flips with the Run's `windowEndMs` and Driver context IDs, `compare`, and write `hauntproof-parameters.json`, `hauntproof-trace.json` and `comparison.json` (with known limitations and the engine version from `@hauntproof/engine`'s `package.json`) into the run directory with `writeRunFile`
    - Then `deriveVerdicts`, `resultsScan`, read `secret-scan.json`, `writeReport`, and write `REPORT.md`, `summary.json` and the `fixtures/semantics/README.md` update; return `{ verdicts, final, notFinalReasons, failures }` where `failures` lists Results_Scan matches, schema errors and unclassified or invalid `disagree` classifications only
    - _Requirements: 6.3, 6.12, 11.1, 12.1, 12.2, 12.3, 12.10, 13.5, 15.1, 15.9, 15.10, 15.11, 16.1, 16.6_

  - [x] 8.2 Write the Agreement_Test `validation/test/agreement.test.ts`
    - One `describe` per P0 Scenario calling `runAgreement` on the real `validation/` directory; `expect(failures).toEqual([])`; a Scenario with no `ha.json` logs `not_run` and passes; `agree`, `not_run` and a classified `disagree` pass
    - The test never edits `ha.json`, `raw-capture.json`, HA_Traces or `classification.json`
    - _Requirements: 1.6, 15.9, 15.10_

  - [x] 8.3 Write unit tests for the agreement flow in `validation/test/agreementFlow.test.ts`
    - On a temp copy of `validation/` with synthetic run directories: empty `results/` → all `not_run`, no failures, a Report with "not run" cells; an agreeing synthetic run writes the three Sim_Side files; running twice gives byte-identical `REPORT.md`, `summary.json` and comparison files; a malformed `ha.json` and an unclassified `disagree` appear in `failures`; a classified `disagree` does not
    - _Requirements: 12.4, 15.9, 15.10, 15.11_

- [x] 9. Checkpoint: Sim_Side and Shared_Helpers complete
  - Run `pnpm verify` from the repository root. Ensure all tests pass, ask the user if questions arise.
  - Confirm `git status --porcelain -- packages/engine apps/web` is empty, `pnpm test` ran the validation suite with no Docker, network or `validation/.env`, and every Scenario reports `not_run`.

- [x] 10. Implement the HA_Side libraries
  - [x] 10.1 Implement `validation/scripts/lib/env.mjs`
    - Read `validation/.env` only (resolved from the module location); parse `HP_HA_TOKEN`, `HP_HA_DIGEST`, `HP_HA_BASE_URL`; `requireToken()` returns `{ ok: false, missing: "HP_HA_TOKEN" }` when absent; `writeEnvVar(name, value)` updates one variable without printing it; no function returns the token inside a message string
    - _Requirements: 3.8, 17.1, 17.2, 17.3_

  - [x] 10.2 Implement `validation/scripts/lib/docker.mjs`
    - Injectable deps `{ execFile, fetch, now, sleep }`; Docker through `execFile` with argument arrays only
    - `resolveDigest(env, deps)`: reuse a real `HP_HA_DIGEST`; otherwise `docker pull ghcr.io/home-assistant/home-assistant:stable`, `docker inspect --format "{{index .RepoDigests 0}}"`, extract `sha256:...`, store with `writeEnvVar`
    - `prepareRuntimeDir(runtimeDir, configFiles)`: fail if `runtimeDir` exists (never reused); create it and write the Generated_HA_Config; `startContainer(runtimeDir, digest, deps)`: require a prepared directory; `docker run -d --rm -p 127.0.0.1:8123:8123 -v <abs runtimeDir>:/config ghcr.io/home-assistant/home-assistant@<digest>`; `stopContainer(id)`: `docker rm -f`, safe twice
    - `checkConfig(runtimeDir, digest, deps)`: `docker run --rm -v <abs runtimeDir>:/config --entrypoint python <image>@<digest> -m homeassistant --script check_config -c /config`; invalid on a non-zero exit, a `Failed config` / `Invalid config` line or an `ERROR` / `CRITICAL` line → `ha_config_invalid: <first error line>`; Docker's own exit codes 125–127 → `check_config:docker_failed`; returns the raw output for the caller to redact and save
    - `containerLogs(id, deps)`: `docker logs <id>` stdout and stderr, never throws
    - `waitForReady(timeoutMs, deps)`: poll `GET /api/onboarding` until a JSON step list; after onboarding, under one time limit: `GET /api/` and `version` from `GET /api/config`; then `GET /api/config` until `state` `RUNNING` with `automation` in `components`; then `GET /api/states` until every `deps.expectedAutomationIds` entry is the `attributes.id` of an `automation.*` entity; timeout → `ha_not_running (...)` or `automations_not_loaded: missing <ids>`
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 3.6, 8.5, 12.7, 17.9_

  - [x] 10.3 Implement `validation/scripts/lib/onboard.mjs`
    - `POST /api/onboarding/users` → `auth_code`; `POST /auth/token` (form-encoded, `authorization_code`, `client_id` `http://127.0.0.1:8123/`) → access token in memory; WebSocket `auth`, `auth_ok`, `auth/long_lived_access_token` (`client_name` `hauntproof-validation`) → HA_Token written with `writeEnvVar("HP_HA_TOKEN", ...)`
    - A differing response shape returns `{ ok: false, step }`; no token value in any message
    - _Requirements: 3.8, 17.1, 17.3_

  - [x] 10.4 Implement `validation/scripts/lib/capture.mjs`
    - Built-in `WebSocket` (injectable): authenticate (auth messages never stored), `subscribe_events` for `state_changed`, resolve "subscribed" on the `result` success; append each event with `time_fired` and local receipt time to the `RawCapture`
    - T0 = `time_fired` of the first event whose `context.id` matches the first Driver call's context; count light Flips (role `light`, non-null `context.parent_id`) since T0 and signal at 20; a close before the window end records `failed` with the close time
    - _Requirements: 8.2, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6_

  - [x] 10.5 Implement `validation/scripts/lib/driver.mjs`
    - `runSchedule(def, ctx, deps)`: wait for the Capture subscription; issue each `schedule.stimuli` entry as `POST /api/services/<domain>/<service>` with `{ entity_id }` at its `atMs` after the local send time of the first; log `scheduledAtMs`, `sentAtMs`, local send ISO, path, entity, HTTP status and context id; > 250 ms late adds a warning; non-2xx or connection failure applies the Safety_Stop and returns `failed` with the call and status; wait until `schedule.endMs` after T0
    - `safetyStop(ctx, reason, deps)`: exactly once, at `schedule.endMs` (`schedule_end`), T0 + 30 s (`timeout_30s`), the Capture's 20-Flip signal (`flips_20`) or an error (`error`), whichever is first; `POST /api/services/automation/turn_off` with `{ entity_id: "all" }`; record reason, offset from T0 and the `automation.*` entities from `GET /api/states`
    - `enableAutomations(ctx, deps)`: `POST /api/services/automation/turn_on` with `{ entity_id: "all" }`, then `GET /api/states`; `ok` only when the call is 2xx, at least one `automation.*` entity exists and every one is `on`; otherwise `{ ok: false, reason: "automations_not_on" }` naming the entities concerned; returns the `automationsOn` record (status, `allOn`, entity IDs) for `ha.json`
    - _Requirements: 6.15, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9, 8.1, 8.2, 8.3, 8.4, 8.6, 8.7, 8.8_

  - [x] 10.6 Implement `validation/scripts/lib/traces.mjs`
    - `fetchTraces(ws, automationIds)`: `trace/list` then `trace/get` per run for every automation item id HA reported (Scenario automations and `sensor_reporter`); warn naming the automation and both counts when the trace count is below the `automation_triggered` count in the Raw_Capture window
    - _Requirements: 10.1, 10.2_

  - [x] 10.7 Write unit tests for env, Docker and onboarding in `validation/test/haLifecycle.test.ts`
    - Injected fakes only, no Docker or network: `requireToken` with no `.env` returns the variable name only; the `docker run` argument array binds `127.0.0.1:8123` and references `@sha256:`; RepoDigests parsing; a recorded digest is reused; onboarding request bodies and a mismatched response shape return the failing step; the startup timeout path returns `failed`; no message contains the token
    - `prepareRuntimeDir` refuses an existing directory and `startContainer` an unprepared one; the `check_config` argument array; a non-zero exit, a `Failed config` / `Invalid config` line or an `ERROR` line is `ha_config_invalid`, exit 127 is `check_config:docker_failed`; `containerLogs` returns stdout and stderr
    - `waitForReady`: `STARTING` then `RUNNING`; a late `automation` component and a late expected automation are waited for; an expected automation that never appears gives `automations_not_loaded` naming it; a state never `RUNNING` gives `ha_not_running`; one time limit covers all phases
    - _Requirements: 2.2, 2.4, 2.5, 2.6, 2.7, 3.8, 17.2, 17.3_

  - [x] 10.8 Write unit tests for the Driver, Capture and traces in `validation/test/driverCapture.test.ts`
    - Fake `fetch`, fake WebSocket and fake clock: no stimulus before the subscription result; calls are issued exactly at the `schedule` `atMs` values and the window ends at `schedule.endMs`; lateness over 250 ms warns; a 500 response applies the Safety_Stop and fails the Run; the Safety_Stop fires once with the first condition's reason; `automation.turn_off` uses `entity_id: all`; T0 context matching; auth messages absent from the Raw_Capture; an early close fails; the trace-count warning names both counts
    - `enableAutomations` with a fake HA that models automation `on`/`off` state: automations that start `off` (as a Safety_Stop leaves them) are `on` before the first stimulus; a sequence of two Runs on two fakes where Run 1 ends with the Safety_Stop (`turn_off` all) still has Run 2 call `turn_on` all before its first stimulus; a fake that leaves one automation `off`, has no `automation.*` entity, or returns 500 gives `automations_not_on` and no stimulus call
    - _Requirements: 6.15, 7.4, 7.6, 7.7, 7.8, 7.9, 8.1, 8.2, 8.3, 8.4, 8.6, 8.7, 8.8, 9.1, 9.4, 9.5, 9.6, 10.2_

- [x] 11. Wire the HA run command
  - [x] 11.1 Implement `validation/scripts/lib/orchestrate.mjs`
    - `runScenarioOnHa(id, deps)`: `loadScenario`; `toEnvCommands` (unmapped stimulus → no container, report the error); `nextRunDir`; `resolveDigest`; `renderHaConfig` (an error value → no container, report the error); `prepareRuntimeDir` (a fresh `ha-runtime/<scenario>/run-<n>/config`); `checkConfig` (output saved redacted as `ha-check-config.txt`; `ha_config_invalid` → no HA container); `startContainer`; `waitForOnboarding`; onboarding; `requireToken`; `waitForReady` with `expectedAutomationIds(config)` (HA_Version, RUNNING, every expected automation; `ha_not_running` / `automations_not_loaded`); list automations; `enableAutomations` (on `automations_not_on` the Run is `failed`, no Capture subscription and no stimulus); Capture subscribe; `runSchedule`; `fetchTraces`; teardown in `finally` (Safety_Stop, then `containerLogs` saved redacted as `ha-container-log.txt`, then `stopContainer`), on completed and failed Runs
    - Write through `writeRunFile`: `ha.json` (schema `hauntproof.ha-run/1` with `scenarioSha256`, status, reason, digest, version, `git rev-parse HEAD`, `process.version`, T0, `finishedAtIso`, `windowEndMs`, Driver calls, `automationsOn` record, Safety_Stop record, `flipsSeen`, warnings, file paths including `haCheckConfig` and `haContainerLog` when written), `raw-capture.json`, `ha-traces/`, `generated/`, `scenario/`, `ha-check-config.txt`, `ha-container-log.txt`; a `secret_in:<name>` result sets the Run `failed` with the file name; a failed Run still writes `ha.json`
    - The generated `configuration.yaml` `logger` keeps `default: warning` and adds `logs:` with `homeassistant.setup`, `homeassistant.config` and `homeassistant.components.automation` at `info`
    - Every console line passes through `redact`
    - Privacy scrubber (`makePrivacyScrubber`, design "Privacy scrubber"): the saved `ha-container-log.txt` and `ha-check-config.txt`, the `ha.json` warnings and reason, and console lines have the user home path replaced with `<USER_PATH>`, the OS user name with `<REDACTED>`, the hostname with `<HOSTNAME>` (from `node:os`, injectable as `deps.host`) and the onboarding owner username and display name with `<HA_USER>`; the onboarding password is generated in the orchestration (injectable as `deps.password`) and redacted as a Run secret
    - _Requirements: 1.5, 1.8, 2.6, 2.7, 2.8, 3.6, 6.10, 8.5, 8.6, 8.8, 9.5, 12.1, 12.2, 12.3, 12.9, 12.10, 13.1, 14.1, 17.2, 17.3, 17.5_

  - [x] 11.2 Implement `validation/scripts/run-ha.mjs`
    - Argument `s1 | s2-single | s2-restart | s3 | all` (from `listP0()`); calls `runScenarioOnHa` with real `execFile`, `fetch`, `WebSocket` and clock; prints a redacted one-line result per Run (path, status, reason); exit 1 when any Run failed
    - _Requirements: 1.7, 1.8, 13.1_

  - [x] 11.3 Write unit tests for the orchestration in `validation/test/orchestrate.test.ts`
    - Injected fakes for Docker, HA and the clock: run numbering skips existing directories; a failed startup or capture writes `ha.json` with `failed` and a reason; teardown runs after an exception; an unmapped stimulus starts no container; the written `ha.json` passes the `verdict.ts` schema check and carries the Scenario_Hash, git commit and `windowEndMs` = `schedule.endMs`
    - Readiness: `/api/config` `STARTING` → `RUNNING` with `enableAutomations` only after RUNNING; the `automation` component missing until late (waits, then proceeds); an expected automation entity missing until late (waits) and never appearing (`automations_not_loaded` naming it); a state never `RUNNING` (`ha_not_running`)
    - `check_config` runs in the pinned image before `docker run -d`; an error report gives `ha_config_invalid`, no `docker run -d` call and the redacted output saved; `docker logs` is saved before `docker rm -f` (order asserted) with the fake token redacted on completed and failed Runs; the generated `configuration.yaml` holds the logger block
    - Privacy: a fake homedir, user name, hostname, owner name and password planted in the fake `docker logs` and `check_config` output are saved as placeholders; a docker error quoting the runtime path is scrubbed in the `ha.json` reason; `makePrivacyScrubber` separator forms, case, word edges and POSIX homes
    - _Requirements: 2.6, 2.7, 2.8, 6.10, 8.5, 9.5, 12.2, 12.3, 12.9, 14.1_

- [x] 12. Checkpoint: harness complete
  - Run `pnpm verify` from the repository root. Ensure all tests pass, ask the user if questions arise.
  - Confirm `git status --porcelain -- packages/engine apps/web` is empty and that `.github/workflows/ci.yml` and the root `test` script invoke no `ha:*` script.

- [x] 13. Real Runs: S1 (3 Runs, manual Docker execution)
  - Docker Desktop running, `validation/.env` absent or holding only placeholders before the first Run; run `pnpm -F @hauntproof/validation run ha:run s1` three times (each on a fresh container), then `pnpm test`
  - First Run checks, read from the Run_Record only: the onboarding steps succeed on the pinned digest; HA accepts the `automation sensor_reporter:` include; `HP_HA_DIGEST` is written and reused by Runs 2 and 3; HA shows no ambient-only lux change at 2 s (OQ-12). If any check fails, stop and report the failing step before changing anything
  - Run `pnpm -F @hauntproof/validation run ha:scan-results`; commit only `validation/results/s1/run-*/` (never `validation/.env` or `validation/ha-runtime/`)
  - If a Run disagrees or fails, stop and report the Diff or reason with the Run_Record path before any further Run
  - _Requirements: 2.2, 2.3, 2.4, 3.6, 3.8, 12.6, 13.1, 14.1_

- [x] 14. Real Runs: S2-single (3 Runs, manual Docker execution)
  - Run `pnpm -F @hauntproof/validation run ha:run s2-single` three times with the recorded digest, then `pnpm test` and `ha:scan-results`; commit only `validation/results/s2-single/run-*/`
  - If a Run disagrees or fails, stop and report the Diff or reason with the Run_Record path before any further Run
  - _Requirements: 2.4, 3.6, 12.6, 13.1, 14.1_

- [x] 15. Real Runs: S2-restart (3 Runs, manual Docker execution)
  - Run `pnpm -F @hauntproof/validation run ha:run s2-restart` three times with the recorded digest, then `pnpm test` and `ha:scan-results`; commit only `validation/results/s2-restart/run-*/`
  - If a Run disagrees or fails, stop and report the Diff or reason with the Run_Record path before any further Run
  - _Requirements: 2.4, 3.6, 12.6, 13.1, 14.1_

- [x] 16. Real Runs: S3 (3 Runs, manual Docker execution)
  - Run `pnpm -F @hauntproof/validation run ha:run s3` three times with the recorded digest, then `pnpm test` and `ha:scan-results`; commit only `validation/results/s3/run-*/`
  - If a Run disagrees or fails, stop and report the Diff or reason with the Run_Record path before any further Run
  - _Requirements: 2.4, 3.6, 12.6, 13.1, 14.1_

- [x] 17. Generate `validation/REPORT.md` and `validation/summary.json`
  - Run `pnpm test`; if a Scenario is `disagree`, the Agreement_Test fails until the user has provided `classification.json` after the reproduction Runs; do not create it without the user
  - Run `pnpm -F @hauntproof/validation run claims:check` and report every mismatch; do not edit any README or `apps/web` to make it pass
  - Confirm the `fixtures/semantics/README.md` diff touches only the real-HA cells of the S2/S3 rows and the golden trace files are unchanged
  - _Requirements: 15.1, 15.2, 15.8, 16.1, 16.2, 16.3, 16.5, 16.6, 16.7_

- [x] 18. Run the results scan and the git-history secret scan, then finalise
  - Run `pnpm -F @hauntproof/validation run ha:scan-results` and `pnpm -F @hauntproof/validation run ha:scan-history`; both must report zero matches; on a match stop and report the file or commit names only
  - Re-run `pnpm test` so the Report is final and records the scan command, date and result; commit `validation/REPORT.md`, `validation/summary.json`, `validation/secret-scan.json`, the Sim_Side files in each `run-<n>/` and the `fixtures/semantics/README.md` change
  - _Requirements: 12.6, 17.6, 17.8, 17.12, 17.13_

- [x] 19. Final checkpoint
  - Run `pnpm verify` from the repository root. Ensure all tests pass, including the Results_Scan and claims checks over the committed files, ask the user if questions arise.
  - Confirm `git status --porcelain -- packages/engine apps/web` is empty, a second `pnpm test` leaves `git status` clean, and `validation/.env` and `validation/ha-runtime/` are untracked.

## Notes

- Every task and sub-task is required. None may be skipped.
- Each task references requirement criteria for traceability. Property tests 3.5, 4.6 to 4.9, 5.7, 5.8 and 6.3 cover design Properties 1 to 8, one property per sub-task.
- Tasks 13 to 18 need Docker Desktop and network access; they are manual executions of harness commands and commits of their outputs. They are not part of CI and are not invoked by `pnpm test`.
- The `.ts` files of `validation/` are type-checked with no emit through `validation/tsconfig.json` and the root `typecheck` line (task 1.5); `.mjs` files stay on `node --check` and have `.d.mts` siblings for the `.ts` imports.
- The earlier `tsc`/`dist/` build, its runtime-resolution gate and the S2/S3 window-versus-tail mismatch are gone (Decisions D-1 and D-2). Windows are `schedule.endMs`: S1 30000, S2-single and S2-restart 20000, S3 12000.
- `src/agreement.ts` (task 8.1) holds the Agreement_Test logic so it can be tested on temp directories; `scripts/lib/orchestrate.mjs` (task 11.1) holds the HA run sequence so it can be tested with fakes, and `run-ha.mjs` is a thin CLI. Both are in the design's package layout.
- The Disagreement_Class is never assigned by code. Reproduction Runs (run-4 onward) are started only on the user's instruction.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "1.3"] },
    { "id": 1, "tasks": ["1.5", "2.1"] },
    { "id": 2, "tasks": ["1.4", "2.2", "2.3", "2.4", "2.5", "4.1", "5.1"] },
    { "id": 3, "tasks": ["2.6", "3.1", "3.2", "4.2", "4.4", "4.5", "5.2"] },
    { "id": 4, "tasks": ["3.3", "4.3", "4.6", "4.7", "4.8", "4.9", "5.3", "5.4", "5.5", "5.7", "5.8"] },
    { "id": 5, "tasks": ["3.4", "3.5", "5.6", "6.1", "7.1", "7.4"] },
    { "id": 6, "tasks": ["6.2", "6.3", "7.2", "7.5", "7.6"] },
    { "id": 7, "tasks": ["7.3", "7.7", "7.9"] },
    { "id": 8, "tasks": ["7.8", "8.1"] },
    { "id": 9, "tasks": ["8.2", "8.3"] },
    { "id": 10, "tasks": ["9"] },
    { "id": 11, "tasks": ["10.1", "10.4", "10.6"] },
    { "id": 12, "tasks": ["10.2", "10.3", "10.5"] },
    { "id": 13, "tasks": ["10.7", "10.8", "11.1"] },
    { "id": 14, "tasks": ["11.2", "11.3"] },
    { "id": 15, "tasks": ["12"] },
    { "id": 16, "tasks": ["13"] },
    { "id": 17, "tasks": ["14"] },
    { "id": 18, "tasks": ["15"] },
    { "id": 19, "tasks": ["16"] },
    { "id": 20, "tasks": ["17"] },
    { "id": 21, "tasks": ["18"] },
    { "id": 22, "tasks": ["19"] }
  ]
}
```

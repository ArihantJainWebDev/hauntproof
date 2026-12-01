# Requirements Document

## Introduction

This feature is milestone M9 ("External validation", `docs/planning/08` §1) and scope item P0-12 ("HA agreement harness", `docs/planning/04`). It builds a dev-time harness in the `validation/` package (`@hauntproof/validation`) that runs semantics scenarios in a real Home Assistant (HA) container and in the Hauntproof simulator, compares the two ordered state sequences per entity, and writes `validation/REPORT.md` with traces.

The harness follows `docs/planning/07` §3 ("Real Home Assistant agreement protocol") exactly. Supporting sources: `07` §5 release blockers 8 and 10, `02` §8 (claims policy), `03` §1 (the `VALID` subgraph: real HA in Docker, scenario driver with WebSocket capture, agreement report; dev-time, not shipped), `.kiro/steering/testing-and-security.md` ("HA agreement harness" and secrets rules), `.kiro/steering/ha-semantics.md` (S1 to S5 table, ±1 s tolerance, disagreement classes), `.kiro/steering/limitations.md`, the temporal-simulator design (Semantics Register R-01 to R-41, A-ORD, A-ORD-2, A-ORD-3, S6a to S6f), the environment-model requirements (E-01 to E-09), and `fixtures/semantics/` (README and the golden traces `S2-single`, `S2-restart`, `S3`, which are Hauntproof output only).

Scope:

- **P0 (this spec):** S1 (lux feedback loop), S2 in two variants (`mode: single` and `mode: restart`), and S3 (`state` + `for:` reset).
- **Later scope (P1, not required now):** S4, S5 and S6a to S6f. Requirement 18 only keeps the harness open for them.

What the harness validates, and what it does not:

- It validates automation semantics (triggers, conditions, modes, timers) together with the coupling between automations and the lux sensor.
- It does not validate real-world lux physics. The HA sensor-reporter encodes the same formula as the Hauntproof environment model.
- S1 to S3 test end-to-end timing that depends on A-ORD. They do not test A-ORD itself, because same-instant order is not observable at the ±1 s tolerance.

Single source of numbers: both sides run exactly the same scenario YAML with the same entity IDs and the same numbers. Each Scenario has one Scenario_Definition (a JSON file plus a YAML file under `validation/scenarios/`) with one Stimulus_Schedule. The HA configuration, the HA Driver's service calls and the simulator's command list are all generated from that definition; no number, time or entity ID is typed twice (Requirement 6).

The harness has two sides (Decision D-1): the HA_Side, plain Node ESM scripts that drive Docker HA and write an HA_Run_File per Run, and the Sim_Side, Vitest tests that run the simulator, compare with the HA_Run_File and write the Report.

Non-goals:

- The harness is not part of the shipped product and adds no code to `packages/engine/src` or `apps/web`.
- The HA_Side does not run in CI, because it needs Docker. The Sim_Side, including the Agreement_Test and the pure comparison, generation and secret-scan logic, runs in `pnpm test` without Docker.
- No result is written into `REPORT.md`, the README, the video or the UI except from a real run.

Known facts about the environment and the engine:

- Docker Desktop is installed on the dev machine (engine 29.10.1, Linux containers). CI uses Node 22; the dev machine has Node 24. `.gitignore` already ignores `.env` and `.env.*` (except `.env.example`). The `guard-secrets-and-kiro` hook and `scripts/guard.mjs` named in the steering file are not present in the repo at the time of writing; the Secret_Check and the secret scan of Requirement 17 do not depend on them.
- The simulator's default `Assumptions.ambientLux.dark` is 5 lx (`DEFAULT_ASSUMPTIONS`). `07` §3.2 uses 10 lx for S1. The Harness keeps 10 lx and passes it to the simulator as an `Assumptions` override (Requirement 6).
- Checked against `packages/engine/src` (read only): the parser recognises `input_boolean` as an action domain and `input_number` as a sensing domain (`parse/domains.ts`, `ACTION_DOMAINS`, `RECOGNISED_SENSE_DOMAINS`), and `input_boolean.turn_on`/`turn_off` are supported services. The command resolver (`sim/commandResolver.ts`, R-27) writes `on`/`off` to whatever entity IDs the Layout's `motionSensors` lists and to any `Door` `entityId`, with no domain check. The environment model (`env/model.ts`, `env/validate.ts`) treats `lights[].entityId` and `luxSensors` as plain entity IDs with no domain check. The simulator ignores a write of an unchanged value (`commitWrite`, R-03). So the `input_*` Helper IDs work in the Layout lists with no engine change.

## Glossary

- **Harness**: The dev-time tooling in `validation/` (`@hauntproof/validation`) that runs Scenarios against the HA_Instance and the Hauntproof_Runner and produces Run_Records and the Report. It consists of the HA_Side, the Sim_Side and the Shared_Helpers.
- **HA_Side**: The plain Node ESM scripts (`validation/scripts/*.mjs` and `validation/scripts/lib/*.mjs`) that start the HA_Instance, apply the Stimulus_Schedule, capture events and write the HA_Run_File. They import no TypeScript and not `@hauntproof/engine`.
- **Sim_Side**: The Vitest tests under `validation/test/` and the TypeScript modules under `validation/src/` they import, which run the Hauntproof_Runner, compare its result with the HA_Run_Files and write the Report and the Summary.
- **Shared_Helpers**: The plain `.mjs` modules with JSDoc types under `validation/src/` that both the HA_Side and the Sim_Side import (Scenario loading, HA configuration generation, redaction, token scanning, Run_Record JSON writing).
- **Agreement_Test**: The Vitest test `validation/test/agreement.test.ts` that, for each Scenario, runs the Hauntproof_Runner, compares with every HA_Run_File of the Scenario, assigns the Verdict and writes the Report and the Summary.
- **HA_Run_File**: The file `validation/results/<scenario>/run-<n>/ha.json` the HA_Side writes for one Run: Run status, Image_Digest, HA_Version, Scenario_Hash, T0, Driver call log, Safety_Stop record, warnings and the paths of the Raw_Capture, HA_Traces and Generated_HA_Config files.
- **Scenario_Hash**: The SHA-256 of the Scenario_Definition's JSON bytes followed by its YAML bytes.
- **HA_Instance**: A Home Assistant container started from `ghcr.io/home-assistant/home-assistant:stable`, pinned to one Image_Digest, with the Generated_HA_Config loaded.
- **Image_Digest**: The `sha256:` content digest of the HA image actually pulled and run.
- **HA_Version**: The HA version string reported by the running HA_Instance.
- **Helper**: An HA `input_boolean` or `input_number` entity that stands in for a device. P0 Helpers: `input_boolean.living_light` (light), `input_boolean.living_motion` (motion sensor), `input_number.living_ambient` (ambient lux), `input_number.living_lux` (lux sensor), `input_boolean.front_door` (door, `on` = open, S3) and `input_boolean.alarm` (alarm, S3).
- **Sensor_Reporter**: The HA-only automation (`mode: restart`) that triggers on any change of `input_boolean.living_light` or `input_number.living_ambient`, waits the Scenario's report interval, then sets `input_number.living_lux` to ambient + (the light contribution if the light is `on`, else 0). For S1 the report interval is 2 s and the light contribution is 350 lx.
- **Scenario**: One semantics case (S1, S2-single, S2-restart, S3) defined by exactly one Scenario_Definition.
- **Scenario_Definition**: The versioned pair of files `validation/scenarios/<scenario>.json` and `validation/scenarios/<scenario>.yaml` of one Scenario and the only place its inputs are written. The YAML file holds the Scenario_Automations. The JSON file holds the entity IDs and their roles, the initial values, the Physical_Parameters, the Stimulus_Schedule (whose end is the Observation_Window end) and the expected behaviour quoted from `07` §3.2. Both files are read at run time by the HA_Side and the Sim_Side with no build step.
- **Physical_Parameters**: The numbers in a Scenario_Definition that describe the environment: the ambient lux value and the Ambient_Level that carries it, the light contribution (350 lx), the report interval (2,000 ms) and the deadband (0 lx).
- **Ambient_Level**: One of the simulator's ambient levels `dark`, `dusk`, `day`.
- **Scenario_Automations**: The automation YAML inside a Scenario_Definition. The Generator writes it into the HA_Instance configuration and the Hauntproof_Runner passes it to `parseAutomations`, both as the same bytes. It excludes the Sensor_Reporter.
- **Generator**: The pure Harness component that derives the Generated_HA_Config and the Hauntproof_Parameters from one Scenario_Definition. Its HA part is a Shared_Helper (`validation/src/haConfig.mjs`); its simulator part is a Sim_Side module (`validation/src/simParams.ts`).
- **Generated_HA_Config**: The HA configuration the Generator derives from a Scenario_Definition: `configuration.yaml` with the Helpers and their `initial` values, `automations.yaml` with the Scenario_Automations, and, for S1, the Sensor_Reporter with its formula and delay.
- **Stimulus_Schedule**: The single list of timed stimuli for a Scenario plus its end time, stored in the Scenario_Definition JSON. Each stimulus is a relative time in milliseconds after T0 and one HA service call on a Helper (for example `input_boolean.turn_on` on `input_boolean.living_motion` at 3,000 ms). The Driver's service calls and the Hauntproof `EnvCommand` list are both generated from this one list.
- **Hauntproof_Parameters**: The inputs to the Hauntproof_Runner that the Generator derives from a Scenario_Definition: `Layout`, `initialStates`, `Assumptions` overrides, the `EnvCommand` list derived from the Stimulus_Schedule, and the seed.
- **Command_Mapping**: The fixed table the Generator uses to turn the Stimulus_Schedule into `EnvCommand`s (Requirement 6, criterion 9).
- **Hauntproof_Runner**: The Harness component that calls `parseAutomations` and `simulate` from `@hauntproof/engine` with an environment model created by `createEnvironmentModel` and the Hauntproof_Parameters.
- **Driver**: The Harness component that issues the Stimulus_Schedule to the HA_Instance through `POST /api/services/<domain>/<service>`.
- **Capture**: The Harness component that records every `state_changed` event from the HA_Instance over the HA WebSocket API.
- **Raw_Capture**: The stored, unmodified list of `state_changed` event messages received by the Capture during one Run, each with HA's event timestamp and the local receipt timestamp, with authentication messages excluded.
- **HA_Trace**: The JSON trace that HA stores for one automation run, as retrieved from the HA_Instance after a Run.
- **Hauntproof_Trace**: The `TraceStep[]` and `SimulationResult` returned by `simulate` for a Scenario, stored as JSON.
- **T0**: The alignment origin of a Run. On the HA side, the HA event time of the `state_changed` event caused by the first Driver service call. On the Hauntproof side, virtual time 0.
- **Observation_Window**: The interval from T0 to the earlier of the Stimulus_Schedule end and the Safety_Stop time. Only events inside it are compared.
- **Compared_Window**: The part of the Observation_Window from T0 to the window end minus the Tolerance. The last Tolerance (1 s) of the Observation_Window, after the Compared_Window end, is the **Margin**: entries in it take part in matching only as partners of entries inside the Compared_Window (Margin_Rule, Requirement 11.1).
- **Margin_Rule**: Each side keeps the entries with `0 ≤ offsetMs ≤ Compared_Window end + Tolerance` and the two sides are paired by position; then a pair with both entries past the Compared_Window end is dropped, and an unpaired entry past it is dropped. Every other position counts. So an HA change just before the cut and the same Hauntproof change just after it, within the Tolerance, match, and a change only in the Margin is neither `missing` nor `extra`.
- **Safety_Stop**: The Driver action that turns off every Scenario automation and the Sensor_Reporter in the HA_Instance.
- **Flip**: A change of an automation-controlled `input_boolean` Helper between `on` and `off` whose HA event context has a parent context (it was caused by an automation run), or, on the Hauntproof side, whose state step has an automation cause.
- **Entity_Sequence**: For one entity and one side (HA or Hauntproof), the ordered list of `(offsetMs, value)` pairs for every state change inside the Compared_Window or its Margin (the Comparator applies the Margin_Rule), where `offsetMs` is the time since T0 and `value` is the Normalised_Value.
- **Normalised_Value**: A state value converted for comparison: a value of an `input_number` entity that parses as a finite number is the number (so HA `"360.0"` and Hauntproof `"360"` are equal); every other value is the state string unchanged.
- **Tolerance**: ±1,000 ms, the allowed difference between the `offsetMs` of two matched entries (`07` §3).
- **Comparator**: The pure Harness component that takes two sets of Entity_Sequences and returns a Diff and a per-Run comparison result.
- **Diff**: The per-entity list of differences between HA and Hauntproof Entity_Sequences: a missing entry, an extra entry, a value mismatch at the same position, or a timing difference larger than the Tolerance.
- **Run**: One execution of one Scenario on a fresh HA_Instance plus the matching Hauntproof_Runner execution.
- **Run_Record**: The stored artifacts and metadata of one Run, in `validation/results/<scenario>/run-<n>/` (Requirement 12): the HA_Run_File and the HA artifacts written by the HA_Side, plus the Hauntproof_Trace, Hauntproof_Parameters and comparison files written by the Agreement_Test.
- **Verdict**: The per-Scenario outcome over its Runs: `agree`, `disagree` (with a Disagreement_Class), or `not_run`.
- **Disagreement_Class**: One of `our_bug`, `our_assumption` (naming the assumption, for example A-ORD, A-ORD-2, A-ORD-3, an R-xx row or an E-xx decision), or `ha_nondeterminism`.
- **Report**: The file `validation/REPORT.md`.
- **Report_Writer**: The Harness component that builds the Report and the Summary from Run_Records.
- **Complete_Run_Set**: For one P0 Scenario, at least 3 Runs with status `completed` whose Scenario_Hash equals the current Scenario_Definition's Scenario_Hash. A Scenario with fewer than 3 such Runs (a partially-run Scenario) has no Complete_Run_Set.
- **Summary**: A machine-readable file next to the Report giving, per Scenario, the Verdict and the Run count, and overall N (the number of P0 Scenarios with a Complete_Run_Set) and M (the number of those with Verdict `agree`). A Scenario with Verdict `not_run` or without a Complete_Run_Set counts in neither N nor M.
- **HA_Token**: The HA long-lived access token the Harness uses for the REST and WebSocket APIs.
- **Token_Like_String**: A JWT-shaped string (three base64url segments separated by dots, the first starting with `ey`) or the configured HA_Token value.
- **Secret_Check**: The Harness check that searches a given set of files for Token_Like_Strings.
- **Results_Scan**: The Secret_Check applied to every file under `validation/results/`.
- **History_Scan**: The secret-scan command `node scripts/scan-history.mjs`, scoped to `validation/results/`: its current tracked files and their git history. Files outside `validation/results/` are out of scope.
- **Semantics_Register**: The table R-01 to R-41 in `.kiro/specs/temporal-simulator/design.md`, with its "Tested against real HA by" column.

## Requirements

### Requirement 1: Package boundaries and runtime

**User Story:** As a maintainer, I want the harness isolated in `validation/`, so that it never changes the shipped product or slows CI.

#### Acceptance Criteria

1. THE Harness SHALL keep all of its source, Scenario_Definitions, Run_Records, the Report and the Summary under `validation/`.
2. THE Sim_Side SHALL consume `@hauntproof/engine` (a `workspace:*` dependency) only through its public exports (`parseAutomations`, `simulate`, `createEnvironmentModel`, `DEFAULT_ASSUMPTIONS` and exported types), and only from Vitest tests and the TypeScript modules they import.
3. THE Harness SHALL leave every file under `packages/engine/src`, `packages/engine/package.json` and `apps/web` unchanged.
4. THE HA_Side SHALL run on Node.js 22 and on Node.js 24, and THE Sim_Side SHALL run under Vitest on Node.js 22 and on Node.js 24.
5. THE HA_Side SHALL use the Node.js built-in `fetch` and `WebSocket` for HA API access.
6. WHEN `pnpm test` runs at the repository root, THE Harness test suite SHALL run the Agreement_Test and the Generator, Comparator, normalisation, Shared_Helper and Results_Scan tests without Docker, without network access and without an HA_Token.
7. THE Harness SHALL expose the Docker-dependent Run as a separate command (`pnpm -F @hauntproof/validation run ha:run <scenario>`) that `pnpm test` and the CI workflow do not invoke.
8. THE HA_Side SHALL consist of plain Node ESM `.mjs` files run directly with `node`, SHALL import no TypeScript file and no `@hauntproof/engine` module, and SHALL need no build step, no type-stripping flag, no `tsx` and no runtime dependency.
9. THE Harness SHALL have no TypeScript compile step and no `dist/` output; the Sim_Side TypeScript runs only through Vitest and is type-checked with `noEmit` (criterion 13).
10. THE Shared_Helpers SHALL be plain `.mjs` files with JSDoc types under `validation/src/`, imported unchanged by the HA_Side and by Vitest tests.
11. WHEN `pnpm test` runs, THE Harness test suite SHALL check the syntax of every `.mjs` file under `validation/scripts/` and `validation/src/` with `node --check`, because the root `pnpm typecheck` does not cover `.mjs` files.
12. THE `validation/package.json` SHALL define `"test": "vitest --run"` and an `ha:run` script (`node scripts/run-ha.mjs`), and SHALL pin its devDependencies `vitest`, `fast-check` and `@types/node` (and `yaml`, used by tests only) to the exact versions `packages/engine/package.json` uses.
13. THE Harness SHALL provide `validation/tsconfig.json` that covers the `.ts` files under `validation/` only, with `strict: true` and `noEmit: true` and without `allowJs` or `checkJs`, so that `.mjs` files are not type-checked by `tsc`.
14. THE root `package.json` `typecheck` script SHALL be exactly `"typecheck": "tsc --noEmit --strict && tsc --noEmit -p apps/web && tsc --noEmit -p validation"`, and this one line SHALL be the only change the Harness makes to any file at the repository root.
15. WHERE a `.ts` file under `validation/` imports a `.mjs` file, THE Harness SHALL provide a sibling `.d.mts` declaration file for that `.mjs` file, so that the import type-checks under criterion 13 without `allowJs`.

### Requirement 2: Pinned HA image and recorded version

**User Story:** As a reviewer, I want to know exactly which HA build produced each result, so that the results are reproducible.

#### Acceptance Criteria

1. THE Harness SHALL start the HA_Instance from `ghcr.io/home-assistant/home-assistant:stable` referenced by Image_Digest.
2. WHEN the Harness pulls the `stable` tag, THE Harness SHALL record the resulting Image_Digest in the Run_Record.
3. WHEN the HA_Instance reports ready, THE Harness SHALL read the HA_Version from the HA_Instance and record the HA_Version in the Run_Record.
4. WHERE an Image_Digest is already recorded for the current set of Runs, THE Harness SHALL run every later Run of that set from the same Image_Digest.
5. THE Harness SHALL publish the HA_Instance HTTP port on the loopback interface (`127.0.0.1`) only.
6. IF the HA_Instance does not report ready within a configured startup timeout, THEN THE Harness SHALL stop the Run, record the Run status `failed` with the reason, and produce no comparison result for that Run. After onboarding, the HA_Instance is ready only when its API answers, `GET /api/config` reports `state` `RUNNING` with `automation` in `components`, and `GET /api/states` lists an `automation.*` entity for every automation id of the Generated_HA_Config (matched by `attributes.id`), all within one startup timeout; the reason is `ha_not_running` when the state never became `RUNNING` and `automations_not_loaded` naming the missing ids otherwise. THE Harness SHALL turn automations on only after the HA_Instance is ready.
7. WHEN the Generated_HA_Config has been written to the Run's fresh config directory, THE Harness SHALL run HA's `check_config` script from the same Image_Digest on that directory before starting the HA_Instance, and save its output, with every secret redacted, in the Run_Record; IF the script exits non-zero or reports an error, THEN THE Harness SHALL record the Run status `failed` with the reason `ha_config_invalid` and SHALL NOT start the HA_Instance.
8. WHEN a Run that started an HA container ends (completed or failed), THE Harness SHALL save the container's log (stdout and stderr), with every secret redacted, in the Run_Record before removing the container.

### Requirement 3: HA configuration and Helpers

**User Story:** As a harness author, I want a minimal, explicit HA configuration generated from the scenario, so that only the scenario entities and automations affect the result.

#### Acceptance Criteria

1. THE Generator SHALL produce a minimal `configuration.yaml` that defines exactly the Helpers the Scenario_Definition lists (S1: `input_boolean.living_light`, `input_boolean.living_motion`, `input_number.living_ambient`, `input_number.living_lux`; S2-single and S2-restart: `input_boolean.living_light`, `input_boolean.living_motion`; S3: `input_boolean.front_door`, `input_boolean.alarm`).
2. THE Generator SHALL give every Helper an explicit `initial` value taken from the Scenario_Definition's initial values.
3. THE Generator SHALL configure `input_number.living_ambient` and `input_number.living_lux` with a minimum, maximum and step that represent every value the Scenario produces (for S1: 10 and 360).
4. THE Generator SHALL give every Scenario automation and the Sensor_Reporter a unique `id`, so that HA stores an HA_Trace for each run.
5. THE Generator SHALL configure the number of stored HA_Traces per automation to at least the largest number of automation runs any P0 Scenario produces in its Observation_Window.
6. WHEN a Run starts, THE HA_Instance SHALL be a fresh container with a new runtime directory, holding every Scenario entity at its declared initial state and no automation runs, HA_Traces or entity history from an earlier Run.
7. THE Generator SHALL write the Scenario_Automations into the HA_Instance `automations.yaml` as the same bytes that the Hauntproof_Runner passes to `parseAutomations`.
8. WHEN a fresh HA_Instance has started, THE Harness SHALL complete HA onboarding through HA's onboarding API (create the owner user, exchange the auth code, create a long-lived access token over the WebSocket API) and SHALL write the resulting HA_Token to the untracked file `validation/.env`.

### Requirement 4: Sensor_Reporter

**User Story:** As a harness author, I want the lux sensor to report with latency, so that S1 is a timed loop instead of a zero-delay flood.

#### Acceptance Criteria

1. WHERE a Scenario uses lux, THE Generator SHALL produce the Sensor_Reporter as an automation with `mode: restart`, triggers on any state change of `input_boolean.living_light` and of `input_number.living_ambient`, a `delay` equal to the Scenario_Definition's report interval, and an action that sets `input_number.living_lux` to the value of `input_number.living_ambient` plus the Scenario_Definition's light contribution when `input_boolean.living_light` is `on`, or plus 0 otherwise.
2. THE Generator SHALL write the Sensor_Reporter to an HA-only file that is excluded from the Scenario_Automations.
3. THE Harness SHALL implement the lux sensor with the Sensor_Reporter automation and not with a state-based template sensor.
4. WHERE a Scenario does not use lux (S2-single, S2-restart, S3), THE Generator SHALL omit the Sensor_Reporter from the Generated_HA_Config.
5. THE Report SHALL state that the Sensor_Reporter is replaced on the Hauntproof side by the environment model, and that this substitution is part of what each Scenario that uses lux cross-checks.

### Requirement 5: Scenario definitions (P0)

**User Story:** As a reviewer, I want each scenario written down with its stimuli and expected behaviour, so that I can check the harness tested what `07` §3.2 describes.

#### Acceptance Criteria

1. THE Harness SHALL provide exactly one Scenario_Definition (one `.json` file and one `.yaml` file under `validation/scenarios/`) for each of S1, S2-single, S2-restart and S3.
2. THE S1 Scenario_Definition SHALL define automation A (triggers: `input_boolean.living_motion` to `on`, or `input_number.living_lux` below 50; conditions: `input_boolean.living_motion` is `on` and `input_number.living_lux` below 50; action: `input_boolean.turn_on` on `input_boolean.living_light`) and automation B (trigger: `input_number.living_lux` above 300; action: `input_boolean.turn_off` on `input_boolean.living_light`), with initial values ambient 10, lux 10, light `off`, motion `off`, the stimulus motion `on` at T0, and the Physical_Parameters ambient 10 lx carried by Ambient_Level `dark`, light contribution 350 lx, report interval 2,000 ms and deadband 0 lx.
3. THE S2-single and S2-restart Scenario_Definitions SHALL each define one automation (trigger: `input_boolean.living_motion` to `on`; actions: `input_boolean.turn_on` on `input_boolean.living_light`, `delay` 10 s, `input_boolean.turn_off` on `input_boolean.living_light`) with `mode: single` and `mode: restart` respectively, initial values light `off` and motion `off`, and the stimuli motion `on` at 0 s, motion `off` at 3 s and motion `on` at 7 s after T0.
4. THE S3 Scenario_Definition SHALL define one automation (trigger: `input_boolean.front_door` to `on` with `for: 5 s`; action: `input_boolean.turn_on` on `input_boolean.alarm`), initial values door `off` and alarm `off`, and the stimuli door `on` at 0 s, door `off` at 3 s and door `on` at 4 s after T0.
5. THE Harness SHALL store in each Scenario_Definition the expected behaviour from `07` §3.2 as a quotation labelled "expected from HA docs", separate from any result.
6. THE Harness SHALL give each Stimulus_Schedule an end time of at most 30 s after T0 that includes the last expected event plus at least 2 s (S1: 30 s; S2-single and S2-restart: 20 s; S3: 12 s), and the Observation_Window end SHALL equal that Stimulus_Schedule end.
7. THE Scenario_Automations of every P0 Scenario SHALL parse with `parseAutomations` into automations with no Opaque triggers, conditions or actions.

### Requirement 6: Single source of numbers and Hauntproof parameters

**User Story:** As a harness author, I want both sides generated from one scenario file, so that a difference points at semantics and never at a number or entity ID typed differently on each side.

#### Acceptance Criteria

1. THE Generator SHALL derive the Generated_HA_Config (Helper definitions and `initial` values, Scenario_Automations, Sensor_Reporter delay and formula) and the Hauntproof_Parameters (Layout, `initialStates`, `Assumptions` overrides, `EnvCommand` list) from the Scenario_Definition only.
2. THE Harness SHALL contain each Physical_Parameter value, initial value and entity ID of a Scenario only in that Scenario's Scenario_Definition file.
3. THE Hauntproof_Runner SHALL run the Scenario_Automations bytes from the Scenario_Definition, with the Helper entity IDs, and SHALL use no other automation YAML.
4. THE Generator SHALL produce a Layout with one Area `living` whose lists name the Helper entity IDs by role: `lights` lists `input_boolean.living_light` with `contributionLux` equal to the light contribution, `motionSensors` lists `input_boolean.living_motion`, `luxSensors` lists `input_number.living_lux` where the Scenario uses lux, and `doors` lists `input_boolean.front_door` where the Scenario uses the door.
5. THE Generator SHALL set `initialStates` to the Scenario_Definition's initial values for every Helper, including `input_boolean.alarm` for S3.
6. THE Generator SHALL set `Assumptions.ambientLux.<level>` for the Ambient_Level named in the Scenario_Definition to the Scenario's ambient value (S1: `ambientLux.dark = 10`, used by the derived `SetAmbient` with level `dark`), overriding the default of 5 lx.
7. THE Generator SHALL set `Assumptions.reportIntervalMs` to the Scenario_Definition's report interval (2,000 ms) and `Assumptions.deadbandLux` to the Scenario_Definition's deadband (0 lx, because the Sensor_Reporter applies no deadband).
8. THE Generator SHALL take every other `Assumptions` field from `DEFAULT_ASSUMPTIONS` and SHALL record the full effective `Assumptions` in the Run_Record.
9. THE Generator SHALL derive the `EnvCommand` list from the Stimulus_Schedule by the Command_Mapping: `input_boolean.turn_on`/`turn_off` on `input_boolean.living_motion` → `Motion { area: "living", on }`; `input_boolean.turn_on`/`turn_off` on `input_boolean.front_door` → `Door { entityId: "input_boolean.front_door", open }`; for a Scenario that uses lux, `SetAmbient { area: "living", level }` at virtual time 0 before the first stimulus; the time between stimuli → `Advance { deltaMs }`; a final `Advance` to the Stimulus_Schedule end.
10. IF a Stimulus_Schedule entry has no Command_Mapping entry, THEN THE Generator SHALL return an error naming the entry and THE Harness SHALL start no Run for that Scenario.
11. FOR ALL Scenario_Definitions, the values in the Generated_HA_Config (Helper `initial` values, Sensor_Reporter light contribution and delay, ambient initial value) SHALL equal the corresponding Hauntproof_Parameters values (`initialStates`, `contributionLux`, `reportIntervalMs`, `ambientLux.<level>`), and the Scenario_Automations bytes on both sides SHALL be identical, and the stimulus times and actions the Driver issues SHALL equal the times and actions of the derived `EnvCommand` list (equality property, run in `pnpm test`).
12. THE Hauntproof_Runner SHALL run `simulate` with seed 42 and with an environment model from `createEnvironmentModel`, and SHALL advance virtual time to the Stimulus_Schedule end.
13. THE Report SHALL list every remaining difference between the Hauntproof environment model and the Sensor_Reporter (at least: recomputation only when the computed lux changes, E-06; ambient set by Ambient_Level, not by number; the `ambientLux` override that differs from the default) as a known limitation of each Scenario that uses lux.
14. THE Harness SHALL use the golden traces `S2-single.trace.json`, `S2-restart.trace.json` and `S3.trace.json` (which use `binary_sensor.*` and `light.hall`) for no comparison.
15. THE Driver and the Command_Mapping SHALL both read the stimulus times, actions and end time from the one Stimulus_Schedule of the Scenario_Definition, and neither SHALL hold a time, wait or window length of its own.

### Requirement 7: Driver

**User Story:** As a harness author, I want the stimuli applied as real service calls, so that HA automations react exactly as they would to a device.

#### Acceptance Criteria

1. THE Driver SHALL apply each stimulus through `POST /api/services/<domain>/<service>` on the HA_Instance.
2. THE Driver SHALL change entity states only through `POST /api/services/<domain>/<service>` calls.
3. THE Harness SHALL contain no call to `POST /api/states`.
4. WHEN the Capture has confirmed its `state_changed` subscription, THE Driver SHALL issue the first stimulus of the Stimulus_Schedule.
5. THE Driver SHALL issue each later stimulus at its scheduled offset after the local time of the first stimulus.
6. THE Driver SHALL record the local send time and the HTTP status of every service call in the Run_Record.
7. IF a service call returns a non-2xx status or fails to connect, THEN THE Driver SHALL stop the Run, apply the Safety_Stop, and record the Run status `failed` with the call and the status.
8. IF a stimulus is sent more than 250 ms after its scheduled offset, THEN THE Driver SHALL record a timing warning for that stimulus in the Run_Record.
9. WHEN the Stimulus_Schedule end has passed since T0, THE Driver SHALL end the Observation_Window and apply the Safety_Stop.

### Requirement 8: Safety stop

**User Story:** As a developer, I want a runaway loop in real HA to stop by itself, so that a scenario cannot flood my machine.

#### Acceptance Criteria

1. WHEN 30 s have passed since T0, THE Driver SHALL apply the Safety_Stop.
2. WHEN the Capture has recorded 20 Flips since T0, THE Driver SHALL apply the Safety_Stop.
3. WHEN either condition of criteria 1 and 2 is met first, THE Driver SHALL apply the Safety_Stop once and record which condition triggered the Safety_Stop and the offset from T0.
4. THE Safety_Stop SHALL turn off every Scenario automation and the Sensor_Reporter through `automation.turn_off` service calls.
5. WHEN a Run ends for any reason after the HA_Instance has started, THE Harness SHALL apply the Safety_Stop and stop the HA_Instance container.
6. WHEN the HA_Instance of a Run is ready and onboarded, THE Driver SHALL call `POST /api/services/automation/turn_on` with `{ "entity_id": "all" }` before the Capture subscribes to `state_changed` and before the first stimulus. On a fresh HA_Instance (criterion 3.6) the automations loaded from YAML are already `on`, so the call changes nothing; it is made so that no Run depends on that default or on the state a Safety_Stop left in any earlier Run.
7. WHEN the `automation.turn_on` call of criterion 6 has returned, THE Driver SHALL read `GET /api/states` and confirm that at least one `automation.*` entity exists and every `automation.*` entity has state `on`, and SHALL record the call status and the entity IDs in the HA_Run_File.
8. IF the `automation.turn_on` call of criterion 6 returns a non-2xx status or fails to connect, or the check of criterion 7 finds no `automation.*` entity or one that is not `on`, THEN THE Driver SHALL record the Run status `failed` with the reason `automations_not_on` and the entity IDs concerned, and SHALL issue no stimulus.

### Requirement 9: Capture over the WebSocket API

**User Story:** As a reviewer, I want every real state change recorded with its timestamp, so that the comparison uses HA's actual behaviour.

#### Acceptance Criteria

1. THE Capture SHALL subscribe to `state_changed` events over the HA WebSocket API before the Driver issues the first stimulus.
2. WHEN the Capture receives a `state_changed` event, THE Capture SHALL append the full event message, the HA event time and the local receipt time to the Raw_Capture.
3. THE Capture SHALL store the Raw_Capture as a file in the Run_Record.
4. THE Capture SHALL exclude the WebSocket authentication messages from the Raw_Capture.
5. IF the WebSocket connection closes before the end of the Observation_Window, THEN THE Capture SHALL record the Run status `failed` with the close time, and THE Harness SHALL produce no comparison result for that Run.
6. THE Capture SHALL determine T0 as the HA event time of the `state_changed` event whose context matches the context returned by the first Driver service call.

### Requirement 10: HA automation traces

**User Story:** As a reviewer, I want HA's own automation traces, so that a disagreement can be inspected from HA's side.

#### Acceptance Criteria

1. WHEN the Observation_Window has ended and the Safety_Stop has been applied, THE Harness SHALL retrieve the HA_Trace of every run of every Scenario automation and of the Sensor_Reporter and store each HA_Trace as JSON in the Run_Record.
2. IF the number of retrieved HA_Traces for an automation is smaller than the number of `automation_triggered` runs of that automation in the Raw_Capture window, THEN THE Harness SHALL record a warning in the Run_Record naming the automation and both counts.

### Requirement 11: Normalisation and comparison

**User Story:** As a reviewer, I want a precise, mechanical comparison, so that "agree" means the same thing for every scenario.

#### Acceptance Criteria

1. THE Comparator SHALL build one Entity_Sequence per compared entity from the Raw_Capture and one from the Hauntproof_Trace `state` steps, keeping only state changes with `0 ≤ offsetMs ≤` Compared_Window end + Tolerance (the Observation_Window end), and SHALL apply the Margin_Rule after pairing by position: a pair with both entries past the Compared_Window end is dropped, an unpaired entry past it is dropped, and a pair with at least one entry inside the Compared_Window is compared under criteria 6 and 7.
2. THE Comparator SHALL compute every HA `offsetMs` as the HA event time minus T0, with no correction for Driver jitter.
3. THE Comparator SHALL apply the Tolerance to each entry's `offsetMs` from T0 and not to the interval between consecutive entries.
4. THE Comparator SHALL compare the Entity_Sequences of every Helper the Scenario declares, including `input_number.living_lux` for S1, and SHALL exclude `input_number.living_ambient` changes that no stimulus caused.
5. THE Comparator SHALL convert each state value to its Normalised_Value before comparison.
6. THE Comparator SHALL report two Entity_Sequences of one entity as matching when both have the same length, the values at each position are equal, and the `offsetMs` values at each position differ by at most the Tolerance.
7. WHEN two Entity_Sequences do not match, THE Comparator SHALL return a Diff that lists, per position, the HA entry, the Hauntproof entry and the kind of difference.
8. WHERE the Scenario is S1, THE Comparator SHALL report the Flips of `input_boolean.living_light` that count under the Margin_Rule of criterion 1 (applied to the Flip lists of both sides) for each side, as a count and as a list of `offsetMs` values.
9. WHERE the Scenario is S1, THE Comparator SHALL report the Run as disagreeing when the two counts of criterion 8 are not exactly equal or when any pair of counted Flips at the same position differs in `offsetMs` by more than the Tolerance.
10. THE Comparator SHALL report a Run as agreeing when every compared entity's Entity_Sequences match and, for S1, the Flip check of criterion 9 passes.
11. THE Comparator SHALL be a pure function of its inputs, with no file, network, clock or randomness access.
12. FOR ALL Entity_Sequence sets, comparing a set with itself SHALL report agreement and an empty Diff (reflexivity).
13. FOR ALL pairs of Entity_Sequence sets, swapping the HA and Hauntproof inputs SHALL give the same agreement result and a Diff with the sides swapped (symmetry).
14. FOR ALL matching Entity_Sequence sets, shifting every `offsetMs` of one side by an amount up to the Tolerance SHALL keep the agreement result, and shifting one entry by more than the Tolerance SHALL produce a timing difference in the Diff (tolerance metamorphic property).
15. FOR ALL S1 Flip lists, adding or removing one Flip on one side SHALL make the Run disagree (exact-count property).
16. FOR ALL Raw_Capture values the Harness writes, reading the file back and normalising SHALL produce the same Entity_Sequences as normalising the in-memory value (round-trip property).

### Requirement 12: Run record

**User Story:** As a reviewer, I want every artifact of every run kept, so that any number in the report can be traced to raw data.

#### Acceptance Criteria

1. THE Harness SHALL write each Run_Record to `validation/results/<scenario>/run-<n>/`: THE HA_Side SHALL write the HA_Run_File (`ha.json`), the Raw_Capture, the HA_Traces, the Generated_HA_Config and a copy of the Scenario_Definition files, and THE Agreement_Test SHALL add the Hauntproof_Trace, the Hauntproof_Parameters and the comparison result to the same directory.
2. THE Run_Record SHALL contain the Scenario_Definition files used, the Generated_HA_Config, the Image_Digest, the HA_Version, the Raw_Capture, every HA_Trace, the Hauntproof_Trace, the Hauntproof_Parameters (including the effective `Assumptions` and the derived `EnvCommand` list), the Diff, the comparison result, the Run status, the Driver call log, all warnings, and the known limitations of the Scenario.
3. THE Run_Record SHALL contain the Hauntproof engine package version and the git commit of the repository at Run time.
4. THE Harness SHALL write the Hauntproof_Trace and every comparison output as JSON with stable key order, so that the same inputs give byte-identical files.
5. FOR ALL Scenarios, running the Hauntproof_Runner twice on the same Hauntproof_Parameters SHALL produce byte-identical Hauntproof_Trace files (determinism, PB-3).
6. THE repository SHALL commit the Scenario_Definitions, the Run_Records of the final 3 Runs per Scenario and of every reproduction Run, the Report and the Summary.
7. THE repository SHALL keep the HA runtime directory, `validation/.env`, container logs and the Docker image out of git.
8. IF a Run_Record file is larger than 1 MB, THEN THE Harness SHALL store a gzip copy of the file in place of the uncompressed file.
9. THE HA_Side SHALL record the Scenario_Hash in the HA_Run_File, and IF the Scenario_Hash in an HA_Run_File differs from the current Scenario_Definition's Scenario_Hash, THEN THE Agreement_Test SHALL treat that Run as not completed with the reason `scenario_changed` and SHALL produce no comparison result for it.
10. THE HA_Side and THE Agreement_Test SHALL write every Run_Record JSON file through the same Shared_Helper, which applies stable key order, the Secret_Check and the gzip rule of criterion 8.

### Requirement 13: Repetition and verdict

**User Story:** As a reviewer, I want each scenario run three times, so that a single lucky or unlucky run does not decide the verdict.

#### Acceptance Criteria

1. THE Harness SHALL run each P0 Scenario 3 times, each on a fresh HA_Instance as defined in criterion 3.6.
2. WHEN all 3 Runs of a Scenario have status `completed` and all 3 agree, THE Report_Writer SHALL set the Scenario's Verdict to `agree`.
3. WHEN at least one completed Run of a Scenario does not agree, THE Report_Writer SHALL set the Scenario's Verdict to `disagree` and SHALL require a Disagreement_Class and an explanation before the Report can be finalised.
4. IF fewer than 3 Runs of a Scenario have status `completed`, THEN THE Report_Writer SHALL set the Scenario's Verdict to `not_run` and SHALL list the failed Runs with their reasons.
5. THE Report_Writer SHALL derive every Verdict only from Run_Records.

### Requirement 14: Disagreement procedure

**User Story:** As a maintainer, I want disagreements investigated and disclosed, so that we never hide a mismatch with real HA.

#### Acceptance Criteria

1. WHEN a Scenario's Verdict is `disagree`, THE Harness SHALL support reproducing the disagreement in 3 further Runs and SHALL keep the Run_Records of all Runs.
2. WHEN a Scenario's Verdict is `disagree`, THE Report SHALL show the HA_Trace entries and Hauntproof_Trace steps at the positions listed in the Diff.
3. THE Report SHALL record for each disagreeing Scenario exactly one Disagreement_Class and the evidence for the class.
4. THE Report_Writer SHALL accept the Disagreement_Class `ha_nondeterminism` only when the HA sides of that Scenario's own Runs differ from each other and the HA_Traces show timing variation (for example a delay finishing late).
5. WHERE the condition of criterion 4 does not hold, THE Report_Writer SHALL require the Disagreement_Class `our_bug` or `our_assumption`.
6. WHERE the Disagreement_Class is `our_assumption`, THE Report SHALL name the assumption ID (A-ORD, A-ORD-2, A-ORD-3, an R-xx row or an E-xx decision).
7. WHERE the Disagreement_Class is `our_bug`, THE Report SHALL link the `bugfix-*` spec opened for the bug.
8. THE Report SHALL keep every recorded disagreement, its Disagreement_Class and its evidence in every later version of the Report, including after the underlying bug is fixed or the assumption is changed.
9. THE Report SHALL keep every P0 Scenario, including Scenarios with Verdict `disagree` or `not_run`.

### Requirement 15: Report and summary

**User Story:** As a judge or user, I want one report that shows what was run and what happened, so that the agreement claim can be checked.

#### Acceptance Criteria

1. THE Report_Writer SHALL generate the Report and the Summary from Run_Records only.
2. THE Report SHALL contain, per Scenario: the definition, the expected behaviour from HA docs, the Image_Digest and HA_Version, the Hauntproof result, the HA result, the Verdict, the Disagreement_Class when present, the known limitations, and links to every Run_Record artifact.
3. THE Report SHALL contain, per Scenario, the Semantics_Register rows whose "Tested against real HA by" column names that Scenario (S1: R-01, R-08 indirectly, R-12, R-21, R-28; S2: R-01, R-03, R-15, R-16, R-17, R-21, R-27, R-28; S3: R-01, R-04, R-05, R-27), and the environment-model decisions S1 exercises (E-01, E-05).
4. THE Report SHALL state that the harness validates automation semantics and coupling and does not validate real-world lux physics.
5. THE Report SHALL state that S1 to S3 test end-to-end timing that depends on A-ORD, and do not test A-ORD, A-ORD-2 or A-ORD-3 themselves.
6. THE Report SHALL list R-06, R-07, R-09, R-11, R-13, R-20, R-22, R-34 and R-37 as not validated against real HA by this spec.
7. WHILE no Run of a Scenario has completed, THE Report SHALL show the Scenario's result cells as "not run".
8. THE Summary SHALL give the number of Scenarios run (N) as the number of P0 Scenarios with a Complete_Run_Set, and the number of those with Verdict `agree` (M), and SHALL list each Scenario with Verdict `disagree` or `not_run`. A Scenario with Verdict `not_run`, including a partially-run Scenario with fewer than 3 completed Runs, SHALL count in neither N nor M.
9. IF no HA_Run_File exists for a Scenario, THEN THE Agreement_Test SHALL set the Scenario's Verdict to `not_run` and SHALL pass for that Scenario.
10. THE Agreement_Test SHALL fail only when the Results_Scan reports a match, when an HA_Run_File does not match the HA_Run_File schema, or when a Scenario with Verdict `disagree` has no valid Disagreement_Class annotation (Requirement 14); a Verdict of `agree`, `not_run` or a classified `disagree` SHALL NOT fail the test.
11. THE Report_Writer SHALL build the Report and the Summary as a pure function of the Run_Records, the classification files and the latest secret-scan record, with no clock access, so that running `pnpm test` twice on the same files gives byte-identical Report and Summary files.
12. WHEN S1 and S2-single each have a Complete_Run_Set with Verdict `agree`, S2-restart has no HA_Run_File and S3 has fewer than 3 completed Runs, THE Summary SHALL give N = 2 and M = 2 (not N = 3 or N = 4).

### Requirement 16: Claims and honesty

**User Story:** As the team, I want every public agreement statement backed by a real run, so that we meet release blocker 8 and the claims policy.

#### Acceptance Criteria

1. THE Harness SHALL write result values into the Report, the Summary and `fixtures/semantics/README.md` only from Run_Records of real Runs.
2. THE Report SHALL phrase agreement as "Agrees with real Home Assistant on the M scenarios we tested (results in repo)" with M and N taken from the Summary, and SHALL use none of the forbidden claims of `02` §8 and `limitations.md`.
3. THE Harness SHALL provide a check command that compares every agreement number stated in the repository README with the Summary and reports each mismatch.
4. WHERE a README, video script or landing-page trust strip ("Agrees with real Home Assistant on N/N") states an agreement number, THE Summary of the committed Run_Records SHALL be the source of that number, and the statement SHALL appear only after at least one Scenario has completed 3 Runs.
5. THE Harness SHALL leave the golden traces `S2-single.trace.json`, `S2-restart.trace.json` and `S3.trace.json` unchanged and SHALL keep their label "Hauntproof output, not an HA result".
6. WHEN real Runs exist for S2 or S3, THE Harness SHALL update the real-HA columns of `fixtures/semantics/README.md` only with a link to the Report and the Verdict.
7. WHEN the Report records a Verdict for S2 or S3, THE Report SHALL state that the harness Scenario uses Helper entity IDs while the golden traces use `light.hall`, `binary_sensor.hall_motion` and `binary_sensor.front_door`, so the golden traces are a related but separate Hauntproof output that was not compared with HA.
8. WHEN the check command of criterion 3 finds a landing-page line "Agrees with real Home Assistant on M/N tested scenarios" (shown as "N/N" when every counted Scenario agrees), THE check command SHALL report a mismatch unless the first number equals the Summary's M and the second equals the Summary's N, where N counts only Scenarios with a Complete_Run_Set (Requirement 15, criterion 8); for example, with Complete_Run_Sets for S1 and S2-single only, "2/2" passes and "2/3" is reported.

### Requirement 17: Secrets

**User Story:** As a maintainer, I want the HA token kept out of git and out of every artifact, so that release blocker 10 holds.

#### Acceptance Criteria

1. THE Harness SHALL store the HA_Token only in the untracked file `validation/.env` and SHALL read the HA_Token only from that file.
2. IF `validation/.env` holds no HA_Token when the Harness needs one for an HA API call, THEN THE Harness SHALL stop before any HA API call and print the name of the missing variable without printing any token value.
3. THE Harness SHALL exclude the HA_Token from every log line, error message, console output, Raw_Capture, Run_Record file, the Report, the Summary and every committed file.
4. WHEN the Harness writes a Run_Record file, THE Secret_Check SHALL search the file content for Token_Like_Strings.
5. IF the Secret_Check finds a match in a Run_Record file, THEN THE Harness SHALL delete the file, record the Run status `failed` with the file name, and exclude the matched text from every output.
6. THE Harness SHALL provide the Results_Scan as a function that a unit test in `pnpm test` runs over `validation/results/` and that fails when any file under `validation/results/` contains a Token_Like_String.
7. FOR ALL file contents that contain a Token_Like_String, the Results_Scan SHALL report a match naming the file, and FOR ALL file contents without one, the Results_Scan SHALL report no match (unit-test-runnable on synthetic files).
8. WHEN the Report_Writer finalises the Report, THE Report_Writer SHALL run the Results_Scan and SHALL refuse to finalise while the Results_Scan reports a match; a refused Report is written marked "Not final" with the reasons and without the agreement sentence.
9. THE Harness SHALL keep the HA_Instance runtime directory (including HA's `.storage`, which holds auth data) at `validation/ha-runtime/`, which `validation/.gitignore` ignores.
10. THE repository `.gitignore` SHALL keep ignoring `.env` and `.env.*` and SHALL keep `/.kiro` tracked.
11. THE Harness SHALL provide an `.env.example` that names each variable with a placeholder value.
12. THE Harness SHALL provide the History_Scan as a secret-scan command that searches the current tracked files under `validation/results/` (`git ls-files -- validation/results`) and their full git history (`git log -p --all -- validation/results`) for Token_Like_Strings, and SHALL NOT scan files outside `validation/results/` (test sources, `.kiro/` and `tasks.meta.json` hold a deliberate fake token).
13. WHEN the Report_Writer finalises the Report, THE Report_Writer SHALL record the secret-scan command (including the exact git commands with their `-- validation/results` pathspec), the scan date and the scan result in the Report, and SHALL refuse to finalise while the latest scan has a match or is older than the newest Run_Record.
14. THE file `validation/.gitignore` SHALL ignore `.env`, `ha-runtime/` and `node_modules/`, and the Harness SHALL change neither the root `.gitignore` nor `.gitattributes`.

### Requirement 18: Extension to later scenarios

**User Story:** As a maintainer, I want S4, S5 and S6a to S6f to fit the same harness later, so that P1 does not need a redesign.

#### Acceptance Criteria

1. THE Harness SHALL accept a new Scenario as a new Scenario_Definition file without changes to the Comparator, the Capture, the Driver or the Report_Writer.
2. WHERE a later Scenario needs a Helper domain beyond `input_boolean` and `input_number` (for example `input_select` for S6f), THE Harness SHALL accept that Helper through the Scenario_Definition and a new Command_Mapping entry.
3. WHILE S4, S5 and S6a to S6f have no Run_Records, THE Report SHALL list them as "not run (later scope)" and THE Summary SHALL exclude them from N and M.

## Decisions

- **D-1 Split harness, no build step (team decision).** The engine's `exports` point at TypeScript source with extensionless imports, so plain Node cannot load it, and the team chose not to change `packages/engine`, not to use `tsx` and not to add a build step. The harness is therefore split. The HA_Side is plain Node ESM (`.mjs`, Node 22+, built-in `fetch`/`WebSocket`), never imports the engine, drives Docker HA by hand and writes one HA_Run_File per Run. The Sim_Side is Vitest tests (`validation/test/agreement.test.ts` and unit/property tests) that import the engine through its `workspace:*` dependency, run the same Scenario_Definition, compare with the HA_Run_Files and write the Report and the Summary. Code both sides need is plain `.mjs` with JSDoc types (Shared_Helpers). Consequences: `.mjs` files are not covered by the root `pnpm typecheck` and are checked by `node --check` and by the Vitest tests that import them (criterion 1.11). The Sim_Side TypeScript under `validation/` is type-checked with no emit by `validation/tsconfig.json` (strict, `noEmit`, no `allowJs`), which the root `typecheck` script runs as `tsc --noEmit -p validation`; a `.mjs` file imported from `.ts` gets a sibling `.d.mts` declaration (criteria 1.13 to 1.15). That one line of the root `package.json` is the only root file the Harness changes. This replaces the earlier `tsc` → `validation/dist/` plan and its runtime-resolution gate.
- **D-2 One Stimulus_Schedule per Scenario.** Each Scenario_Definition holds one Stimulus_Schedule (times, actions, end). The Driver and the Command_Mapping both read it, and its end is the Observation_Window end (criteria 5.6, 6.15). This removes the separately derived waits and the earlier mismatch between the S2/S3 window lengths and the command tails.

## Open Questions

All of OQ-1 to OQ-11 are resolved and folded into the requirements above (OQ-1 → 3.8, 17.1 to 17.3; OQ-2 → Requirement 6; OQ-3 → 9.6, 11.2, 11.3; OQ-4 → 11.1, 11.8, 11.9, Flip and Compared_Window in the Glossary; OQ-5 and OQ-6 → 12.1, 12.6 to 12.8, 17.6 to 17.8; OQ-7 → 6.14, 16.5 to 16.7; OQ-8 → Helper in the Glossary, 5.4; OQ-9 → 4.4; OQ-10 → 1.8 to 1.12 and Decision D-1; OQ-11 → 14.4 to 14.8).

Simulator acceptance of `input_*` entities in the Layout lists was checked by reading the engine source (see the Introduction) and needs no engine change. The remaining items are checks for the first real Run, not decisions:

- **OQ-12 First `SetAmbient` report in S1.** With `deadbandLux = 0`, the `SetAmbient` at t = 0 schedules a lux report of 10 at 2 s. The sensor already holds `"10"`, so the simulator ignores the write (R-03) and no state step appears, matching HA, where no ambient change happens. Automation A turns the light on at T0, which cancels that report anyway (E-01). Confirm in the first Hauntproof_Trace that `input_number.living_lux` has no step at 2 s with value 10.
- **OQ-13 Run_Record size.** The estimate of well under 5 MB in total for committed Run_Records is unconfirmed. Confirm after the first full set of Runs; criterion 12.8 covers single large files.

# Design Document

## Overview

This design implements the HA agreement harness (`@hauntproof/validation`, milestone M9, scope item P0-12) exactly as `docs/planning/07` §3 describes. The harness runs the four P0 semantics scenarios (S1, S2-single, S2-restart, S3) in a real Home Assistant container and in the Hauntproof simulator, compares the two ordered per-entity state sequences, and writes `validation/REPORT.md` with traces and a machine-readable `summary.json`.

The design follows one rule above all others: **a single source of numbers**. Each Scenario has exactly one Scenario_Definition: `validation/scenarios/<id>.json` plus `validation/scenarios/<id>.yaml`. The HA configuration, the Driver's service calls and the simulator's `EnvCommand` list are all generated from that pair, from one Stimulus_Schedule, so no number, time or entity ID is typed twice (Requirement 6). A difference in the comparison therefore points at semantics, never at a mistyped constant.

The harness is split into two sides that meet only through files (Decision D-1):

- **HA_Side** (`validation/scripts/*.mjs`, run by hand, needs Docker): plain Node ESM, Node 22+, built-in `fetch`/`WebSocket`, no TypeScript, no engine import, no build. It pulls and runs HA, onboards, drives the Stimulus_Schedule, captures `state_changed`, retrieves HA_Traces and writes `validation/results/<scenario>/run-<n>/ha.json` plus the raw artifacts.
- **Sim_Side** (`validation/test/*.test.ts`, run by `pnpm test`, no Docker, no network, no token): Vitest tests that import `parseAutomations`/`simulate`/`createEnvironmentModel` from `@hauntproof/engine`, run the same Scenario_Definition, compare with each `ha.json`, classify disagreements from `results/<scenario>/classification.json`, and write `validation/REPORT.md` and `validation/summary.json` from real Run_Records only.
- **Shared_Helpers** (`validation/src/*.mjs`, JSDoc-typed): Scenario loading, HA config generation, redaction, token scanning and Run_Record JSON writing, imported unchanged by both sides.

CI stays green without Docker: the HA_Side is never invoked by `pnpm test` or the CI workflow, and a Scenario with no `ha.json` gets Verdict `not_run` without failing the test.

### Decision record

**D-1 Split harness, no build step.** Context: `@hauntproof/engine` exports `./src/index.ts` with extensionless relative imports, so plain Node cannot import it, and an earlier plan to compile the harness with `tsc` to `dist/` would have needed a runtime-resolution workaround. Decision (team): do not load the engine from plain Node, do not change `packages/engine`, no `tsx`, no build step. The HA_Side is `.mjs` and never touches the engine; the Sim_Side runs inside Vitest, which already resolves the engine's TypeScript for `packages/engine`'s own tests. Consequences: `.mjs` files are outside every `tsc` run; they are checked by `node --check` (a Vitest test, `test/syntax.test.ts`) and by the unit and property tests that import them. The Sim_Side `.ts` files are type-checked, with no emit, by `validation/tsconfig.json` (strict, `noEmit`, no `allowJs`/`checkJs`, `.ts` files only). The root `typecheck` script gains `&& tsc --noEmit -p validation`; that one line of the root `package.json` is the only root file the harness changes (the root `tsconfig.json` stays as is). Because `allowJs` is off, each `.mjs` file that a `.ts` file imports (`src/*.mjs` and `scripts/lib/*.mjs`) has a hand-written sibling `.d.mts` declaration; TypeScript resolves `./x.mjs` to `./x.d.mts`. The `.d.mts` files are not checked against the `.mjs` bodies, so the unit tests that call each export through its declared type are what keep the two in step. The `tsc`/`dist/` build and the runtime-resolution gate are removed (there is still no emit and no build step).

**D-2 One Stimulus_Schedule.** The Scenario JSON holds `schedule: { stimuli: [{ atMs, action, entityId }], endMs }`. The Driver issues exactly these calls and stops observing at `endMs`; the Command_Mapping turns the same entries into `EnvCommand`s with a tail `Advance` to `endMs`. There are no separately derived waits, and the earlier S2/S3 window-versus-tail mismatch cannot recur.

### Research findings that inform the design

Read-only checks against `packages/engine/src` and a live compile-and-run probe of the engine's public API produced these facts, which the design relies on:

1. **The engine's public exports are sufficient.** `parseAutomations`, `simulate`, `createEnvironmentModel`, `DEFAULT_ASSUMPTIONS` and the exported types (`Assumptions`, `Layout`, `TraceStep`, `EnvCommand`, `SimulationResult`, `IR`) cover every need. `simulate(ir, commands, options)` takes `SimulatorOptions` with `seed`, `layout`, `initialStates`, and an `environment` port; it never throws and returns `{ trace, warnings, last, finalState }`.
2. **`input_*` Helper IDs work unchanged.** The parser recognises `input_boolean.turn_on`/`turn_off` as supported service actions and `input_number` as a sensing domain; the command resolver (R-27) writes to whatever entity IDs the Layout lists with no domain check; the environment model treats `lights[].entityId` and `luxSensors` as plain IDs. A probe compiled the engine to CommonJS with the repo's `tsc` and ran all four scenarios: every one parsed with full coverage and zero diagnostics.
3. **The probe reproduced the expected behaviour.** S1 oscillates at one flip per 2 s over 30 s (16 on-flips, 15 off-flips); S2-single turns the light off at t=10 s, S2-restart at t=17 s; S3 fires the alarm at t=9 s. **OQ-12 is confirmed**: with `deadbandLux = 0`, the S1 trace has no `input_number.living_lux` step at t=2 s with value 10 — the first lux step is at t=2 s with value 360, because automation A turns the light on at T0 and the environment model recomputes only when the computed lux changes (E-06, E-01). The sensor already holds `"10"`, so the write of 10 would be ignored anyway (R-03).
4. **`TraceStep.effect.new` is already a string.** The simulator writes `String(value)` for sensor reports, so Hauntproof lux values arrive as strings (e.g. `"360"`) and HA reports them as `"360.0"`; the Normalised_Value rule reconciles them.
5. **Flip detection.** `TraceStep` carries `effect` and an optional `cause` (a `CausalLink` with `automationId` and `runOutcome`). A Hauntproof Flip is a state step whose `effect.old` is non-null, `effect.new` differs, and `cause` is present. This matches the engine's own `isAutomationFlip` helper in `spec/timeline.ts`.
6. **The onboarding mechanism** (verified against HA `core` `dev`, `components/onboarding/views.py`): `POST /api/onboarding/users` with `{name, username, password, language, client_id}` returns `{auth_code}`; `POST /auth/token` with `grant_type=authorization_code`, the `code` and `client_id` exchanges it for an access token; over the authenticated WebSocket, `{type: "auth/long_lived_access_token", client_name, lifespan}` returns the long-lived token. This is the **intended** mechanism; it must be verified against the pinned HA version on the first real Run before any success is claimed (Requirement 3.8).

### Scope boundaries this design keeps

- No file under `packages/engine/src` or `apps/web` is created or changed (Requirement 1.3).
- The golden traces `S2-single.trace.json`, `S2-restart.trace.json`, `S3.trace.json` (which use `binary_sensor.*`/`light.hall`) are read by nothing in the harness and are used for no comparison (Requirements 6.14, 16.5).
- No result is written to `REPORT.md`, `summary.json`, `fixtures/semantics/README.md`, the README, the video or the UI except from a real Run.

## Architecture

```mermaid
flowchart TB
  SD["Scenario_Definition<br/>scenarios/ID.json + ID.yaml<br/>helpers · params · schedule · expected"]

  subgraph SHARED["Shared_Helpers — validation/src/*.mjs (JSDoc)"]
    LOAD["scenario.mjs<br/>load + validate + Scenario_Hash"]
    HACFG["haConfig.mjs<br/>definition → Generated_HA_Config"]
    SEC["secrets.mjs<br/>TOKEN_RE · redact · scan · resultsScan"]
    RR["runRecord.mjs<br/>stableStringify · writeRunFile (scan + gzip) · readRunFile"]
  end

  subgraph HASIDE["HA_Side — node scripts/run-ha.mjs (manual, Docker)"]
    LIFE["lib/docker.mjs · lib/onboard.mjs<br/>pull · digest · run · onboard · teardown"]
    DRV["lib/driver.mjs<br/>schedule → POST /api/services · Safety_Stop"]
    CAP["lib/capture.mjs<br/>WebSocket state_changed · T0 · flip count"]
    TR["lib/traces.mjs<br/>trace/list · trace/get"]
  end

  subgraph SIMSIDE["Sim_Side — vitest --run (pnpm test, no Docker)"]
    SP["simParams.ts<br/>Layout · initialStates · Assumptions · Command_Mapping"]
    HPR["runner.ts<br/>parseAutomations + createEnvironmentModel + simulate"]
    NORM["normalise.ts<br/>Raw_Capture / Hauntproof_Trace → Entity_Sequences"]
    CMP["comparator.ts (pure)"]
    RW["verdict.ts · reportWriter.ts<br/>→ REPORT.md + summary.json"]
    AT["test/agreement.test.ts"]
  end

  HA[("HA_Instance<br/>ghcr.io/home-assistant/home-assistant@sha256:…<br/>127.0.0.1:8123")]
  FILES[["results/SCENARIO/run-N/<br/>ha.json · raw-capture.json · ha-traces/ · generated/"]]

  SD --> LOAD
  LOAD --> HACFG
  LOAD --> SP
  HACFG --> LIFE
  LIFE --> HA
  DRV --> HA
  HA --> CAP
  HA --> TR
  CAP --> RR
  TR --> RR
  DRV --> RR
  RR --> FILES
  FILES --> AT
  AT --> SP --> HPR --> NORM
  AT --> NORM
  NORM --> CMP --> RW
  SEC --> RW
```

The only link between the two sides is the Run_Record directory. The Sim_Side reads only files, so re-running `pnpm test` on committed Run_Records reproduces every number in the Report without Docker.

### Data flow and the HA_Run_File

1. `scenario.mjs` loads `<id>.json` and `<id>.yaml`, validates the JSON shape, and computes `scenarioSha256 = sha256(jsonBytes ‖ yamlBytes)`.
2. **HA_Side** (`node scripts/run-ha.mjs s1`): `haConfig.mjs` renders the Generated_HA_Config; the lifecycle writes it into a fresh runtime directory, validates it with HA's `check_config` in the pinned image, starts a fresh container and waits until HA is RUNNING with every expected automation loaded; the Driver turns every automation on and confirms it (`enableAutomations`); the Capture subscribes; the Driver issues `schedule.stimuli` and waits until `schedule.endMs` after T0 (or the Safety_Stop); HA_Traces are fetched; `runRecord.mjs` writes the files below; teardown runs in `finally`.
3. **Sim_Side** (`pnpm test`): `agreement.test.ts`, per Scenario, builds the Hauntproof_Parameters with `simParams.ts`, runs `runner.ts`, then for every `run-<n>/ha.json`: checks the schema and the `scenarioSha256`, normalises `raw-capture.json` and the Hauntproof_Trace, compares, and writes `hauntproof-trace.json`, `hauntproof-parameters.json` and `comparison.json` into that run directory. It then derives Verdicts, reads `classification.json` and `validation/secret-scan.json`, and writes `REPORT.md` and `summary.json`.

`ha.json` (written by the HA_Side, stable key order, schema `hauntproof.ha-run/1`):

```jsonc
{
  "schema": "hauntproof.ha-run/1",
  "scenarioId": "s1",
  "run": 1,
  "scenarioSha256": "…",              // Req 12.9; mismatch → not completed, reason scenario_changed
  "status": "completed",              // or "failed"
  "statusReason": null,               // e.g. "ha_config_invalid: …", "startup_timeout", "onboarding:auth_token", "ha_not_running (…)", "automations_not_loaded: missing …", "automations_not_on", "driver:500", "ws_closed@12345", "secret_in:raw-capture.json"
  "imageDigest": "sha256:…",          // Req 2.2
  "haVersion": "2026.x.y",            // Req 2.3
  "gitCommit": "…",                   // git rev-parse HEAD at Run time, Req 12.3
  "nodeVersion": "v24.x",
  "t0HaIso": "…",                     // Req 9.6
  "finishedAtIso": "…",               // compared with secret-scan.json scanDate (Req 17.13)
  "windowEndMs": 30000,               // = schedule.endMs, or the Safety_Stop offset if earlier
  "driverCalls": [                    // Req 7.6
    { "scheduledAtMs": 0, "sentAtMs": 3, "localSendIso": "…", "path": "/api/services/input_boolean/turn_on",
      "entityId": "input_boolean.living_motion", "status": 200, "contextId": "…" }
  ],
  "automationsOn": { "status": 200, "allOn": true, "entities": ["automation.s1_a_light_on", "…"] }, // Req 8.6-8.8
  "safetyStop": { "reason": "schedule_end", "offsetMs": 30000, "automations": ["automation.s1_a_light_on", "…"] },
  "flipsSeen": 16,
  "warnings": [],                     // late stimulus (Req 7.8), trace eviction (Req 10.2)
  "files": {
    "rawCapture": "raw-capture.json", // or raw-capture.json.gz (Req 12.8)
    "haTraces": "ha-traces/",
    "generated": "generated/",        // configuration.yaml, automations.yaml, sensor_reporter.yaml
    "scenario": "scenario/",          // copies of <id>.json and <id>.yaml
    "haCheckConfig": "ha-check-config.txt",  // redacted check_config output, when it ran (Req 2.7)
    "haContainerLog": "ha-container-log.txt" // redacted `docker logs`, when a container ran (Req 2.8)
  }
}
```

The two `.txt` files are plain text (not `.log`, which `validation/.gitignore` ignores), written through `writeRunFile` after every secret is redacted, and listed in `files` only when written.

**Privacy scrubber.** Before it is saved, the text of both `.txt` files, the `ha.json` `warnings` and `statusReason`, and every console line pass through `makePrivacyScrubber` (`scripts/lib/orchestrate.mjs`) after `redact`. It replaces the user home path in any separator form (`C:\Users\<u>`, `C:/Users/<u>`, JSON-escaped `C:\\Users\\<u>`, `/c/Users/<u>`, `/mnt/c/Users/<u>`, `\Users\<u>`; case-insensitive) with `<USER_PATH>`, the OS user name as a whole word with `<REDACTED>`, the hostname as a whole word with `<HOSTNAME>`, and the onboarding owner username and display name (`OWNER_USERNAME`, `OWNER_NAME` from `onboard.mjs`) with `<HA_USER>`; a package name, a path segment or `hauntproof-validation` is not the username and stays. The identity comes from `node:os` `homedir()`, `userInfo().username` and `hostname()`, injectable as `deps.host`. The onboarding owner password is generated in the orchestration (memory only, injectable as `deps.password`), joins the Run's secrets and is redacted as `[REDACTED]`. Raw_Capture, HA_Traces, the Generated_HA_Config and the Scenario copies are not scrubbed: they feed the comparison and hold no host identity.

`safetyStop.reason` is one of `schedule_end`, `timeout_30s`, `flips_20`, `error`. A `failed` Run still writes `ha.json` (with whatever fields are known) whenever the run directory exists, so the failure is visible to the Report (Requirement 13.4). The Agreement_Test treats a file that does not match this schema as a test failure (Requirement 15.10).

Files the Agreement_Test adds to the same `run-<n>/` directory: `hauntproof-parameters.json` (Layout, `initialStates`, effective `Assumptions`, `EnvCommand` list, seed), `hauntproof-trace.json` (`trace`, `warnings`, `finalState`), `comparison.json` (Entity_Sequences of both sides, Diff, `agree`, S1 FlipReport, known limitations, engine package version). All are written through `runRecord.mjs`, so they are byte-stable and a re-run of `pnpm test` changes nothing in git.

### Package layout

```
validation/
  package.json            test + ha:* scripts, engine workspace dep, pinned devDeps
  tsconfig.json           strict, noEmit, no allowJs; .ts files only (run by root `tsc --noEmit -p validation`)
  vitest.config.ts        include test/**/*.test.ts, environment node
  .gitignore              .env, ha-runtime/, node_modules/
  .env.example            HP_HA_* placeholders (committed)
  .env                    HA_Token + chosen Image_Digest (untracked)
  scenarios/              Scenario_Definitions (committed; read at run time by both sides)
    s1.json  s1.yaml  s2-single.json  s2-single.yaml  s2-restart.json  s2-restart.yaml  s3.json  s3.yaml
    index.json            { "p0": ["s1","s2-single","s2-restart","s3"], "laterScope": ["S4","S5","S6a",…,"S6f"] }
  src/
    scenario.mjs          Shared: load + validate a definition, Scenario_Hash, P0 list
    haConfig.mjs          Shared: definition → Generated_HA_Config
    secrets.mjs           Shared: TOKEN_RE, scanText, redact, scanFiles, resultsScan
    runRecord.mjs         Shared: stableStringify, writeRunFile (Secret_Check + gzip > 1 MB), readRunFile, nextRunDir
    historyScan.mjs       Shared: pure scan of `git log -p` text, scoped to validation/results/
    claims.mjs            Shared: README / trust-strip numbers vs summary.json
    commandMapping.mjs    Shared: Stimulus_Schedule → EnvCommand-shaped objects (Command_Mapping table)
    simParams.ts          Sim: IR, Layout, initialStates, Assumptions overrides, commands, seed
    runner.ts             Sim: parseAutomations + createEnvironmentModel + simulate
    normalise.ts          Sim: Normalised_Value, Entity_Sequences, Flips
    comparator.ts         Sim: pure Comparator → Diff + comparison
    verdict.ts            Sim: Run_Records + classification → Verdicts + Summary
    reportWriter.ts       Sim: REPORT.md text + finalisation gates
    semanticsReadme.ts    Sim: real-HA cells of fixtures/semantics/README.md
    agreement.ts          Sim: runAgreement({ validationDir, repoRoot }), called by test/agreement.test.ts
  scripts/                HA_Side (plain Node ESM, no engine import)
    run-ha.mjs            node scripts/run-ha.mjs <s1|s2-single|s2-restart|s3|all>
    scan-results.mjs      Results_Scan over results/ (exit 1 on match)
    scan-history.mjs      validation/results/ files + `git log -p --all -- validation/results` → secret-scan.json
    claims-check.mjs      prints claim mismatches
    lib/
      env.mjs             read/write validation/.env, never print values
      docker.mjs          pull, inspect RepoDigests, run, rm -f (execFile, arg arrays)
      onboard.mjs         onboarding + long-lived token
      capture.mjs         WebSocket subscribe_events, T0, flip count
      driver.mjs          Stimulus_Schedule → POST /api/services, Safety_Stop
      traces.mjs          trace/list + trace/get
      orchestrate.mjs     runScenarioOnHa(id, deps): the full HA Run sequence; run-ha.mjs is a thin CLI over it
  test/
    agreement.test.ts     the Agreement_Test (writes run-<n>/ comparison files, REPORT.md, summary.json)
    helpers/fc.ts  helpers/arbitraries.ts
    *.test.ts             unit + fast-check property tests (no Docker, no network)
  results/
    <scenario>/run-<n>/   Run_Records (committed per Req 12.6)
    <scenario>/classification.json   human Disagreement_Class input (never written by code)
  ha-runtime/             fresh HA config + .storage per run (untracked)
  REPORT.md  summary.json  secret-scan.json
```

`validation/.gitignore` ignores `.env`, `ha-runtime/` and `node_modules/` (Requirements 12.7, 17.9, 17.14); the root `.gitignore` and `.gitattributes` are not changed, the root rules for `.env`/`.env.*`/`!.env.example` stay, and `/.kiro` stays tracked (Requirement 17.10). There is no `dist/` and no emit (Requirement 1.9). Every `src/*.mjs` and `scripts/lib/*.mjs` file has a sibling `.d.mts` (for example `src/scenario.d.mts`) because `.ts` files import them (Requirement 1.15); the CLI entry points `scripts/*.mjs` are imported by no `.ts` file and have none. The committed set is: `scenarios/`, the final 3 Run_Records per Scenario plus any reproduction Runs, `REPORT.md`, `summary.json` and `secret-scan.json` (Requirement 12.6).

**Import rules.** `scripts/**` import only `node:*`, `scripts/lib/*.mjs` and `src/*.mjs`. `src/*.mjs` import only `node:*` and each other. `src/*.ts` and `test/**` may import `@hauntproof/engine`, `src/*.mjs` and `src/*.ts`. Tests may import `scripts/lib/*.mjs` only with injected fakes for `fetch`, `WebSocket`, the clock and `execFile`; no test imports `scripts/run-ha.mjs`. `test/boundaries.test.ts` enforces these rules.

### Scripts and CI

`validation/package.json`:

```jsonc
{
  "name": "@hauntproof/validation",
  "version": "0.0.0",
  "private": true,
  "license": "MIT",
  "type": "module",
  "engines": { "node": ">=22" },
  "scripts": {
    "test": "vitest --run",
    "ha:run": "node scripts/run-ha.mjs",
    "ha:scan-results": "node scripts/scan-results.mjs",
    "ha:scan-history": "node scripts/scan-history.mjs",
    "claims:check": "node scripts/claims-check.mjs"
  },
  "dependencies": {
    "@hauntproof/engine": "workspace:*"
  },
  "devDependencies": {
    "@types/node": "24.19.4",
    "fast-check": "4.11.0",
    "vitest": "5.1.2",
    "yaml": "2.9.1"
  }
}
```

**devDeps.** `vitest` 5.1.2, `fast-check` 4.11.0 and `@types/node` 24.19.4 match `packages/engine/package.json` exactly; `@types/node` is needed because the Sim_Side `.ts` files import `node:fs`, `node:path` and `node:child_process` and are now type-checked. `yaml` 2.9.1 (the engine's exact version, already in the lockfile) is used only by tests to parse the generated HA YAML in the equality property; the HA_Side renders YAML as text and needs no package. No `typescript` (the root's `typescript` 7.0.2 runs `tsc -p validation`) and no `tsx`. The HA_Side has no runtime dependency at all (Requirements 1.5, 1.8).

**`validation/tsconfig.json`** (Requirement 1.13):

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "noEmit": true,
    "skipLibCheck": true,
    "types": ["node"]
  },
  "include": ["src/**/*.ts", "test/**/*.ts", "vitest.config.ts"]
}
```

`allowJs` and `checkJs` are absent (both default to off), so `tsc` reads `.mjs` files only through their `.d.mts` declarations. The `include` globs match `.ts` files only; the `.d.mts` files are reached through imports.

**Root `package.json`** (Requirement 1.14). The `typecheck` script becomes exactly:

```json
"typecheck": "tsc --noEmit --strict && tsc --noEmit -p apps/web && tsc --noEmit -p validation"
```

No other root file and no other line of the root `package.json` changes; `verify` (`pnpm typecheck && pnpm test`) picks up the new check unchanged.

**Commands.** One HA Run: `pnpm -F @hauntproof/validation run ha:run s1` (or `s2-single`, `s2-restart`, `s3`, `all`). Comparison and Report: `pnpm test` at the root, or `pnpm -F @hauntproof/validation test`.

**How `pnpm test` picks up validation.** The root `test` script is `pnpm -r --if-present test`, so the `test` script makes the root run `vitest --run` in `validation`. The suite runs the Agreement_Test, the unit and property tests, `boundaries.test.ts` and `syntax.test.ts` (`node --check` on every `.mjs` under `scripts/` and `src/`, spawned with `process.execPath`) without Docker, network or token (Requirements 1.6, 1.11).

**CI impact.** `.github/workflows/ci.yml` (Node 22, Ubuntu and Windows: `pnpm install`, `pnpm typecheck`, `pnpm test`) needs no change. `pnpm typecheck` covers `packages/*`, `apps/web` and, through `tsc --noEmit -p validation`, the `.ts` files of `validation/`; the `.mjs` files are not type-checked by `tsc` and are covered by `syntax.test.ts` (Decision D-1). In CI there is either no `ha.json` (every Verdict `not_run`, test passes) or committed Run_Records, which the Agreement_Test re-compares deterministically; the Report it writes is byte-identical to the committed one. No CI job calls Docker or the `ha:*` scripts (Requirement 1.7). Node 22 and 24 both ship global `fetch` and `WebSocket` (Requirement 1.4).

## Components and Interfaces

### Scenario_Definition

A Scenario_Definition is two files under `validation/scenarios/`: `<id>.yaml` holds the Scenario_Automations as the exact bytes both sides use (written to HA's `automations.yaml` and passed to `parseAutomations`), and `<id>.json` holds everything else. JSON and YAML are readable by the `.mjs` HA_Side and by Vitest with no build (Requirement 1.8). The pair is the only place a Scenario's numbers, times and entity IDs appear (Requirement 6.2).

`src/scenario.mjs` loads and validates a definition and returns it with the YAML bytes and the Scenario_Hash. Its JSDoc types (the schema of `<id>.json`):

```js
// src/scenario.mjs
/** @typedef {"light"|"motion"|"ambient"|"lux"|"door"|"alarm"} Role */
/**
 * @typedef {object} HelperDef
 * @property {string} entityId      e.g. "input_boolean.living_light"
 * @property {"input_boolean"|"input_number"} domain
 * @property {Role} role
 * @property {string} initial       HA `initial` AND Hauntproof initialState (same string)
 * @property {number} [min] @property {number} [max] @property {number} [step]   input_number bounds (Req 3.3)
 */
/**
 * @typedef {object} PhysicalParameters
 * @property {number} [ambientLux]  @property {"dark"|"dusk"|"day"} [ambientLevel]
 * @property {number} [lightContributionLux]  @property {number} [reportIntervalMs]  @property {number} [deadbandLux]
 */
/**
 * @typedef {object} Stimulus
 * @property {number} atMs          relative to T0
 * @property {"input_boolean.turn_on"|"input_boolean.turn_off"} action
 * @property {string} entityId      a declared Helper
 */
/**
 * @typedef {object} StimulusSchedule
 * @property {Stimulus[]} stimuli   strictly increasing atMs, first at 0
 * @property {number} endMs         Observation_Window end; ≤ 30000; ≥ last expected event + 2000
 */
/**
 * @typedef {object} ScenarioJson
 * @property {"s1"|"s2-single"|"s2-restart"|"s3"} id
 * @property {boolean} usesLux  @property {boolean} usesDoor
 * @property {HelperDef[]} helpers
 * @property {PhysicalParameters} params
 * @property {StimulusSchedule} schedule
 * @property {number} storedTracesPerAutomation   ≥ max automation runs in the window (Req 3.5)
 * @property {string} expectedFromHaDocs          quotation from 07 §3.2, labelled "expected from HA docs"
 * @property {42} seed
 */
/** @typedef {{ json: ScenarioJson, automationsYaml: string, scenarioSha256: string }} ScenarioDefinition */
/** @returns {{ ok: true, def: ScenarioDefinition } | { ok: false, error: string }} */
export function loadScenario(id, dir) {}
```

`loadScenario` checks the shape (ids, roles, every stimulus `entityId` is a declared Helper, `atMs` increasing, `endMs` ≤ 30000 and greater than the last `atMs`) and returns an error value rather than throwing.

The four definitions, concretely:

#### S1 — `scenarios/s1.json` + `scenarios/s1.yaml`

```yaml
# scenarios/s1.yaml (exact bytes fed to parseAutomations and written to automations.yaml)
- id: s1_a_light_on
  alias: "S1 A: motion on or lux below 50 turns the light on"
  mode: single
  trace:
    stored_traces: 50
  triggers:
    - trigger: state
      entity_id: input_boolean.living_motion
      to: "on"
    - trigger: numeric_state
      entity_id: input_number.living_lux
      below: 50
  conditions:
    - condition: state
      entity_id: input_boolean.living_motion
      state: "on"
    - condition: numeric_state
      entity_id: input_number.living_lux
      below: 50
  actions:
    - action: input_boolean.turn_on
      target:
        entity_id: input_boolean.living_light
- id: s1_b_light_off
  alias: "S1 B: lux above 300 turns the light off"
  mode: single
  trace:
    stored_traces: 50
  triggers:
    - trigger: numeric_state
      entity_id: input_number.living_lux
      above: 300
  actions:
    - action: input_boolean.turn_off
      target:
        entity_id: input_boolean.living_light
```

- **helpers:** `input_boolean.living_light` (light, initial `off`), `input_boolean.living_motion` (motion, initial `off`), `input_number.living_ambient` (ambient, initial `10`, min 0 max 1000 step 1), `input_number.living_lux` (lux, initial `10`, min 0 max 1000 step 1). Bounds cover 10..360 (Requirement 3.3).
- **params:** `ambientLux 10`, `ambientLevel "dark"`, `lightContributionLux 350`, `reportIntervalMs 2000`, `deadbandLux 0`.
- **schedule:** `{ "stimuli": [{ "atMs": 0, "action": "input_boolean.turn_on", "entityId": "input_boolean.living_motion" }], "endMs": 30000 }` (motion on at T0; window 30 s, equal to the Safety_Stop timeout).
- **storedTracesPerAutomation:** `50` (S1 produces ~16 runs of A and ~15 of B in 30 s; 50 is a safe ceiling; Requirement 3.5).
- **expectedFromHaDocs:** the S1 cell of `07` §3.2, quoted and labelled "expected from HA docs".
- **Sensor_Reporter:** present (`usesLux: true`), report interval 2 s, contribution 350 lx.

The probe confirmed this parses to coverage 9/9, zero diagnostics, no Opaque nodes (Requirement 5.7), and produces the expected oscillation.

#### S2-single — `scenarios/s2-single.{json,yaml}` and S2-restart — `scenarios/s2-restart.{json,yaml}`

```yaml
# scenarios/s2-single.yaml (alias and mode are the only differences from s2-restart.yaml)
- id: s2_motion_light
  alias: "S2 motion light (single)"   # "(restart)" in the restart file
  mode: single                         # "restart" in the restart file
  trace:
    stored_traces: 20
  triggers:
    - trigger: state
      entity_id: input_boolean.living_motion
      to: "on"
  actions:
    - action: input_boolean.turn_on
      target:
        entity_id: input_boolean.living_light
    - delay:
        seconds: 10
    - action: input_boolean.turn_off
      target:
        entity_id: input_boolean.living_light
```

- **helpers:** `input_boolean.living_light` (initial `off`), `input_boolean.living_motion` (initial `off`).
- **params:** none (`usesLux: false`, `usesDoor: false`).
- **schedule:** motion `turn_on` at 0 ms, `turn_off` at 3000 ms, `turn_on` at 7000 ms; `endMs` 20000 (single off at 10 s, restart off at 17 s; 17 s + 2 s + the 1 s Tolerance margin of the Compared_Window → 20 s; Requirement 5.6).
- **storedTracesPerAutomation:** `20`.
- **expectedFromHaDocs:** the S2 cell of `07` §3.2.

Probe: single turns the light off at 10 s, restart at 17 s, both coverage 5/5, no Opaque nodes.

#### S3 — `scenarios/s3.json` + `scenarios/s3.yaml`

```yaml
# scenarios/s3.yaml
- id: s3_door_alarm
  alias: "S3 door open for 5 s turns the alarm on"
  mode: single
  trace:
    stored_traces: 20
  triggers:
    - trigger: state
      entity_id: input_boolean.front_door
      to: "on"
      for:
        seconds: 5
  actions:
    - action: input_boolean.turn_on
      target:
        entity_id: input_boolean.alarm
```

- **helpers:** `input_boolean.front_door` (door, initial `off`, `on` = open), `input_boolean.alarm` (alarm, initial `off`).
- **params:** none (`usesDoor: true`).
- **schedule:** door `turn_on` at 0 ms, `turn_off` at 3000 ms, `turn_on` at 4000 ms; `endMs` 12000 (fires at 9 s; 9 s + 2 s + 1 s Tolerance margin → 12 s; Requirement 5.6).
- **storedTracesPerAutomation:** `20`.
- **expectedFromHaDocs:** the S3 cell of `07` §3.2.

Probe: the alarm fires at 9 s, not 5 s, coverage 3/3, no Opaque nodes.

### Generator

The Generator has three pure parts, all reading only the loaded `ScenarioDefinition` (Requirement 6.1):

```js
// src/haConfig.mjs (Shared; used by scripts/run-ha.mjs and by tests)
/** @typedef {{ configurationYaml: string, automationsYaml: string, sensorReporterYaml?: string }} GeneratedHaConfig */
/** automationsYaml === def.automationsYaml (Req 3.7, 6.11); sensorReporterYaml only when usesLux */
/** @typedef {{ code: "missing_helper", role: "light"|"ambient"|"lux" } | { code: "missing_param", param: "lightContributionLux"|"reportIntervalMs" }} HaConfigError */
/** Returns an error value (never throws) when a lux Scenario lacks a Sensor_Reporter input. */
/** @returns {{ ok: true, config: GeneratedHaConfig } | { ok: false, error: HaConfigError }} */
export function renderHaConfig(def) {}

// src/commandMapping.mjs (Shared; plain objects shaped like the engine's EnvCommand, no engine import)
/** @typedef {{ code: "unmapped_stimulus", stimulus: object } | { code: "missing_ambient_level" } | { code: "unknown_ambient_level", level: unknown }} CommandMappingError */
/** Never throws. The Ambient_Level names come from `AMBIENT_LEVEL_NAMES` in src/scenario.mjs. */
/** @returns {{ ok: true, commands: object[] } | { ok: false, error: CommandMappingError }} */
export function toEnvCommands(def) {}
```

```ts
// src/simParams.ts (Sim_Side)
import { DEFAULT_ASSUMPTIONS, parseAutomations, type Assumptions, type EnvCommand, type IR, type Layout } from "@hauntproof/engine";
export interface HauntproofParameters {
  ir: IR;                         // parseAutomations(def.automationsYaml)
  layout: Layout;
  initialStates: Record<string, string>;
  assumptions: Assumptions;       // full effective Assumptions (Req 6.8)
  commands: EnvCommand[];         // toEnvCommands(def) (Req 6.9)
  seed: 42;
}
export type SimParamsResult =
  | { ok: true; hp: HauntproofParameters }
  | { ok: false; error: CommandMappingError }; // the Command_Mapping's error, unchanged (Req 6.10)
export function buildSimParams(def: ScenarioDefinition): SimParamsResult;
```

`commandMapping.mjs` is a Shared_Helper so the HA_Side can refuse an unmappable Scenario before it starts a container (Requirement 6.10): `run-ha.mjs` calls `toEnvCommands(def)` and stops with the error when it is not `ok`. The generated parts are:

**`configuration.yaml`.** A minimal config with exactly the Scenario's Helpers plus the integrations HA needs to be driven and observed. Decision: use explicit integration keys, **not** `default_config:`, so no extra integration touches the entities and the container starts fast.

```yaml
# S1 configuration.yaml (generated)
http:
api:
websocket_api:
logger:
  default: warning
  logs:          # integration setup and automation loading show in ha-container-log.txt
    homeassistant.setup: info
    homeassistant.config: info
    homeassistant.components.automation: info
recorder:        # bounded history so HA_Trace retrieval and the capture window are clean
  commit_interval: 1
automation: !include automations.yaml
input_boolean:
  living_light:
    name: living_light
    initial: false        # from helper.initial "off"
  living_motion:
    name: living_motion
    initial: false
input_number:
  living_ambient:
    name: living_ambient
    initial: 10           # from helper.initial "10"
    min: 0
    max: 1000
    step: 1
  living_lux:
    name: living_lux
    initial: 10
    min: 0
    max: 1000
    step: 1
```

Onboarding needs `frontend`/`person` internally, but the harness completes onboarding through the API (below) rather than the UI, so the generated config does not add `frontend`. `http`, `api` and `websocket_api` give the REST and WebSocket surfaces the Driver and Capture use. `automation: !include automations.yaml` makes HA read the Scenario_Automations file. For S1 the Sensor_Reporter is a **separate** HA-only include so it never leaks into the Scenario_Automations bytes:

```yaml
# S1 configuration.yaml also adds (only when usesLux):
#   automation sensor_reporter: !include sensor_reporter.yaml
```

HA merges multiple `automation` keys when each has a distinct label suffix (`automation manual: !include …`); the harness uses `automation: !include automations.yaml` for the Scenario and `automation sensor_reporter: !include sensor_reporter.yaml` for the reporter.

**`automations.yaml`.** Byte-for-byte `definition.automationsYaml` (Requirement 3.7). The same string is passed to `parseAutomations` by the Hauntproof_Runner, so the equality property (6.11) is exact string identity.

**`sensor_reporter.yaml` (S1 only).** Generated from the report interval and light contribution (Requirement 4.1):

```yaml
# sensor_reporter.yaml (generated for S1; HA-only, never in Scenario_Automations)
- id: sensor_reporter
  alias: "Sensor reporter (lux = ambient + 350 if light on)"
  mode: restart
  trace:
    stored_traces: 50
  triggers:
    - trigger: state
      entity_id: input_boolean.living_light
    - trigger: state
      entity_id: input_number.living_ambient
  actions:
    - delay:
        seconds: 2            # report interval
    - action: input_number.set_value
      target:
        entity_id: input_number.living_lux
      data:
        value: >
          {{ (states('input_number.living_ambient') | float)
             + (350 if is_state('input_boolean.living_light','on') else 0) }}
```

This is the one place a Jinja template appears — and it is HA-only, never parsed by Hauntproof (the harness replaces it with the environment model). For non-lux scenarios the Sensor_Reporter is omitted entirely (Requirement 4.4).

**Hauntproof_Parameters.** The `Layout` has one Area `living` whose role lists name the Helper IDs (Requirement 6.4):

```ts
// S1 layout
{ areas: [{
  id: "living", name: "living",
  lights: [{ entityId: "input_boolean.living_light", contributionLux: 350 }],
  luxSensors: ["input_number.living_lux"],
  motionSensors: ["input_boolean.living_motion"],
  doors: []
}]}
// S3 layout: lights [], luxSensors [], motionSensors [], doors ["input_boolean.front_door"]
```

`initialStates` is every Helper's `initial`, including `input_boolean.alarm` for S3 (Requirements 6.5). `Assumptions` starts from `DEFAULT_ASSUMPTIONS` and overrides only `ambientLux.<level>` (S1: `ambientLux.dark = 10`), `reportIntervalMs` (2000), `deadbandLux` (0) and `environmentEnabled` (true for S1, false otherwise); every other field comes from `DEFAULT_ASSUMPTIONS` and the full effective `Assumptions` is recorded in the Run_Record (Requirements 6.6–6.8). `contributionLux` on the light equals the Scenario's light contribution, closing the equality property (6.11).

**Command_Mapping** (Requirements 6.9, 6.15), in `src/commandMapping.mjs`. It reads `schedule.stimuli` and `schedule.endMs` and nothing else for times; entity IDs are looked up by Helper role:

| Stimulus (service on Helper) | EnvCommand |
|---|---|
| `input_boolean.turn_on`/`turn_off` on `input_boolean.living_motion` | `{ kind: "Motion", area: "living", on }` |
| `input_boolean.turn_on`/`turn_off` on `input_boolean.front_door` | `{ kind: "Door", entityId: "input_boolean.front_door", open }` |
| (lux Scenario, synthesised at virtual time 0, before the first stimulus) | `{ kind: "SetAmbient", area: "living", level }` |
| time gap between consecutive stimuli | `{ kind: "Advance", deltaMs }` |
| tail from the last stimulus to `schedule.endMs` | `{ kind: "Advance", deltaMs }` |

From the one Stimulus_Schedule, S1 gives `[SetAmbient dark, Motion living on, Advance 30000]`; S2-single and S2-restart give `[Motion on, Advance 3000, Motion off, Advance 4000, Motion on, Advance 13000]` (ends at 20000); S3 gives `[Door open, Advance 3000, Door closed, Advance 1000, Door open, Advance 8000]` (ends at 12000). The Driver issues the same stimuli at the same `atMs` and observes until the same `endMs`, so both sides cover the same window by construction. A stimulus with no mapping row makes the Generator return `{ ok: false, error: { code: "unmapped_stimulus", stimulus } }` and the Harness starts no Run for that Scenario (Requirement 6.10). This is how P1 Helpers (e.g. `input_select` for S6f) extend the harness: a new Scenario_Definition plus a new mapping row, no change to Comparator/Capture/Driver/Report_Writer (Requirements 18.1, 18.2).

### Hauntproof_Runner

```ts
// src/runner.ts (Sim_Side)
export interface HauntproofTrace {
  trace: TraceStep[];
  warnings: SimWarning[];
  last: ApplyResult | undefined;
  finalState: Record<string, string>;
}
export function runHauntproof(hp: HauntproofParameters): HauntproofTrace;
```

It calls `createEnvironmentModel(hp.layout, hp.assumptions)` (enabled for S1, disabled for S2/S3 where `environmentEnabled` is false and lux is unused), then `simulate(hp.ir, hp.commands, { seed: 42, layout: hp.layout, initialStates: hp.initialStates, environment: model })`, advancing virtual time to `schedule.endMs` via the final `Advance` (Requirement 6.12). The result is byte-stable JSON (determinism, PB-3, Requirement 12.5), so running it twice gives identical files.

### HA lifecycle (HA_Side)

```js
// scripts/lib/docker.mjs — each function takes injectable deps { execFile, fetch, now, sleep } for tests
/** @returns {Promise<{ ok: true, digest: string } | { ok: false, reason: string }>} */ export async function resolveDigest(env, deps) {}
/** @returns {{ ok: true, runtimeDir: string } | { ok: false, reason: string }} fails when the dir exists */ export function prepareRuntimeDir(runtimeDir, configFiles) {}
/** @returns {Promise<{ ran: boolean, valid: boolean, exitCode: number|null, output: string, errorLines: string[], reason: string|null }>} */ export async function checkConfig(runtimeDir, digest, deps) {}
/** @returns {Promise<{ ok: true, containerId: string } | { ok: false, reason: string }>} requires a prepared dir */ export async function startContainer(runtimeDir, digest, deps) {}
/** @returns {Promise<{ ok: true, haVersion: string } | { ok: false, reason: string }>} deps.token, deps.expectedAutomationIds */ export async function waitForReady(timeoutMs, deps) {}
/** @returns {Promise<{ ok: true, output: string } | { ok: false, reason: string }>} */ export async function containerLogs(containerId, deps) {}
/** @returns {Promise<void>} safe to call twice */ export async function stopContainer(containerId, deps) {}
```

Docker is called through `node:child_process` `execFile` with argument arrays, never a shell string.

**Digest resolution and recording (Requirement 2).** `docker pull ghcr.io/home-assistant/home-assistant:stable`, then `docker inspect --format '{{index .RepoDigests 0}}' ghcr.io/home-assistant/home-assistant:stable` yields `ghcr.io/home-assistant/home-assistant@sha256:…`. The `sha256:…` is the Image_Digest, recorded in the Run_Record (2.2) and written once to `validation/.env` as `HP_HA_DIGEST`; every later Run of the set runs that exact `…@sha256:…` reference (2.4). The container runs from the digest, not the `stable` tag.

**Runtime directory.** `prepareRuntimeDir` creates `validation/ha-runtime/<scenario>/run-<n>/config` and writes the Generated_HA_Config into it. It refuses a directory that already exists, so no Run reuses state from an earlier one (Requirement 3.6); it is the only place a runtime directory is created. The runtime directory (including HA's `.storage`, which holds auth data) is under the gitignored `ha-runtime/` (Requirement 17.9).

**check_config (Requirement 2.7).** Before HA starts, the harness runs HA's own config check in the same pinned image on that directory: `docker run --rm -v <abs runDir>:/config --entrypoint python ghcr.io/home-assistant/home-assistant@<digest> -m homeassistant --script check_config -c /config` (argument array). Its stdout and stderr are redacted and saved as `ha-check-config.txt`. Rule: the config is invalid when the script exits non-zero (it exits with the number of failed integrations), or any output line starts with `Failed config` / `Invalid config`, or carries an `ERROR` / `CRITICAL` log level. An invalid config fails the Run with `ha_config_invalid: <first error line>`, the error lines go to `warnings`, and no HA container is started. Docker's own exit codes (125, 126, 127, for example a missing entrypoint binary) fail the Run with `check_config:docker_failed (exit <n>)`, since they say nothing about the config.

**Run.** `startContainer` requires a prepared directory (one holding `configuration.yaml`) and runs `docker run -d --rm -p 127.0.0.1:8123:8123 -v <abs runDir>:/config <digest>`. The port is published on loopback only (Requirement 2.5). Each Run is a fresh container with no automation runs, HA_Traces or history from an earlier Run (Requirement 3.6).

**Wait-for-ready.** Poll `GET http://127.0.0.1:8123/api/onboarding` (unauthenticated) until it returns a JSON step list (its own startup timeout). After onboarding, `waitForReady` runs under one time limit (the same configured startup timeout, `DEFAULT_STARTUP_TIMEOUT_MS`, 180 s) for all of its phases: (1) `GET /api/` with the token until `{"message":"API running."}`, reading `HA_Version` from `GET /api/config`’s `version` field (Requirement 2.3); (2) `GET /api/config` until `state` is `RUNNING` and `components` includes `automation`; (3) `GET /api/states` until every expected automation exists, matched by `attributes.id` of the `automation.*` entities. The expected ids are the top-level `id`s of the rendered `automations.yaml` plus, for lux Scenarios, the rendered `sensor_reporter.yaml` (`expectedAutomationIds` in `haConfig.mjs`), so no id is a literal. Phases 2 and 3 exist because HA answers `/api/` while it is still starting: S1 run-1 called `automation.turn_on` before the automation integration was set up and got HTTP 400 (unknown service) with no `automation.*` entity. On timeout the Run is `failed` with `ha_not_running (last state <state>)` when HA never reported RUNNING, or `automations_not_loaded: missing <ids>` (or `automations_not_loaded: component automation not in /api/config components`), and produces no comparison result (Requirement 2.6). Only then is `enableAutomations` called.

**Onboarding and token (Requirement 3.8).** Verified against HA `core` `dev`; the first real Run must confirm it against the pinned version before any success is claimed:

1. `POST /api/onboarding/users` `{ name, username, password, language: "en", client_id }` → `{ auth_code }`.
2. `POST /auth/token` (form-encoded) `grant_type=authorization_code`, `code=<auth_code>`, `client_id=<client_id>` → `{ access_token, refresh_token }`.
3. Open the WebSocket `ws://127.0.0.1:8123/api/websocket`, send `{ type: "auth", access_token }`, wait for `auth_ok`, then send `{ type: "auth/long_lived_access_token", client_name: "hauntproof-validation", lifespan: 365 }` → `{ result: "<HA_Token>" }`.

`client_id` and `redirect_uri` are `http://127.0.0.1:8123/` (IndieAuth verifies them against the request host). The HA_Token is kept in memory for the Run and written to `validation/.env` as `HP_HA_TOKEN` (Requirements 3.8, 17.1); it is never logged (17.3). The short-lived `access_token`/`refresh_token` stay in memory only. **No success is assumed**: if any step's response shape differs from the above on the pinned version, the Run records status `failed` with the failing step, and the design is corrected before claiming onboarding works.

**Teardown.** On any Run end after the container started (completed or failed), apply the Safety_Stop, then save `docker logs <containerId>` (stdout and stderr, every secret redacted, host identity and onboarding owner scrubbed, see "Privacy scrubber") as `ha-container-log.txt` (Requirement 2.8), then `docker rm -f <containerId>` (Requirements 8.5, teardown). The log is read before the removal because the container runs with `--rm` and its log is gone afterwards. `--rm` plus an explicit `rm -f` covers crashes.

### Driver (HA_Side)

```js
// scripts/lib/driver.mjs — deps { fetch, now, sleep } injectable for tests
/** @typedef {{ scheduledAtMs: number, sentAtMs: number, localSendIso: string, path: string, entityId: string, status: number, contextId?: string }} CallLogEntry */
/** @typedef {{ reason: "schedule_end"|"timeout_30s"|"flips_20"|"error", offsetMs: number, automations: string[] }} SafetyStopRecord */
/** Issues def.json.schedule.stimuli at their atMs, then waits until schedule.endMs (Req 6.15, 7.9). */
export async function runSchedule(def, ctx, deps) {}
export async function safetyStop(ctx, reason, deps) {}
/** @typedef {{ status: number, allOn: boolean, entities: string[] }} AutomationsOnRecord */
/** automation.turn_on { entity_id: "all" }, then GET /api/states; Req 8.6-8.8.
 *  @returns {Promise<{ ok: true, record: AutomationsOnRecord } | { ok: false, reason: "automations_not_on", record: AutomationsOnRecord }>} */
export async function enableAutomations(ctx, deps) {}
```

**Turning the Scenario's automations on (Requirements 8.6 to 8.8).** Every Run starts on a fresh container with a new runtime directory (Requirement 3.6), so HA has no restore state and loads every YAML automation with state `on`; a Safety_Stop from an earlier Run lives in a container that no longer exists. The harness does not rely on that default. After onboarding and the automation list, and **before** the Capture subscribes and before the first stimulus, `enableAutomations` calls `POST /api/services/automation/turn_on` with `{ "entity_id": "all" }`. On a fresh container this is a no-op: HA's `turn_on` returns early for an automation that is already on, so no trigger is re-armed and no `state_changed` occurs. It then reads `GET /api/states` and requires at least one `automation.*` entity and every `automation.*` entity to be `on`. The call status, `allOn` and the entity IDs go into `ha.json` `automationsOn`. A non-2xx status, a connection failure, no `automation.*` entity, or any entity not `on` records the Run `failed` with reason `automations_not_on` and the entity IDs concerned, and the Driver issues no stimulus. Because the call happens before the subscription, any automation state change it causes is outside the Raw_Capture and before T0.

The Driver reads the stimulus times, actions and end time only from `schedule` (Requirement 6.15); it has no wait or window constant of its own besides the 30 s and 20-Flip safety limits of Requirement 8. It applies each stimulus with `POST /api/services/<domain>/<service>` on `127.0.0.1:8123` with `{ entity_id }` (Requirement 7.1). It changes state **only** through service calls; there is no `POST /api/states` anywhere in the harness (Requirements 7.2, 7.3). After the Capture confirms its subscription it issues the first stimulus (7.4) and each later stimulus at its scheduled offset after the local time of the first stimulus (7.5). It records the local send time and HTTP status of every call (7.6). A non-2xx or connection failure stops the Run, applies the Safety_Stop, and records status `failed` with the call and status (7.7). A stimulus sent more than 250 ms late records a timing warning (7.8). The first service-call response carries HA's `context` (an array of changed entity contexts); the Driver passes the `context.id` to the Capture so it can match T0 (Requirement 9.6).

**Safety_Stop (Requirement 8).** A timer fires at T0 + 30 s (8.1); the Capture signals the Driver when 20 Flips have been recorded since T0 (8.2); whichever is first, the Safety_Stop runs once, recording which condition triggered it and the offset from T0 (8.3). The normal end of the window (`schedule.endMs`, Requirement 7.9) also applies the Safety_Stop, with reason `schedule_end`. It turns off every Scenario automation and the Sensor_Reporter with `POST /api/services/automation/turn_off` and `{ "entity_id": "all" }` (8.4), so no automation ID is typed on the HA_Side. The record lists the `automation.*` entities HA reported, for example `automation.s1_a_light_on`, `automation.s1_b_light_off`, `automation.sensor_reporter`.

### Capture (impure)

```js
// scripts/lib/capture.mjs — raw-capture.json shape (also documented in src/runRecord.mjs, which the Sim_Side reads)
/** @typedef {{ event: unknown, haEventIso: string, localReceiptIso: string }} RawCaptureEntry */
/** @typedef {{ subscribedAtIso: string, t0HaIso: string | null, entries: RawCaptureEntry[] }} RawCapture */
```

The Capture also counts light Flips (a `state_changed` of an `input_boolean` Helper with role `light` whose `context.parent_id` is non-null) since T0 and signals the Driver at 20 (Requirement 8.2).

Over the WebSocket, after `auth_ok`, the Capture sends `{ type: "subscribe_events", event_type: "state_changed" }` and waits for its `result` success **before** the Driver issues the first stimulus (Requirement 9.1). For each `state_changed` event it appends the full event message, HA's event `time_fired` and the local receipt time to the Raw_Capture (9.2), which is stored as a file in the Run_Record (9.3). The WebSocket `auth`/`auth_ok`/`auth_required` messages are never written to the capture (Requirements 9.4, 17.3) — the capture buffer starts only after `auth_ok`. If the socket closes before the Observation_Window end, record status `failed` with the close time and produce no comparison result (9.5). **T0** is the HA event time of the first `state_changed` whose `context.id` matches the context returned by the first Driver service call (9.6); all `offsetMs` are measured from this T0.

### HA_Trace retrieval (HA_Side)

```js
// scripts/lib/traces.mjs
/** @returns {Promise<Record<string, unknown[]>>} traces per automation item_id */
export async function fetchTraces(ws, automationIds) {}
```

The HA_Side has no YAML parser, so it never reads automation `id`s from the YAML. It lists the automations HA loaded with an authenticated `GET /api/states` (a read; filtered to `automation.*`, whose `attributes.id` is the item id) after readiness. That list feeds the trace retrieval and the Safety_Stop record. After the window ends and the Safety_Stop has been applied, the harness retrieves, over the WebSocket, `{ type: "trace/list", domain: "automation", item_id: <id> }` then `{ type: "trace/get", domain: "automation", item_id: <id>, run_id }` for every run of every Scenario automation and the Sensor_Reporter, storing each HA_Trace as JSON in the Run_Record (Requirement 10.1). If the retrieved trace count for an automation is fewer than its `automation_triggered` runs in the Raw_Capture window, record a warning naming the automation and both counts (10.2). The `stored_traces: 50`/`20` per automation (from the definition) ensures HA keeps enough traces (Requirements 3.4, 3.5).

### Comparator (pure)

```ts
// src/comparator.ts (Sim_Side)
export interface SeqEntry { offsetMs: number; value: number | string; }  // Normalised_Value
export type EntitySequences = Record<string, SeqEntry[]>;                 // per entity
export type DiffKind = "missing" | "extra" | "value_mismatch" | "timing";
export interface DiffEntry { entityId: string; position: number; ha?: SeqEntry; hp?: SeqEntry; kind: DiffKind; }
export interface FlipReport { ha: { count: number; offsets: number[] }; hp: { count: number; offsets: number[] }; }
export interface Comparison {
  agree: boolean;
  diff: DiffEntry[];
  flips?: FlipReport;             // S1 only
}
export function compare(
  ha: EntitySequences, hp: EntitySequences,
  opts: { toleranceMs: 1000; comparedWindowMs: number; entities: string[]; isS1: boolean;
          flips?: { ha: number[]; hp: number[] } }
): Comparison;
```

**Margin_Rule (Requirement 11.1).** `comparedWindowMs` (`W`) is the window end minus the Tolerance (`T`, 1000 ms); `agreement.ts` passes `comparedWindowMs(windowEndMs)` = `windowEndMs − 1000`. Without a margin, an HA change at `W − 500` and the same Hauntproof change at `W + 500` would become `missing` and `extra` although they are 1 s apart (S1 flips every ~2 s up to the end and would hit this). The Comparator therefore owns the final cut, per entity and for the S1 Flip lists:

1. Filter each side, in input order, to entries with `0 ≤ offsetMs ≤ W + T`. Entries with a non-finite offset are dropped here.
2. For each position `i` from 0 to `max(ha.length, hp.length) − 1`, take `h = ha[i]` and `p = hp[i]` (either may be absent).
3. Drop position `i` when (a) both are present and both have `offsetMs > W`, or (b) only one is present and it has `offsetMs > W`.
4. Otherwise compare as before: only `h` → `missing`; only `p` → `extra`; values differ → `value_mismatch`; offsets more than `T` apart → `timing`. A pair with one entry inside and one in the margin is compared normally. The Diff `position` is `i`, the index into the filtered lists.
5. Flips: the same steps on the two offset lists. A counted position fails when one side is absent or the offsets are more than `T` apart. `FlipReport` lists, per side, the offsets at counted positions; the Flip check passes when no counted position fails, which for sorted input equals "counts equal and each same-position pair within `T`".

Normalisation sorts each sequence and Flip list by offset, so the entries past `W` form a tail on each side. A dropped position therefore lies after every counted one; a tail that exists only in the margin on one side is dropped position by position and never produces a length mismatch. Examples with `W` = 19000: HA 18500 / Hauntproof 19200 → match; HA 19100 / Hauntproof 19900 → dropped; Hauntproof 19500 unpaired → dropped; HA 18900 unpaired → `missing`; HA 18500 / Hauntproof 19501 → `timing`. The rule is symmetric in the two sides, so Property 2 still holds; Properties 1, 3 and 4 use offsets at least 1500 ms inside the window and are unaffected.

The Comparator is a pure function with no file, network, clock or randomness access (Requirement 11.11).

**Normalisation (`src/normalise.ts`, Sim_Side).** `Normalised_Value`: if the entity is an `input_number` and the raw value parses as a finite number, use the number (so `"360.0"` and `"360"` compare equal); otherwise use the state string unchanged, including `unknown` and `unavailable` (Requirement 11.5). Entity_Sequences are built per entity: HA from the Raw_Capture (`new_state.state`, `offsetMs = haEventTime − T0`, with no jitter correction, Requirement 11.2), Hauntproof from the `state`-channel `TraceStep`s (`effect.new`, `offsetMs = step.time`). `haSequences`, `hpSequences`, `haFlips` and `hpFlips` keep entries with `0 ≤ offsetMs ≤ windowEndMs`, that is the Compared_Window (T0 to window end minus Tolerance) plus the 1 s margin after it, so that the Comparator can apply the Margin_Rule; the Comparator, not normalisation, drops what does not count (Requirements 11.1, 11.3). The harness compares every declared Helper including `input_number.living_lux` for S1, and excludes `input_number.living_ambient` changes that no stimulus caused (Requirement 11.4) — on the HA side ambient is written only by the Driver, so an ambient change with no matching Driver call context is dropped.

**Matching (Requirement 11.6).** After the Margin_Rule, two sequences for one entity match when they have equal length, equal values at each position, and `offsetMs` differing by at most the Tolerance (±1000 ms) at each position. A non-match yields a Diff listing, per position, the HA entry, the Hauntproof entry and the kind (11.7). A Run agrees when every compared entity matches and, for S1, the Flip check passes (11.10).

**S1 Flip check (Requirements 11.8, 11.9).** Flips of `input_boolean.living_light` that count under the Margin_Rule are reported per side as a count and a list of `offsetMs`. On HA a Flip is a `state_changed` of the light whose event `context.parent_id` is non-null (caused by an automation run); on Hauntproof a Flip is a light state step with a `cause` (matching the engine's `isAutomationFlip`). The Run disagrees if the two counted Flip counts are not exactly equal or any same-position counted Flip pair differs by more than the Tolerance.

**Verdict.** `agree`/`disagree`/`not_run` is per Scenario over its 3 Runs (Requirement 13): `agree` when all 3 completed Runs agree; `disagree` when ≥1 completed Run does not agree (requires a Disagreement_Class and explanation before finalising); `not_run` when fewer than 3 Runs completed (lists failed Runs with reasons). Every Verdict is derived only from Run_Records (13.5, 15.1).

**N and M (Requirements 15.8, 15.12).** N counts only P0 Scenarios with a Complete_Run_Set: at least 3 Runs with status `completed` and the current Scenario_Hash. M counts the Scenarios of N whose Verdict is `agree`. A `not_run` Scenario never counts, and neither does a partially-run one (fewer than 3 completed Runs), even when one of its completed Runs disagrees and its Verdict is `disagree`; it still appears in `perScenario` and `disagreeOrNotRun`. Example: Complete_Run_Sets that agree for S1 and S2-single, no `ha.json` for S2-restart and 2 completed Runs for S3 give N = 2, M = 2, so the trust strip reads "2/2", not "2/3" or "2/4".

### Report_Writer and claims (pure)

```ts
// src/verdict.ts + src/reportWriter.ts (Sim_Side; pure, no clock: Requirement 15.11)
export function deriveVerdicts(runs: LoadedRun[], classifications: Record<string, Classification | undefined>): ScenarioVerdict[];
export function writeReport(input: { verdicts: ScenarioVerdict[]; runs: LoadedRun[]; scan: SecretScanRecord | undefined; resultsScanMatches: string[] }):
  { reportMd: string; summary: Summary; final: boolean; notFinalReasons: string[] };
export interface Summary {
  scenariosRun: number;          // N = P0 Scenarios with a Complete_Run_Set (≥ 3 completed Runs, current Scenario_Hash)
  scenariosAgree: number;        // M = those of N with Verdict "agree"; not_run and partially-run Scenarios count in neither
  perScenario: Array<{ id: string; verdict: "agree"|"disagree"|"not_run"; runs: number; disagreementClass?: string }>;
  disagreeOrNotRun: string[];
}
```

The Report_Writer builds `REPORT.md` and `summary.json` from Run_Records only (Requirement 15.1). Per Scenario the Report shows the definition, the expected-from-HA-docs quotation, the Image_Digest and HA_Version, the Hauntproof result, the HA result, the Verdict, any Disagreement_Class, the known limitations and links to every Run_Record artifact (15.2). It lists the Semantics_Register rows whose "Tested against real HA by" column names that Scenario (S1: R-01, R-08 indirectly, R-12, R-21, R-28; S2: R-01, R-03, R-15, R-16, R-17, R-21, R-27, R-28; S3: R-01, R-04, R-05, R-27) and the environment-model decisions S1 exercises (E-01, E-05) (15.3). It states that the harness validates automation semantics and coupling, not real-world lux physics (15.4, Requirement 4.5: the Sensor_Reporter is replaced on the Hauntproof side by the environment model and that substitution is what each lux Scenario cross-checks), and that S1–S3 test end-to-end timing depending on A-ORD and do not test A-ORD, A-ORD-2 or A-ORD-3 themselves (15.5). It lists R-06, R-07, R-09, R-11, R-13, R-20, R-22, R-34, R-37 as not validated against real HA by this spec (15.6). While no Run of a Scenario has completed, its result cells read "not run" (15.7); S4/S5/S6a–S6f are listed "not run (later scope)" and excluded from N and M (18.3).

**Agreement phrasing (Requirement 16).** The Report states "Agrees with real Home Assistant on the M scenarios we tested (results in repo)" with M and N from the Summary, and uses none of the forbidden claims of `02` §8 / `limitations.md` (16.2). The statement appears only after at least one Scenario has completed 3 Runs (16.4). `claims:check` (`src/claims.mjs`, run by `scripts/claims-check.mjs` and by `test/claims.test.ts` over the real repository files) parses every agreement number stated in the repository README (and, when present, the landing-page trust strip string "Agrees with real Home Assistant on M/N tested scenarios", shown as "N/N" when all counted Scenarios agree) and reports each mismatch against the Summary (16.3, 16.8) — this is the trust-strip gate: the Summary of committed Run_Records is the single source of N and M, and N counts only Complete_Run_Sets, so `not_run` and partially-run Scenarios never enlarge the denominator. With Complete_Run_Sets for S1 and S2-single only, "2/2" passes and "2/3" is reported. The golden traces are left unchanged with their label (16.5); when real Runs exist for S2/S3 the harness updates only the real-HA columns of `fixtures/semantics/README.md` with a link to the Report and the Verdict (16.6), and the Report notes that the harness uses Helper IDs while the golden traces use `light.hall`/`binary_sensor.*`, so the golden traces are a related but separate Hauntproof output that was not compared with HA (16.7).

**Agreement_Test outcome (Requirements 15.9, 15.10).** `test/agreement.test.ts` has one `describe` per P0 Scenario. A Scenario with no `ha.json` gets `not_run` and its test passes. The test fails only when the Results_Scan matches, an `ha.json` fails the schema check, or a `disagree` Scenario has no valid `classification.json` (missing, wrong class for the evidence rule of 14.4/14.5, missing assumption ID or `bugfix-*` link). `agree`, `not_run` and a classified `disagree` pass, so a known, disclosed disagreement never turns CI red and is never removed to make it green. When a finalisation gate refuses (Results_Scan match, missing or stale history scan, unclassified disagreement), `REPORT.md` is still written, marked "Not final" with the reasons and without the agreement sentence (Requirements 17.8, 17.13).

**Disagreement procedure (Requirement 14).** A disagreeing Scenario supports 3 further reproduction Runs, keeping all Run_Records (14.1). The Report shows the HA_Trace entries and Hauntproof_Trace steps at the Diff positions (14.2) and records exactly one Disagreement_Class with its evidence (14.3), set **manually** after 3 reproduction runs — never auto-assigned, never auto-removed. `ha_nondeterminism` is accepted only when the HA sides of that Scenario's own Runs differ and the HA_Traces show timing variation (14.4); otherwise the class must be `our_bug` or `our_assumption` (14.5). `our_assumption` names the assumption ID (A-ORD, A-ORD-2, A-ORD-3, an R-xx row or an E-xx decision) (14.6); `our_bug` links the `bugfix-*` spec opened for it (14.7). Every recorded disagreement, its class and evidence stay in every later Report version, including after a fix (14.8), and every P0 Scenario stays in the Report even with Verdict `disagree`/`not_run` (14.9).

### Run_Record (Shared write path)

```js
// src/runRecord.mjs (Shared; used by scripts/run-ha.mjs and test/agreement.test.ts)
/** Sorted keys at every level, 2-space indent, final newline. */ export function stableStringify(value) {}
/**
 * Writes one file of a Run_Record: stableStringify for objects, Secret_Check on the content (with the
 * configured token when given), gzip to <name>.gz when > 1 MB.
 * @returns {{ ok: true, path: string } | { ok: false, reason: string }} reason names the file only
 */ export function writeRunFile(runDir, name, content, opts) {}
/** Reads <name> or <name>.gz. */ export function readRunFile(runDir, name) {}
/** Next free run-<n> under results/<scenario>/; never reuses or overwrites. */ export function nextRunDir(resultsDir, scenarioId) {}
```

The Run_Record is the `run-<n>/` directory: `ha.json`, `raw-capture.json`, `ha-traces/<automation>/<run_id>.json`, `generated/`, `scenario/` (from the HA_Side) and `hauntproof-parameters.json`, `hauntproof-trace.json`, `comparison.json` (from the Agreement_Test). Each Run_Record is written to `validation/results/<scenario>/run-<n>/` (Requirement 12.1) and contains the Scenario_Definition used, the Generated_HA_Config, the Image_Digest, the HA_Version, the Raw_Capture, every HA_Trace, the Hauntproof_Trace, the Hauntproof_Parameters (including the effective `Assumptions` and the derived `EnvCommand` list), the Diff, the comparison result, the Run status, the Driver call log, all warnings and the Scenario's known limitations (12.2), plus the engine package version (read by the Agreement_Test from `@hauntproof/engine`'s `package.json`, stored in `comparison.json`) and the git commit at Run time (`git rev-parse HEAD`, stored by the HA_Side in `ha.json`) (12.3). A `scenarioSha256` that differs from the current definition makes the Run not completed with reason `scenario_changed` (12.9); the Run_Record stays and is listed in the Report. All JSON is written with stable key order so identical inputs give byte-identical files (12.4, 12.5). Any Run_Record file larger than 1 MB is stored as a gzip copy in place of the uncompressed file (12.8).

The Scenario's **known limitations** (Requirement 6.13) list every remaining difference between the environment model and the Sensor_Reporter: recomputation only when the computed lux changes (E-06); ambient set by Ambient_Level, not by number; the `ambientLux` override that differs from the default 5 lx (E-01, E-05). These appear in the Run_Record and the Report for each lux Scenario.

### Secrets (Shared scan path)

```js
// src/secrets.mjs (Shared)
export const TOKEN_RE = /\bey[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/;
/** @returns {{ match: boolean, snippetRedacted?: string }} */ export function scanText(text, configuredToken) {}
/** Replaces every Token_Like_String with [REDACTED]; every HA_Side console line goes through it. */ export function redact(text, configuredToken) {}
/** @returns {Array<{ file: string }>} every file (including .gz, decompressed) with a match; [] when root is absent (Req 17.6, 17.7) */
export function resultsScan(root, configuredToken) {}

// scripts/lib/env.mjs (HA_Side) — reads/writes validation/.env only; requireToken() → { ok: false, missing: "HP_HA_TOKEN" }
```

A `Token_Like_String` is a JWT-shaped string (three base64url segments separated by dots, the first starting with `ey`) **or** the configured HA_Token value (Requirement 17 Glossary). The HA_Token is stored only in the untracked `validation/.env` and read only from there (17.1); if it is missing when an HA API call needs it, the harness stops before any HA API call and prints the missing variable name without printing any token value (17.2). The token is excluded from every log line, error message, console output, Raw_Capture, Run_Record file, the Report, the Summary and every committed file (17.3).

**Per-file scan on write (Requirement 17.4, 17.5).** When the harness writes a Run_Record file, the Secret_Check searches its content for Token_Like_Strings; a match deletes the file, records status `failed` with the file name, and excludes the matched text from every output.

**Results_Scan (Requirement 17.6–17.8).** `resultsScan` is a function a unit test in `pnpm test` runs over `validation/results/`, failing when any file contains a Token_Like_String. The property (17.7) is unit-test-runnable on synthetic files: a planted token is always found and named; clean content never matches. The Report_Writer runs the Results_Scan at finalisation and refuses to finalise while it reports a match (17.8).

**`.env.example` (Requirement 17.11).**

```sh
# validation/.env.example (committed; placeholders only)
HP_HA_TOKEN=paste-long-lived-token-here
HP_HA_DIGEST=sha256:0000000000000000000000000000000000000000000000000000000000000000
HP_HA_BASE_URL=http://127.0.0.1:8123
```

**git-history scan (History_Scan; Requirement 17.12, 17.13, release blocker 10).** `scan:history` searches `validation/results/` only, its current tracked files and their git history, for Token_Like_Strings. Test sources, `.kiro/` and `tasks.meta.json` contain a deliberate fake token and are out of scope. `node scripts/scan-history.mjs` runs, from the repository root through `execFile`, `git ls-files -- validation/results` (working-tree pass; the pathspec is relative to the repository root) and `git log -p --all -- validation/results` (history pass). As defence in depth the pure `src/historyScan.mjs` keeps only listed files and diff sections whose path starts with `validation/results/` (`filterFilesToPrefix`, `filterGitTextToPrefix`, `scanResultsHistory`) before applying the unchanged `scanGitText`. The script then writes `validation/secret-scan.json` with the exact commands (`gitCommands`: `git ls-files -- validation/results`, `git log -p --all -- validation/results`), the ISO scan date and the result (match count, file or commit names, never the matched text). At finalisation the Report_Writer records the secret-scan command, the scan date and the scan result in the Report, and refuses to finalise while the latest scan has a match or is older than the newest Run_Record (17.13).

## Data Models

Data models are JSDoc typedefs in the Shared `.mjs` files (everything that crosses the HA_Side/Sim_Side boundary) and TypeScript types in the Sim_Side `.ts` files. No runtime schema library is added; `scenario.mjs` and the Agreement_Test's `ha.json` check validate shapes by hand and return error values. They fall into four groups.

**Scenario input** (`scenarios/<id>.json` + `<id>.yaml`, typed in `src/scenario.mjs`): `ScenarioJson` with `HelperDef`, `PhysicalParameters`, `StimulusSchedule`, `Stimulus` and `Role`, plus the loaded `ScenarioDefinition { json, automationsYaml, scenarioSha256 }`. It is the single source of a Scenario's numbers, times and entity IDs (Requirement 6.2); `automationsYaml` is the exact byte string both sides consume.

**Generated artifacts**: `GeneratedHaConfig { configurationYaml, automationsYaml, sensorReporterYaml? }` (`src/haConfig.mjs`); EnvCommand-shaped objects from `src/commandMapping.mjs`; `HauntproofParameters { ir, layout, initialStates, assumptions, commands, seed }` and `SimParamsResult` (`src/simParams.ts`). `Layout`, `Assumptions`, `EnvCommand` and `IR` are imported from `@hauntproof/engine` in `.ts` files, never redefined.

**Run artifacts**: the HA_Run_File (`ha.json`, schema `hauntproof.ha-run/1`, shown under Architecture) with `CallLogEntry` and `SafetyStopRecord`; `RawCapture { subscribedAtIso, t0HaIso, entries }` with `RawCaptureEntry { event, haEventIso, localReceiptIso }`; `HauntproofTrace` (`src/runner.ts`, the engine's `SimulationResult` fields); `SeqEntry { offsetMs, value: number | string }`, `EntitySequences = Record<string, SeqEntry[]>`, `DiffEntry { entityId, position, ha?, hp?, kind }` with `DiffKind = "missing" | "extra" | "value_mismatch" | "timing"`, `FlipReport` and `Comparison { agree, diff, flips? }` (`src/comparator.ts`); `LoadedRun` (a run directory's `ha.json` plus its status after the schema and Scenario_Hash checks).

**Report artifacts** (`src/verdict.ts`, `src/reportWriter.ts`): `Summary { scenariosRun, scenariosAgree, perScenario[], disagreeOrNotRun[] }`, the machine-readable file beside `REPORT.md`; `Classification { class, evidence, assumptionId?, bugfixSpec? }` read from `results/<scenario>/classification.json`; `SecretScanRecord { command, scanDateIso, matchCount, locations }` read from `secret-scan.json`. `Verdict` is `"agree" | "disagree" | "not_run"` and `Disagreement_Class` is `"our_bug" | "our_assumption" | "ha_nondeterminism"`.

Persistence shapes: every JSON artifact (Hauntproof_Trace, Raw_Capture, Diff, comparison output, Run_Record, `summary.json`) is written with stable key order so identical inputs give byte-identical files (Requirements 12.4, 12.5); any single file over 1 MB is gzip-replaced (12.8). The field types above are the schema — no separate migration or versioning is needed for a dev-time harness.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

The harness's pure parts (Generator, Comparator, normalisation, Secret_Check) are exactly the kind of input/output logic property-based testing fits: the Comparator and normaliser transform structured data, the equality property is a universal statement over all Scenario_Definitions, and the token scanner has a clear "for all contents" specification. The impure parts (Docker, Driver, Capture, onboarding) are side-effecting I/O against an external service and are **not** property-tested; they are exercised only by real Runs and are covered by status/warning records, matching the "when PBT is not appropriate" guidance for workflows with external dependencies.

### Prework

Acceptance Criteria Testing Prework:

11.12 Reflexivity — Thoughts: a universal statement over all Entity_Sequence sets; generate random sets, compare with self, expect agreement and empty Diff. Classification: PROPERTY.
11.13 Symmetry — Thoughts: universal over all pairs; swapping HA/HP inputs gives the same agreement and a side-swapped Diff. Classification: PROPERTY.
11.14 Tolerance metamorphic — Thoughts: universal over matching sets; shifting all offsets of one side by ≤ Tolerance keeps agreement, shifting one entry by > Tolerance creates a timing Diff. Classification: PROPERTY (metamorphic).
11.15 S1 exact Flip count — Thoughts: universal over all Flip lists; adding/removing one Flip on one side makes the Run disagree. Classification: PROPERTY.
11.16 Capture round-trip — Thoughts: universal over all Raw_Capture values the harness writes; read back + normalise equals normalise of the in-memory value. Classification: PROPERTY (round-trip).
6.11 Generator equality — Thoughts: universal over all four Scenario_Definitions; HA-side numbers equal HP-side numbers and the automations bytes are identical. Classification: PROPERTY (invariant/model equality; input space is the fixed four definitions plus generated variants).
17.7 Token scan — Thoughts: universal over all file contents; contents with a planted token match and name the file, contents without never match. Classification: PROPERTY (error-condition detection).
12.5 Determinism — Thoughts: universal over all Scenarios; running the Hauntproof_Runner twice on the same parameters gives byte-identical trace files. Classification: PROPERTY (idempotence of a deterministic function).

Reflection to remove redundancy: 11.12 (reflexivity) and 11.13 (symmetry) are distinct (one is self-comparison, the other is a swap invariant) and both kept. 11.14's two halves (shift-within keeps agreement; shift-beyond breaks it) are one metamorphic property. 11.15 subsumes a weaker "count equality" check, so only the add/remove-one form is kept. No further redundancy.

### Property 1: Comparator reflexivity

*For all* Entity_Sequence sets, comparing a set with itself reports agreement and an empty Diff.

**Validates: Requirements 11.12**

### Property 2: Comparator symmetry

*For all* pairs of Entity_Sequence sets, swapping the HA and Hauntproof inputs gives the same agreement result and a Diff with the HA and Hauntproof sides swapped.

**Validates: Requirements 11.13**

### Property 3: Tolerance metamorphic

*For all* matching Entity_Sequence sets, shifting every `offsetMs` of one side by an amount up to the Tolerance keeps the agreement result, and shifting one entry by more than the Tolerance produces a timing difference in the Diff.

**Validates: Requirements 11.14**

### Property 4: S1 exact Flip count

*For all* S1 Flip lists, adding or removing one Flip on one side makes the Run disagree.

**Validates: Requirements 11.15**

### Property 5: Capture round-trip

*For all* Raw_Capture values the harness writes, reading the file back and normalising produces the same Entity_Sequences as normalising the in-memory value.

**Validates: Requirements 11.16**

### Property 6: Generator single-source equality

*For all* Scenario_Definitions, the values in the Generated_HA_Config (Helper `initial` values, Sensor_Reporter light contribution and delay, ambient initial value) equal the corresponding Hauntproof_Parameters values (`initialStates`, `contributionLux`, `reportIntervalMs`, `ambientLux.<level>`), and the Scenario_Automations bytes on both sides are identical, and the stimulus times and actions the Driver would issue for the Stimulus_Schedule equal the times and actions recovered from the `EnvCommand` list (cumulative `Advance` offsets), with the final offset equal to `schedule.endMs`.

**Validates: Requirements 6.11**

### Property 7: Results_Scan detects planted tokens

*For all* file contents that contain a Token_Like_String, the Results_Scan reports a match naming the file, and *for all* file contents without one, the Results_Scan reports no match.

**Validates: Requirements 17.7**

### Property 8: Hauntproof_Runner determinism

*For all* Scenarios, running the Hauntproof_Runner twice on the same Hauntproof_Parameters produces byte-identical Hauntproof_Trace files.

**Validates: Requirements 12.5**

## Error Handling

The harness follows the engine's rule that expected failures are returned as values, not thrown; only genuinely unexpected errors propagate.

- **Generator:** no Generator part throws on a malformed definition. An unmapped stimulus returns `{ ok: false, error: { code: "unmapped_stimulus", stimulus } }`; a lux Scenario without `params.ambientLevel` returns `{ ok: false, error: { code: "missing_ambient_level" } }`, and one whose level is not in `AMBIENT_LEVEL_NAMES` returns `{ ok: false, error: { code: "unknown_ambient_level", level } }`. `toEnvCommands`, `toServiceCalls` and `buildSimParams` pass these through unchanged. `renderHaConfig` returns `{ ok: false, error: { code: "missing_helper", role } }` or `{ ok: false, error: { code: "missing_param", param } }` when a lux Scenario lacks its light, ambient or lux Helper, or `lightContributionLux` / `reportIntervalMs`. The Harness starts no Run for that Scenario (Requirement 6.10), and on the Sim_Side the Agreement_Test records the error code (and its detail) in `failures`, so the test fails. Bound violations on `createEnvironmentModel` (an `EnvError`) are surfaced as a failed Run with the error path.
- **Docker/lifecycle:** a `check_config` error report (`ha_config_invalid`, no HA container started), a startup timeout, a non-ready instance (`ha_not_running`, `automations_not_loaded`), or a failed digest resolution records Run status `failed` with the reason and produces no comparison result (Requirements 2.6, 2.7, 6 default). Teardown always runs (container log saved, then `docker rm -f`), even after a crash.
- **Onboarding:** any step whose response shape differs from the verified mechanism records status `failed` naming the step; no token and no success are assumed.
- **Missing token:** the harness stops before any HA API call and prints the missing variable name only (Requirement 17.2).
- **Driver:** a non-2xx or connection failure stops the Run, applies the Safety_Stop and records status `failed` with the call and status (7.7); a late stimulus records a timing warning (7.8).
- **Capture:** a WebSocket close before the window end records status `failed` with the close time and produces no comparison result (9.5).
- **Secret_Check on write:** a match deletes the file, records status `failed` with the file name, and excludes the matched text from every output (17.5).
- **Comparator:** pure and total — it returns a Diff for every mismatch kind and never throws; `not_run` is a Verdict, not an error.
- **Eviction warning:** when retrieved HA_Trace count is below the `automation_triggered` count in the window, a warning naming the automation and both counts is recorded (10.2); this is a warning, not a failure.

## Testing Strategy

**Dual approach.** Unit tests cover specific examples, edge cases and error conditions; property tests (fast-check, ≥ 100 runs each, seed printed on failure via the shared config) cover the universal properties above. Both run in `pnpm test` (Vitest) without Docker, network or a token (Requirement 1.6).

**Property tests (fast-check, `validation/test/*.property.test.ts`).** One property-based test per correctness property (Properties 1–8), each tagged `Feature: ha-agreement, Property N: <text>`, each configured for ≥ 100 runs using the same fast-check version the engine pins (4.11.0). fast-check is a chosen library, not a hand-rolled generator.

**Unit tests (`validation/test/*.test.ts`).**
- Generator: the four definitions produce the expected `configuration.yaml`, `automations.yaml` (byte-identical to the definition), and S1's `sensor_reporter.yaml`; non-lux scenarios omit the reporter; the Command_Mapping produces the expected `EnvCommand[]` for each scenario; an unmapped stimulus returns the error.
- Normalisation: `"360.0"` and `"360"` normalise equal; `unknown`/`unavailable` stay strings; ambient changes with no stimulus context are excluded.
- Comparator: missing/extra/value/timing Diff kinds on hand-built sequences; the S1 Flip count and per-flip ±1 s check on an example oscillation.
- Secret_Check/Results_Scan: planted `ey…` tokens and the configured value are found and named; clean synthetic files pass; the on-write path deletes a planted file.
- Report_Writer: Verdict derivation (`agree`/`disagree`/`not_run`) from synthetic Run_Records; the Summary N/M; refusal to finalise while the Results_Scan matches or the history scan is stale.
- `claims:check`: a README number that disagrees with the Summary is reported; with Complete_Run_Sets for S1 and S2-single only (S2-restart no `ha.json`, S3 two completed Runs) the Summary has N = 2, M = 2, a trust-strip line "2/2" passes and "2/3" is reported.
- `enableAutomations` with a fake HA: the `automation.turn_on` call with `entity_id: all` precedes the Capture subscription and the first stimulus; a fake HA whose automations start `off` (as after a Safety_Stop) has them `on` before the first stimulus; a fake HA that leaves one automation `off`, or returns 500, fails the Run with `automations_not_on` and no stimulus is sent.
- Readiness, check_config and container logs with a fake HA and fake `execFile`: `/api/config` `STARTING` then `RUNNING` (`automation.turn_on` only after RUNNING); the `automation` component or an expected automation entity appearing late (waited for); an expected automation never appearing (`automations_not_loaded` naming it); a state never RUNNING (`ha_not_running`); a `check_config` error report (`ha_config_invalid`, no `docker run -d`, output saved); `docker logs` saved before `docker rm -f` with the token redacted on completed and failed Runs; the generated `configuration.yaml` holds the logger block.
- Scenario loading: the four definitions load; a stimulus on an undeclared Helper, non-increasing `atMs` or `endMs` > 30000 returns an error value.
- HA_Side helpers (`scripts/lib/*.mjs`) with injected fake `fetch`, `WebSocket`, clock and `execFile`: Driver timing from `schedule`, late warning, Safety_Stop once with the first reason, T0 context match, auth messages excluded, early close fails, onboarding step failure, loopback bind and `@sha256:` reference in the `docker run` arguments.
- Agreement_Test behaviour: with an empty `results/` every Scenario is `not_run` and the test passes; a malformed `ha.json` fails; a changed `scenarioSha256` gives `scenario_changed`.
- `syntax.test.ts`: `node --check` on every `.mjs` under `scripts/` and `src/` (Requirement 1.11). `boundaries.test.ts`: the import rules of the Package layout, no `POST /api/states`, no `@hauntproof/engine` import in any `.mjs`, no `dist/` in `validation/`; `validation/tsconfig.json` has `strict: true` and `noEmit: true`, no `allowJs` or `checkJs`, and `include` globs that match `.ts` files only; every `src/*.mjs` and `scripts/lib/*.mjs` has a sibling `.d.mts`; the root `package.json` `typecheck` script equals the exact string of Requirement 1.14.

Because `.mjs` files have no type check (Decision D-1), every Shared_Helper is imported by at least one unit or property test, and `node --check` catches syntax errors in the HA_Side scripts that no test imports (`run-ha.mjs`, the CLI wrappers).

**Docker E2E (manual, not in `pnpm test` or CI).** `pnpm -F @hauntproof/validation run ha:run s1` (and `s2-single`, `s2-restart`, `s3`, or `all`) runs the full lifecycle against a real HA container and writes `ha.json` and the raw artifacts. These are run on the dev machine with Docker Desktop; then `pnpm test` compares them and writes the Report. The first Run also verifies the onboarding/token mechanism against the pinned HA version before any agreement number is published.

**CI.** No change to the CI workflow: `pnpm test` runs the validation Vitest suite (Docker-free); nothing calls Docker or `ha:*`; Node 22 is supported. The `verify-before-stop` hook (`pnpm verify` = typecheck + test) stays green because missing HA results give `not_run`, not a failure.

## Traceability

| Requirement | Design element |
|---|---|
| 1 Package boundaries, runtime | Decision D-1; Package layout and import rules; Scripts and CI (`test` = `vitest --run`, `ha:run`, pinned devDeps incl. `@types/node`, no emit/`dist`); `validation/tsconfig.json` + root `typecheck` line + `.d.mts` siblings; `.mjs` HA_Side with built-in `fetch`/`WebSocket`; Shared_Helpers; `syntax.test.ts`, `boundaries.test.ts`; Node 22/24 |
| 2 Pinned image, version | HA lifecycle: `resolveDigest` (pull + inspect RepoDigests), loopback bind, same digest per set, `waitForReady` reads HA_Version and waits for RUNNING + expected automations, startup timeout → failed, `check_config` before start, container log saved |
| 3 HA config, Helpers | Generator `configuration.yaml` (explicit integrations, not `default_config`), `initial` values, bounds, unique ids, `stored_traces`, fresh container, automations bytes, onboarding + token to `.env` |
| 4 Sensor_Reporter | Generator `sensor_reporter.yaml` (restart, 2 s delay, formula), HA-only include, omitted when no lux, Report substitution note |
| 5 Scenario definitions | The four JSON + YAML Scenario_Definitions with helpers, params, Stimulus_Schedule (`endMs` 30000/20000/20000/12000), expected-from-HA-docs; `scenario.mjs` validation; probe-confirmed no Opaque nodes |
| 6 Single source, HP params | Decision D-2; `haConfig.mjs`, `commandMapping.mjs`, `simParams.ts` read only the definition; Layout roles; `initialStates`; `Assumptions` overrides; one schedule for Driver and Command_Mapping; equality Property 6; seed 42 |
| 7 Driver | `scripts/lib/driver.mjs`: REST `POST /api/services` from `schedule`, no `POST /api/states`, call log, failure → Safety_Stop + failed, late warning, context for T0, stop at `endMs` |
| 8 Safety stop | 30 s / 20 flips, once, recorded; `automation.turn_off` on all; teardown on any end; `enableAutomations` (`automation.turn_on` on all + `GET /api/states` check before subscription, `automations_not_on` failure) |
| 9 Capture | `subscribe_events` before first stimulus, full event + times, stored, auth excluded, close → failed, T0 by context match |
| 10 HA traces | `trace/list` + `trace/get` after window, stored JSON, eviction warning |
| 11 Normalisation, comparison | Normalised_Value, Entity_Sequences, Compared_Window, ±1 s per-offset, ambient exclusion, pure Comparator, S1 Flip check, Properties 1–5 |
| 12 Run record | `results/<scenario>/run-<n>/` with `ha.json` (HA_Side) + Sim_Side files, full artifact list, engine version + git commit, `runRecord.mjs` stable-key JSON, Scenario_Hash check, determinism Property 8, gzip > 1 MB, commit set |
| 13 Repetition, verdict | 3 Runs, verdict rules, derived only from Run_Records |
| 14 Disagreement procedure | 3 reproduction Runs, Diff positions shown, one class + evidence set manually, `ha_nondeterminism` gate, assumption/bug IDs, kept forever, all P0 kept |
| 15 Report, summary | Agreement_Test + Report_Writer from Run_Records only, per-scenario content, register rows, scope statements, not-validated list, "not run" cells, Summary N/M (Complete_Run_Sets only), `not_run` without failing, failure conditions, byte-stable output |
| 16 Claims, honesty | Agreement phrasing from Summary, `claims:check` gate, trust strip source, golden traces unchanged, `fixtures/semantics/README.md` link-only update, Helper-vs-golden note |
| 17 Secrets | `.env` only, missing-token stop, exclusion everywhere, on-write Secret_Check, Results_Scan unit test + Property 7, finalise gates ("Not final" Report), `validation/.gitignore` (`.env`, `ha-runtime/`, `node_modules/`), root rules unchanged, `.env.example`, `scripts/scan-history.mjs` record in `secret-scan.json`, blocker 10 |
| 18 Extension | New Scenario_Definition + Command_Mapping row, no change to Comparator/Capture/Driver/Report_Writer; later scenarios "not run (later scope)", excluded from N/M |

## Open Items

- **OQ-12 (first S1 lux report).** Confirmed by the live probe: with `deadbandLux = 0`, the S1 Hauntproof_Trace has **no** `input_number.living_lux` step at t = 2 s with value 10; the first lux step is at t = 2 s with value 360, because A turns the light on at T0 (cancelling the ambient report, E-01) and the model recomputes only on a lux change (E-06). The first real HA Run must confirm HA likewise produces no ambient-only lux change at 2 s. This is a first-Run check, recorded in the Run_Record, not a design decision.
- **OQ-13 (Run_Record size).** The estimate of well under 5 MB total for committed Run_Records is unconfirmed until the first full set of Runs. Criterion 12.8 (gzip any single file > 1 MB) is the mitigation; confirm the total after the first `all` Run and, if needed, gzip the Raw_Capture files, which dominate size.
- **Onboarding/token mechanism.** Stated as the intended mechanism, verified against HA `core` `dev`. It must be re-verified against the pinned `stable` digest on the first real Run before any agreement number is published; if a step differs, the Run fails with the step named and this section is corrected.
- **`automation:` include merge.** The design relies on HA merging `automation: !include automations.yaml` with `automation sensor_reporter: !include sensor_reporter.yaml`. If the pinned version rejects the suffixed key, fall back to a single `automations.yaml` include plus a separate package under `packages/` for the reporter; either way the Scenario_Automations bytes stay isolated (Requirement 4.2). To be confirmed on the first Run.

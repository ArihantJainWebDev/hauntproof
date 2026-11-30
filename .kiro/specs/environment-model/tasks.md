# Implementation Plan: Environment Model (M3)

## Overview

This plan builds the Environment_Model in TypeScript inside `@hauntproof/engine`, following the module layout of `design.md`. Source files go under `packages/engine/src/env/` and tests under `packages/engine/test/env/`. The order is: the pure helpers (types, defaults, `areaLux`, the Reported_Value parser, validation) with their unit tests; then the model, the public exports and the static checks; then the test helpers; then the ten correctness properties.

Every task and sub-task in this plan is required, including every unit test and every property-based test.

Rules that apply to every task:

- `packages/engine/src/types.ts` and everything under `packages/engine/src/sim/` are not modified. The only edit outside `src/env/` is the re-export block in `packages/engine/src/index.ts` (task 3.3). `apps/web` is not touched.
- Code under `src/env/` has no `try`/`catch`, no `throw`, no `Date.now()`, no `Math.random()`, no DOM and no network or file access. Expected failures are `EnvError` values.
- `src/env/` imports only from `../types`, from the simulator's public surface `../sim` (for `EnvironmentPort`, `EnvContext`, `ReportHandle`, `DEFAULT_CASCADE_BOUND`, `DEFAULT_HORIZON_MS`), and from other files in `src/env/`.
- Only `src/env/lux.ts` implements the lux formula (E-07, Req 2.9).
- No message, comment or test name says a house is "safe". Environment parameters are described as modelled assumptions.
- Property tests use fast-check through `fcConfig` from `packages/engine/test/helpers/fc.ts` (100 runs, `verbose: 1`), so fast-check prints the seed and path on failure. Each property test is tagged `Feature: environment-model, Property N: ...` in its test name.
- If a property test fails, the failure, the seed and the shrunk counterexample are reported to the user before anything is fixed.
- Checkpoints run `pnpm -F engine test` and `pnpm verify` from the repository root. A failure in `apps/web` that is the known locale issue (`test/sources.test.tsx`, byte count grouping) is reported and not fixed.

## Tasks

- [x] 1. Build the pure helpers
  - [x] 1.1 Implement `src/env/types.ts`
    - `LightContribution`, `EnvironmentModel` (extends `EnvironmentPort` with `enabled` and `contributions`), `EnvError` (`invalid_parameter` with `path` and `value`; `lux_sensor_in_several_areas` with `entityId` and `areaIds`), `CreateEnvironmentResult`
    - Types only; `EnvironmentPort` imported from `../sim`
    - _Requirements: 1.1, 1.3, 1.4, 1.6, 1.8_
  - [x] 1.2 Implement `src/env/assumptions.ts`
    - `DEFAULT_ASSUMPTIONS`: `reportIntervalMs` 2000, `deadbandLux` 5, `defaultLightContributionLux` 350, `ambientLux` `{ dark: 5, dusk: 80, day: 600 }`, `ordering` `"A-ORD-fifo"`, `cascadeBound` and `horizonMs` from the simulator constants, `environmentEnabled` true; the object and its `ambientLux` are frozen
    - _Requirements: 1.7_
  - [x] 1.3 Implement `src/env/lux.ts`
    - `effectiveContribution(light, assumptions)`: `contributionLux` when defined, otherwise `defaultLightContributionLux` (E-08)
    - `areaLux(area, level, stateOf, assumptions)`: undefined for an undefined level; otherwise `ambientLux[level]` plus, in `area.lights` order, the effective contribution of each light whose state is exactly `on` (D-6). No other state adds anything. No access to `TraceStep`
    - _Requirements: 1.5, 2.2, 2.3, 2.4, 2.5, 2.8, 2.10_
  - [x] 1.4 Implement `src/env/reported.ts`
    - `reportedValue(state)`: a number only when `state` matches `^-?\d+(\.\d+)?([eE][+-]?\d+)?$` and `Number(state)` is finite; otherwise undefined (D-5)
    - _Requirements: 4.3, 4.4_
  - [x] 1.5 Implement `src/env/validate.ts`
    - `validateEnvironmentInputs(layout, assumptions): EnvError | undefined`, checking in the design's fixed order: `reportIntervalMs`, `deadbandLux`, `defaultLightContributionLux`; `ambientLux.dark`, `.dusk`, `.day`; each defined `contributionLux` (path `layout.areas.<i>.lights.<j>.contributionLux`); then lux sensors listed in more than one Area (all listing Area ids in Layout order). Each number must be finite and `>= 0`; zero is accepted. A sensor repeated inside one Area is not an error
    - _Requirements: 1.3, 1.4, 3.7_
  - [x] 1.6 Write unit tests for the defaults in `test/env/assumptions.test.ts`
    - Every field value of `DEFAULT_ASSUMPTIONS`; `cascadeBound` equals `DEFAULT_CASCADE_BOUND` and `horizonMs` equals `DEFAULT_HORIZON_MS`; the object and `ambientLux` are frozen; spreading it gives an overridable copy
    - _Requirements: 1.7_
  - [x] 1.7 Write unit tests for the lux function in `test/env/lux.test.ts`
    - Undefined level gives undefined even with lights on; each level gives its ambient value with all lights off; `on` adds the contribution while `off`, `unknown`, `unavailable`, `"ON"` and an absent entity add 0; two lights on add both; a light entry without `contributionLux` uses the default and `effectiveContribution` returns it; a shared light counted in each Area with that Area's own entry; a contribution of 0 adds nothing
    - Summation order: with contributions chosen so that floating-point addition is order-sensitive (for example `0.1`, `0.2` on ambient `0.3`), the result equals left-to-right addition in `area.lights` order
    - _Requirements: 1.5, 2.2, 2.3, 2.4, 2.5, 2.7, 2.8_
  - [x] 1.8 Write unit tests for the Reported_Value parser in `test/env/reported.test.ts`
    - Accepts `"5"`, `"355"`, `"0"`, `"351.5"`, `"-2"`, `"1e-7"`, `"1e+21"` and `String(x)` for sample finite lux sums such as `0.1 + 0.2`; rejects `undefined`, `""`, `" "`, `"unknown"`, `"unavailable"`, `"0x10"`, `"5 "`, `"NaN"`, `"Infinity"`, `"1e999"`
    - _Requirements: 4.3, 4.4_
  - [x] 1.9 Write unit tests for validation in `test/env/validate.test.ts`
    - Valid defaults with the Hollow House layout give undefined; each `invalid_parameter` path with `-1`, `NaN`, `Infinity` and `-Infinity` gives the exact path and value; `0` accepted for every parameter; a lux sensor in two Areas gives `lux_sensor_in_several_areas` with both Area ids in order, and in three Areas with all three; a sensor repeated in one Area is accepted; with several faults the first in the fixed order is reported
    - _Requirements: 1.3, 1.4, 3.7_

- [x] 2. Checkpoint: pure helpers
  - Run `pnpm -F engine test`, then `pnpm verify` from the repository root. Ensure the engine tests pass; report the known `apps/web` locale failure without fixing it. Ask the user if questions arise.

- [x] 3. Build the model and wire it into the engine
  - [x] 3.1 Implement `src/env/model.ts`
    - `createEnvironmentModel(layout, assumptions)`: run `validateEnvironmentInputs` (also when disabled) and return `{ ok: false, error }` on failure; build `contributions` in Layout order with `defaulted`; read `environmentEnabled` once
    - Disabled: return `{ enabled: false, contributions }` with no hook properties (D-4)
    - Enabled: build `AreaRuntime[]`, `areaIndexById` (first occurrence, D-1) and `lightAreas` (ascending Area indexes, D-7); implement `onEnvCommand` (only `SetAmbient`, unknown Area ignored), `onStateChanged` (only lights of the layout) and `recompute` exactly as the design's pseudocode: `areaLux` through `ctx.getState` (D-3), skip undefined, skip unchanged (D-2), cancel the pending handle, deadband against `reportedValue(ctx.getState(sensor))`, schedule at `ctx.now + reportIntervalMs`, skipping a sensor repeated in one Area
    - Doc comment states that each simulator needs a fresh model and the same `Layout` as `SimulatorOptions.layout`
    - _Requirements: 1.1, 1.2, 1.5, 1.6, 1.8, 2.1, 2.2, 2.5, 2.6, 2.7, 2.9, 3.1 to 3.7, 4.1 to 4.4, 5.1, 5.3, 6.1, 6.3, 7.1 to 7.3, 8.1, 8.3_
  - [x] 3.2 Implement `src/env/index.ts`
    - Export `createEnvironmentModel`, `areaLux`, `effectiveContribution`, `DEFAULT_ASSUMPTIONS` and the types `CreateEnvironmentResult`, `EnvError`, `EnvironmentModel`, `LightContribution`; keep `reportedValue` and `validateEnvironmentInputs` internal
    - _Requirements: 8.2_
  - [x] 3.3 Re-export the environment API from `packages/engine/src/index.ts`
    - Add the value and type re-exports from `./env`; no other change to the file
    - _Requirements: 8.2_
  - [x] 3.4 Write unit tests for the model in `test/env/model.test.ts`
    - Factory: returns errors from validation, also when disabled; `contributions` lists every light with `defaulted` set correctly; the disabled model has `enabled: false` and neither hook property
    - Scenarios on `createSimulator` with a one-Area layout: first `SetAmbient` with sensor `unknown` reports the ambient value after the interval; `SetAmbient` with lights already on includes them (Req 5.3); a light change before any `SetAmbient` schedules nothing; no schedule call before the first hook (Req 5.1)
    - Deadband: difference exactly `deadbandLux` reports, `deadbandLux - 0.001` does not; the baseline is the sensor's state (an `initialStates` value), not the last computed lux
    - Restart: a second change before delivery cancels the first report and delivers only the latest value at the new time; change-and-return within the interval cancels and delivers nothing
    - E-06: `off` → `unavailable` and a repeated `SetAmbient` level leave a pending report unchanged
    - Several sensors in one Area are scheduled in `luxSensors` order with the same value; an Area without sensors schedules nothing; a sensor repeated in one Area gets one report; `reportIntervalMs` 0 delivers at the current instant
    - Area isolation: a light change in Area A does not touch Area B's sensors; a light shared by two Areas schedules for both, each with its own contribution
    - A `SetAmbient` hook call for an Area unknown to the model (called directly on the port with a stub context) does nothing and does not throw
    - _Requirements: 1.1, 1.3, 1.4, 1.6, 2.1, 2.5, 2.6, 2.7, 3.2 to 3.7, 4.1 to 4.4, 5.1, 5.3, 6.1, 8.3_
  - [x] 3.5 Write the public-surface test in `test/env/exports.test.ts`
    - Imports from `../../src/index` resolve `createEnvironmentModel`, `areaLux`, `effectiveContribution` and `DEFAULT_ASSUMPTIONS`; type-only imports of the four types compile; a model from the public factory is accepted as `SimulatorOptions.environment` by `createSimulator`
    - _Requirements: 8.1, 8.2_
  - [x] 3.6 Write the static scan in `test/env/purity.test.ts`
    - Using the comment-stripping approach of `test/sim/purity.test.ts`, scan every file in `src/env/` for `Date.now`, `Math.random`, `performance`, `window`, `document`, `fetch`, `XMLHttpRequest`, `WebSocket`, `throw`, `try`, `catch` and `TraceStep`; assert that no file other than `lux.ts` contains `ambientLux[`
    - Assert that `src/env/` imports only from `../types`, `../sim` and files in `src/env/`
    - _Requirements: 2.9, 2.10, 7.1_

- [x] 4. Build the test helpers
  - [x] 4.1 Implement `test/env/helpers/luxLoopHouse.ts`
    - The Lux_Loop_House IR from inline YAML through `parseAutomations` (automation A: motion `to: on` or lux `below: 50`, conditions motion `on` and lux `below: 50`, `light.turn_on`; automation B: lux `above: 300`, `light.turn_off`), its one-Area layout (`light.living` 350 lx, `sensor.living_lux`, `binary_sensor.living_motion`), and the command lists for Properties 1 to 3
    - _Requirements: 9.1, 9.2, 9.3_
  - [x] 4.2 Implement `test/env/helpers/recordingPort.ts`
    - Wraps an `EnvironmentModel`; passes a proxy `EnvContext` that forwards every call unchanged and logs each `scheduleSensorReport` (`now`, `at`, `entityId`, `value`, `handle`, the hook and its trigger, every layout light's state, the Area levels from `SetAmbient` commands seen) and each `cancelSensorReport` (`now`, `handle`)
    - _Requirements: 9.6, 9.7, 9.8_
  - [x] 4.3 Implement `test/env/helpers/reconstruct.ts`
    - `reconstructLux(trace, initialStates, area, T, assumptions)`: the level of the last `SetAmbient` env step for the Area with time `< T`; each light's `effect.new` from its last state step with time `< T`, else its initial state; result from `areaLux`
    - _Requirements: 9.10_
  - [x] 4.4 Implement `test/env/helpers/envHouse.ts`
    - `envHouseArb`: `houseArb` with a varied layout (contributions from `{0, 3, 5, 120, 350, 351.5}` or omitted, an optional second light per Area, an optional light shared by two Areas, an added lux sensor for most Areas without one, an optional second lux sensor) and pools recomputed with `poolsOf`; `assumptionsArb` over `reportIntervalMs` `{0, 1, 500, 2000, 5000}`, `deadbandLux` `{0, 5, 50}` and ambient levels around the defaults; `envRunArb` combining them with a seed and a `SetAmbient` prefix plus `commandsArb`
    - `delayEqualsIntervalRunArb`: a one-Area house with `light.turn_on`, `delay` equal to the report interval, `light.turn_off`, so a light state step precedes a `SensorReport` at the same instant
    - _Requirements: 9.4 to 9.10_
  - [x] 4.5 Write sanity tests for the helpers in `test/env/helpers.sanity.test.ts`
    - A run wrapped by the recording port has a trace deep-equal to the unwrapped run; `reconstructLux` on a hand-built trace gives the expected values, including a light step with time `T` that it must ignore; `envHouseArb` produces valid model inputs (`createEnvironmentModel` succeeds) and, over 100 samples, at least one shared light, one omitted contribution, one Area with two sensors and runs with at least one `SensorReport` step, with the observed counts logged
    - _Requirements: 9.4 to 9.10_

- [x] 5. Checkpoint: model wired and helpers ready
  - Run `pnpm -F engine test`, then `pnpm verify` from the repository root. Ensure the engine tests pass; report the known `apps/web` locale failure without fixing it. Ask the user if questions arise.

- [x] 6. Write the correctness properties
  - [x] 6.1 Write the counterfactual tests in `test/env/counterfactual.test.ts`
    - Property 2: with the environment enabled, `simulate` on the Lux_Loop_House gives more than `OSCILLATION_MAX_FLIPS` Automation_Flips of `light.living` within `OSCILLATION_WINDOW_MS` with no stimulus step between the first and last (using `isAutomationFlip` and `isStimulusStep`), and the built-in oscillation evaluator reports `light.living`
    - Property 3: with `environmentEnabled: false`, at most one Automation_Flip of `light.living`, no `SensorReport` step, and no oscillation report for `light.living`
    - Tagged `Feature: environment-model, Property 2: ...` and `Property 3: ...`
    - _Requirements: 6.1, 9.2, 9.3_
  - [x] 6.2 Write property test for the report interval in `test/env/mwp5a.property.test.ts`
    - Property 1 as in the design, over levels, contributions `>= deadbandLux`, intervals `>= 1` and extra delays before the toggle
    - _Requirements: 3.2, 9.1_
  - [x] 6.3 Write property test for disabled equals absent in `test/env/disabled.property.test.ts`
    - Property 4 over `envHouseArb`, `assumptionsArb` with `environmentEnabled: false`, seeds and commands: deep-equal `trace`, `warnings`, `finalState` and `last`
    - _Requirements: 6.2, 9.4_
  - [x] 6.4 Write property test for determinism in `test/env/determinism.property.test.ts`
    - Property 5: two `simulate` runs with fresh enabled models give deep-equal results; log how many runs had at least one `SensorReport` step
    - _Requirements: 7.4, 9.5_
  - [x] 6.5 Write property tests for reports in `test/env/reports.property.test.ts`
    - Property 6: each logged schedule value equals `areaLux` on the logged inputs, and `at === now + reportIntervalMs`
    - Property 7, on `envRunArb` and on `delayEqualsIntervalRunArb`: when a report for a sensor is scheduled, every earlier handle for it has been cancelled or delivered; consecutive `SensorReport` values of a sensor differ by at least `deadbandLux`, and the first differs from a numeric initial state by at least `deadbandLux`
    - Property 8: on layouts with two or more Areas sharing no light, each schedule call during a hook for Area `a` names only sensors of `a`
    - Property 9: Areas with no `SetAmbient` in the command list have no `SensorReport` step
    - _Requirements: 2.5, 2.6, 3.3, 4.1 to 4.3, 5.1, 9.6, 9.7, 9.8, 9.9_
  - [x] 6.6 Write property test for trace reconstruction in `test/env/reconstruct.property.test.ts`
    - Property 10 over runs with `reportIntervalMs >= 1`, on `envRunArb` and on `delayEqualsIntervalRunArb`: every `SensorReport` value is strictly equal to `reconstructLux` for its sensor's Area at its time, with initial states read from `sim.snapshot().states` before the first command; log how many reports were checked and how many had a same-instant light step before them, and assert that the second generator reached that case
    - _Requirements: 2.9, 9.10_

- [x] 7. Final checkpoint
  - Run `pnpm -F engine test`, then `pnpm verify` from the repository root. Ensure the engine tests pass; report the known `apps/web` locale failure without fixing it. Ask the user if questions arise.

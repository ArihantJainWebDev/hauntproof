# Design Document: environment-model (M3)

## Overview

The Environment_Model is Frankenstein part ③. It implements the simulator's `EnvironmentPort` for lux: it watches `SetAmbient` commands and light state changes, computes each Area's lux with one pure function, and schedules sensor reports through `EnvContext`. The simulator turns each delivered report into a `SensorReport` trace step and a state write of the sensor, which can then trigger automations. That closes the feedback loop ② ⇄ ③ (03 §2).

The model is small on purpose. Its per-run state is one ambient level, one last computed lux value and one pending report handle per sensor. All timing comes from the simulator's queue, so the model has no clock of its own.

Requirements: `.kiro/specs/environment-model/requirements.md` (Requirements 1 to 9, decisions E-01 to E-09, all decided).

### Constraints carried from the requirements

- Code in `packages/engine/src/env/`, tests in `packages/engine/test/env/`.
- `packages/engine/src/types.ts` and `packages/engine/src/sim/` are not changed. The simulator already calls both hooks (temporal-simulator Requirement 14); attaching the model is a matter of passing it as `SimulatorOptions.environment`. The only edit outside `src/env/` is a re-export block in `packages/engine/src/index.ts`.
- Pure TypeScript. No `Date.now()`, `Math.random()`, DOM, network, `throw`, `try` or `catch`.
- Every behaviour here is a Hauntproof modelling assumption, not a Home Assistant fact.

## Decisions

### Modelling decisions (from requirements, all accepted)

| ID | Decision |
|---|---|
| E-01 | Restart reporter: at most one pending report per sensor. Each Lux_Change cancels it and schedules a new one at now + `reportIntervalMs` with the latest value. |
| E-02 | The deadband compares with the last reported value, read as the sensor's current state. A non-numeric state means no baseline. A difference of exactly `deadbandLux` is reported. |
| E-03 | No ambient level before the first `SetAmbient` for an Area. No report until then. The sensor keeps its simulator initial state. |
| E-04 | No cross-area effects. A light counts only in the Areas that list it. A lux sensor in two Areas is a creation error. |
| E-05 | A report is a delay from the change, not a periodic tick. |
| E-06 | Reports are cancelled or rescheduled only when the computed lux of the Area changes. |
| E-07 | `TraceStep.lux` stays unset. One exported pure function, `areaLux`, is the only implementation of the formula. The model uses it, and M6 uses it to derive lux from a trace. |
| E-08 | A light entry without `contributionLux` uses `Assumptions.defaultLightContributionLux`. |
| E-09 | Negative or non-finite parameters are creation errors. `reportIntervalMs = 0` is allowed. |

### Design decisions (this document)

| ID | Decision | Reason |
|---|---|---|
| D-1 | `SetAmbient` resolves its Area by the first `Area.id` match in `Layout.areas`. | Same rule as the simulator's `validate`/`resolveCommand` (`areas.some`/`find`), so both components agree on a layout with a repeated id. |
| D-2 | The model detects a Lux_Change by comparing the new `areaLux` result with the last result it computed for that Area (`===` on numbers). Initially there is no last result, so the first `SetAmbient` is always a change. | Implements E-06. Exact comparison is sound because the same function with the same inputs gives the same number. |
| D-3 | The model reads light states through `ctx.getState`, never from the `change` argument. | Under A-ORD (a) the store already holds every write committed at the current instant, including writes whose `StateChanged` is still queued. Reading the store makes the last hook call of an instant see the final state of that instant (see "Same-instant behaviour"). |
| D-4 | A disabled model is an object with no hook properties. | The simulator calls `environment?.onStateChanged?.(…)`, so a model without hooks is indistinguishable from no port. Requirement 6.2 then holds by construction and is still tested. |
| D-5 | The Reported_Value parser accepts only a decimal string (`^-?\d+(\.\d+)?([eE][+-]?\d+)?$`) whose `Number` is finite. | `Number("")` is 0 and `Number("0x10")` is 16; neither is a report. Every string `String(value)` produces for a finite non-negative lux value matches the pattern. |
| D-6 | `areaLux` sums the ambient value first, then each `on` light's contribution in `Area.lights` order. | A fixed summation order makes the floating-point result reproducible, which the trace reconstruction property (Property 10) relies on. |
| D-7 | The light-to-Areas index lists Area indexes in ascending order, and the model processes Areas in that order and each Area's sensors in `luxSensors` order. | Scheduling order, and therefore queue `seq` values, depends only on the inputs (Requirement 7.3). |
| D-8 | Validation runs once in the factory. The hooks assume valid input and contain no checks that could fail. | Requirement 7.2: hooks never throw. Errors are values returned before any simulator exists. |

## Architecture

```mermaid
flowchart LR
  subgraph sim["src/sim (unchanged)"]
    Q[(event queue)]
    D[dispatch]
    S[(state store)]
  end
  subgraph env["src/env"]
    M[Environment_Model<br/>per-run state]
    L[areaLux<br/>pure]
  end
  CMD[SetAmbient command] --> Q
  Q --> D
  D -- "onEnvCommand(cmd, ctx)" --> M
  D -- "onStateChanged(change, ctx)" --> M
  M -- "ctx.getState" --> S
  M --> L
  M -- "ctx.scheduleSensorReport / cancelSensorReport" --> Q
  D -- "SensorReport: sensor step + commitWrite" --> S
  S -- "StateChanged(sensor)" --> Q
  M6["M6 twin (later)"] -. "areaLux + trace" .-> L
```

### Module layout

| File | Contents |
|---|---|
| `src/env/types.ts` | `EnvironmentModel`, `LightContribution`, `EnvError`, `CreateEnvironmentResult`. Types only. |
| `src/env/assumptions.ts` | `DEFAULT_ASSUMPTIONS`. |
| `src/env/lux.ts` | `areaLux`, `effectiveContribution`. Pure, no state. |
| `src/env/reported.ts` | `reportedValue` (D-5). |
| `src/env/validate.ts` | `validateEnvironmentInputs(layout, assumptions)`: returns `EnvError` or `undefined`. |
| `src/env/model.ts` | `createEnvironmentModel(layout, assumptions)`. |
| `src/env/index.ts` | Public surface of the folder. |

`src/index.ts` gains:

```ts
export { areaLux, createEnvironmentModel, DEFAULT_ASSUMPTIONS, effectiveContribution } from "./env";
export type { CreateEnvironmentResult, EnvError, EnvironmentModel, LightContribution } from "./env";
```

## Components and Interfaces

### Types (`src/env/types.ts`)

```ts
import type { EnvironmentPort } from "../sim";

/** One light entry as simulated, for the Assumptions drawer and exported reports (Req 1.6). */
export interface LightContribution {
  areaId: string;
  entityId: string;
  /** Effective_Contribution in lx. */
  contributionLux: number;
  /** True when the layout gave no contributionLux and the default was used (E-08). */
  defaulted: boolean;
}

/**
 * An EnvironmentPort for lux. Create one per simulator run: the instance holds the
 * ambient level, last computed lux and pending report handle of every Area (Req 1.8).
 * When `enabled` is false the object has no hooks (D-4).
 */
export interface EnvironmentModel extends EnvironmentPort {
  readonly enabled: boolean;
  /** In Layout order: areas, then lights within an area. */
  readonly contributions: readonly LightContribution[];
}

/** Expected creation failures, returned as values (Req 1.1, 1.3, 1.4). */
export type EnvError =
  /**
   * A negative or non-finite parameter. `path` is one of
   * "assumptions.reportIntervalMs", "assumptions.deadbandLux",
   * "assumptions.defaultLightContributionLux", "assumptions.ambientLux.<level>",
   * "layout.areas.<i>.lights.<j>.contributionLux".
   */
  | { code: "invalid_parameter"; path: string; value: number }
  /** A lux sensor listed in more than one Area (E-04). `areaIds` in Layout order. */
  | { code: "lux_sensor_in_several_areas"; entityId: string; areaIds: string[] };

export type CreateEnvironmentResult =
  | { ok: true; model: EnvironmentModel }
  | { ok: false; error: EnvError };
```

### Defaults (`src/env/assumptions.ts`)

```ts
import { DEFAULT_CASCADE_BOUND, DEFAULT_HORIZON_MS } from "../sim";
import type { Assumptions } from "../types";

/** Modelled defaults (03 §3.3, §3.2). Assumptions, not measurements. */
export const DEFAULT_ASSUMPTIONS: Readonly<Assumptions> = Object.freeze({
  reportIntervalMs: 2_000,
  deadbandLux: 5,
  defaultLightContributionLux: 350,
  ambientLux: Object.freeze({ dark: 5, dusk: 80, day: 600 }),
  ordering: "A-ORD-fifo",
  cascadeBound: DEFAULT_CASCADE_BOUND,
  horizonMs: DEFAULT_HORIZON_MS,
  environmentEnabled: true,
});
```

The cascade bound and horizon are imported from the simulator so the two never disagree. Freezing prevents a caller from changing the shared defaults; callers spread it to override fields.

### The lux function (`src/env/lux.ts`)

```ts
type LuxAssumptions = Pick<Assumptions, "ambientLux" | "defaultLightContributionLux">;

/** E-08: the entry's contributionLux, or the default when the layout omitted it. */
export function effectiveContribution(
  light: { entityId: string; contributionLux?: number },
  assumptions: Pick<Assumptions, "defaultLightContributionLux">,
): number;

/**
 * Area_Lux (03 §3.3, Req 2.2 to 2.5, 2.8). Undefined when `level` is undefined (E-03).
 * Otherwise ambientLux[level] plus, in Area.lights order, the effective contribution of
 * each light whose state is exactly "on" (full brightness, Req 2.4). Any other state,
 * including undefined, adds 0 (Req 2.3). Reads nothing but its arguments and never
 * touches TraceStep.lux (Req 2.10).
 */
export function areaLux(
  area: Pick<Area, "lights">,
  level: AmbientLevel | undefined,
  stateOf: (entityId: string) => string | undefined,
  assumptions: LuxAssumptions,
): number | undefined;
```

`area` is typed as `Pick<Area, "lights">` so M6 can pass an `Area` from `InvestigationResult.layout` directly. The parameter type of `effectiveContribution` makes `contributionLux` optional, which a frozen `Area` light entry is assignable to, so the default branch is reachable for an unvalidated `layout.json` without changing `types.ts`.

### Factory (`src/env/model.ts`)

```ts
/**
 * Builds an Environment_Model for one simulator run. Never throws (Req 1.1).
 * Reads only ambientLux, defaultLightContributionLux, reportIntervalMs, deadbandLux
 * and environmentEnabled (Req 1.2). environmentEnabled is read here, once (Req 6.3).
 * Pass the result as SimulatorOptions.environment, with the same Layout as
 * SimulatorOptions.layout. Create a fresh model for every simulator.
 */
export function createEnvironmentModel(layout: Layout, assumptions: Assumptions): CreateEnvironmentResult;
```

Validation runs even when the model is disabled, so a bad layout fails the same way in both arms of the counterfactual.

## Data Models

Per-run state inside the closure of `createEnvironmentModel`:

```ts
interface AreaRuntime {
  readonly area: Area;
  /** Unset until the first SetAmbient for this Area (E-03). */
  level: AmbientLevel | undefined;
  /** Last areaLux result for this Area; undefined before the first one (D-2). */
  lastLux: number | undefined;
  /** At most one pending handle per sensor (E-01). Handles of delivered reports stay here
   *  until replaced; cancelling a delivered handle is a no-op in EnvContext. */
  readonly pending: Map<string, ReportHandle>;
}

const areas: AreaRuntime[];                       // Layout.areas order
const areaIndexById: Map<string, number>;         // first occurrence of each id (D-1)
const lightAreas: Map<string, readonly number[]>; // light entity id -> ascending Area indexes (D-7)
```

Frozen at creation: `reportIntervalMs`, `deadbandLux`, a `LuxAssumptions` copy and the `contributions` list.

## Algorithms

### Validation (`validateEnvironmentInputs`)

Checks in this fixed order and returns the first failure, so the error for a given input is deterministic:

1. `assumptions.reportIntervalMs`, `deadbandLux`, `defaultLightContributionLux`: each must satisfy `Number.isFinite(v) && v >= 0`.
2. `assumptions.ambientLux.dark`, `.dusk`, `.day`, in that order: same test.
3. For each Area `i` in order, each light `j` in order: if `contributionLux !== undefined`, same test.
4. For each lux sensor in Layout order (areas, then `luxSensors`): if a later Area also lists it, return `lux_sensor_in_several_areas` with every Area id that lists it, in Layout order. The same sensor listed twice in one Area is not an error; the duplicate is skipped when scheduling.

### Hooks

```text
onEnvCommand(command, ctx):
  if command.kind != "SetAmbient": return
  ai = areaIndexById.get(command.area)
  if ai is undefined: return                      // Req 8.3; the simulator rejects it first
  areas[ai].level = command.level
  recompute(ai, ctx)

onStateChanged(change, ctx):
  indexes = lightAreas.get(change.entityId)
  if indexes is undefined: return                 // not a light of any Area
  for ai in indexes (ascending): recompute(ai, ctx)

recompute(ai, ctx):
  rt = areas[ai]
  next = areaLux(rt.area, rt.level, ctx.getState, luxAssumptions)   // D-3, E-07
  if next is undefined: return                    // no ambient yet (E-03, Req 2.5)
  if next === rt.lastLux: return                  // not a Lux_Change (E-06, Req 3.4)
  rt.lastLux = next
  for sensor in rt.area.luxSensors (skipping repeats):
    old = rt.pending.get(sensor)
    if old is defined: ctx.cancelSensorReport(old); rt.pending.delete(sensor)   // E-01
    baseline = reportedValue(ctx.getState(sensor))                               // E-02, D-5
    if baseline is defined and |next - baseline| < deadbandLux: continue          // Req 4.1
    rt.pending.set(sensor, ctx.scheduleSensorReport(ctx.now + reportIntervalMs, sensor, next))
```

With `reportIntervalMs = 0` the report is queued at the current instant behind the events already queued (A-ORD (b)), which is the zero-delay template sensor case. A loop through such a sensor stays at one instant and is stopped by the cascade bound as a `RunawayOutcome`.

### Why the restart policy never delivers a stale value

A pending report for sensor `s` of Area `a` is cancelled by every Lux_Change of `a`, and every light write and `SetAmbient` for `a` reaches `recompute` in the same instant. So a report that is delivered was scheduled by the last Lux_Change of `a` before its delivery, and its value is the lux of `a` from that change until the delivery instant.

## Same-instant behaviour and the trace

Two simulator facts shape what the trace shows:

1. `commitWrite` applies a state immediately and emits the state step at that moment (A-ORD (a)), but the port sees the change only when the queued `StateChanged` is dequeued later in the same instant (R-36 step 1).
2. A report scheduled at an earlier instant has a smaller `seq` than events created at its delivery instant, but not necessarily smaller than every event at that instant (for example a `delay` timer scheduled even earlier).

Consequence: at the delivery instant `T`, a light state step can appear in the trace before the `SensorReport` step while the reported value does not include it. That light change is handled when its `StateChanged` is dequeued after the report, and it schedules the next report.

Because of D-3, the last hook call at any instant reads the final store of that instant. Every light write queues a `StateChanged`, so the last hook for an Area runs after its last light write of the instant. Together with the restart argument above this gives the rule M6 needs and Property 10 checks:

> For `reportIntervalMs > 0`, the value of a `SensorReport` step at time `T` equals `areaLux` of its Area computed from the trace steps with time strictly before `T`: the level of the last `SetAmbient` env step for the Area, and for each light the `effect.new` of its last state step (or its initial state when it has none).

The rule does not hold for `reportIntervalMs = 0`, where a report and later writes share one instant and the trace does not record when the hook ran. That case is excluded from Property 10 and noted for M6.

Initial states are not in the trace (the simulator emits no step for initialisation). The reconstruction takes them from `sim.snapshot().states` before the first command, the same contract the monitor runner uses (house-spec-and-monitors D-2).

### Worked example: the counterfactual house (Requirement 9.2)

Lux_Loop_House, default assumptions, `initialStates: { "sensor.living_lux": "5" }`. Automation A: triggers motion `to: on` and `sensor.living_lux` `below: 50`; conditions motion `on` and lux `below: 50`; action `light.turn_on`. Automation B: trigger lux `above: 300`; action `light.turn_off`. Armed flags at setup (R-09): B armed ("5" is out of its range), A's numeric trigger not armed.

| t (ms) | Event | Model | Effect |
|---|---|---|---|
| 0 | `SetAmbient(dark)` | lux 5; first change; baseline 5, difference 0 < 5 | no report |
| 0 | `Motion(on)` → A fires (state trigger; 5 < 50) | light on: lux 355, baseline 5 | report 355 at 2000 |
| 2000 | report 355 → B fires | light off: lux 5, baseline 355 | report 5 at 4000 |
| 4000 | report 5 → A fires (armed by 355) | light on: lux 355 | report 355 at 6000 |
| … | period 4 s | | flips every 2 s |

Flips of `light.living` at 0, 2000, 4000, 6000 and 8000 are five Automation_Flips within 60 s with no stimulus step between them, so more than `OSCILLATION_MAX_FLIPS` (4). With `environmentEnabled: false` the light turns on at 0 and nothing else happens: one flip, no `SensorReport` step. This timeline was derived by hand from the R-rules. `test/env/counterfactual.test.ts` (seed 42) prints the simulated flip times: enabled, 31 flips at 0, 2000, 4000, …, 60000 ms; disabled, one flip at 0 ms. This is Hauntproof output, not a Home Assistant result.

### Worked example: MWP-5(a) (Requirement 9.1)

Area with `light.living` (contribution `c ≥ deadbandLux`) and `sensor.living_lux` (initial `unknown`), interval `I > 0`. `SetAmbient(level)` at 0 schedules `ambient` at `I` (no baseline, so no deadband). `Advance(I)` delivers it. `ManualToggle(light.living)` at `t0` schedules `ambient + c` at `t0 + I`. `Advance(I − 1)` leaves the sensor at `ambient`; `Advance(1)` delivers one `SensorReport` at exactly `t0 + I`.

## Error Handling

| Situation | Handling |
|---|---|
| Negative or non-finite parameter | `{ ok: false, error: { code: "invalid_parameter", path, value } }` from the factory. |
| Lux sensor in several Areas | `{ ok: false, error: { code: "lux_sensor_in_several_areas", … } }`. |
| `SetAmbient` for an Area the model does not know | Ignored (Req 8.3). The simulator already returns `unknown_area` for an Area missing from its layout. |
| Different layouts given to the simulator and the model | Not detected. The factory's documentation requires the same `Layout`. |
| Sensor written by something other than a report | Not possible with the supported services (`light.*`, `switch.*`, `input_boolean.*`, `lock.*`). A test-made `initialStates` value is treated as the last report (E-02). |
| Report scheduled past the horizon | Left to the simulator, which processes no event after the horizon (R-31). |

The hooks contain no failure path: after validation every operation is a map lookup, arithmetic on finite numbers, or an `EnvContext` call, none of which throws for valid input.

## Correctness Properties

Each property is a Vitest test in `packages/engine/test/env/`. Properties marked PBT use fast-check with `fcConfig` (100 runs, verbose) and log the seed and path on failure.

### Property 1: report interval (Req 9.1, MWP-5a), PBT
For all levels, contributions `c ≥ deadbandLux`, intervals `I ≥ 1`, and extra delays `d ≥ 0` before the toggle: with the MWP-5(a) command list, `getState("sensor.living_lux")` equals `String(ambient)` after `Advance(I − 1)`, and after `Advance(1)` the trace has exactly one new `SensorReport` for the sensor, at `t0 + I`, with value `ambient + c` (computed with `areaLux`), and the sensor's state is `String(ambient + c)`.

### Property 2: lux loop with the environment (Req 9.2), example
The worked example above. Run through `simulate`; the trace contains more than `OSCILLATION_MAX_FLIPS` Automation_Flips of `light.living` within `OSCILLATION_WINDOW_MS` with no stimulus step between the first and last. Checked with `isAutomationFlip` and `isStimulusStep` from `src/spec/timeline.ts`, and cross-checked by running the built-in oscillation evaluator on the trace.

### Property 3: lux loop without the environment (Req 9.3), example
Same inputs with `environmentEnabled: false`: at most one Automation_Flip of `light.living`, no `SensorReport` step, and the oscillation evaluator reports nothing for `light.living`.

### Property 4: disabled equals absent (Req 6.2, 9.4), PBT
For generated houses, assumptions and command lists: `simulate` with a disabled model and `simulate` with no `environment` option give deep-equal `trace`, `warnings`, `finalState` and `last`.

### Property 5: determinism with the port (Req 7.4, 9.5, PB-3), PBT
For generated houses, enabled assumptions, seeds and command lists: two `simulate` runs, each with a fresh model, give deep-equal results.

### Property 6: formula at scheduling time (Req 9.6), PBT
A recording wrapper (below) logs every `scheduleSensorReport` call with `ctx.now`, the Area's level as seen in the commands, and every layout light's `ctx.getState` value. Each logged value equals `areaLux` on those inputs, and `at === now + reportIntervalMs`.

### Property 7: restart and deadband (Req 3.3, 4.1 to 4.3, 9.7), PBT
Using the recording wrapper and the trace:
- when a report for sensor `s` is scheduled, every earlier handle for `s` has been cancelled or delivered (a `SensorReport` step for `s` with that time and value is already in `sim.trace`), so at most one is pending;
- for consecutive `SensorReport` steps of `s` with values `v1`, `v2`: `|v2 − v1| ≥ deadbandLux`; for the first one, the same holds against the sensor's initial state when that state is numeric.

### Property 8: Area isolation (Req 2.6, 9.8), PBT
On generated layouts with two or more Areas sharing no light: every schedule call made during a `SetAmbient(a)` hook or a light change of Area `a` names only sensors of `a`.

### Property 9: no reports without ambient (Req 2.5, 5.1, 9.9), PBT
For generated command lists, an Area with no `SetAmbient` in the list has no `SensorReport` step for its sensors, and the model makes no schedule call before its first hook call.

### Property 10: reconstruction from the trace (Req 2.9, 9.10, E-07), PBT
For generated runs with `reportIntervalMs ≥ 1`: for every `SensorReport` step at time `T` for sensor `s` of Area `a`, `reconstructLux(trace, initialStates, a, T, assumptions) === value`, where `reconstructLux` follows the rule in "Same-instant behaviour and the trace" and calls `areaLux`. Generated runs include cascades with automations reacting to lux, same-instant light changes and `delay` timers, so the ordering case of that section is exercised.

## Testing Strategy

### Test files (`packages/engine/test/env/`)

| File | Covers |
|---|---|
| `lux.test.ts` | `areaLux`: unset level, each level, `on` vs `off`/`unknown`/`unavailable`/absent, several lights, shared light in two Areas, defaulted contribution, summation order (Req 2). |
| `validate.test.ts` | Each `invalid_parameter` path with negative, `NaN` and `±Infinity`; zero accepted; `lux_sensor_in_several_areas`; first-failure order; validation when disabled (Req 1). |
| `assumptions.test.ts` | `DEFAULT_ASSUMPTIONS` values and frozenness; bounds equal the simulator constants (Req 1.7). |
| `model.test.ts` | Unit scenarios on `createSimulator`: deadband boundary (difference exactly 5 reports, 4.999 does not), restart on a second change, change-and-return cancels, E-06 no-op (`off` → `unavailable`, repeated `SetAmbient`), several sensors in order, Area without sensors, interval 0, unknown `SetAmbient` area, `contributions` output (Req 3 to 5, 8.3). |
| `counterfactual.test.ts` | Properties 2 and 3. |
| `mwp5a.property.test.ts` | Property 1. |
| `disabled.property.test.ts` | Property 4. |
| `determinism.property.test.ts` | Property 5. |
| `reports.property.test.ts` | Properties 6 to 9. |
| `reconstruct.property.test.ts` | Property 10. |
| `purity.test.ts` | Static scan of `src/env/` for `Date.now`, `Math.random`, `performance`, `window`, `document`, `fetch`, `XMLHttpRequest`, `WebSocket`, `throw`, `try`, `catch`, and for any reference to `TraceStep` (the model never touches the trace, Req 2.10, 7.1). Follows the comment-stripping approach of `test/sim/purity.test.ts`. |
| `exports.test.ts` | The public entry point exports the factory, `areaLux`, `effectiveContribution`, `DEFAULT_ASSUMPTIONS` and the types compile (Req 8.2). |

A static check in `purity.test.ts` also asserts that no file in `src/env/` other than `lux.ts` indexes `ambientLux` by a level (`ambientLux[`), as a cheap guard for "no second implementation" (Req 2.9). Property 10 is the behavioural check.

### Test helpers (`packages/engine/test/env/helpers/`)

- `envHouse.ts`: `envHouseArb` builds on `houseArb` from `test/sim/helpers/houseGen.ts` (its automations already include `numeric_state` lux triggers and conditions) and varies the layout: contributions from `{0, 3, 5, 120, 350, 351.5}` or omitted (E-08), an optional second light per Area, an optional light shared by two Areas, an optional second lux sensor. `assumptionsArb` varies `reportIntervalMs` in `{0, 1, 500, 2000, 5000}` (Property 10 filters out 0), `deadbandLux` in `{0, 5, 50}` and ambient levels around the defaults. Commands come from `commandsArb` in `test/sim/helpers/commands.ts`, which already generates `SetAmbient` and `ManualToggle`; the varied house gets its pools recomputed with `poolsOf`, so added lights can be toggled too. Each command list starts with a `SetAmbient` for a random subset of the Areas, and most Areas without a lux sensor get one, so about half the runs produce reports.
- `delayEqualsIntervalRunArb` (same file): a one-Area house whose automation turns the light on, waits a `delay` equal to the report interval, then turns it off. Its timer fires at the report's due instant with a smaller queue `seq`, so the light-off state step lands in the trace before the `SensorReport` step. The generated houses almost never reach this ordering, so Properties 7 and 10 also run on this generator and Property 10 asserts that the case occurred.
- `recordingPort.ts`: wraps a model's hooks and passes a proxy `EnvContext` that logs `scheduleSensorReport` and `cancelSensorReport` calls with `now` and the state reads needed by Properties 6 to 8. It forwards every call unchanged, so the wrapped run's trace equals the unwrapped one (asserted once in the helper's own test).
- `reconstruct.ts`: `reconstructLux` for Property 10. It lives in the test helpers; M6 can move it into `src/env/` when it needs it.
- `luxLoopHouse.ts`: the Lux_Loop_House IR (built with `parseAutomations` from inline YAML), its layout and the command lists of Properties 1 to 3.

### Gates

- `pnpm -F engine test` and `pnpm verify` pass.
- Existing simulator tests, including the stub-port tests, still pass unchanged; the stub port in `test/sim/helpers/stubPort.ts` stays as the simulator's own test double.
- No golden file is added in M3. The Hollow House golden run belongs to M4 (P0-11 fixture, MWP-6).

## Limitations to disclose

These go to the Assumptions drawer and exported reports with the parameters themselves:

- All environment parameters are modelled assumptions (light contribution, report interval, deadband, ambient levels), not measurements.
- Lights count at full brightness only.
- Restart reporter (E-01): an Area whose lux changes more often than every report interval gets no report until it settles.
- Lux does not cross Areas (E-04); light through an open door between rooms is not modelled.
- Before the first `SetAmbient` an Area has no lux (E-03).
- `TraceStep.lux` is not filled (E-07). Room lux is derived from the trace with `areaLux`, exactly for report intervals above 0.

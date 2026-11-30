# Requirements Document

## Introduction

The environment-model feature is milestone M3 in `docs/planning/08_IMPLEMENTATION_ROADMAP.md` and scope item P0-04 in `docs/planning/04_FINAL_MVP_SCOPE_AND_TIME_BUDGET.md`. It is Frankenstein part ③: the hidden channel through which automations interact via the room. A light that turns on raises the lux in its area, the area's lux sensor reports the new value after a delay, and that report can trigger another automation. No edge in the YAML shows this link, so without this model the lux feedback loop cannot be found (03 §2, ablation row ③).

The model plugs into the existing temporal simulator (M2) through the `EnvironmentPort` and `EnvContext` interfaces in `packages/engine/src/sim/types.ts`. It observes light state changes and `SetAmbient` commands and schedules sensor reports. It never writes entity state directly; the simulator turns each delivered report into a `SensorReport` trace step and a state write of the sensor.

Sources: `docs/planning/03_FINAL_TECHNICAL_ARCHITECTURE.md` §3.3; `docs/planning/02_FINAL_PRODUCT_REQUIREMENTS.md` MWP-5 and REQ-E1; `docs/planning/04` P0-04; `docs/planning/08` M3; `docs/planning/07_TESTING_AND_VALIDATION_PLAN.md` §3.1 (the sensor-reporter automation of the HA harness) and S1; the `Assumptions`, `Layout` and `Area` types in `packages/engine/src/types.ts`; `EnvironmentPort` and `EnvContext` in `packages/engine/src/sim/types.ts`; `.kiro/specs/temporal-simulator/requirements.md` Requirement 14; `.kiro/steering/limitations.md`.

### Constraints

- Code lives in `packages/engine/src/env/`. Tests live in `packages/engine/test/env/`.
- This feature does not change `packages/engine/src/types.ts`. It does not change `packages/engine/src/sim/` except to wire the port. The simulator already calls both port hooks (temporal-simulator Requirement 14), so no change under `src/sim/` is expected. If implementation finds a change is needed, it is recorded as an open question first, not made silently.
- The only expected change outside `src/env/` is re-exporting the public environment API from `packages/engine/src/index.ts`.
- Pure TypeScript: no DOM, no network, no `Date.now()`, no `Math.random()`. Expected failures are returned as values; nothing throws or catches (testing-and-security steering).
- Lux only. Temperature (03 §3.3, P1-5) is out of scope.
- Full brightness only: every light that is on counts at its full contribution (brightnessFraction = 1, limitations.md). No brightness data exists in the IR.

### Semantic status

Every behaviour in this document is a Hauntproof modelling assumption, not a Home Assistant fact and not a measurement of real lux physics. The environment parameters (light contribution, report interval, deadband, ambient levels) are shown in the Assumptions drawer and in exported reports (03 §3.3). The HA agreement harness (07 §3.1) checks automation coupling through an equivalent template formula; it does not validate lux physics. Assumption IDs E-01 to E-09 below are cited by the acceptance criteria. No criterion claims agreement with real Home Assistant.

### Out of scope

Temperature; dimmed lights and brightness attributes; a `layout.json` loader with schema validation (the model receives a `Layout` value); exploration, shrinking and findings (M4); the twin and timeline UI (M6, M8); fix templates (M7); the HA agreement harness (M9).

## Modelling choices the sources leave open

The sources fix the lux formula, the default parameters and the counterfactual. They do not settle the choices below. Each has a default, which the requirements adopt and cite by ID. Changing a choice changes only the criteria that cite it.

**Status: decided.** E-01 to E-06, E-08 and E-09 were accepted as written. E-07 was decided as described under (g). No open choice remains.

**(a) E-01: lux changes again before a pending report is delivered.**
Options: (1) one report per sensor with the latest value, rescheduled at now + reportIntervalMs (restart); (2) one report with the latest value at the original due time (coalesce); (3) one report per change (several).
Proposed default: **(1) restart.** At most one report is pending per sensor. Each change of the area's computed lux cancels the pending report and, if the deadband allows, schedules a new one at now + reportIntervalMs with the latest value. Reasons: it matches the HA harness's sensor-reporter automation (`mode: restart`, `delay: 2 s`, 07 §3.1), which is the thing S1 compares against; `EnvContext.cancelSensorReport` exists for this purpose ("for restart-style reporters"); and it never delivers a stale value. Consequence to disclose: an area whose lux changes more often than every reportIntervalMs gets no report until it settles.

**(b) E-02: what the deadband compares with.**
Options: the last reported value, or the last computed value.
Proposed default: **the last reported value**, read as the sensor entity's current state through `EnvContext.getState`. Only sensor reports change a sensor's state in the supported subset, so that state is the last delivered report (or the initial state). Comparing with the last computed value would let a series of small changes add up to a large unreported drift. A sensor whose current state is not a finite number (for example `unknown`) has no baseline, so the next report is not suppressed. A change of exactly deadbandLux is reported (03 §3.3 says only changes smaller than the deadband are not reported).

**(c) E-03: the sensor's initial state before any `SetAmbient`.**
Options: (1) ambient unset, sensor keeps its simulator initial state and nothing is reported for the area until its first `SetAmbient`; (2) ambient defaults to `dark` and the sensor starts at the computed value; (3) unset ambient counts as 0 lx.
Proposed default: **(1).** The sensor keeps whatever the simulator initialised it to: `unknown` under assumption R-26 (domain `sensor` has no default), or the `initialStates` value if the caller gave one. The model invents no ambient level and needs no change to how the simulator builds initial states. Light changes in an area with no ambient level schedule nothing; the first `SetAmbient` for the area computes lux from the ambient level and the lights that are on at that moment. The explorer (M4) can issue `SetAmbient` as one of its commands. Option (2) would shorten counterexamples by one command but needs a way to seed initial states from the model.

**(d) E-04: whether a light change in one area affects another area.**
Proposed default: **no.** A light contributes only to the areas whose `lights` list names it, and an ambient level applies only to the area named in `SetAmbient`. If two areas both list the same light (for example an open-plan room), it contributes to each with that area's `contributionLux`. A lux sensor listed in more than one area has no single value, so the layout is rejected (E-09).

Further choices found while reading the sources:

**(e) E-05: when a report is scheduled.** 03 §3.3 says the sensor "publishes the current value after this interval". Options: a delay measured from each lux change, or periodic ticks every reportIntervalMs from t = 0. Proposed default: **delay from the change.** MWP-5(a) and the user's request ("after exactly the report interval") read this way, and periodic ticks would add an event every 2 s to every run, which works against the event-jump clock.

**(f) E-06: recompute trigger.** Proposed default: a report is cancelled or rescheduled only when the area's computed lux changes. A light going from `off` to `unavailable` (both count as 0), or a `SetAmbient` repeating the current level, changes nothing and leaves a pending report alone. The harness reporter restarts on any change of its inputs, but in every harness scenario such a change also changes the computed value, so the two agree there.

**(g) E-07: `TraceStep.lux` is not set.** The frozen `TraceStep` has an optional `lux` field, but `EnvContext` offers no way for the port to add or annotate a trace step, and this feature may not change `src/sim/`. Decision: M3 leaves `TraceStep.lux` unset and does not change `src/sim/`. It exports one pure function that computes an Area's lux from the ambient level and the light states, and the Environment_Model computes lux only through that same function. M6 uses it to derive the room's lux at any trace step (for the lux aura and the causal chain) from the `SetAmbient` env steps, the light state steps, the initial states, the layout and the assumptions. A property checks that this reconstruction from the trace gives exactly every reported value (Requirement 9.10).

**(h) E-08: missing `contributionLux`.** The `Area` type says a layout loader fills a missing `contributionLux` from `Assumptions.defaultLightContributionLux`, but no loader exists yet. Proposed default: the model itself applies the default to any light entry whose `contributionLux` is `undefined` (possible with an unvalidated `layout.json`) and exposes the contributions it used, so reports show the effective values.

**(i) E-09: invalid parameters.** Proposed default: the model's factory returns an error value, without throwing, for a negative or non-finite contribution, ambient level, report interval or deadband, and for a lux sensor listed in more than one area. A report interval of 0 is accepted and means the report is delivered at the same virtual instant (the zero-delay template-sensor case in ha-semantics steering); a resulting same-instant loop is then stopped by the cascade bound.

## Glossary

- **Environment_Model**: The component in `packages/engine/src/env/` that implements `EnvironmentPort` for lux. One instance holds the state of one simulated run.
- **Simulator**: The M2 temporal simulator (`createSimulator`, `simulate`) in `packages/engine/src/sim/`.
- **Area**: An entry of `Layout.areas`, identified by `Area.id`.
- **Light_Entry**: One element of `Area.lights`: an entity id and its `contributionLux`.
- **Effective_Contribution**: The `contributionLux` of a Light_Entry, or `Assumptions.defaultLightContributionLux` when the entry has none (E-08).
- **Lux_Sensor**: An entity id listed in `Area.luxSensors`.
- **Ambient_Level**: The last `SetAmbient` level (`dark`, `dusk` or `day`) applied to an Area, or unset before the first one (E-03).
- **Area_Lux**: For an Area with an Ambient_Level, `Assumptions.ambientLux[level]` plus the sum of the Effective_Contribution of every Light_Entry of the Area whose entity state is exactly `on`. Undefined for an Area with no Ambient_Level.
- **Reported_Value**: A Lux_Sensor's current entity state in the Simulator, parsed as a number. Absent when that state is not a finite number (E-02).
- **Pending_Report**: A sensor report the Environment_Model scheduled through `EnvContext.scheduleSensorReport` that has been neither delivered nor cancelled.
- **Lux_Change**: An event after which an Area's Area_Lux differs from its value before the event, including the first `SetAmbient` for the Area (from undefined to a number).
- **Lux_Loop_House**: The test house for the counterfactual: one Area with light `light.living`, Lux_Sensor `sensor.living_lux` and motion sensor `binary_sensor.living_motion`; automation A turns `light.living` on when motion turns on or lux drops below 50, with conditions motion `on` and lux below 50; automation B turns `light.living` off when lux rises above 300. This is S1 of 07 §3.2 in the house's entity names.
- **Automation_Flip**: A trace step whose effect changes an entity from one non-null state to a different one and that carries a `cause`, as defined in `packages/engine/src/spec/timeline.ts`.

## Requirements

### Requirement 1: Create an Environment_Model

**User Story:** As the explorer author, I want to build an environment model from a layout and the assumptions, so that I can attach it to a simulator run.

#### Acceptance Criteria

1. WHEN the factory is called with a `Layout` and an `Assumptions` value, THE Environment_Model factory SHALL return either a success value carrying an object that implements `EnvironmentPort` or a failure value carrying an error, and SHALL NOT throw.
2. THE Environment_Model SHALL read only the `Assumptions` fields `ambientLux`, `defaultLightContributionLux`, `reportIntervalMs`, `deadbandLux` and `environmentEnabled`.
3. IF a Light_Entry's `contributionLux`, a value of `ambientLux`, `defaultLightContributionLux`, `reportIntervalMs` or `deadbandLux` is negative or not finite, THEN THE Environment_Model factory SHALL return a failure value naming the offending field and value (E-09).
4. IF a Lux_Sensor is listed in more than one Area, THEN THE Environment_Model factory SHALL return a failure value naming the sensor and the Areas (E-04, E-09).
5. WHEN a Light_Entry has no `contributionLux`, THE Environment_Model SHALL use `Assumptions.defaultLightContributionLux` as its Effective_Contribution (E-08).
6. THE Environment_Model SHALL expose the Effective_Contribution it uses for every Light_Entry, so that reports and the Assumptions drawer show the values actually simulated (03 §3.3).
7. THE engine SHALL export a default `Assumptions` value with `reportIntervalMs` 2000, `deadbandLux` 5, `defaultLightContributionLux` 350, `ambientLux` `{ dark: 5, dusk: 80, day: 600 }`, `ordering` `"A-ORD-fifo"`, `cascadeBound` 1000, `horizonMs` 24 hours and `environmentEnabled` true.
8. THE Environment_Model SHALL keep its per-run state inside the instance, and the documentation of the factory SHALL state that each Simulator needs a fresh instance.

### Requirement 2: Compute lux per Area

**User Story:** As a user, I want each room's light level to follow the ambient light and the lights that are on, so that rules that react to lux see the effect of other rules' lights.

#### Acceptance Criteria

1. WHEN a `SetAmbient` command for an Area is dequeued, THE Environment_Model SHALL set that Area's Ambient_Level to the command's level.
2. THE Environment_Model SHALL compute Area_Lux as `ambientLux[Ambient_Level]` plus the sum of the Effective_Contribution of every Light_Entry of the Area whose current entity state, read through `EnvContext.getState`, is exactly `on`.
3. THE Environment_Model SHALL count a Light_Entry whose state is anything other than `on` (including `off`, `unknown`, `unavailable` and an absent entity) as 0 lx.
4. THE Environment_Model SHALL count every light that is on at its full Effective_Contribution, with no brightness scaling (limitations.md, brightnessFraction = 1).
5. WHILE an Area has no Ambient_Level, THE Environment_Model SHALL treat its Area_Lux as undefined and SHALL schedule no report for its Lux_Sensors (E-03).
6. WHEN a light's state changes or a `SetAmbient` command is applied, THE Environment_Model SHALL recompute Area_Lux only for the Areas whose `lights` list names that light, or for the Area the command names, and SHALL leave every other Area unchanged (E-04).
7. WHERE two Areas both list the same light, THE Environment_Model SHALL add that light's Effective_Contribution from each Area's own Light_Entry to that Area only (E-04).
8. THE Environment_Model SHALL export a pure function that returns Area_Lux for a given Area, Ambient_Level, state lookup and `Assumptions`, applies the Effective_Contribution rule of criterion 1.5 itself, and returns undefined when the Ambient_Level is unset (E-07).
9. THE Environment_Model SHALL compute every Area_Lux value it uses or reports only by calling the function of criterion 8, with no second implementation of the formula (E-07).
10. THE function of criterion 8 SHALL NOT populate or depend on `TraceStep.lux`, and THE Environment_Model SHALL leave `TraceStep.lux` unset (E-07).

### Requirement 3: Deliver sensor reports with a report interval

**User Story:** As a user, I want the lux sensor to report after a realistic delay, so that a feedback loop has the period it would have in a real house.

#### Acceptance Criteria

1. THE Environment_Model SHALL deliver every lux value only through `EnvContext.scheduleSensorReport` and SHALL NOT write entity state by any other means.
2. WHEN a Lux_Change occurs in an Area at virtual time `t`, THE Environment_Model SHALL cancel each Pending_Report of that Area's Lux_Sensors through `EnvContext.cancelSensorReport` and, subject to Requirement 4, SHALL schedule one report per Lux_Sensor at `t + reportIntervalMs` carrying the new Area_Lux (E-01, E-05, REQ-E1).
3. THE Environment_Model SHALL keep at most one Pending_Report per Lux_Sensor (E-01).
4. WHEN an event leaves an Area's Area_Lux unchanged, THE Environment_Model SHALL neither cancel nor schedule any report for that Area (E-06).
5. WHERE an Area lists several Lux_Sensors, THE Environment_Model SHALL schedule their reports in the order of `Area.luxSensors`, each with the same Area_Lux.
6. WHERE an Area lists no Lux_Sensor, THE Environment_Model SHALL compute its Area_Lux and schedule nothing for it.
7. WHERE `reportIntervalMs` is 0, THE Environment_Model SHALL schedule the report at the current virtual time (E-09).

### Requirement 4: Apply the deadband against the last reported value

**User Story:** As a user, I want small lux changes to go unreported, as on a real sensor, so that the model does not create triggers a real sensor would not.

#### Acceptance Criteria

1. WHEN a Lux_Sensor has a Reported_Value and the absolute difference between the new Area_Lux and that Reported_Value is less than `deadbandLux`, THE Environment_Model SHALL schedule no report for that sensor, after cancelling its Pending_Report as Requirement 3.2 states (E-02).
2. WHEN the absolute difference between the new Area_Lux and the Reported_Value is greater than or equal to `deadbandLux`, THE Environment_Model SHALL schedule the report (E-02).
3. WHEN a Lux_Sensor has no Reported_Value (its state is not a finite number, for example `unknown`), THE Environment_Model SHALL schedule the report regardless of the deadband (E-02).
4. THE Environment_Model SHALL take the Reported_Value from the Lux_Sensor's current state through `EnvContext.getState` at the moment of the Lux_Change, not from the last computed Area_Lux (E-02).

### Requirement 5: Keep the sensor's initial state until the first report

**User Story:** As an engine developer, I want the sensor's starting value to come only from the simulator's initial states, so that the model adds no hidden starting conditions.

#### Acceptance Criteria

1. THE Environment_Model SHALL NOT change any entity state at Simulator creation and SHALL NOT schedule a report before its first hook call.
2. WHILE no report for a Lux_Sensor has been delivered, THE Simulator SHALL keep that sensor at its initial state (`unknown` under assumption R-26, or the `initialStates` value), and THE Environment_Model SHALL use that state as described in Requirement 4 (E-03).
3. WHEN the first `SetAmbient` for an Area is dequeued, THE Environment_Model SHALL treat it as a Lux_Change from undefined to the computed Area_Lux, including the contribution of every light of the Area that is already `on` (E-03).

### Requirement 6: Disable the model for the counterfactual

**User Story:** As a judge, I want to switch the environment model off and see the lux-loop ghost disappear, so that I can tell the model does real work (MWP-5b).

#### Acceptance Criteria

1. WHERE `Assumptions.environmentEnabled` is false, THE Environment_Model SHALL schedule no sensor report and cancel no report, for any command or state change.
2. WHERE `Assumptions.environmentEnabled` is false, THE Simulator run with the Environment_Model attached SHALL produce the same trace, warnings and final state as a run with no `environment` option, for the same IR, layout, initial states, seed and commands.
3. THE Environment_Model SHALL read `environmentEnabled` once at creation, so a run is either fully enabled or fully disabled.

### Requirement 7: Determinism and purity

**User Story:** As an engine developer, I want the model to keep simulator runs reproducible, so that every counterexample replays from its seed and path (REQ-S1, PB-3).

#### Acceptance Criteria

1. THE Environment_Model SHALL NOT call `Date.now()`, `Math.random()`, any DOM API or any network API, and SHALL NOT use `try`/`catch`.
2. THE Environment_Model SHALL NOT throw from either hook for any input that passed factory validation.
3. THE Environment_Model SHALL iterate Areas, Light_Entries and Lux_Sensors in `Layout` array order, so that scheduling order depends only on its inputs.
4. WHEN two Simulator runs use the same IR, layout, `Assumptions`, initial states, seed and commands, each with a fresh Environment_Model, THE two runs SHALL produce identical traces, warnings and final states.

### Requirement 8: Wire the model into the engine

**User Story:** As the explorer author, I want to attach the model through the existing simulator option, so that M4 can run houses with the environment on or off.

#### Acceptance Criteria

1. THE Environment_Model SHALL be usable as the `environment` option of `SimulatorOptions` with no change to `packages/engine/src/types.ts` and no change to the behaviour of `packages/engine/src/sim/`.
2. THE engine's public entry point `packages/engine/src/index.ts` SHALL re-export the Environment_Model factory, its error type, the default `Assumptions` value and the Area_Lux function.
3. THE Environment_Model SHALL rely on the Simulator to validate `SetAmbient` areas, and SHALL ignore a `SetAmbient` for an Area it does not know without throwing.

### Requirement 9: Correctness properties

**User Story:** As a reviewer, I want the model's key behaviours checked by automated tests, so that MWP-5 is shown by the test suite and not by assertion.

Property tests use fast-check inside Vitest and print the seed and path on failure (testing-and-security steering).

#### Acceptance Criteria

1. **Report interval (MWP-5a).** FOR ALL ambient levels, Effective_Contributions of at least `deadbandLux`, report intervals greater than 0 and toggle times, WHEN `light.living` is turned on by `ManualToggle` at time `t0` in an Area whose Lux_Sensor `sensor.living_lux` has already reported the ambient value and has no Pending_Report, THE test SHALL find `sensor.living_lux` unchanged at `t0 + reportIntervalMs - 1`, and SHALL find exactly one `SensorReport` step for `sensor.living_lux` at time `t0 + reportIntervalMs` whose value equals the previous Reported_Value plus the Effective_Contribution, with the sensor's state equal to that value afterwards.
2. **Counterfactual, enabled (MWP-5b, simulator part).** WHEN `simulate` runs the Lux_Loop_House with default `Assumptions`, `initialStates` setting `sensor.living_lux` to `"5"`, and the commands `SetAmbient(dark)`, `Motion(on)` and `Advance(60 s)`, THE trace SHALL contain more than `OSCILLATION_MAX_FLIPS` Automation_Flips of `light.living` within `OSCILLATION_WINDOW_MS`, with no stimulus step between the first and last of them.
3. **Counterfactual, disabled (MWP-5b, simulator part).** WHEN the run of criterion 2 is repeated with `environmentEnabled` false, THE trace SHALL contain at most one Automation_Flip of `light.living` and no `SensorReport` step.
4. **Disabled equals absent.** FOR ALL generated command lists on generated layouts, a run with a disabled Environment_Model SHALL equal a run with no `environment` option in trace, warnings and final state (Requirement 6.2).
5. **Determinism with the port attached (PB-3).** FOR ALL generated IRs, layouts, `Assumptions` with the environment enabled, seeds and command lists, two runs with fresh Environment_Models SHALL produce identical traces, warnings and final states.
6. **Formula.** FOR ALL generated runs, every `SensorReport` value for a Lux_Sensor SHALL equal Area_Lux of its Area computed from the Ambient_Level and the light states at the time the report was scheduled.
7. **Restart and deadband.** FOR ALL generated runs, each delivered `SensorReport` SHALL be at least `reportIntervalMs` after the latest Lux_Change of its Area before it, SHALL differ from the sensor's previous Reported_Value by at least `deadbandLux` when such a value exists, and no two reports for the same sensor SHALL be pending at once.
8. **Area isolation (E-04).** FOR ALL generated runs on layouts with at least two Areas that share no light, a `SetAmbient` or light change in one Area SHALL schedule no report for a Lux_Sensor of another Area.
9. **No physics without ambient (E-03).** FOR ALL generated command lists that contain no `SetAmbient` for an Area, THE trace SHALL contain no `SensorReport` step for that Area's Lux_Sensors.
10. **Reconstruction from the trace (E-07).** FOR ALL generated runs with `reportIntervalMs` greater than 0, for every `SensorReport` step at time `T` for a Lux_Sensor of an Area, calling the function of Requirement 2.8 with that Area, the level of the last `SetAmbient` env step for the Area with time before `T`, light states taken from the last state step of each light with time before `T` (or the light's initial state, read from the Simulator before the first command, when no such step exists), the layout and the `Assumptions` SHALL return a value strictly equal to the step's reported value.

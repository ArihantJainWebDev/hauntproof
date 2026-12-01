# Requirements Document

## Introduction

Causal annotation is milestone M6 in `docs/planning/08_IMPLEMENTATION_ROADMAP.md` and scope item P0-07 in `docs/planning/04_FINAL_MVP_SCOPE_AND_TIME_BUDGET.md` ("which trigger matched, why"). It turns a counterexample trace into an explanation of every step: what happened, which trigger matched and how each condition came out, which state changed and what caused it, how the room's modelled lux moved, which earlier change a sensor report reflects, and, at the violating step, which house-spec sentence broke and by how much. Each step also gets one plain-English line built from fixed templates. No LLM is involved.

M6 is the data part of MWP-8. The UI (M8b) already shows a causal list, a twin and a timeline, but it computes the causal facts itself from the raw trace. M6 moves that work into the engine and returns it in a shape the UI can switch to with small changes.

Roadmap exit criterion (08, M6): each step in the S1 (lux loop) trace has "why" data, checked by unit tests on annotated fixture traces.

Sources: `docs/planning/02_FINAL_PRODUCT_REQUIREMENTS.md` MWP-8 and REQ-U1; `docs/planning/05_UI_UX_DESIGN_SPECIFICATION.md` screen 2, step 8 (the causal chain example) and the "Causal step row" component; `docs/planning/03_FINAL_TECHNICAL_ARCHITECTURE.md` §3.7; the frozen `TraceStep` and `CausalLink` types in `packages/engine/src/types.ts`; `areaLux` in `packages/engine/src/env/lux.ts` and the "Same-instant behaviour and the trace" section of `.kiro/specs/environment-model/design.md`; `involvedAutomations` in `packages/engine/src/explore/causal.ts` and the note in `.kiro/specs/explorer/design.md` that leaves absent responses to M6; the trace mapping table in `.kiro/specs/temporal-simulator/design.md` ("Causal data for M6").

### Constraints

- Code lives in `packages/engine/src/annotate/`. Tests live in `packages/engine/test/annotate/`.
- This feature does not change `packages/engine/src/types.ts`, `src/sim/`, `src/env/`, `src/spec/`, `src/explore/` or `apps/web/`. It imports from them. The only other edit is a re-export block in `packages/engine/src/index.ts`.
- Pure TypeScript. No `Date.now()`, `Math.random()`, DOM, network, `throw`, `try` or `catch` in `src/annotate/`. Expected failures are returned as values.
- Room lux comes only from `areaLux`. There is no second implementation of the lux formula.
- The output is plain data that survives structured cloning (no functions, `Map`, `Set` or class instances), so the worker can post it.
- Generated text never says "safe", "proves" or "guaranteed".

### Out of scope

Wiring the annotation into the worker protocol, the causal list, the twin, the timeline and the Markdown export (M8b); fix templates and re-verification (M7); changing `Finding.involvedAutomationIds` (the explorer's list stays as it is); translations; any LLM.

## What the UI computes today

Read from `apps/web/src/features/replay/` (`traceProjection.ts`, `CausalList.tsx`, `ReplayDrawer.tsx`, `twinModel.ts`, `Twin.tsx`, `Room.tsx`, `Timeline.tsx`) and `apps/web/src/features/landing/heroTrace.ts`. Nothing was edited.

| UI code | What it computes from the raw trace | Shape it reads | Problem M6 can fix |
|---|---|---|---|
| `eventLabel` (traceProjection) | One label per step from the event kind: env command text, "`<sensor>` reports `<value>`", "`<entity>`: old → new", "Timer `<id>` fired". | `eventLabels: Array<{ index, time, channel, label }>`, used by the causal row, twin caption, timeline markers and the slider's `aria-valuetext`. | An `automation` step carries the triggering `StateChanged` as its event, so its label repeats the state step before it ("sensor.living_room_lux: 5 → 355") and never says which automation fired. Timer labels show only the id ("t1"). |
| `projectTrace` | Folds `effect.new` into a state map and `SensorReport` values into a sensor map for the prefix up to the selected step. Reads `step.lux` for room lux. | `RoomProjection { lux, luxSource: "model" \| "sensor" \| null, lights[], sensors[], doors[], motion[] }`, `lux: Record<areaId, number>`, `entities[]`. | `TraceStep.lux` is never set (environment-model E-07), so real traces never show modelled lux; the UI falls back to the last sensor report. Initial states are not in the trace, so untouched entities show "not reported". |
| `CausalRow` | Renders `effect`, `step.lux`, and for `cause`: automation id, "trigger N: `triggerDescription`", each condition's recorded description with passed/failed, outcome text from its own `OUTCOME` map, "caused by step N". | `TraceStep` fields directly; `label` from `eventLabels`. | Condition rows carry no observed values (05 asks for "lux 12 < 50 ✔"). State steps written by the environment have no cause and show none. Sensor reports have no link to the light change they reflect. The violating row shows the sentence, not why it is violated. |
| `activeEdge` (twinModel) | For a state step with a `cause`: automation id, the entity of the step at `causedByStep` (the triggering entity, read from the automation step's event), and the changed entity. | `{ automationId, fromEntityId, toEntityId }` | Works for automation writes only. No edge for sensor reports or environment writes. |
| `cycleEvidence` (twinModel), `flipsUpTo`/`flippedEntity` (heroTrace) | Counts every change of the entity with `old !== null && old !== new` in the prefix. | `{ entityId, flips, limit: { maxFlips, windowMs } \| null }`, shown as "flips N / max M". | The Stability monitor counts only automation flips inside the window `(t − window, t]`. The UI counts manual toggles too and ignores the window, so its number can disagree with the monitor's. Loop-check findings (`monitor: "oscillation"`) are treated as the windowed oscillation monitor. |
| `violatedEntity`, `hauntedAreaOf` (twinModel) | Entity of the violated rule from the monitor kind, then its area from the layout; falls back to `step.lux`. | `string \| null` | Fallback never fires on real traces (no `step.lux`). |
| `monitorSource` (ReplayDrawer) | "Stability rule from the house spec", "built-in oscillation monitor", "cascade bound (runaway loop)". | `string` | Does not tell the loop check from the windowed oscillation monitor. No "why violated" text. |
| Twin caption | "Step N of M: `<label>`", "Lux in `<area>`: old → new lx" (from `step.lux`), "`<automation>` ran, caused by `<entity>`, and changed `<entity>`", the flip text. | The fields above. | Inherits each gap above. |

The UI reads per-step data by array position, which equals `TraceStep.index` (checked by `checkTrace`). It reads a single `lux { area, old, new }` per step, although a light listed in two areas changes both.

## Open questions and proposed defaults

The sources fix what each step must explain. They leave the questions below open. Each has a proposed default. Once decided, the requirements adopt the defaults and cite them by ID.

**Status: decided.** All defaults were accepted. A-12, A-13 and A-16 were amended as written below, and the two Hollow House P0 findings come first in delivery (Requirement 16).

**A-01: entry point and inputs.**
Proposed default: one pure function, `annotateCounterexample({ ir, layout, counterexample, initialStates? })`, returning `{ ok: true, annotation } | { ok: false, error }`. The seed and assumptions come from the counterexample. `initialStates` is the same optional override the explorer accepted (the worker passes none today). It takes a `Counterexample` rather than a `Finding`, so M7 can annotate a "ghost persists" counterexample, which has no `Finding`. Monitors are not an input: the violated monitor is inside `counterexample.violation`.

**A-02: initial states.**
Proposed default: build a simulator with `createSimulator(ir, { seed, layout, initialStates })` and read `snapshot().states` before any command, as the environment-model design and the monitor runner do. The annotation returns these states, so the UI can show an untouched motion sensor as `off` instead of "not reported".

**A-03: checking that the inputs belong to the trace.**
The annotation reads trigger thresholds from the IR and lux contributions from the layout. Wrong inputs would give confident wrong text. Proposed default: re-run `simulate(ir, counterexample.commands, { seed, layout, environment, initialStates })` and compare the result with the stored trace. On a difference, return `{ ok: false, error: { code: "trace_mismatch", firstDifferentIndex } }` and no annotation. Explorer X-06 already guarantees this replay reproduces the stored trace. Cost: one simulation, the same as one explored sequence. Alternative: skip the check and annotate best-effort, which is cheaper but can mislabel steps silently.

**A-04: output shape.**
Proposed default: `TraceAnnotation { version: 1, initialStates, steps: StepAnnotation[], violation: ViolationExplanation, unmetResponse?: UnmetResponseExplanation, notes: string[] }`, with `steps[i]` describing `trace[i]`. Each `StepAnnotation` has:
- `index`, `time`, `line` (the one-line explanation, A-11);
- `what`: a discriminated union with one variant per step kind (`env_command`, `sensor_report`, `timer`, `state_change`, `automation`);
- `automation?` for automation steps: `automationId`, `alias?`, `triggerIndex`, `triggerText` (A-07), `recordedTriggerDescription`, `conditions: Array<{ text, passed, observed: string | null, evaluated: boolean }>` (A-08), `outcome` and `outcomeText` (A-09), `causedByStep?`, `writes: number[]` (state steps this run wrote);
- `effect?` for state steps: `{ entityId, old, new, cause }`, where `cause` is `{ kind: "automation", automationId, automationStep }`, `{ kind: "environment", step }` (A-06) or `{ kind: "none" }`;
- `lux: Array<{ areaId, before: number | null, after: number | null }>`, one entry per area whose modelled lux the step changes (A-05), empty otherwise;
- `roomLux: Record<areaId, number | null>`, the modelled lux of every layout area after the step;
- `report?` for sensor reports (A-06);
- `edge?`: `{ automationId, fromEntityId, toEntityId }` for the twin;
- `flips?`: `{ entityId, count, limit: number | null, windowMs: number | null }`, counted the way the violated monitor counts (A-12);
- `violation?` on the violating step: `{ sentence, why }` (A-12).

UI switch-over this enables: `eventLabels[i].label` → `steps[i].line`; `step.lux` → `steps[i].lux`; `projection.lux` → `steps[i].roomLux`; `activeEdge` → `steps[i].edge`; `cycleEvidence` → `steps[i].flips`; the why section → `steps[i].automation`. `roomLux` is a full snapshot per step so the projection reads it instead of folding. For the 1,205-step Hollow House lux loop that is about 1,205 × (number of areas) numbers.

**A-05: which lux is "before and after".**
Proposed default: the modelled room lux, `areaLux` on the states just before and just after the step, for every area that lists the changed light, and for the area of a `SetAmbient` step. The ambient level is the one set by the area's last `SetAmbient` env step. Before an area's first `SetAmbient` its lux is `null` and the text says "no ambient level set yet" (environment-model E-03). When `assumptions.environmentEnabled` is false, every lux value is `null` and `notes` says the environment model was off for this trace. This is the value the model computes, not a sensor reading. A light step at a report's delivery instant can appear before the report while the report does not include it (environment-model design, "Same-instant behaviour"); the annotation shows the model value at the step and the report's own value at the report.

**A-06: sensor reports and environment-written state steps.**
Proposed default, from the environment-model reconstruction rule (only trace steps strictly before the report count):
- `report = { sensorId, areaId, value, modelledLux, matches, reflectsSteps, delayMs }`. `modelledLux` is `areaLux` from the initial states and the trace steps with time strictly before the report time `T`. `reflectsSteps` lists the steps at time `T − reportIntervalMs` that changed the area's modelled lux (light state steps of the area and its `SetAmbient`), in trace order. The line names the last one. `delayMs = reportIntervalMs`.
- If no such step exists, or `modelledLux !== value`, the fields say so (`reflectsSteps: []`, `matches: false`) and the line says "cannot be traced to a modelled change". Nothing is hidden or corrected.
- With `reportIntervalMs = 0` the strictly-before rule does not hold (environment-model Property 10 excludes it). The annotation then uses the lux-changing steps at the same instant before the report, and sets `exact: false` in `report` and a note.
- A state step without a `cause` (a sensor's state write, a motion sensor set by `Motion`, a door, a manual toggle) gets `cause: { kind: "environment", step }`: the nearest preceding step on channel `env` or `sensor` at the same time. This is the one inferred link agreed in the temporal-simulator design.

**A-07: trigger text.**
Proposed default: built from the IR trigger at `cause.triggerIndex` and the step's event, not by parsing `triggerDescription` (which is kept as `recordedTriggerDescription`):
- `state`: "state `binary_sensor.living_room_motion` changed off → on" (plus "to: on" or "from: …" when the trigger has them);
- `numeric_state` with `above` only: "numeric_state `sensor.living_room_lux` crossed above 300 (now 355)"; `below` only: "crossed below 50 (now 5)"; both: "entered the range above A and below B (now v)". "Crossed" is accurate because the simulator fires only when the trigger is armed (ha-semantics, numeric_state);
- a `for:` wait expiry (the automation step's event is `TimerFired`): "state `light.x` stayed on for 5 seconds (for: 5 seconds)", naming the entity whose change started the wait, found as the last matching change of one of the trigger's entities at time `t − for`;
- an opaque trigger (`FireOpaque`): "unmodelled trigger (`<reason>`) fired by the explorer's FireOpaque command". It names no entity and is exempt from the trigger-entity property.

**A-08: condition results with observed values.**
`CausalLink.conditions` is a flat list of evaluated leaves; `and`/`or`/`not` record nothing, and evaluation short-circuits (temporal-simulator R-38). Proposed default: walk the IR condition tree in the simulator's order, using each recorded `passed` to decide where evaluation stopped, and pair each evaluated leaf with the next recorded entry. The observed value is the entity's state at the automation step: the initial states plus the effects of all earlier steps (writes are applied immediately, A-ORD (a)). Text: "`sensor.living_room_lux` is 5, below 50: passed". Leaves skipped by short-circuit are listed with `evaluated: false`. The recomputed result of each leaf (`inRange` from `src/sim/numeric.ts`, state membership) must equal the recorded `passed`. If the pairing or a result disagrees, the step falls back to the recorded descriptions with `observed: null` and a note. Opaque leaves keep their recorded seeded result.

**A-09: run outcome text.**
Proposed default: `started` → "run started"; `restarted` → "restarted: the previous run was stopped (mode: restart)"; `ignored_already_running` → "ignored: already running (mode: single)", or "(mode: queued, simulated as single)" when `modeApproximated`; `skipped_conditions_failed` → "did not run: condition N failed". The automation step also lists the state steps its run wrote (`writes`, from `cause.causedByStep`), so the line can say "turned `light.living_room` on (step 5)".

**A-10: timer steps.**
The trace records only the timer id ("t1"). Proposed default: classify from the next steps at the same time. If an automation step has `causedByStep` equal to the timer step, it is a `for:` wait expiry of that automation. If the next state step has a `cause` whose automation step is earlier, it is the end of a `delay` in that run ("delay in `<automation>` ended, 10 seconds after step 2"). Otherwise: "timer t1 fired; nothing changed" (for example a delay whose next action wrote a state the entity already had). No re-simulation is used for this.

**A-11: the one-line explanation.**
Proposed default: fixed English templates per step kind, filled with entity ids verbatim (the UI renders them in mono). The automation is named by its alias in quotes when it has one, else by its id; the id is always in the structured fields. Durations use the house-spec printer's units ("2 seconds", "1 minute"). Lux values use `String(n)` with no rounding. The line omits the time, which the row shows separately. Examples for the lux loop:
- "Motion detected in living_room."
- "`binary_sensor.living_room_motion`: off → on, from the Motion command (step 2)."
- "\"Living room dark and motion light on\" fired: state `binary_sensor.living_room_motion` changed off → on; 2 conditions passed; run started."
- "\"Living room dark and motion light on\" turned `light.living_room` on. Living room lux 5 → 355."
- "`sensor.living_room_lux` reports 355, 2 seconds after `light.living_room` turned on (step 5)."
- On the violating step, the line ends with "Violates: `<sentence>` (flip 11 of 10 allowed in 1 minute)."

**A-12: why the violation happened, per monitor.**
Proposed default, one template per source, with counts computed the way the monitor counts:
- Stability: "flip N of M allowed in `<window>`", N = automation flips of the entity with time in `(t − window, t]` (the Stability evaluator's rule).
- Built-in oscillation: "flip N of 4 allowed in 60 seconds with no outside event since step k".
- Loop check (sentence starts with `LOOP_CHECK_SENTENCE_PREFIX`): "N automation flips of `<entity>` since the last outside event (step k), from R separate runs; this check has no time window".
- Invariant: "`<guard>` held and `<entity>` has been `<state>` since step k (t = …); the rule allows `<tolerance>`". Step k is the same anchor `involvedAutomations` uses: the last write of the forbidden state at or before the violation step.
- Response: see A-13.
- Runaway: "more than `<cascadeBound>` events at t = …, from `<automations>`".
`steps[i].flips` is filled for every step of Stability, oscillation and loop-check findings, so the twin's counter matches the finding. Amended: each source uses its own counting. Stability counts automation flips in `(t − window, t]`; oscillation counts automation flips in `(t − 60 s, t]` since the last outside command; the loop check counts automation flips since the last outside command with no time window, the same way `createLoopCheck` does.

**A-13: unmet response with no involved automations.**
Decided (amended to the minimal version): `unmetResponse = { openedAtStep, deadline, required, stateAtDeadline, responders }` for every Response violation, whether or not `involvedAutomationIds` is empty. `openedAtStep` is the step after which the trigger condition became true for the window whose deadline is the violation time. `responders` are the IR automations with a service action that can write the required state to the required entity (the simulator's `serviceTargetState` mapping; `toggle` counts). Each responder gets exactly one of three verdicts over the window: "never triggered", "condition failed" or "ran", with the step it refers to. No other verdict exists: whether a run wrote the state in time, or wrote it and was undone, is not analysed. With no responders the text is "No automation here sets `lock.front_door` to locked." The explanation names automations but does not change `Finding.involvedAutomationIds`.

**A-14: the forbidden-words property and user text.**
Entity ids, aliases, automation ids, sentences and opaque reasons are user text and can contain any word ("lock.safe_room"). Proposed default: the property masks every inserted user string, then checks case-insensitively, on word boundaries, that the remaining template text contains none of "safe", "safety", "prove", "proves", "proven", "guarantee", "guaranteed".

**A-15: where it runs in the app.**
Not decided by M6, recorded for M8b. Proposed default: the worker annotates every finding after `explore` returns and posts the annotations next to the `InvestigationResult` (a protocol version bump, since `Finding` is frozen). M6 only guarantees structured-clone-safe output whose size grows linearly with the trace.

**A-16: tests and fixtures.**
Proposed default: example tests on the environment-model Lux_Loop_House (S1, the roadmap exit criterion), the S2 `single` and `restart` and S3 golden traces in `fixtures/semantics/`, the Hollow House findings at seed 42 (lux loop and hallway premature-off), and hand-built houses for a Response with no responder, a Response whose responder's condition failed, a restart, a manual toggle and a light in two areas. Property tests with fast-check on generated houses (reusing the env and sim generators) for: determinism; trigger text names an entity that changed at or before the step; lux values match every `SensorReport` for `reportIntervalMs ≥ 1`; condition re-evaluation matches the recorded results; no forbidden words; one annotation per step with matching index and time. Amended: one golden annotation file covers both Hollow House P0 findings at seed 42 (the lux-loop poltergeist and the hallway phantom), written only with `UPDATE_GOLDEN=1` like the other goldens. These two findings are annotated and checked first; the other fixtures and the properties follow.

## Glossary

- **Annotator**: `annotateCounterexample` and the code in `packages/engine/src/annotate/` described here.
- **Trace**: `counterexample.trace`. **Step i**: `trace[i]`.
- **Annotation**: the `TraceAnnotation` the Annotator returns. **Step_Annotation i**: `annotation.steps[i]`.
- **Initial_States**: `snapshot().states` of a simulator created from the inputs, before any command (A-02).
- **States_Before(i)**: the Initial_States with the `effect` of every step `j < i` applied in order. **States_After(i)**: States_Before(i) with step i's `effect` applied.
- **Level(area, i)**: the `level` of the last `SetAmbient` env step for that area id among steps `j ≤ i`, or none.
- **Modelled_Lux(area, states, level)**: `areaLux(area, level, states, assumptions)` from `src/env/lux.ts`, or `null` when it returns `undefined` or the environment model is disabled.
- **Area_Of(light)**: every layout area whose `lights` list the entity, in layout order. **Area_Of(sensor)**: the first layout area whose `luxSensors` list it.
- **Automation_Step**: a step on channel `automation`. **Run_Write**: a state step whose `cause` is set; its automation step is `cause.causedByStep`.
- **Automation_Flip**, **Stimulus_Step**: as in `src/spec/timeline.ts`.
- **Report_Interval**: `counterexample.assumptions.reportIntervalMs`.
- **User_Text**: entity ids, state values, area ids and names, automation ids and aliases, house-spec sentences, opaque reasons and timer ids, all inserted verbatim.
- **Hollow_House_P0_Findings**: the two findings `explore` returns for `fixtures/samples/hollow-house/` with the default budget (seed 42): the poltergeist on `light.living_room` (Stability rule, lux loop) and the phantom on `light.hallway` (Invariant rule, `single`-mode premature off).

## Requirements

### Requirement 1: Annotate a counterexample

**User Story:** As the worker author, I want one pure function that turns a counterexample into an explanation, so that the UI shows engine facts instead of computing them.

#### Acceptance Criteria

1. THE Annotator SHALL export `annotateCounterexample({ ir, layout, counterexample, initialStates? })`, which returns `{ ok: true, annotation }` or `{ ok: false, error }` and never throws (A-01).
2. THE Annotator SHALL take the simulator seed from `counterexample.seed`, the assumptions from `counterexample.assumptions`, and the cascade bound and horizon from those assumptions.
3. IF the trace is empty, a step's `index` differs from its position, time decreases between consecutive steps, or `violation.stepIndex` is outside the trace, THEN THE Annotator SHALL return `{ code: "invalid_trace" }` with a message naming the first problem.
4. IF `createEnvironmentModel` or `createSimulator` rejects the inputs, THEN THE Annotator SHALL return `environment_rejected` or `simulator_rejected` carrying that error.
5. THE Annotator SHALL read the Initial_States from a fresh simulator built with the seed, layout, bounds and `initialStates` input, before any command, and SHALL return them as `annotation.initialStates` (A-02).
6. THE Annotator SHALL re-run `simulate` on `counterexample.commands` with the same seed, layout, bounds, `initialStates` and a fresh environment model, and IF the resulting trace is not deep-equal to the stored trace, THEN it SHALL return `{ code: "trace_mismatch", firstDifferentIndex }` and no annotation (A-03).

### Requirement 2: Output shape

**User Story:** As the M8b author, I want plain data aligned with the trace, so that the UI can switch from its own projection by array position.

#### Acceptance Criteria

1. THE Annotation SHALL have `version: 1`, `initialStates`, `steps`, `violation`, `notes`, and `unmetResponse` when the violated monitor is a `Response` (A-04).
2. THE Annotation SHALL contain exactly one Step_Annotation per step, in order, with the step's `index`, `time` and `channel`.
3. Every Step_Annotation SHALL have `line`, `what`, `lux` and `roomLux`, and SHALL have `automation`, `effect`, `report`, `edge`, `flips` and `violation` exactly when Requirements 4 to 10 call for them. Absent fields SHALL be omitted, not set to `undefined`.
4. THE Annotation SHALL contain only strings, finite numbers, booleans, `null`, arrays and plain objects, so that `JSON.parse(JSON.stringify(a))` and `structuredClone(a)` are deep-equal to `a`.
5. WHEN `annotateCounterexample` is called twice with deep-equal inputs, THE Annotator SHALL return deep-equal results (REQ-S1, PB-3).

### Requirement 3: What happened at each step

**User Story:** As a user replaying a ghost, I want every step to say what happened in words, so that I can follow the story without reading raw events.

#### Acceptance Criteria

1. WHEN step i is an env step, THE Step_Annotation SHALL have `what: { kind: "env_command", command }`.
2. WHEN step i is a `SensorReport`, THE Step_Annotation SHALL have `what: { kind: "sensor_report", entityId, value }` and a `report` (Requirement 7).
3. WHEN step i is a state step, THE Step_Annotation SHALL have `what: { kind: "state_change" }` and an `effect` (Requirement 5).
4. WHEN step i is an Automation_Step, THE Step_Annotation SHALL have `what: { kind: "automation" }` and an `automation` (Requirement 4).
5. WHEN step i is a timer step, THE Step_Annotation SHALL have `what: { kind: "timer", timerId, timer }`, where `timer` is a `for:` wait expiry (an Automation_Step at the same time has `causedByStep = i`), the end of a `delay` (the next step at the same time is a Run_Write whose automation step is earlier than i), or `unclassified` (A-10).

### Requirement 4: Automation steps

**User Story:** As a user, I want to see which trigger matched, how each condition came out and what the run did, so that I can tell a trigger from a consequence (MWP-8, REQ-U1).

#### Acceptance Criteria

1. THE `automation` field SHALL carry `automationId`, the automation's alias or `null`, `mode`, `modeApproximated`, `triggerIndex`, `recordedTriggerDescription` (the stored `triggerDescription`), `outcome` (the stored `runOutcome`), `outcomeText`, `causedByStep` or `null`, and `writes`: the indexes of the Run_Writes whose `causedByStep` is i, in order.
2. WHEN the matched IR trigger is `state`, THE `triggerText` SHALL name the entity and its old and new state from the step's event, plus the trigger's `from`/`to` when set (A-07).
3. WHEN the matched IR trigger is `numeric_state` and the step's event is a `StateChanged`, THE `triggerText` SHALL say "crossed above A" (only `above`), "crossed below B" (only `below`) or "entered the range above A and below B" (both), followed by the new value (A-07).
4. WHEN the step's event is a `TimerFired` (a `for:` wait expiry), THE `triggerText` SHALL name the waited entity and the `for:` duration. The entity SHALL be taken from the recorded description's fixed `<kind> <entityId> held for <n> ms` form, SHALL be one of the trigger's `entityIds`, and SHALL have a state step at time `t − n` before step i; otherwise the text SHALL be the recorded description and a note SHALL say why.
5. WHEN the matched trigger is opaque, THE `triggerText` SHALL say an unmodelled trigger with its reason fired through the explorer's `FireOpaque` command, and `triggerEntityId` SHALL be `null`. For every other trigger `triggerEntityId` SHALL be the entity the text names.
6. THE `conditions` list SHALL contain every leaf of the automation's IR conditions in the simulator's left-to-right order, each with `path`, `text`, `evaluated`, `passed` (`null` when not evaluated), `observed` (the leaf entity's state in States_Before(i), or `null`) and `recordedDescription` (A-08).
7. THE Annotator SHALL pair evaluated leaves with the stored `cause.conditions` by walking the condition tree with the simulator's short-circuit rule (temporal-simulator R-38), using the stored results to decide where each `and`, `or`, `not` and the top-level list stopped. Opaque leaves SHALL keep their stored result.
8. THE Annotator SHALL recompute each evaluated `state` and `numeric_state` leaf on States_Before(i) with the simulator's own rules (`inRange` for `numeric_state`, membership for `state`, absent as `""`). IF the pairing leaves entries unmatched, or a recomputed result differs from the stored one, THEN `conditionsExact` SHALL be `false`, the list SHALL fall back to the stored descriptions with `observed: null`, and a note SHALL name the step.
9. THE `outcomeText` SHALL be "run started", "restarted: the previous run was stopped (mode: restart)", "ignored: already running (mode: single)" (with "mode: queued, simulated as single" or "mode: parallel, simulated as single" when `modeApproximated`), or "did not run: condition N failed" with N the 1-based position of the failing top-level condition in the automation's `conditions` list (A-09).
10. THE Annotator SHALL NOT parse `triggerDescription` except as Criterion 4 states.

### Requirement 5: State changes and their causes

**User Story:** As a user, I want every state change to say who or what caused it, so that the chain has no gaps.

#### Acceptance Criteria

1. THE `effect` field SHALL carry the step's `entityId`, `old`, `new` and a `cause`.
2. WHEN the step has a `cause`, THE `effect.cause` SHALL be `{ kind: "automation", automationId, automationStep }` with `automationStep = cause.causedByStep`.
3. WHEN the step has no `cause`, THE `effect.cause` SHALL be `{ kind: "environment", step: j }` with j the largest index below i whose step is on channel `env` or `sensor` and has the same time, or `{ kind: "none" }` when there is no such step (A-06; temporal-simulator "Causal data for M6").
4. WHEN the step is a Run_Write, THE Step_Annotation SHALL have `edge: { automationId, fromEntityId, toEntityId }`, where `toEntityId` is the changed entity and `fromEntityId` is the `triggerEntityId` of its automation step (Requirement 4.5), or `null`.

### Requirement 6: Modelled room lux

**User Story:** As a user, I want to see how the room's light level moved, so that I can see the light feed its own sensor.

#### Acceptance Criteria

1. THE Annotator SHALL compute every lux value with `areaLux` from `src/env/lux.ts` and SHALL contain no other implementation of the lux formula.
2. WHEN step i is a state step on a light, THE `lux` list SHALL hold one `{ areaId, before, after }` entry per area in Area_Of(light), in layout order, with `before` = Modelled_Lux on States_Before(i) and Level(area, i), and `after` = Modelled_Lux on States_After(i) and Level(area, i) (A-05).
3. WHEN step i is a `SetAmbient` env step for an area in the layout, THE `lux` list SHALL hold one entry for that area (the first layout area with that id), with `before` using Level(area, i − 1) and `after` using the new level.
4. For every other step THE `lux` list SHALL be empty.
5. THE `roomLux` field SHALL map every layout area id (first occurrence) to Modelled_Lux on States_After(i) and Level(area, i).
6. WHILE an area has no `SetAmbient` at or before step i, its lux values SHALL be `null`.
7. WHEN `assumptions.environmentEnabled` is false, every lux value SHALL be `null` and `notes` SHALL say the environment model was off for this trace.

### Requirement 7: Sensor reports

**User Story:** As a user, I want each sensor report tied to the light change it reflects and its delay, so that I can see the feedback path through the room.

#### Acceptance Criteria

1. THE `report` field SHALL carry `sensorId`, `areaId` (Area_Of(sensor), or `null`), `value`, `modelledLux`, `matches`, `exact`, `reflectsSteps` and `delayMs`.
2. WHEN Report_Interval is at least 1 ms, THE `modelledLux` SHALL be Modelled_Lux computed from the Initial_States, the effects and the `SetAmbient` steps with time strictly before the report's time T, and `exact` SHALL be `true` (environment-model design, "Same-instant behaviour and the trace").
3. WHEN Report_Interval is at least 1 ms, THE `reflectsSteps` SHALL list, in order, the steps at time `T − Report_Interval` whose `lux` entry for the sensor's area has `before !== after`, and `delayMs` SHALL be Report_Interval.
4. THE `matches` field SHALL be `true` exactly when `modelledLux === value` and `reflectsSteps` is not empty. WHEN it is `false`, the line SHALL say the report cannot be traced to a modelled change and give the modelled value; nothing SHALL be corrected or hidden.
5. WHEN Report_Interval is 0, THE `report` SHALL use the lux-changing steps at time T with an index below i, SHALL set `exact: false`, and `notes` SHALL say the link is approximate for a zero report interval.
6. WHEN the sensor is in no layout area, `areaId`, `modelledLux` and `delayMs` SHALL be `null` and `matches` `false`.

### Requirement 8: Flip counts

**User Story:** As a user watching the twin's counter, I want it to count flips the way the finding counts them, so that the number on screen matches the rule.

#### Acceptance Criteria

1. WHEN the violation comes from a Stability monitor, THE `flips` field SHALL be present on every step with `{ source: "stability", entityId, count, limit: maxFlips, windowMs }`, where `count` is the number of Automation_Flips of the entity with time in `(t_i − windowMs, t_i]` among steps `j ≤ i`.
2. WHEN the violation comes from the built-in oscillation monitor (not the loop check), THE `flips` field SHALL be present on every step with `{ source: "oscillation", entityId, count, limit: OSCILLATION_MAX_FLIPS, windowMs: OSCILLATION_WINDOW_MS }`, where `count` is the number of Automation_Flips of the entity among steps `j ≤ i` after the last Stimulus_Step at or before i, with time in `(t_i − OSCILLATION_WINDOW_MS, t_i]`. The entity is the `effect.entityId` of the violation step.
3. WHEN the violation comes from the loop check (`isLoopCheckViolation`), THE `flips` field SHALL be present on every step with `{ source: "loop_check", entityId, count, limit: LOOP_CHECK_MIN_FLIPS − 1, windowMs: null, runs }`, where `count` is the number of Automation_Flips of the entity among steps `j ≤ i` after the last Stimulus_Step at or before i, with no time window, and `runs` is the number of distinct runs among them, keyed as `createLoopCheck` keys them (amended A-12).
4. For Invariant, Response and runaway violations THE `flips` field SHALL be absent.

### Requirement 9: Why the rule is violated

**User Story:** As a user, I want the violating step to show the broken sentence and the numbers that break it, so that I understand the verdict without counting.

#### Acceptance Criteria

1. THE `annotation.violation` SHALL carry `source` (`stability`, `oscillation`, `loop_check`, `invariant`, `response` or `runaway`), `sentence`, `stepIndex`, `time`, `entityId` (or `null`), `anchorStep` (or `null`) and `why`. The Step_Annotation at `stepIndex` SHALL have `violation: { sentence, why }`.
2. WHEN `source` is `stability`, THE `why` SHALL be "flip N of M allowed in D", with N the Stability count at the violation step (Requirement 8.1), M `maxFlips` and D the window as the house-spec printer writes it, in lower case. For the Hollow House rule this reads "flip 11 of 10 allowed in 1 minute".
3. WHEN `source` is `oscillation`, THE `why` SHALL give the count, the limit of 4 in 1 minute, and the last Stimulus_Step before the run of flips, or say there was none.
4. WHEN `source` is `loop_check`, THE `why` SHALL give the count since the last outside command (naming that step, or saying there was none), the number of separate runs, and that this check has no time window.
5. WHEN `source` is `invariant`, `anchorStep` SHALL be the last step at or before `stepIndex` that put the forbidden entity into the forbidden state (the anchor `involvedAutomations` uses), and THE `why` SHALL name the guard, the forbidden entity and state, the anchor step and its time, the tolerance, and that the deadline passed at `violation.time`.
6. WHEN `source` is `response`, THE `why` SHALL name the required entity and state, the window length, the step that opened the window, and the entity's state at the deadline (Requirement 10).
7. WHEN `source` is `runaway`, THE `why` SHALL name the cascade bound, the instant, and the automations whose run was started or restarted at that instant, in order of first start.

### Requirement 10: Unmet response

**User Story:** As a user whose door stayed unlocked, I want to know which automations could have locked it and what happened to each, including when the finding lists no automation (explorer design note for M6).

#### Acceptance Criteria

1. WHEN the violated monitor is a `Response`, THE Annotation SHALL have `unmetResponse: { openedAtStep, openedAt, deadline, required, stateAtDeadline, responders, text }`, whether or not the finding's `involvedAutomationIds` is empty (amended A-13).
2. THE `deadline` SHALL be `violation.time` and `openedAt` SHALL be `deadline − withinMs`. THE `openedAtStep` SHALL be the first step at time `openedAt` after which the monitor's trigger condition (evaluated with `evalCondition` from `src/spec/`) is true while before it, it was false, with the Initial_States as the starting truth; `null` with a note when no such step exists.
3. THE `stateAtDeadline` SHALL be the required entity's state after the last step with time at or before the deadline, or `null` when it has none.
4. THE `responders` SHALL list, in IR order, every automation with a service action whose `entityIds` include the required entity and whose service can produce the required state under the simulator's `serviceTargetState` mapping; a `toggle` counts for `on` and `off`.
5. Each responder SHALL have exactly one `verdict` from `never_triggered`, `condition_failed` and `ran`, decided from its Automation_Steps with index above `openedAtStep` and time at or before the deadline: `ran` if any has outcome `started`, `restarted` or `ignored_already_running`; else `condition_failed` if any has outcome `skipped_conditions_failed`; else `never_triggered`. THE responder SHALL carry the first step that gives its verdict (`null` for `never_triggered`) and a one-line `text` that includes the recorded outcome for `ran` and the failed condition for `condition_failed`.
6. THE Annotator SHALL NOT report whether a run wrote the required state in time, or whether a write was undone.
7. WHEN there are no responders, THE `text` SHALL say that no automation in these automations sets the required entity to the required state.
8. THE Annotator SHALL NOT change `Finding.involvedAutomationIds` or any other frozen value.

### Requirement 11: One-line explanation

**User Story:** As a screen-reader user, I want one sentence per step that carries the step's facts, so that the list alone tells the story (05 accessibility, MWP-8 aria-live).

#### Acceptance Criteria

1. THE `line` of every step SHALL be built from fixed English templates and the step's annotation fields, with no LLM and no randomness (A-11).
2. THE `line` SHALL contain no markup. User_Text SHALL appear verbatim; an automation SHALL be named by its alias in double quotes when it has one, else by its id.
3. THE `line` of an Automation_Step SHALL contain its `triggerText`, a condition summary and its `outcomeText`.
4. THE `line` of a state step SHALL say what changed and who or what caused it, and SHALL include the room lux change for each `lux` entry that has a number.
5. THE `line` of a sensor report SHALL give the value and, when `matches` is true, the delay and the reflected step.
6. THE `line` of the violating step SHALL end with the violation's `why`.
7. Durations SHALL be written as the house-spec printer writes them, in lower case. Times SHALL be written in seconds. Lux values SHALL be written with `String(n)`.
8. Step references in text SHALL be 1-based ("step 7" is `trace[6]`), as the UI numbers its rows. Index fields stay 0-based.

### Requirement 12: Wording

**User Story:** As the product owner, I want the explanation to follow the claims policy, so that no step over-claims.

#### Acceptance Criteria

1. With User_Text removed, the Annotation's text fields SHALL NOT contain, case-insensitively as whole words, "safe", "safety", "prove", "proves", "proven", "guarantee" or "guaranteed" (A-14).
2. THE Annotator's source SHALL NOT contain those words in string literals.
3. Text about lux SHALL describe it as modelled, and text about order at one instant SHALL NOT present it as Home Assistant behaviour.

### Requirement 13: Boundaries and purity

**User Story:** As an engine developer, I want the annotator to follow the engine's rules, so that it runs in the worker and stays deterministic.

#### Acceptance Criteria

1. Code SHALL live in `packages/engine/src/annotate/` and tests in `packages/engine/test/annotate/`.
2. THE feature SHALL NOT change `src/types.ts`, `src/sim/`, `src/env/`, `src/spec/`, `src/explore/` or `apps/web/`. The only other edit SHALL be a re-export block in `packages/engine/src/index.ts`.
3. `src/annotate/` SHALL NOT use `Date.now`, `Math.random`, `performance`, DOM or network APIs, `throw`, `try` or `catch`.
4. THE public entry point SHALL export `annotateCounterexample`, `ANNOTATION_VERSION` and the annotation types.

### Requirement 14: Properties

**User Story:** As a reviewer, I want the claims about the annotation checked on generated houses, so that they hold beyond the fixtures.

#### Acceptance Criteria

1. Determinism: for generated houses, command lists and seeds, two annotations of the same counterexample are deep-equal (Requirement 2.5).
2. Trigger entity: for every Automation_Step with a non-opaque trigger, `triggerEntityId` is non-null, appears in `triggerText` and `line`, and some step `j ≤ i` has an `effect` on that entity.
3. Lux agreement: for generated runs with Report_Interval at least 1 ms, every `report` has `matches: true` and `modelledLux === value`, and the `after` value of the last reflected step's entry for the area equals `value`.
4. Conditions: for generated runs, every Automation_Step has `conditionsExact: true`.
5. Wording: Requirement 12.1 holds for every generated annotation, with User_Text masked.
6. Shape: Requirements 2.2 and 2.4 hold for every generated annotation.
7. Flip counting: on generated traces, the counts of Requirement 8 equal a brute-force reference count at every step.
8. Mismatch: changing one field of one stored step makes the Annotator return `trace_mismatch` at that index or earlier.
9. Each property uses `fcConfig` and logs the seed and path on failure.

### Requirement 15: Fixture examples

**User Story:** As the M6 owner, I want the roadmap's exit criterion and each step kind checked on known traces.

#### Acceptance Criteria

1. S1: on the environment-model Lux_Loop_House trace, every step has its "why" data: automation steps their trigger and conditions, state steps their cause, sensor reports their reflected step (08, M6 exit criterion).
2. S2: on the `single` and `restart` traces, the re-trigger shows "ignored: already running (mode: single)" and "restarted: the previous run was stopped (mode: restart)", and the timer step is classified as the end of a `delay`.
3. S3: on the `for:` trace, the automation step's trigger text names the door entity and the 5-second `for:`, and its timer step is classified as a `for:` wait expiry.
4. Hand-built houses cover: a Response with no responder; a Response whose responder's condition failed; a Response whose responder ran; a manual toggle; a light listed in two areas; a nested `or` condition with short-circuit; a zero report interval.
5. Each example states in its title that the trace is Hauntproof output, not an HA result.

### Requirement 16: Hollow House P0 findings first

**User Story:** As the demo owner, I want the two ghosts the demo shows fully annotated and pinned by a golden file before anything else, so that the replay drawer can switch to engine data early.

#### Acceptance Criteria

1. THE implementation SHALL deliver, before any criterion of Requirements 10, 14 and 15, the parts of Requirements 1 to 9, 11, 12 and 13 that the Hollow_House_P0_Findings need, and the golden file and tests of this requirement.
2. A test SHALL run `explore` on `fixtures/samples/hollow-house/` with the default budget (seed 42), annotate both Hollow_House_P0_Findings, and compare the result with `fixtures/golden/hollow-house.annotations.json`.
3. THE golden file SHALL be written only when `UPDATE_GOLDEN=1` is set, from real engine output, with the label "Hauntproof output, not an HA result", the inputs (fixture, budget, seed) and, per finding, its `id`, `involvedAutomationIds`, counterexample seed and commands, and the full annotation of every step. Without the flag a missing or different file SHALL fail the test.
4. For the lux-loop finding the test SHALL also assert: the violating step's `why` is "flip 11 of 10 allowed in 1 minute"; every `report` has `matches: true` and `delayMs` 2000; the first motion-triggered Automation_Step shows the `numeric_state sensor.living_room_lux below 50` condition failing with observed `unknown`; every light step's `lux` entry for `living_room` moves between 5 and 355.
5. For the hallway finding the test SHALL also assert: the timer step is classified as the end of a `delay` in `hallway-motion-light`; the violating step's `why` names `binary_sensor.hallway_motion` on, `light.hallway` off since the anchor step, the 5-second tolerance and the deadline at 65 s; `lux` values for `hallway` are `null` because the trace has no `SetAmbient` for it.
6. Every step of both findings SHALL have a non-empty `line`, and every Automation_Step `conditionsExact: true`.

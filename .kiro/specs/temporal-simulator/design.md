# Design Document: Temporal Simulator (M2)

## Semantics Register

This register comes first because the simulator is only as trustworthy as its list of guesses. Every place where the simulator's behaviour is not a documented Home Assistant (HA) fact is listed here, with its status, the decision, the reason, the fixture that will check it against real HA, and the file where it is isolated.

Status labels:

- **Verified**: stated in the HA documentation cited in `.kiro/steering/ha-semantics.md`.
- **Verified (HA source)**: read from HA source at the commit cited under "Source citations" below, not yet run against real HA.
- **Inferred**: a reading of the documentation that is not stated outright. It stays inferred until a real-HA scenario has run.
- **Assumption**: a modelling choice with no HA documentation behind it. It is disclosed, never presented as an HA fact.
- **Bound**: a Hauntproof limit with no HA counterpart.

No HA scenario has been run yet (`fixtures/semantics/README.md` is a placeholder). Nothing in this register may be upgraded to "agrees with HA" until `validation/REPORT.md` has real output for it.

### Source citations

The rows marked "Verified (HA source)" come from these files in `home-assistant/core`, branch `dev`, read on 2026-11-30 at commit `e8ded26fca255866f03899bc0e75f8c372c18ff9`:

- [`homeassistant/components/automation/entity.py`](https://github.com/home-assistant/core/blob/e8ded26fca255866f03899bc0e75f8c372c18ff9/homeassistant/components/automation/entity.py), `AutomationEntity.async_trigger`. On current `dev` this logic is no longer in `automation/__init__.py`, which imports `AutomationEntity` from `.entity`.
- [`homeassistant/helpers/script.py`](https://github.com/home-assistant/core/blob/e8ded26fca255866f03899bc0e75f8c372c18ff9/homeassistant/helpers/script.py), `Script.async_run`.
- [`homeassistant/components/homeassistant/triggers/state.py`](https://github.com/home-assistant/core/blob/e8ded26fca255866f03899bc0e75f8c372c18ff9/homeassistant/components/homeassistant/triggers/state.py), `async_attach_trigger`, `state_automation_listener`, `_check_same_state`.
- [`homeassistant/helpers/event.py`](https://github.com/home-assistant/core/blob/e8ded26fca255866f03899bc0e75f8c372c18ff9/homeassistant/helpers/event.py), `async_track_same_state`, `process_state_match`.

The `numeric_state` rows come from these files at the same commit:

- [`homeassistant/components/homeassistant/triggers/numeric_state.py`](https://github.com/home-assistant/core/blob/e8ded26fca255866f03899bc0e75f8c372c18ff9/homeassistant/components/homeassistant/triggers/numeric_state.py), `async_attach_trigger`, `armed_entities`, `state_automation_listener`, `check_numeric_state_no_raise`.
- [`homeassistant/helpers/condition/conditions.py`](https://github.com/home-assistant/core/blob/e8ded26fca255866f03899bc0e75f8c372c18ff9/homeassistant/helpers/condition/conditions.py), `async_numeric_state`. `helpers/condition` is now a package, not a single `condition.py` module.

Read from the `dev` branch. The validation harness uses the `stable` image; S2 to S5 and S6a–S6e still check behaviour against real HA. A source reading is not a test result.

### Part 1: Ordering assumption A-ORD and the separate assumptions A-ORD-2 and A-ORD-3

**Status: Assumption.** HA documents no ordering for cascades. A-ORD, A-ORD-2 and A-ORD-3 must never be described as HA facts, in code comments, UI text, the README or the video.

A-ORD is exactly the three rules of `docs/planning/03` §3.2:

- **(a) Immediate state application.** When an action (or an environment command, or a sensor report) changes an entity, the new state is written to the state map at once, at the current virtual instant. Any later condition check in the same run or in another run sees the new value.
- **(b) FIFO enqueue.** The write enqueues one `StateChanged` event at the current instant with the next sequence number, so same-instant events are processed in the order they were produced (queue key `(time, seq)`).
- **(c) Runs start in queue order.** A run starts when the `StateChanged` (or `TimerFired`) event that triggers it is dequeued.

Two further assumptions are separate from A-ORD and have their own ids:

- **A-ORD-2: inline execution.** A run executes synchronously up to its first non-zero `delay`. Once started, it applies all its actions until it reaches a non-zero `delay` or ends. No other queued event is processed in between.
- **A-ORD-3: IR-order tie-break.** If one event matches several triggers, the runs start in IR order: automation index ascending, then trigger index ascending.

Consequences:

- A run that turns on two lights makes both changes visible before any trigger reacts to either (A-ORD (a) together with A-ORD-2). HA runs actions as asynchronous tasks, so real interleaving may differ.
- In a zero-delay loop (A writes, B reacts, A reacts, ...) events are processed breadth-first. The cascade bound counts that same-instant chain. A different ordering can change which automation is blamed first but not whether a zero-delay cycle exists.
- A same-instant timer and a same-instant state change are ordered by `seq`, not by kind (A-ORD (b)).
- Traces, findings and counterexamples are conditional on A-ORD, A-ORD-2 and A-ORD-3. `Assumptions.ordering` stays the frozen value `"A-ORD-fifo"`. The `AOrdFifo` policy it names also implies A-ORD-2 and A-ORD-3, so the Assumptions drawer and exported reports must print all three as assumptions.

How it is isolated and made swappable:

- All ordering decisions live in **one module**, `packages/engine/src/sim/ordering.ts`, behind the `OrderingPolicy` interface (see Components). The simulator never compares `seq` values or sorts matches anywhere else.
- `OrderingPolicy` covers two decisions: the queue key for a new event (A-ORD (b)) and the order of simultaneous trigger matches for one event (A-ORD-3). `ordering.ts` exports `AOrdFifo` (default) and tests may inject a deliberately different policy (for example LIFO) to show which findings depend on these assumptions. `Assumptions.ordering` is a frozen type with the single value `"A-ORD-fifo"`, so the shipped app offers only `AOrdFifo`.
- State-write timing (A-ORD (a)) is isolated in the single function `commitWrite` in `simulator.ts`. Changing it to deferred application is a one-function change, but it is not a runtime option.
- A-ORD-2 is isolated in `advanceRun` in `simulator.ts`.
- S1 to S3 test end-to-end timing that depends on A-ORD, not A-ORD itself: same-instant order is not observable at the ±1 s real-HA tolerance. Any mismatch is reported and classified (our bug, our assumption, or HA nondeterminism). It is not removed from the results.

### Part 2: Register of inferred and assumed semantics

| ID | Item | Status | Decision | Why | Tested against real HA by | Isolated in |
|---|---|---|---|---|---|---|
| R-01 | `state` trigger `from`/`to` matching | Verified | Fires on a transition whose old state is in `from` (if given) and new state is in `to` (if given). `from` given and old state absent never matches (R-33). | HA docs for the state trigger. | S1, S2, S3 exercise `to` | `sim/triggers/stateTrigger.ts` |
| R-02 | Attribute-only changes | Verified in HA, **not modelled here** | The simulator has no attribute events. `attributes` is always `{}`. The HA rule (ignored when `from`/`to` is set) holds trivially. A `state` trigger with neither `from` nor `to` would fire on attribute changes in HA but cannot in the simulator. The parser makes a `state` or `numeric_state` trigger with an `attribute:` key Opaque (reason `<type> trigger with attribute`), so it is listed in the coverage panel and fires only through `FireOpaque` (R-23). | Attributes are outside the P0 entity model. Disclosed in the coverage and assumptions text. | None. Known limitation. | `sim/store.ts` (attributes field fixed to `{}`); `parse/triggers.ts` (an `attribute:` key makes the trigger Opaque) |
| R-03 | Setting a state to its current value | Verified | No `StateChanged` event, no trace step. | HA docs: triggers react to changes. | S2 under `restart`: the light's `turn_on` at t7, when the light is already on | `commitWrite` in `sim/simulator.ts` |
| R-04 | `state` + `for`: how waits start and end | Verified (HA source) for `to` set, with or without `from`, including `from: x, to: [a, b]` with a → b. Inferred: the order in which HA calls the trigger listener and an old wait's cancel listener for the same event. | Every matching transition starts a new wait with a hold predicate. With `to` set, or with neither `from` nor `to`, the wait holds while the entity keeps the state that started it (`stays`). With only `from` set, see R-34. On each `StateChanged`, every pending wait on that entity whose predicate fails is cancelled. Starting a wait never cancels another one. Results: `to: [a, b]` without `from`, a → b: the old wait is cancelled and a new one starts (a restart). `from: x, to: [a, b]`, a → b: the old wait is cancelled and none starts, because old state a is not in `from`. | HA source: `state_automation_listener` returns early unless both `from` and `to` match. On a match with `for` it starts a new `async_track_same_state` wait and stores it in `unsub_track_same[entity]`, overwriting the entry without cancelling the old wait. Each wait cancels itself when `_check_same_state` fails on a later change (state.py, event.py). The listener order does not change the outcome in this model, because a new wait's predicate always holds for the state that started it. | S3 (cancel part) | `sim/triggers/stateTrigger.ts`, `sim/triggers/waitHold.ts`, `sim/timers.ts` |
| R-05 | `state` + `for`, single `to` state: leave and return restarts the timer | Verified (HA source) | Leaving cancels the wait. Returning starts a fresh wait of the full `for` duration. S3 expects a fire at t9, not t5. | HA source: leaving fails the wait's hold check (`_check_same_state`), and returning is a new matching transition that starts a new wait (state.py). S3 remains the real-HA check. | **S3** | `sim/triggers/stateTrigger.ts`, `sim/triggers/waitHold.ts` |
| R-06 | `state` + `for` with neither `from` nor `to` | Verified (HA source) | Every state change matches and starts a new wait that holds while the entity keeps the new state. The previous wait fails its hold on the same change and is cancelled. Net effect: the timer restarts on every change. | HA source: with neither set, both matchers accept any state (`MATCH_ALL`), and the hold check compares against the new state (state.py, event.py). HA also fires on attribute-only changes here. Attributes are not modelled (R-02). | S6a (P1, M9) | `sim/triggers/stateTrigger.ts`, `sim/triggers/waitHold.ts` |
| R-07 | Multi-entity triggers with `for` | Verified (HA source) | Each wait belongs to one `(automation, trigger, entity)` and tracks only that entity. A change of one entity never affects waits on another. | HA source: `unsub_track_same` and `period` are keyed by entity, and each `async_track_same_state` wait tracks only its own entity (state.py, event.py). | S6b (P1, M9) | `sim/timers.ts` (wait index) |
| R-08 | `numeric_state` fires only on crossing | Verified (HA source) | Crossing is defined by an armed flag per `(automation, trigger, entity)`, not by the event's old state. Each new state is classified by `classifyNumeric` (R-40) as `match`, `no_match` or `error`. `no_match` (out of range, `unknown`, `unavailable`) arms the entity. `match` on an armed entity disarms it and fires (or starts a wait with `for`, R-11). `match` on a disarmed entity does nothing, so there is no fire while the value stays in range. `error` leaves the flag unchanged and does nothing else. The old value is never read. | HA source: `async_attach_trigger` keeps an `armed_entities` set per trigger. `state_automation_listener` arms, disarms and fires from the classification of the new state only, and never looks at the old value (numeric_state.py). | S4 (P1). S1 exercises crossing indirectly. | `sim/triggers/numericTrigger.ts`, armed table in `sim/simulator.ts` |
| R-09 | `numeric_state` initial state and non-numeric values | Verified (HA source) | Initial states emit no event. The armed table is initialised in `createSimulator` from the initial state store, as if the trigger attached at t = 0: an entity is armed if and only if its initial state classifies as `no_match`. So a start-up value already in range does not fire, and the trigger fires only after the value has left the range and come back. `unknown` and `unavailable` arm, so the first in-range value after them fires. Other non-numeric values (`error`, for example `"abc"`) leave arming unchanged, so the first in-range value after `"abc"` fires only if the entity was armed before `"abc"`. An initial `"abc"` (set through `initialStates`) is not armed. In HA a missing entity at attach is not armed, so its first in-range value does not fire. In the simulator this case does not arise: every trigger entity is in the state store from t = 0 (R-26 defaults, sensors default to `unknown`, which arms). | HA source: at attach an entity is armed only if the check returns False. If it is in range, or the check raises (missing entity, non-numeric value such as `"abc"`), it is not armed and a warning is logged. On a state change where the check raises, the listener logs a warning and returns without touching `armed_entities` (numeric_state.py, conditions.py). | S4 (P1) covers in-range start. S6c (P1, M9) is still useful to check non-numeric handling against real HA. | `sim/triggers/numericTrigger.ts`, `createSimulator` in `sim/simulator.ts` |
| R-10 | `numeric_state` thresholds | Verified (HA source) for constant thresholds | A value is rejected (`no_match`) if `below` is set and `v >= below`, or `above` is set and `v <= above`. Otherwise it matches. For ordinary numbers this is strict `<` and `>`, so a value equal to a threshold does not match. NaN fails both comparisons, so it is never rejected and matches (R-40). | HA source: `async_numeric_state` compares the parsed value with constant `below` and `above` thresholds, strictly (conditions.py). | S4 (P1) | `sim/numeric.ts` (`classifyNumeric`) |
| R-11 | `numeric_state` with `for` | Verified (HA source) | `match` on an armed entity disarms it and starts a wait instead of firing. The wait's hold is `in_range`: it holds if and only if the current state classifies as `match`. Leaving the range, `unknown`, `unavailable` or an `error` value cancels the wait. In-range changes do not restart it: the entity is disarmed, so matching does nothing, and the hold still holds. The wait fires at `start + for`. Waits for the same key cannot overlap: a new wait needs the entity to be re-armed, re-arming needs a `no_match` value, and that value also cancels the old wait. After an `error` cancels a wait, the entity stays disarmed, so the next in-range value starts no new wait unless a `no_match` value re-armed it first. | HA source: with `for`, the listener starts an `async_track_same_state` wait whose hold check is `check_numeric_state_no_raise`, which treats an error as False (numeric_state.py, event.py). | S6d (P1, M9) | `sim/triggers/numericTrigger.ts`, `sim/triggers/waitHold.ts` |
| R-12 | Conditions evaluated once at trigger time | Verified | Conditions are evaluated once when the trigger matches and never again during the run. | HA docs. | S1 (condition: motion on and lux < 50) | `sim/conditions.ts`, `handleFire` |
| R-13 | Conditions of a `for` trigger are evaluated at expiry | Verified (HA source) | "Trigger time" for a `for` trigger is the instant the timer fires, not when the wait started. This holds for `state` and `numeric_state` triggers. | HA source: at expiry `state_for_listener` calls `call_action`, which calls the automation's `async_trigger`, where conditions are checked (state.py, entity.py). The `numeric_state` wait also calls `call_action` at expiry, which runs `async_trigger` (numeric_state.py). | S6e (P1, M9): S3 plus a condition that flips during the wait. | `handleFire` call from the `TimerFired` handler |
| R-14 | Condition check precedes mode check | Verified (HA source) | Order is: conditions, then mode. A failing condition under `single` is `skipped_conditions_failed` (HA: "failed_conditions"), never `ignored_already_running` (HA: "Already running", "failed_single"). Under `restart`, a failing condition leaves the previous run alone. | HA source: `AutomationEntity.async_trigger` runs `self._condition.async_check(...)` first. If it fails, it records "failed_conditions" and returns before `self.action_script.async_run(...)` is called (entity.py). The mode logic lives in `Script.async_run` (script.py): under `single` a running script logs "Already running" and records "failed_single"; under `restart` the new run is added and then `async_stop(spare=run)` stops the others. A failing condition never reaches that code. | **S5 (P1)** | `sim/modes.ts` |
| R-15 | `single`: re-trigger ignored | Verified | Outcome `ignored_already_running`, no state change. | HA docs ("Already running"). | **S2** | `sim/modes.ts` |
| R-16 | `restart`: stops the run including a pending `delay` | Verified | The run is stopped and its delay timer removed from the queue. A new run starts if conditions passed. | HA docs. | **S2** | `sim/modes.ts`, `sim/timers.ts` |
| R-17 | A stopped run executes no further action | Inferred | Cancellation is complete at the instant of the restart. No action from the old run runs afterwards (PB-6). | Consequence of R-16. HA's task cancellation is not instantaneous at the task level, but no later action is documented to run. | S2 | `sim/modes.ts` |
| R-18 | `delay` duration 0 | Verified (HA source) | No timer and no yield. The run continues to its next action inline, so a zero `delay` adds no trace step and no queue entry. What runs next follows A-ORD-2 (an assumption). | HA source: `_async_step_delay` returns at once for an empty delay (`if not delay: ... return`), script.py lines [1446–1457](https://github.com/home-assistant/core/blob/e8ded26fca255866f03899bc0e75f8c372c18ff9/homeassistant/helpers/script.py#L1446-L1457). | None. | `sim/actions.ts` (`stepAction`), `sim/duration.ts` |
| R-19 | `queued` / `parallel` | Assumption (approximation) | Simulated as `single`. The parser already sets `modeApproximated`. Findings involving them carry that caveat. | P0 scope. | None. Limitation disclosed. | `sim/modes.ts` (`effectiveMode`) |
| R-20 | Order of triggers matched by one event across automations | Assumption | IR order, automation then trigger. | HA gives no ordering. This is A-ORD-3. | None yet (same-instant order is not observable at the ±1 s real-HA tolerance) | `sim/ordering.ts` |
| R-21 | Run actions execute inline up to the first non-zero `delay` | Assumption | This is A-ORD-2. | Keeps the simulator deterministic without modelling async task interleaving. | S1, S2 | `sim/simulator.ts` (`advanceRun`) |
| R-22 | Order of same-instant timer vs state event | Assumption | By `seq` only. This follows from A-ORD (b): all event kinds share one FIFO queue. | No HA documentation. | None yet (same-instant order is not observable at the ±1 s real-HA tolerance) | `sim/ordering.ts` |
| R-23 | Opaque trigger | Design decision (not an HA claim) | Fires only through a `FireOpaque` command. Non-deterministic choice stays in the seeded command stream. | Over-approximation per architecture. | None (no HA counterpart). | `sim/simulator.ts` (`fireOpaque`) |
| R-24 | Opaque condition | Design decision | Resolved by a keyed seeded choice, recorded in `CausalLink.conditions`. | Over-approximation, replayable. | None. | `sim/seededChoice.ts`, `sim/conditions.ts` |
| R-25 | Opaque action | Design decision | No-op, plus a `SimWarning`. | Per architecture. | None. | `sim/actions.ts` |
| R-26 | Initial entity states | Assumption | Defaults by domain: `light`, `switch`, `input_boolean`, `binary_sensor` are `off`; `lock` is `unlocked`; `person` is `not_home`; everything else is `unknown`. `initialStates` overrides them. | HA entities have whatever the integration reports. A fixed default keeps runs reproducible. | The scenario configs set explicit initial states. | `sim/store.ts` (`defaultStateFor`) |
| R-27 | Environment command to entity mapping | Assumption | `Motion` sets every `motionSensors` entity of the area to `on`/`off`. `Door` sets the entity to `on` (open) or `off`. `Presence` sets `person.<name>` to `home`/`not_home`. `ManualToggle` flips `on`/`off`. | Layout carries the mapping. Binary sensors use `on`/`off` in HA. | S2, S3 use helpers that follow the same mapping. | `sim/commandResolver.ts` |
| R-28 | Service action semantics | Inferred | `turn_on` sets `on`, `turn_off` sets `off`, `toggle` sets `off` if the state is `on`, else `on`. `lock.lock` sets `locked`, `lock.unlock` sets `unlocked`. The service's domain decides the target value. Brightness is not modelled. | Standard HA behaviour for these entity domains. | S1, S2 | `sim/actions.ts` |
| R-29 | Write to an entity never seen before | Assumption | The entity is created with `old: null`. | Avoids silent drops. | None. | `commitWrite` |
| R-30 | Cascade bound: 1,000 events per virtual instant | Bound | Events are counted per virtual instant across `apply` calls. The counter resets only when the clock advances to a later instant. `Advance(0)`, and `Advance("to_next_timer")` with no live scheduled event (R-41), do not reset it. The event that would be number 1,001 at an instant is not processed. The simulator halts and reports a runaway. | REQ-S2 and 03 §3.2 ("1,000 events at the same instant"). HA has no such limit. | None (not an HA behaviour). | `sim/simulator.ts` (`drainInstant`, `advanceTo`) |
| R-31 | Horizon: 24 simulated hours | Bound | Time never advances past `horizonMs` from t=0. | Termination. | None. | `sim/simulator.ts` (`advanceTo`) |
| R-32 | Timers lost on reload or restart | Verified in HA, **not modelled** | The simulator has no reload event. | Out of scope. | None. | n/a |
| R-33 | Absent old state with `from` set never matches | Verified (HA source) | A transition from an absent entity (`old: null`) never matches a trigger that sets `from`. | HA source: `process_state_match` with a list returns `state in set(list)`, so a `None` old state is never in it (event.py). Of the rules about absent or missing states, the source settles this one, R-09 and R-39a (except how a raised error propagates). R-29 and R-39b are not settled. | None yet. | `sim/triggers/stateTrigger.ts` |
| R-34 | `state` + `for` with only `from` set | Verified (HA source) | The wait holds while the entity has not returned to the state it left (`not_returned`, held value = the old state). Changes to other states do not cancel it. Example: `from: on, for: 5 s`. on → off starts the wait. off → unavailable does not match (old state off is not in `from`) and does not cancel the wait. The trigger fires at start + 5 s unless the entity returns to `on` first. Waits for the same (trigger, entity) can overlap in this case only: with `from: [on, dim]`, on → off starts W1 (holds while not `on`), off → dim keeps W1, dim → off starts W2 (holds while not `dim`) and W1 still holds. Both fire. | HA source: `_check_same_state` holds while `current != old_value` when `from` is set and `to` is not (state.py). The earlier version of this design cancelled the wait on any non-matching change, which disagreed with HA. | S6f (P1 proposal) | `sim/triggers/stateTrigger.ts` (`holdForStateTrigger`), `sim/triggers/waitHold.ts` |
| R-35 | One event matching two triggers of the same automation | Inferred | `handleFire` is called once per matching trigger, in A-ORD-3 order (trigger index ascending). Under `single`, the second call is ignored only if the first run is still live. If the first run finished inline (A-ORD-2, no `delay`), the automation runs twice at that instant. | Each trigger has its own listener in HA (state.py attaches one per trigger), and each listener calls `async_trigger`. The relative order of the two calls is not verified. | None yet. | `sim/simulator.ts` (`onStateChanged`), `sim/ordering.ts` |
| R-36 | Step order inside one `StateChanged` | Assumption | (1) Environment port `onStateChanged`. (2) Cancel every pending wait on the entity whose hold predicate fails. (3) Trigger matching, which updates `numeric_state` armed flags and may start new waits. (4) Runs start in A-ORD-3 order. | The simulator needs one fixed order; HA has no single ordered dispatch to copy. For `state` and `numeric_state` triggers the outcome does not depend on cancelling before starting, because a new wait's predicate always holds for the state that started it. | None. | `sim/simulator.ts` (`onStateChanged`) |
| R-37 | A `for:` expiry and a cancelling change at the same instant | Assumption | The expiry fires first, so the trigger fires. With `for` greater than 0, the wait's timer was enqueued when the wait started, and a cancelling `StateChanged` is enqueued only when its write is committed at the expiry instant, so the timer has the smaller `seq`. If that write was committed earlier in the same instant, the store already holds the new value, so conditions evaluated at expiry see it. With `for: 0` no wait is started (R-42), so the case does not arise. | Real HA uses wall-clock timers, so same-instant ties are not observable. No fixture can test it. | None (not testable against real HA). | `sim/ordering.ts`, `sim/simulator.ts` |
| R-38 | `not`, and the order of condition evaluation | Inferred | `not` is true when no child is true. Conditions evaluate left to right with short-circuit: the top-level AND and `and` stop at the first failure, `or` stops at the first pass. | HA condition docs. The HA source was not checked. This rule decides which opaque conditions draw from the seed and what `conditions[]` records. | None yet. | `sim/conditions.ts` |
| R-39a | `numeric_state` condition on missing or non-numeric values | Verified (HA source) for `unknown`/`unavailable` and for the raise. Assumption: how a raised error propagates through `and`, `or`, `not` and the top-level list. | The condition passes if and only if `classifyNumeric` returns `match` (`inRange`). `unknown` and `unavailable` give false. A non-numeric value (`error`) or a missing entity raises ConditionError in HA; the simulator treats that leaf as failed (false) and evaluation continues as for any other false leaf, so under `not` it counts as a child that is not true. Thresholds follow R-10. | HA source: `async_numeric_state` returns False without an error for `unknown` and `unavailable`, and raises ConditionError for a missing entity or a value `float()` rejects (conditions.py). The ConditionsChecker code that handles the raised error was not checked. | None yet. | `sim/conditions.ts` |
| R-39b | `state` condition on an absent entity | Assumption | Compares against `""` and fails. | Not documented for this case. | None yet. | `sim/conditions.ts` |
| R-40 | Numeric parsing of state strings | Verified (HA source) for the classification rules. Assumption: that `parseHaFloat` reproduces CPython `float()` for the forms listed here. | `classifyNumeric(value, above?, below?)` returns `no_match` for `null`, `unknown` and `unavailable`. A string accepted by `parseHaFloat` is compared as in R-10 (`match` or `no_match`). Anything else is `error`. `parseHaFloat` mirrors the Python `float()` grammar: surrounding whitespace, optional sign, decimal digits with single underscores between digits, optional fraction, optional exponent, and case-insensitive `nan`, `inf`, `infinity`. It rejects `""` and `"0x10"`. `"nan"` therefore matches every threshold. JS `Number()` is not used for classification, because it accepts `""` and `"0x10"`, accepts `"Infinity"` only with that exact capitalisation, and rejects `"nan"`, `"inf"` and `"1_000"`. Only ASCII digits and ASCII whitespace are accepted; CPython also accepts other Unicode decimal digits and whitespace, which are `error` here. In P0, numeric states come from sensor reports that write `String(number)`, so exotic forms are unlikely, but they are handled. | HA source: `async_numeric_state` treats `unknown` and `unavailable` as non-numeric and False without error, and raises for any other value that Python `float()` rejects (conditions.py). | None yet. | `sim/numeric.ts` (`parseHaFloat`, `classifyNumeric`) |
| R-41 | Target of `Advance("to_next_timer")` | Assumption (Hauntproof modelling choice, not an HA fact) | The command moves the clock to the time of the next live queue entry of any kind: a `for:` wait timer, a `delay` timer, or a sensor report scheduled through the `EnvironmentPort`. With no live entry in the queue the clock stays where it is, and the per-instant count is kept (R-30). The command name `to_next_timer` is unchanged. | The explorer's "to next timer" step must also reach sensor reports scheduled by the environment model (M3). If it targeted timers only, a pending sensor report with no pending timer would leave the clock in place, so that step could never deliver the report (for example the lux report in a feedback loop). HA has no such command. | None (not an HA behaviour). | `sim/simulator.ts` (`apply`) |
| R-42 | `for: 0` on `state` and `numeric_state` triggers | Verified (HA source) | Behaves exactly as the same trigger without `for:`: fires on the matching change, no wait, conditions at that change (R-12), same description. For `numeric_state` the armed check comes first, so a disarmed in-range value still does nothing (R-08). | HA source: state.py lines [231–233](https://github.com/home-assistant/core/blob/e8ded26fca255866f03899bc0e75f8c372c18ff9/homeassistant/components/homeassistant/triggers/state.py#L231-L233) (`if not time_delta: call_action(); return`); numeric_state.py lines [229–255](https://github.com/home-assistant/core/blob/e8ded26fca255866f03899bc0e75f8c372c18ff9/homeassistant/components/homeassistant/triggers/numeric_state.py#L229-L255) (arm, disarm when armed, then `if time_delta:` starts the wait, `else: call_action()`). A zero `timedelta` is falsy in Python. | None yet. | `sim/triggers/stateTrigger.ts`, `sim/triggers/numericTrigger.ts`, `sim/duration.ts` |

### Part 3: Gaps in the fixture set

The scenarios S1 to S5 leave R-06, R-07, R-09 (non-numeric values), R-11 and R-13 without a real-HA check. Scenarios S6a to S6e are accepted as P1 fixtures for the M9 validation scope: S6a for R-06, S6b for R-07, S6c for R-09, S6d for R-11 and S6e for R-13. None of them has been written or run, and nothing here claims results. Until they run, those items must not appear in any claim about agreement with HA.

R-06, R-07, R-09, R-11 and R-13 are now verified from HA source, so S6a to S6e check source-verified behaviour against real HA. A source reading is not a test result. R-33, R-35, R-38, R-39a, R-39b and R-40 have no fixture yet.

**S6f (P1 proposal) for R-34.** S6f is a proposal only. It has not been written or run, it has no results, and it must not appear in any claim of agreement with HA. It covers a `state` trigger with `for:` and only `from` set. Sketch:

- Entity: an `input_select` helper with options `on`, `off` and `idle`, driven by `input_select.select_option` service calls (not `POST /api/states`). The automation has `trigger: state`, `from: "on"`, `for: 5 s`, and an action that turns on an `input_boolean` marker.
- Run 1: on → off at t0, off → idle at t2. The wait continues because the helper has not returned to `on`. Expected: a fire at t5.
- Run 2: on → off at t0, off → on at t2. The wait is cancelled. Expected: no fire.

## Overview

The temporal simulator (milestone M2) replays a sequence of environment commands against the IR produced by `parseAutomations`. It models virtual time, entity states, `state` and `numeric_state` triggers (including `for:`), conditions evaluated once at trigger time, service and `delay` actions, and the modes `single` and `restart`. It produces a `TraceStep[]` that carries the causal data M6 will annotate, and it stops a runaway cascade after 1,000 same-instant events.

The simulator is a pure TypeScript module inside `@hauntproof/engine`. It has no DOM, no network, no `Date.now()` and no `Math.random()`. The same IR, options, seed and command list always produce a byte-identical trace (REQ-S1, MWP-4b, PB-3).

M2 deliberately excludes the environment model (M3) and the explorer (M4). Two narrow ports leave room for them: an `EnvironmentPort` through which M3 turns actuator changes into delayed `SensorReport` events, and a command-driven entry point, `Simulator.apply(command)`, which the explorer calls once per command.

The frozen types in `packages/engine/src/types.ts` are used unchanged. Everything new lives under `packages/engine/src/sim/`.

## Architecture

```mermaid
graph TD
    IR[IR from parseAutomations] --> CS[createSimulator]
    OPT[SimulatorOptions: seed, layout, initial states, bounds] --> CS
    CS --> SIM[Simulator]
    EXP[Explorer M4, tests] -->|apply EnvCommand| SIM
    SIM --> Q[EventQueue: min-heap keyed time, seq]
    SIM --> ST[StateStore]
    SIM --> TM[TimerRegistry: waits and delays]
    SIM --> RN[RunTable: one active run per automation]
    SIM --> TR[Trigger matchers: state, numeric_state]
    SIM --> CD[Condition evaluator]
    SIM --> AC[Action executor]
    SIM --> OR[OrderingPolicy: A-ORD]
    CD --> SC[SeededChoice for opaque conditions]
    SIM -->|StateChanged, EnvCommand| ENV[EnvironmentPort: M3 plugs in here]
    ENV -->|scheduleSensorReport| Q
    SIM --> TRACE[TraceStep array]
    TRACE --> M6[Monitors M5, causal annotation M6]
```

### Module layout

| File under `packages/engine/src/sim/` | Responsibility |
|---|---|
| `types.ts` | Simulator-only types (options, results, queue events, ports). No change to `../types.ts`. |
| `seededChoice.ts` | Keyed, counter-based seeded boolean choice (no `Math.random()`). |
| `queue.ts` | Min-heap keyed `(time, seq)` with cancellable entries. |
| `store.ts` | State map, domain defaults (R-26). |
| `ordering.ts` | `OrderingPolicy` and `AOrdFifo` (A-ORD (b) and A-ORD-3). The only place that sorts. |
| `timers.ts` | Timer registry: pending `for:` waits (one id per wait, indexed by `(automation, trigger, entity)` and by entity) and run `delay` timers, cancellation. |
| `triggers/stateTrigger.ts` | State trigger matching and the hold predicate chosen for a new wait (`holdForStateTrigger`). |
| `numeric.ts` | `parseHaFloat`, `classifyNumeric` and `inRange` (R-10, R-40). Shared by numeric triggers, `in_range` holds and `numeric_state` conditions. |
| `triggers/numericTrigger.ts` | Numeric armed-model matching (R-08, R-09) and the `in_range` hold for a new wait. |
| `triggers/waitHold.ts` | `WaitHold` and `waitHolds`: the per-wait hold predicates (R-04, R-34, R-11). |
| `conditions.ts` | Condition evaluation with trace descriptions. |
| `actions.ts` | Service action mapping and `delay`. |
| `modes.ts` | Mode decision (`single`, `restart`) and run table. |
| `commandResolver.ts` | `EnvCommand` to entity writes (R-27). |
| `simulator.ts` | `createSimulator`, the event loop, `commitWrite`, `drainInstant`, `advanceTo`, `advanceRun`. |
| `index.ts` | Public exports, `simulate()` convenience wrapper. |

The semantics modules are small and pure so each rule in the register can be unit-tested alone and swapped alone.

### Run-to-quiescence flow

```mermaid
sequenceDiagram
    participant X as Caller (explorer or test)
    participant S as Simulator
    participant Q as EventQueue
    participant E as EnvironmentPort
    participant A as Automations
    X->>S: apply(command)
    S->>Q: push EnvCommand at now
    loop while next live event time == now and instant count < bound
        S->>Q: pop (time, seq)
        S->>S: dispatch event, append TraceStep, instant count + 1
        S->>E: onStateChanged / onEnvCommand (may schedule SensorReport)
        S->>S: cancel waits on the entity whose hold predicate fails
        S->>A: match triggers (update numeric armed flags, may start new waits), runs in OrderingPolicy order
        A->>S: condition result, mode decision
        S->>S: advanceRun: commitWrite (state step + enqueue StateChanged)
    end
    alt instant count would exceed 1000
        S-->>X: outcome runaway (simulator halted)
    else quiescent
        S-->>X: outcome quiescent (step range, counters)
    end
```

The instant count belongs to the virtual instant, not to the `apply` call. It carries over between `apply` calls at the same instant and resets only when the clock moves to a later instant (R-30).

### Run lifecycle

```mermaid
stateDiagram-v2
    [*] --> Running: trigger matched, conditions passed, mode allows
    Running --> Waiting: reached delay (timer owned by run)
    Waiting --> Running: TimerFired for the run's delay
    Running --> Finished: last action done
    Waiting --> Stopped: restart mode re-trigger with passing conditions
    Running --> Stopped: restart (only possible between events, never inline)
    Finished --> [*]
    Stopped --> [*]
```

A run is `Running` only while one event is being dispatched (A-ORD-2). Between events a live run is always `Waiting`. That is why `single` needs to check only for a waiting run.

### S2 under `restart`: why the light goes off at t17

```mermaid
sequenceDiagram
    participant M as motion
    participant R as run
    participant L as light
    M->>R: t0 on: start run 1
    R->>L: on, schedule delay timer for t10
    M->>M: t3 off (no trigger, to: on only)
    M->>R: t7 on: restart, cancel timer t10, start run 2
    R->>L: on is already on (no event), schedule delay timer for t17
    R->>L: t17 off
```

Under `single` the t7 trigger is `ignored_already_running`, the t10 timer fires, and the light goes off at t10 while motion is on.

## Components and Interfaces

All interfaces below are new and live in `sim/types.ts` unless stated. They import, and never redefine, `IR`, `Automation`, `EnvCommand`, `TraceStep`, `Layout`, `Assumptions`, `TimeMs`, `SimEvent`, `CausalLink`.

### Component: Simulator (public API)

**Purpose**: owns virtual time, state and the event loop. One instance is one simulated run.

```ts
export const DEFAULT_CASCADE_BOUND = 1_000;
export const DEFAULT_HORIZON_MS = 24 * 60 * 60 * 1000;

export interface SimulatorOptions {
  /** Seed for opaque-condition choices. Logged by callers on failure. */
  seed: number;
  /** Only these two Assumptions fields are read by M2. Defaults above. */
  bounds?: Partial<Pick<Assumptions, "cascadeBound" | "horizonMs">>;
  /** Used by the default command resolver (Motion area -> sensors). */
  layout?: Layout;
  /** Overrides the domain defaults (R-26). */
  initialStates?: Record<string, string>;
  /** M3 plugs in here. Absent means no sensor modelling. */
  environment?: EnvironmentPort;
  /** Defaults to AOrdFifo. */
  ordering?: OrderingPolicy;
}

export interface Simulator {
  /** Apply one command, then run to quiescence. Never throws for expected failures. */
  apply(command: EnvCommand): ApplyResult;
  readonly now: TimeMs;
  /** The full trace so far. Append-only. */
  readonly trace: readonly TraceStep[];
  readonly warnings: readonly SimWarning[];
  /** Read-only view of current entity states. */
  getState(entityId: string): string | undefined;
  snapshot(): SimSnapshot;
}

export function createSimulator(
  ir: IR,
  options: SimulatorOptions,
): { ok: true; sim: Simulator } | { ok: false; error: SimError };

/** Convenience: apply commands in order, stop at the first error or runaway. */
export function simulate(
  ir: IR,
  commands: readonly EnvCommand[],
  options: SimulatorOptions,
): SimulationResult;
```

**Responsibilities**:
- Validate inputs and return `SimError` values (never throw, never catch).
- `createSimulator` validates the IR before building any state: first the duplicate-id check (`duplicate_automation_id`), then every duration. A `delay` duration or trigger `for:` duration that is negative or not finite (`NaN`, `Infinity`, `-Infinity`) returns `{ ok: false, error: { code: "invalid_duration", automationId, path, value } }`. Durations are checked in IR order: automation index ascending; within an automation, triggers by index (path `triggers.<i>.for`), then actions by index (path `actions.<j>.delay`). Only the first offending duration is reported. Zero is valid (R-18). This protects PB-4: a negative or NaN duration would schedule a timer before `now` or at no comparable time, so the clock could move backwards or the queue could never drain that entry.
- Initialise the `numeric_state` armed table from the initial state store (R-09).
- Run the event loop to quiescence per command.
- Keep the trace append-only and ordered.
- The `trace` and `warnings` accessors return the internal append-only arrays through readonly types, not copies; `snapshot()` and `simulate()` return copies.

### Component: Result and error types

```ts
export type ApplyResult =
  | { ok: true; outcome: QuiescentOutcome | RunawayOutcome }
  | { ok: false; error: SimError };

export interface QuiescentOutcome {
  kind: "quiescent";
  /** Half-open range of TraceStep indexes added by this command. */
  firstStep: number;
  endStep: number;
  /** Events processed by this command. */
  eventsProcessed: number;
  /**
   * Largest cumulative per-instant count reached during this command. The count
   * for an instant includes events processed at that instant by earlier apply calls (R-30).
   */
  maxSameInstantEvents: number;
  /** True when time was clamped at the horizon (R-31). Not a finding. */
  horizonReached: boolean;
}

export interface RunawayOutcome {
  kind: "runaway";
  time: TimeMs;
  /** Events processed at this instant, across all apply calls, before the 1,001st was refused. */
  eventsProcessed: number;
  /** Index of the last TraceStep before the halt. Use as Violation.stepIndex. */
  lastStepIndex: number;
  /**
   * Automations whose runs were started or restarted at this instant since the clock last
   * advanced (across apply calls), in first-start order, without duplicates. Empty exactly when
   * no automation started or restarted at this instant: environment events alone (EnvCommand,
   * sensor reports, the state changes they cause, timer expiries that start no run) reached the
   * bound. An empty list means the runaway is environment-only; the explorer (M4) should not report
   * it as an automation-interaction (RunawayLoop) ghost. That classification is M4's decision, out of scope here.
   */
  involvedAutomationIds: string[];
}

export type SimError =
  | { code: "duplicate_automation_id"; automationId: string }
  /** createSimulator only. path is "triggers.<i>.for" or "actions.<j>.delay". */
  | { code: "invalid_duration"; automationId: string; path: string; value: number }
  | { code: "unknown_area"; area: string }
  | { code: "unknown_automation"; automationId: string }
  | { code: "not_an_opaque_trigger"; automationId: string; triggerIndex: number }
  | { code: "negative_advance"; deltaMs: number }
  | { code: "halted"; reason: "runaway" | "internal_invariant" }
  | { code: "internal_invariant"; detail: string };

export interface SimWarning {
  code: "unsupported_service" | "opaque_action_skipped" | "write_unknown_entity";
  automationId?: string;
  detail: string;
  time: TimeMs;
}

export interface SimulationResult {
  trace: TraceStep[];
  warnings: SimWarning[];
  /** The last ApplyResult. A failed command leaves the earlier trace intact. */
  last: ApplyResult | undefined;
  finalState: Record<string, string>;
}

export interface SimSnapshot {
  now: TimeMs;
  halted: boolean;
  states: Record<string, string>;
  /** At most one per automation (PB-5). */
  activeRuns: Array<{ automationId: string; runId: number; actionIndex: number; waitingOnTimer?: string }>;
  pendingTimers: Array<{ id: string; at: TimeMs; kind: "wait" | "delay"; owner: string }>;
}
```

The explorer (M4) turns a `RunawayOutcome` into the `RunawayLoop` ghost (ghost class `runaway`).

`internal_invariant` is returned as a value if a queue entry refers to a timer that does not exist, if a `delay` timer fires whose run is not live, is not `waiting`, or is waiting on a different `delayTimerId` (an orphaned delay timer), or if `runs.start` in `handleFire` returns `undefined` (a second live run for one automation). All three indicate an engine bug, and all three halt the simulator. No exception is thrown or caught.

### Component: EnvironmentPort (M3 hook)

**Purpose**: the only way environment code observes or influences the simulator. M2 supplies no implementation. M3 implements it, and M2's tests use a small stub.

```ts
export interface EnvContext {
  readonly now: TimeMs;
  getState(entityId: string): string | undefined;
  /**
   * Enqueue a SensorReport at `at` (must be >= now; an earlier value is
   * clamped to now). The report writes `String(value)` to the entity when processed.
   * Returns a handle that can be cancelled (for restart-style reporters).
   */
  scheduleSensorReport(at: TimeMs, entityId: string, value: number): ReportHandle;
  cancelSensorReport(handle: ReportHandle): void;
}
export type ReportHandle = number;

export interface EnvironmentPort {
  /** Called when a StateChanged event is dequeued, before triggers are matched. */
  onStateChanged?(change: { entityId: string; old: string | null; new: string }, ctx: EnvContext): void;
  /** Called when an EnvCommand is dequeued (for example SetAmbient). */
  onEnvCommand?(command: EnvCommand, ctx: EnvContext): void;
}
```

The port must be deterministic and must not throw. Ports are called in a fixed place in the loop, so a port plus the same inputs gives the same trace (PB-3 holds with a port attached).

### Component: OrderingPolicy (A-ORD and A-ORD-3)

`keyFor` implements A-ORD (b). `orderMatches` implements A-ORD-3. A-ORD-2 is not part of the policy; it lives in `advanceRun`.

```ts
export interface OrderingPolicy {
  readonly id: "A-ORD-fifo" | string;
  /** Queue key for a new event produced at virtual time `now`. `seq` is a monotone counter. */
  keyFor(now: TimeMs, seq: number): readonly [time: TimeMs, order: number];
  /** Order of runs started by one event. Input is in IR order. */
  orderMatches<T extends { automationIndex: number; triggerIndex: number }>(matches: readonly T[]): T[];
}
export const AOrdFifo: OrderingPolicy; // key = [now, seq]; matches unchanged (IR order)
```

### Component: EventQueue

```ts
export type QueueEvent =
  | { kind: "StateChanged"; entityId: string; old: string | null; new: string; originStep: number }
  | { kind: "TimerFired"; id: string }
  | { kind: "SensorReport"; entityId: string; value: number; handle: ReportHandle }
  | { kind: "EnvCommand"; command: EnvCommand };

export interface EventQueue {
  push(key: readonly [TimeMs, number], event: QueueEvent): QueueToken;
  /** Removes the entry. Cancelled entries never advance the clock. */
  cancel(token: QueueToken): void;
  /** Time of the earliest live entry, skipping cancelled ones. */
  peekTime(): TimeMs | undefined;
  popLive(): { time: TimeMs; event: QueueEvent } | undefined;
}
```

Implementation: binary min-heap with tombstones. `peekTime` and `popLive` discard tombstones from the head without moving the clock. This is what lets event-jump time skip cancelled `delay` and `for:` timers, so a restarted 10-minute delay does not make the clock stop at the old expiry time.

### Component: Timers

```ts
/** Hold predicate of one pending wait (sim/triggers/waitHold.ts). */
export type WaitHold =
  | { holdKind: "stays"; heldValue: string }          // state: `to` set, or neither set. Holds while current === heldValue (the new state).
  | { holdKind: "not_returned"; heldValue: string }   // state: only `from` set. Holds while current !== heldValue (the state it left). R-34.
  | { holdKind: "in_range"; above?: number; below?: number }; // numeric_state only. Holds while classifyNumeric(current) is "match"; "no_match" and "error" cancel. R-11.

export function waitHolds(h: WaitHold, current: string): boolean;

export interface WaitRecord {
  kind: "wait";
  automationIndex: number;
  triggerIndex: number;
  entityId: string;
  startedAt: TimeMs;
  originStep: number;
  hold: WaitHold;
  token: QueueToken;
}

export type TimerRecord = WaitRecord | { kind: "delay"; runId: number; token: QueueToken };

/** Index key for waits of one trigger on one entity. */
export type WaitIndexKey = `${number}:${number}:${string}`; // automationIndex:triggerIndex:entityId

export interface TimerRegistry {
  /** Adds a new wait. Never cancels or replaces another wait. Returns timer id "t<n>". */
  startWait(rec: Omit<WaitRecord, "kind" | "token">, at: TimeMs): string;
  startDelay(runId: number, at: TimeMs): string;
  /** Pending wait ids for one (automation, trigger, entity), in start order. */
  waitsFor(key: WaitIndexKey): readonly string[];
  /** Pending wait ids on one entity across all automations and triggers, in start order. */
  waitsOnEntity(entityId: string): readonly string[];
  getWait(id: string): WaitRecord | undefined;
  /** Cancels one wait: removes its queue entry and its index entries. */
  cancelWait(id: string): boolean;
  cancelDelay(runId: number): boolean;
  /** Consumes on fire. For a wait, also removes its index entries. */
  take(id: string): TimerRecord | undefined;
  list(): Array<{ id: string; at: TimeMs; rec: TimerRecord }>;
}
```

Each wait has its own id. Several waits may be pending for the same `(automation, trigger, entity)`; with the hold predicates above this happens only for a from-only `state` trigger (R-34). `stays` and `in_range` waits for the same key never overlap. A new `stays` wait starts on a change away from the state the previous wait holds, so that change cancels the previous wait first. A new `in_range` wait starts only when a value matches while the entity is armed. Re-arming needs a `no_match` value, and that value also fails the previous wait's hold, so the previous wait was already cancelled (R-11).

Timer ids are `t1`, `t2`, ... from a per-simulator counter shared by waits and delays, so traces are reproducible.

### Component: SeededChoice

```ts
/**
 * Stateless keyed choice. The result depends only on (seed, key, occurrence),
 * so removing an unrelated command while shrinking does not shift later draws.
 */
export function seededChoice(seed: number, key: string, occurrence: number): boolean;
```

Implementation: 32-bit FNV-1a hash of `key`, mixed with `seed` and `occurrence` through a murmur3-style finaliser; the result is the low bit. Occurrence counters are per key and live in the simulator (`Map<string, number>`). The key is `"<automationId>#<conditionPath>"`, where `conditionPath` is the position of the opaque node in the condition tree (for example `2.0` for the first child of the third top-level condition).

### Component: CommandResolver (R-27)

```ts
export interface WriteIntent { entityId: string; state: string }
export function resolveCommand(
  cmd: EnvCommand,
  layout: Layout | undefined,
  getState: (id: string) => string | undefined,
): { ok: true; writes: WriteIntent[] } | { ok: false; error: SimError };
```

`SetAmbient`, `Advance` and `FireOpaque` yield no writes here: `SetAmbient` belongs to the environment port, `Advance` moves the clock, and `FireOpaque` starts a trigger path.

### Component: Trigger matchers

```ts
export interface TransitionContext {
  entityId: string;
  old: string | null;
  new: string;
}

export type TriggerAction =
  | { kind: "none" }
  | { kind: "fire"; description: string }
  | { kind: "start_wait"; forMs: TimeMs; hold: WaitHold };   // adds a wait; cancels nothing

export function matchStateTrigger(t: StateTrigger, c: TransitionContext): TriggerAction;
export function holdForStateTrigger(t: StateTrigger, c: TransitionContext): WaitHold;

/** Result of one numeric_state evaluation: the new armed flag and what to do. */
export interface NumericStep { armed: boolean; action: TriggerAction }
export function matchNumericTrigger(t: NumericStateTrigger, c: TransitionContext, armed: boolean): NumericStep;

// sim/numeric.ts
export type NumericClass = "match" | "no_match" | "error";
export function parseHaFloat(s: string): number | undefined;
export function classifyNumeric(value: string | null, above?: number, below?: number): NumericClass;
export function inRange(value: string | null, above?: number, below?: number): boolean; // classifyNumeric(...) === "match"
```

The matchers are pure functions of the transition and, for `numeric_state`, of the current armed flag. `matchNumericTrigger` reads only `c.new`, never `c.old` (R-08). The simulator applies the returned action and stores the returned armed flag. Neither matcher cancels a wait: cancellation happens only through hold predicates, before matching (R-04, R-36). This keeps each register row (R-01, R-04 to R-11, R-33, R-34, R-40) in a function that can be tested without a queue.

## Data Models

### State store

```ts
interface EntityState {
  state: string;
  attributes: Record<string, never>; // always {} in M2 (R-02)
  lastChanged: TimeMs;
}
type StateMap = Map<string, EntityState>;
```

Initialised from: every entity id referenced by the IR (triggers, conditions, service actions), every entity in `layout`, and `initialStates`, in sorted order. Defaults per R-26. Initialisation emits no event and no trace step.

### Run

```ts
interface Run {
  runId: number;                // per-simulator counter
  automationIndex: number;
  actionIndex: number;          // next action to execute
  status: "running" | "waiting" | "finished" | "stopped";
  delayTimerId?: string;
  /** Link used on state steps written by this run. */
  link: CausalLink;
  /** Index of the automation TraceStep for this run. */
  automationStep: number;
}
```

Run table: `Map<automationIndex, Run>` holding only live runs. Because `queued` and `parallel` are simulated as `single` (R-19), it holds at most one entry per automation (PB-5).

```ts
// sim/modes.ts
export interface RunTable {
  live(automationIndex: number): Run | undefined;
  /** Returns undefined and changes nothing if the automation already has a live run. */
  start(automationIndex: number, link: CausalLink, automationStep: number): Run | undefined;
  remove(automationIndex: number): Run | undefined;
  byId(runId: number): Run | undefined;
  /**
   * Live runs in ascending automation index order, at most one per automation.
   * Loops i = 0 .. automationCount - 1 and yields byAutomation.get(i) when present.
   * The map's insertion order is not used: after a restart (remove, then start) of a
   * lower-index automation its run would come last. No .sort( (ordering lives only
   * in ordering.ts). Precondition: every index passed to start is < automationCount.
   */
  list(automationCount: number): Run[];
}
export function createRunTable(): RunTable;
```

`snapshot().activeRuns` is built from `runs.list(ir.automations.length)`, mapping each run to `{ automationId, runId, actionIndex, waitingOnTimer: delayTimerId }`.

### Numeric armed table (R-08, R-09)

```ts
/** Keys of armed (automation, trigger, entity) triples for numeric_state triggers. Same key format as WaitIndexKey. */
type ArmedTable = Set<WaitIndexKey>;
```

Initialised in `createSimulator` after the state store, in IR order: for each `numeric_state` trigger and each of its entity ids, the key is added if and only if `classifyNumeric(initialState, above, below) === "no_match"`. Every trigger entity is in the store from t = 0, so the initial state is never absent. After that the table changes only in step 3 of `onStateChanged`.

### Trace mapping (what each TraceStep means)

All steps use the frozen `TraceStep` shape. `index` equals the array position and `time` is the virtual instant.

| Step | `channel` | `event` | `effect` | `cause` |
|---|---|---|---|---|
| Command applied | `env` | `EnvCommand` | none | none |
| Sensor report processed | `sensor` | `SensorReport` | none | none |
| Timer expiry (`for` wait or `delay`) | `timer` | `TimerFired{id}` | none | none |
| State write | `state` | `StateChanged` | `{entityId, old, new}` | present only when an automation run wrote it |
| Automation matched a trigger | `automation` | the triggering event (`StateChanged`, `TimerFired` or `EnvCommand` for `FireOpaque`) | none | the run decision |

Causal data for M6:

- **Automation step.** `cause = {automationId, triggerIndex, triggerDescription, conditions[], runOutcome, causedByStep}`. `causedByStep` points to the state step (for state triggers), the timer step (for `for` and `delay`) or the env step (for `FireOpaque`) that caused it. All four `runOutcome` values appear: `started`, `restarted`, `ignored_already_running`, `skipped_conditions_failed`.
- **State step written by a run.** `cause` is a copy of the run's link with `causedByStep` set to the run's automation step. This reuses `CausalLink` without changing the frozen type.
- **State step written by the environment** (command, sensor report): no `cause`. **Decision:** this is accepted. M6 infers the link with this rule: the cause is the nearest preceding step with channel `env` or `sensor` at the same time. It is the one place where M6 infers a link, and it needs no change to the frozen `CausalLink` type.
- **Opaque conditions.** Each appears in `conditions[]` as `{description: "opaque condition (seeded choice)", passed}`, so a replay shows which branch the seed chose.
- **Not traced.** A service action that changes nothing (R-03), a timer being started, and a timer being cancelled produce no step. A cancelled timer is visible as the absence of its `TimerFired`, and a restart shows as `runOutcome: "restarted"`.

## Algorithmic Pseudocode

All code is TypeScript. Complete rules for pure helpers are given in code. The loop is given in compact form.

### Seeded choice

```ts
export function seededChoice(seed: number, key: string, occurrence: number): boolean {
  let h = fnv1a32(key) ^ (seed >>> 0);
  h = mix32(h ^ Math.imul(occurrence + 1, 0x9e3779b9));
  return (h & 1) === 1;
}
```

**Preconditions:** `seed` and `occurrence` are finite integers.
**Postconditions:** Pure. The same arguments always give the same boolean. No global state.

### Write commit (A-ORD (a) and (b), R-03, R-29)

```ts
function commitWrite(entityId: string, next: string, cause?: CausalLink): boolean {
  const cur = store.get(entityId);
  if (cur !== undefined && cur.state === next) return false;           // R-03
  if (cur === undefined) warn("write_unknown_entity", entityId);        // R-29
  const old = cur?.state ?? null;
  store.set(entityId, { state: next, attributes: {}, lastChanged: now });
  const step = emit({
    channel: "state",
    event: { kind: "StateChanged", entityId, old, new: next },
    effect: { entityId, old, new: next },
    ...(cause ? { cause } : {}),
  });
  queue.push(ordering.keyFor(now, nextSeq()), {
    kind: "StateChanged", entityId, old, new: next, originStep: step,
  });
  return true;
}
```

**Preconditions:** `now` is the current instant. The simulator is not halted.
**Postconditions:** If the state changed: the map holds the new value, exactly one `state` step was appended, and exactly one `StateChanged` event is queued at `now`. If not: nothing changed.

### Event loop for one instant (cascade bound)

Simulator fields used here: `instantCount` (events processed at the current `now`, across `apply` calls), `eventsThisApply` and `maxThisApply` (reset at the start of each `apply`).

```ts
type DrainResult = { kind: "drained" } | RunawayOutcome | { kind: "fault"; error: SimError };

function drainInstant(): DrainResult {
  while (queue.peekTime() === now) {
    if (instantCount >= bounds.cascadeBound) {         // the 1,001st event at this instant
      halted = "runaway";
      return {
        kind: "runaway", time: now, eventsProcessed: instantCount,
        lastStepIndex: trace.length - 1,
        involvedAutomationIds: startedThisInstant,     // in first-start order
      };
    }
    const item = queue.popLive()!;                     // peekTime() guaranteed one
    instantCount += 1;                                 // not reset here: carries across apply calls (R-30)
    eventsThisApply += 1;
    maxThisApply = Math.max(maxThisApply, instantCount);
    const error = dispatch(item.event);
    if (error) { halted = "internal_invariant"; return { kind: "fault", error }; }
  }
  return { kind: "drained" };
}
```

**Preconditions:** `now` equals the instant being drained. Time never moves backwards. `instantCount` holds the events already processed at `now`, including those of earlier `apply` calls.
**Postconditions:**
- On `drained`: no live event at `now` remains, so state is quiescent for this instant.
- On runaway: exactly `cascadeBound` events have been processed at this instant across all `apply` calls. Remaining events are left in the queue and the simulator is halted.
**Loop invariant:** `instantCount` equals the number of events dequeued at instant `now` since the clock reached `now`, over all `apply` calls, and `instantCount <= cascadeBound`.

### Advancing the clock (event-jump, horizon)

```ts
function moveClock(to: TimeMs): void {
  if (to > now) {                                 // only a later instant resets the per-instant state
    now = to;
    instantCount = 0;                             // R-30
    startedThisInstant.clear();
  }
}

function advanceTo(target: TimeMs): { kind: "advanced"; horizonReached: boolean } | Exclude<DrainResult, { kind: "drained" }> {
  const limit = Math.min(target, bounds.horizonMs);
  for (;;) {
    const next = queue.peekTime();
    if (next === undefined || next > limit) break;
    moveClock(next);                              // jump; never decreases
    const r = drainInstant();
    if (r.kind !== "drained") return r;
  }
  moveClock(limit);                               // Advance(0) or no live scheduled event: limit === now, no reset
  return { kind: "advanced", horizonReached: target > bounds.horizonMs };
}
```

**Preconditions:** `target >= now`.
**Postconditions:** `now` is non-decreasing and ends at `min(target, horizonMs)`. Every live event with time at most `limit` has been processed. Cost depends on the number of events, not on the length of `for:` or `delay` values. `instantCount` was reset if and only if `now` increased.
**Loop invariant:** `now` never exceeds `limit` and never decreases (PB-4).

### Applying a command

```ts
function apply(cmd: EnvCommand): ApplyResult {
  if (halted) return { ok: false, error: { code: "halted", reason: halted } };
  const err = validate(cmd);                       // area exists for Motion and SetAmbient (unknown_area), opaque trigger valid, !(deltaMs >= 0) rejected
  if (err) return { ok: false, error: err };
  const first = trace.length;
  eventsThisApply = 0;                             // per-command counters; instantCount is NOT reset here
  maxThisApply = 0;
  if (cmd.kind === "Advance") {
    emit({ channel: "env", event: { kind: "EnvCommand", command: cmd } });
    // to_next_timer: next scheduled event of any kind (timer or sensor report), or now if none (R-41)
    const target = cmd.deltaMs === "to_next_timer" ? (queue.peekTime() ?? now) : now + cmd.deltaMs;
    const r = advanceTo(target);
    return finish(first, r);
  }
  queue.push(ordering.keyFor(now, nextSeq()), { kind: "EnvCommand", command: cmd });
  return finish(first, drainInstant());
}
```

**Preconditions:** none beyond a valid `EnvCommand` (invalid ones are returned as errors).
**Postconditions:** On `ok: true` and `quiescent`, no live event exists at or before `now`. On error, the trace is unchanged. Commands are validated before any trace step is emitted, so a rejected command leaves no half-applied state. `validate` checks the area of `SetAmbient` itself, with the same rule and error shape as `resolveCommand` uses for `Motion` (`{ code: "unknown_area", area }`, looked up by `Area.id`, no layout counts as unknown), because `resolveCommand` yields no writes for `SetAmbient` and does not look at its area. For a numeric `deltaMs`, `validate` tests `!(deltaMs >= 0)`, so `Advance(NaN)` is also rejected as `negative_advance`. `finish` builds `QuiescentOutcome` from `eventsThisApply` and `maxThisApply`.

### Dispatch

```ts
function dispatch(ev: QueueEvent): SimError | undefined {
  switch (ev.kind) {
    case "EnvCommand": return onEnvCommand(ev.command);
    case "SensorReport": {
      const s = emit({ channel: "sensor", event: { kind: "SensorReport", entityId: ev.entityId, value: ev.value } });
      commitWrite(ev.entityId, String(ev.value));
      return undefined;
    }
    case "StateChanged": return onStateChanged(ev);
    case "TimerFired": return onTimerFired(ev.id);
  }
}
```

`onEnvCommand` emits the `env` step, calls `environment?.onEnvCommand`, resolves writes via `resolveCommand`, and commits each write in order. `FireOpaque` calls `handleFire` for the named opaque trigger.

### State change handling: triggers

The step order inside one `StateChanged` is R-36 (assumption).

```ts
function onStateChanged(ev: StateChangedEvent): SimError | undefined {
  // (1) environment port
  environment?.onStateChanged?.({ entityId: ev.entityId, old: ev.old, new: ev.new }, envCtx);

  // (2) every pending wait on this entity, all automations and triggers, checks its own hold (R-04, R-34, R-11)
  for (const id of [...timers.waitsOnEntity(ev.entityId)]) {      // copy: cancelling edits the index
    const w = timers.getWait(id)!;
    if (!waitHolds(w.hold, ev.new)) timers.cancelWait(id);
  }

  // (3) trigger matching; a matching for: transition starts a NEW wait and cancels nothing.
  //     numeric_state triggers also update their armed flag from ev.new (R-08, R-09).
  const matches: Match[] = [];
  for (const [ai, auto] of ir.automations.entries()) {
    for (const [ti, trig] of auto.triggers.entries()) {
      if (trig.kind === "opaque" || !trig.entityIds.includes(ev.entityId)) continue;
      let act: TriggerAction;
      if (trig.kind === "state") {
        act = matchStateTrigger(trig, ev);
      } else {
        const key: WaitIndexKey = `${ai}:${ti}:${ev.entityId}`;
        const r = matchNumericTrigger(trig, ev, armed.has(key));
        if (r.armed) armed.add(key); else armed.delete(key);
        act = r.action;
      }
      switch (act.kind) {
        case "start_wait":
          timers.startWait({ automationIndex: ai, triggerIndex: ti, entityId: ev.entityId,
                             startedAt: now, originStep: ev.originStep, hold: act.hold }, now + act.forMs);
          break;
        case "fire":
          matches.push({ automationIndex: ai, triggerIndex: ti, description: act.description });
          break;
      }
    }
  }

  // (4) runs start in A-ORD-3 order; two triggers of one automation give two calls (R-35)
  for (const m of ordering.orderMatches(matches)) {
    const err = handleFire(m.automationIndex, m.triggerIndex, m.description, ev, ev.originStep);
    if (err) return err;                                           // internal_invariant: halts in drainInstant
  }
  return undefined;
}
```

**Preconditions:** `ev.old !== ev.new` (guaranteed by `commitWrite`).
**Postconditions:**
- Every wait on `ev.entityId` that was pending before the call and whose hold fails for `ev.new` is cancelled. Waits on other entities are untouched (R-07).
- Each matching `for:` trigger added exactly one new wait. No wait was cancelled by a new one starting.
- For each `numeric_state` trigger on `ev.entityId`, the armed flag was updated from the classification of `ev.new` only. An `error` value left it unchanged.
- Runs start in `OrderingPolicy` order, after all wait updates.

**Loop invariant (step 2):** every wait id already visited is either cancelled or holds for `ev.new`.

Waits started in step 3 are not checked against the event that started them. Checking them would change nothing: a new `stays` wait holds `ev.new` itself, a new `not_returned` wait holds because `ev.new !== ev.old`, and a new `in_range` wait starts only when `ev.new` classifies as `match`. That is why the order of steps 2 and 3 does not affect the outcome (R-04, R-36).

### State trigger matching (R-01, R-04, R-05, R-06, R-33, R-34)

```ts
export function matchStateTrigger(t: StateTrigger, c: TransitionContext): TriggerAction {
  const fromOk = t.from === undefined || (c.old !== null && t.from.includes(c.old));   // R-33
  const toOk   = t.to === undefined   || t.to.includes(c.new);
  if (!(fromOk && toOk)) return { kind: "none" };          // never cancels: waits cancel themselves (R-04)
  const forMs = effectiveWaitMs(t.for);                     // R-42: for: 0 behaves as no for:
  if (forMs === undefined) return { kind: "fire", description: describeState(t, c) };
  return { kind: "start_wait", forMs, hold: holdForStateTrigger(t, c) };
}

export function holdForStateTrigger(t: StateTrigger, c: TransitionContext): WaitHold {
  if (t.from !== undefined && t.to === undefined) {
    // only `from` set: hold until the entity returns to the state it left (R-34).
    // c.old is non-null here, because fromOk requires it (R-33).
    return { holdKind: "not_returned", heldValue: c.old as string };
  }
  // `to` set (with or without `from`), or neither set: hold while the new state stays (R-04, R-05, R-06)
  return { holdKind: "stays", heldValue: c.new };
}
```

```ts
export function waitHolds(h: WaitHold, current: string): boolean {
  switch (h.holdKind) {
    case "stays":        return current === h.heldValue;
    case "not_returned": return current !== h.heldValue;
    case "in_range":     return inRange(current, h.above, h.below);   // "match" only; "no_match" and "error" cancel (R-11)
  }
}
```

**Postconditions:** `matchStateTrigger` returns `start_wait` only for a matching transition, and never asks for a cancel. `waitHolds` is pure.

Worked cases, each a unit test:

- `to: [a, b]` without `from`, a → b: step 2 cancels the old `stays a` wait; step 3 starts `stays b`. Net: restart (R-04).
- `from: x, to: [a, b]`, a → b: step 2 cancels `stays a`; step 3 does not match (old a is not in `from`). Net: cancelled, no new wait (R-04).
- Neither `from` nor `to` (R-06): every change cancels the previous `stays` wait and starts a new one.
- `from: on`, `for: 5 s` (R-34): on → off starts `not_returned on`. off → unavailable: the hold holds and no match. Fires at start + 5 s. off → on instead: the hold fails and the wait is cancelled.
- `from: [on, dim]`, `for: 5 s` (R-34): on → off starts W1 (`not_returned on`); off → dim keeps W1 and does not match; dim → off keeps W1 and starts W2 (`not_returned dim`). Both fire.

### Numeric classification (R-10, R-40)

```ts
// sim/numeric.ts
const DIGITS = "[0-9](?:_?[0-9])*";                       // single underscores between digits only
const HA_FLOAT = new RegExp(
  `^[+-]?(?:(?:${DIGITS}(?:\\.(?:${DIGITS})?)?|\\.${DIGITS})(?:e[+-]?${DIGITS})?|nan|inf(?:inity)?)$`,
  "i",
);
const ASCII_WS = /^[ \t\n\v\f\r]+|[ \t\n\v\f\r]+$/g;

/** Mirrors Python float() for the forms listed in R-40. Returns undefined where float() would raise. */
export function parseHaFloat(s: string): number | undefined {
  const t = s.replace(ASCII_WS, "");
  if (!HA_FLOAT.test(t)) return undefined;                 // rejects "", "0x10", "1__0", "_1"
  const body = t.replace(/^[+-]/, "").toLowerCase();
  const sign = t.startsWith("-") ? -1 : 1;
  if (body === "nan") return NaN;
  if (body === "inf" || body === "infinity") return sign * Infinity;
  return Number(t.replace(/_/g, ""));                      // only a validated decimal literal reaches Number()
}

export function classifyNumeric(v: string | null, above?: number, below?: number): NumericClass {
  if (v === null || v === "unknown" || v === "unavailable") return "no_match";
  const n = parseHaFloat(v);
  if (n === undefined) return "error";                     // HA raises ConditionError here
  if (below !== undefined && n >= below) return "no_match";
  if (above !== undefined && n <= above) return "no_match";
  return "match";                                          // NaN fails both comparisons, so "nan" matches
}

export function inRange(v: string | null, above?: number, below?: number): boolean {
  return classifyNumeric(v, above, below) === "match";
}
```

**Preconditions:** none. Any string or `null` is accepted.
**Postconditions:** Pure, total, never throws. `classifyNumeric` returns `error` exactly when the value is not `null`, `unknown` or `unavailable` and `parseHaFloat` returns `undefined`. For a parsed value other than NaN, `match` holds exactly when `(below unset or n < below) and (above unset or n > above)`.

### Numeric trigger matching (R-08, R-09, R-11)

```ts
export function matchNumericTrigger(t: NumericStateTrigger, c: TransitionContext, armed: boolean): NumericStep {
  switch (classifyNumeric(c.new, t.above, t.below)) {     // c.old is never read (R-08)
    case "error":                                          // HA logs a warning and returns: arming unchanged (R-09)
      return { armed, action: { kind: "none" } };
    case "no_match":                                       // out of range, unknown, unavailable: arm
      return { armed: true, action: { kind: "none" } };
    case "match":
      if (!armed) return { armed: false, action: { kind: "none" } };   // staying in range: nothing (R-08, R-11)
      const forMs = effectiveWaitMs(t.for);                // R-42: for: 0 behaves as no for:, after the armed check
      if (forMs === undefined) {
        return { armed: false, action: { kind: "fire", description: describeCrossing(t, c) } };
      }
      return { armed: false,
               action: { kind: "start_wait", forMs, hold: { holdKind: "in_range", above: t.above, below: t.below } } };
  }
}
```

**Preconditions:** `armed` is the current flag for `(automation, trigger, c.entityId)` from the armed table.
**Postconditions (PB-7):** `fire` or `start_wait` is returned only when `armed` is true and `c.new` classifies as `match`, and the returned flag is then false. A `no_match` value always returns `armed: true`. An `error` value returns the input flag unchanged and no action. Leaving the range during a wait is handled by the `in_range` hold failing in step 2 of `onStateChanged`, not here.

The earlier version of this design decided crossing from the old value (`wasIn = inRange(c.old)`). That disagrees with HA when a non-numeric value sits between two in-range values: with in-range → `"abc"` → in-range, the old-value rule fired a second time, and HA does not, because `"abc"` does not re-arm the entity.

Worked cases, each a unit test, with `above: 300`:

- Initial `unknown` (armed). 400 fires and disarms. 350 does nothing. 280 arms. 330 fires.
- Initial `"400"` (in range, not armed). No fire at start. 350 does nothing. 280 arms. 330 fires.
- 280 → 400 (fires) → `"abc"` → 400: `"abc"` is `error`, the entity stays disarmed, no second fire.
- 280 → `"abc"` → 400: 280 arms, `"abc"` leaves it armed, 400 fires.
- 300 is `no_match` (equal to the threshold), so it arms and does not fire.
- `"nan"` is `match`. On an armed entity it fires.

With `above: 300`, `for: 5 s`:

- 280 (armed), 400 at t0 starts a wait and disarms. 350 at t2 does nothing and the hold still holds. Fires at t5.
- 280, 400 at t0, `"abc"` at t2: the hold fails and the wait is cancelled; the entity stays disarmed. 400 at t3 starts no wait. No fire.
- 280, 400 at t0, `unavailable` at t2: the wait is cancelled and the entity is armed. 400 at t3 starts a new wait, which fires at t8.

### Timer fired

```ts
function onTimerFired(id: string): SimError | undefined {
  const rec = timers.take(id);                   // a wait also leaves its indexes here
  if (rec === undefined) return { code: "internal_invariant", detail: `timer ${id} not registered` };
  const step = emit({ channel: "timer", event: { kind: "TimerFired", id } });
  if (rec.kind === "wait") {
    return handleFire(rec.automationIndex, rec.triggerIndex,
                      describeWaitExpiry(rec), { kind: "TimerFired", id }, step);   // conditions at expiry (R-13)
  } else {
    const run = runs.byId(rec.runId);
    if (run === undefined || run.status !== "waiting" || run.delayTimerId !== id) {
      return { code: "internal_invariant", detail: `delay timer ${id} has no run waiting on it` };   // orphaned delay timer
    }
    delete run.delayTimerId;                     // consumed by take
    advanceRun(run);
  }
  return undefined;
}
```

Because cancelled timers are removed from the queue, a `TimerFired` for an unknown id signals an engine defect, not a normal case. The same holds for an orphaned delay timer, whose run is not live, is not `waiting`, or is waiting on a different `delayTimerId`: a restart cancels the old run's delay timer before it stops the run (R-16), so this cannot happen from valid inputs. Both cases return `internal_invariant`, and `drainInstant` halts the simulator.

### Fire: conditions, then mode (R-12, R-14 to R-17)

```ts
function handleFire(ai: number, ti: number, description: string, event: SimEvent, causedByStep: number): SimError | undefined {
  const auto = ir.automations[ai];
  const conds = evaluateConditions(auto, ai);            // once; stops at first failure; records every result
  const baseLink = { automationId: auto.id, triggerIndex: ti, triggerDescription: description,
                     conditions: conds.results, causedByStep };
  if (!conds.passed) {
    emit({ channel: "automation", event, cause: { ...baseLink, runOutcome: "skipped_conditions_failed" } });
    return undefined;                                     // the existing run, if any, is untouched (R-14)
  }
  const existing = runs.live(ai);
  const mode = effectiveMode(auto);                       // queued/parallel -> single (R-19)
  if (existing && mode === "single") {
    emit({ channel: "automation", event, cause: { ...baseLink, runOutcome: "ignored_already_running" } });
    return undefined;
  }
  let outcome: "started" | "restarted" = "started";
  if (existing && mode === "restart") {
    timers.cancelDelay(existing.runId);                   // removes the queue entry too
    existing.status = "stopped";
    runs.remove(ai);
    outcome = "restarted";
  }
  const link = { ...baseLink, runOutcome: outcome };
  const autoStep = emit({ channel: "automation", event, cause: link });
  const run = runs.start(ai, link, autoStep);
  if (run === undefined) {                                // a second live run: engine defect (PB-5)
    return { code: "internal_invariant", detail: `automation ${auto.id} already has a live run` };
  }                                                       // halts in drainInstant, like an unknown timer id
  startedThisInstant.noteFirstStart(auto.id);
  advanceRun(run);
  return undefined;
}
```

`runs.start` returns `undefined` only if the automation still has a live run. Every path above removes the old run before starting a new one, so this cannot happen from valid inputs; it is handled exactly like the unknown-timer-id path in `onTimerFired`: the error is returned, `drainInstant` sets `halted = "internal_invariant"`, and the already emitted automation step stays in the append-only trace. The `FireOpaque` path in `onEnvCommand` returns the result of `handleFire` in the same way.

**Preconditions:** The automation exists. The simulator is not halted.
**Postconditions:**
- Exactly one `automation` step is emitted, carrying exactly one `runOutcome`.
- After the call, `runs.live(ai)` has at most one run (PB-5).
- If `outcome === "restarted"`, the old run has `status === "stopped"`, its `delay` timer is gone from the queue, and it can never execute another action (PB-6).
- Conditions were evaluated exactly once.

### Evaluating conditions (R-12, R-24)

```ts
function evaluateCondition(c: Condition, path: string, ai: number, out: CondResult[]): boolean {
  switch (c.kind) {
    case "state":         return rec(out, describe(c), c.state.includes(store.get(c.entityId)?.state ?? ""));            // absent: "" (R-39b)
    case "numeric_state": return rec(out, describe(c), inRange(store.get(c.entityId)?.state ?? null, c.above, c.below)); // "error" or absent: leaf fails (R-39a)
    case "and": return c.conditions.every((x, i) => evaluateCondition(x, `${path}.${i}`, ai, out));   // short-circuit, left to right
    case "or":  return c.conditions.some((x, i)  => evaluateCondition(x, `${path}.${i}`, ai, out));
    case "not": return !c.conditions.some((x, i) => evaluateCondition(x, `${path}.${i}`, ai, out)); // true when no child is true (R-38)
    case "opaque": {
      const key = `${ir.automations[ai].id}#${path}`;
      const occ = nextOccurrence(key);
      return rec(out, "opaque condition (seeded choice)", seededChoice(seed, key, occ));
    }
  }
}
```

Top-level conditions are an implicit AND, evaluated left to right and stopping at the first failure (R-38). Each evaluated leaf adds one `{description, passed}` entry.

**Postconditions:** Reads the state store only. No writes. Draws from `seededChoice` only for opaque nodes that are actually evaluated.

### Running actions (A-ORD-2, R-16, R-18, R-25, R-28)

```ts
function advanceRun(run: Run): void {
  run.status = "running";
  const actions = ir.automations[run.automationIndex].actions;
  while (run.actionIndex < actions.length) {
    const a = actions[run.actionIndex++];
    if (a.kind === "service") {
      applyService(a, runCauseLink(run));                 // commitWrite per entity, in entityIds order
    } else if (a.kind === "delay") {
      if (a.duration === 0) continue;                      // R-18: no timer, no yield, run goes on inline
      run.delayTimerId = timers.startDelay(run.runId, now + a.duration);
      run.status = "waiting";
      return;                                              // yields
    } else {
      warn("opaque_action_skipped", ...);                 // R-25
    }
  }
  run.status = "finished";
  runs.remove(run.automationIndex);
}
```

**Preconditions:** `run.status` is `running` or resuming from `waiting`.
**Postconditions:** On return the run is `waiting` with exactly one pending delay timer of a non-zero `delay`, or `finished` (removed from the run table).
**Loop invariant:** `run.actionIndex` increases by one per iteration, so the loop ends after at most `actions.length` iterations. Actions already executed are never executed again.

### Runaway involvement

`startedThisInstant` records the ids of automations whose run was started or restarted during the current instant, in order of first start, without duplicates (it stays empty when only environment events occur at the instant), and is cleared only when the clock moves to a later instant (`moveClock`). Like `instantCount`, it carries across `apply` calls at the same instant. It gives M6 a candidate set for the cycle without extra tracing.

## Correctness Properties

Each property is stated over arbitrary valid inputs. Property N is also referred to as SP-N elsewhere in this document. PB numbers come from `docs/planning/07` and the testing rule.

### Property 1: determinism (PB-3, REQ-S1, MWP-4b)

**Validates: Requirements 12.1, 12.2, 12.3, 12.4**

For all IRs `ir`, options `o`, and command lists `cs`, running `simulate(ir, cs, o)` twice gives `JSON.stringify` equal traces, warnings and final states. This also holds with a deterministic `EnvironmentPort` attached, and when options are rebuilt from the same seed.

### Property 2: non-decreasing time (PB-4)

**Validates: Requirements 2.2, 2.3**

For every trace `t`, `t[i].time <= t[i+1].time` and `t[i].index === i`. Also `sim.now` never decreases between `apply` calls.

### Property 3: `single` mode (PB-5)

**Validates: Requirements 9.2, 9.6**

For every command prefix of a simulated house, `snapshot().activeRuns` contains at most one run per automation. For an automation in `single` mode, an `automation` step with `runOutcome: "started"` occurs only when no run was active, and with `ignored_already_running` only when one was.

### Property 4: `restart` cancels the old run (PB-6)

**Validates: Requirements 9.3, 9.4**

If an automation step has `runOutcome: "restarted"` for run `r1` at time `t`, then no `state` step whose `cause.causedByStep` is the automation step of `r1` has time `> t`. Also the old run's delay timer is absent from `snapshot().pendingTimers` right after the restart.

### Property 5: crossing only (PB-7)

**Validates: Requirements 6.1, 6.2, 6.3, 6.5**

For an automation with a `numeric_state` trigger without `for`, take the sequence of values written to that entity. Between two consecutive `automation` steps caused by that trigger there is at least one value that classifies as `no_match` (out of range, `unknown` or `unavailable`). A value that classifies as `error` does not count, because it does not re-arm the entity (R-08, R-09). Before the first such step, the entity was armed at t = 0 or some earlier value classified as `no_match`. For a trigger with `for`, a fire at time `T` implies that the value written at `T - for` (the write that started the wait) classified as `match` while the entity was armed (R-11), and that every value written in the half-open window `[T - for, T)` after that start write classifies as `match`. A write at exactly `T` is not constrained, because the expiry is processed before a same-instant cancelling change (R-37). A trigger with `for: 0` behaves as a trigger without `for` (R-42), so the without-`for` rule applies to it.

### Property 6: cascade bound (PB-8, R-30)

**Validates: Requirements 10.1, 10.2, 10.4**

For every virtual instant, the total number of events processed at that instant across all `apply` calls is at most `cascadeBound`, or some `apply` at that instant returned `outcome.kind === "runaway"`. `QuiescentOutcome.maxSameInstantEvents <= cascadeBound` always. A planted two-automation zero-delay loop (A: light on turns switch on, B: switch on turns light off, and so on) always returns `runaway` and halts. A subsequent `apply` returns `{ ok: false, error: { code: "halted" } }`. Several commands applied at the same instant whose combined cascade exceeds the bound produce `runaway`, even though each one alone stays below it. `Advance(0)` between them does not reset the count; an `Advance` to a later instant does.

### Property 7: runaway report content (REQ-S2)

**Validates: Requirements 10.3**

For a `runaway` outcome, `lastStepIndex < trace.length`, and `involvedAutomationIds` equals the ids of the automations with a `started` or `restarted` automation step at the runaway instant (since the clock last advanced, across `apply` calls), in first-start order, without duplicates, with every id belonging to the IR. The list is empty exactly when no such step exists, that is, when environment events alone (EnvCommand, sensor reports, the state changes they cause, and timer expiries that start no run) reached the bound. Example: with `cascadeBound` 1 and one `ManualToggle`, the EnvCommand uses the only allowed event and the light's `StateChanged` is refused before any trigger matches, giving `{"kind":"runaway","time":0,"eventsProcessed":1,"lastStepIndex":1,"involvedAutomationIds":[]}`. At the default bound of 1,000 an empty list needs at least 1,000 environment events at one instant with no automation starting. An empty list means the runaway is environment-only; the explorer (M4) should not report it as an automation-interaction (RunawayLoop) ghost. That classification is M4's decision and is out of scope here.

### Property 8: premature off (S2, `single`)

**Validates: Requirements 17.1**

Automation: trigger motion `to: on`; actions: light on, `delay` 10 s, light off; `mode: single`. Commands: `Motion on`, `Advance 3 s`, `Motion off`, `Advance 4 s`, `Motion on`, `Advance 20 s`. Expected: the `state` step setting the light to `off` has `time === 10_000`, motion is `on` at that time, and the t7 trigger step has `runOutcome: "ignored_already_running"`.

### Property 9: delayed off (S2, `restart`)

**Validates: Requirements 17.2**

Same commands with `mode: restart`. Expected: the t7 step has `runOutcome: "restarted"`, there is no `off` write at t10 (SP-4), and the `off` write is at `time === 17_000`.

### Property 10: S3, `for` reset

**Validates: Requirements 17.3, 5.5**

Automation: door `to: on`, `for: 5 s`, action: alarm helper on. Commands: `Door open`, `Advance 3 s`, `Door closed`, `Advance 1 s`, `Door open`, `Advance 10 s`. Expected: exactly one `automation` step, at `time === 9_000`; no automation step at `5_000`. This is the property that carries R-05 (verified from HA source; S3 checks it against real HA).

### Property 11: cancellation never advances the clock

**Validates: Requirements 2.6**

After a restart cancels a delay set for `t + D`, `Advance("to_next_timer")` moves to the next scheduled event (timer or sensor report, R-41) and never to `t + D` unless a live scheduled event exists there.

### Property 12: writes are changes

**Validates: Requirements 11.2, 4.3**

A `state` step exists only if `effect.old !== effect.new`. Setting an entity to its current value never adds a step (R-03).

### Property 13: conditions once

**Validates: Requirements 7.1**

For each fire, the `conditions[]` list in the cause is produced by one evaluation, and later state changes within the run do not alter it. Check: after a fire, change a condition entity during a `delay`; the trace for that run is unchanged and no second condition record appears.

### Property 14: condition before mode

**Validates: Requirements 9.1, 9.5**

An automation in `restart` mode whose condition fails at re-trigger leaves the previous run's delay timer in place (S5 expectation, R-14).

### Property 15: opaque determinism

**Validates: Requirements 12.5**

For the same seed, an opaque condition at the same key and occurrence gives the same choice. Different seeds are allowed to differ. Removing an unrelated command does not change the choice for other keys.

### Property 16: shape

**Validates: Requirements 11.3, 11.4**

Every `automation` step has a `cause` with one of the four `runOutcome` values. Every `state` step caused by a run has a `cause.causedByStep` that points to an `automation` step at an earlier or equal index.

### Property 17: error as value

**Validates: Requirements 13.2, 13.3, 13.4, 13.5**

Invalid commands (unknown area, `FireOpaque` on a non-opaque trigger, negative `Advance`) return `ok: false` with the matching `SimError` code and leave the trace unchanged.

### Property 18: horizon

**Validates: Requirements 2.4**

`Advance` beyond 24 h leaves `now === horizonMs`, reports `horizonReached: true`, and processes no event after the horizon.

### Property 19: ordering-policy robustness

**Validates: Requirements 3.6**

For any `OrderingPolicy`, `simulate` returns no `SimError` for valid inputs, PB-4 holds, and the trace is deterministic: the same inputs with the same policy give an identical trace. A different policy can change outcomes, not only the order of same-instant steps. For example, it can change which run is ignored under `single`, and so which states are written.

### Property 20: from-only `for:` wait (R-34, R-04)

**Validates: Requirements 5.4, 5.8**

For a `state` trigger with `from` set, `to` unset and `for: F`, a wait started at time `s` by a transition out of state `x` fires at `s + F` exactly when the entity does not return to `x` in `(s, s + F)`. Changes to other states neither cancel it nor start a replacement. Cases that must hold, with `F = 5 s`:

- `from: on`: on → off at t0, off → unavailable at t2. The trigger fires at t5.
- `from: on`: on → off at t0, off → on at t2. No fire.
- `from: [on, dim]`: on → off at t0 (W1), off → dim at t1, dim → off at t2 (W2). Two fires: W1 at t5, W2 at t7. With an action that has no `delay`, both produce an `automation` step with `runOutcome: "started"`.

No `EnvCommand` writes arbitrary state strings. The pure wait layer (`matchStateTrigger`, `holdForStateTrigger`, `waitHolds`) is tested with these exact strings. The simulator-level test uses the same shapes with numeric state strings (for example `"1"` for on, `"2"` for off, `"3"` for unavailable or dim), written by a scripted stub `EnvironmentPort` through `scheduleSensorReport`.

## Example Usage

```ts
import { parseAutomations, createSimulator } from "@hauntproof/engine";

const ir = parseAutomations(`
- alias: Motion light
  mode: single
  triggers:
    - trigger: state
      entity_id: binary_sensor.hall_motion
      to: "on"
  actions:
    - action: light.turn_on
      target: { entity_id: light.hall }
    - delay: "00:00:10"
    - action: light.turn_off
      target: { entity_id: light.hall }
`);

const layout = {
  areas: [{ id: "hall", name: "Hall", lights: [{ entityId: "light.hall", contributionLux: 350 }],
            luxSensors: [], motionSensors: ["binary_sensor.hall_motion"], doors: [] }],
};

const made = createSimulator(ir, { seed: 42, layout });
if (!made.ok) throw new Error(made.error.code);   // test code only; the engine returns values
const sim = made.sim;

sim.apply({ kind: "Motion", area: "hall", on: true });
sim.apply({ kind: "Advance", deltaMs: 3_000 });
sim.apply({ kind: "Motion", area: "hall", on: false });
sim.apply({ kind: "Advance", deltaMs: 4_000 });
sim.apply({ kind: "Motion", area: "hall", on: true });   // ignored_already_running under single
sim.apply({ kind: "Advance", deltaMs: 20_000 });

console.log(sim.getState("light.hall"));                  // "off"
```

Replaying from a failure (the caller logs the seed and the command list):

```ts
const res = simulate(ir, commands, { seed, layout });
// res.trace is byte-identical for equal inputs (SP-1)
```

An M3 stub port for tests (a real one arrives with M3):

```ts
const lux: EnvironmentPort = {
  onEnvCommand(cmd, ctx) {
    if (cmd.kind === "SetAmbient") ctx.scheduleSensorReport(ctx.now, `sensor.${cmd.area}_lux`, { dark: 5, dusk: 80, day: 600 }[cmd.level]);
  },
};
```

## Error Handling

The testing-and-security rule allows only `parseAutomations` to catch unexpected exceptions. The simulator therefore has no `try`/`catch`. Expected failures are returned as values.

### Scenario: invalid command

**Condition**: unknown `area` for `Motion` or `SetAmbient`, `FireOpaque` naming a missing automation or a non-opaque trigger, `Advance` with a negative delta.
**Response**: `apply` returns `{ ok: false, error }`. Validation happens before any step is emitted, so nothing is half-applied.
**Recovery**: the simulator remains usable. The caller may apply another command.

### Scenario: duplicate automation id

**Condition**: two automations in the IR share an `id`.
**Response**: `createSimulator` returns `{ ok: false, error: { code: "duplicate_automation_id" } }`.
**Recovery**: the caller shows the error. The parser should already warn about duplicate ids, so this is a safety net.

### Scenario: invalid IR duration

**Condition**: a `delay` duration or trigger `for:` duration in the IR is negative or not finite (`NaN`, `Infinity`, `-Infinity`). Zero is valid (R-18).
**Response**: `createSimulator` returns `{ ok: false, error: { code: "invalid_duration", automationId, path, value } }` for the first such duration in IR order, before building any state. It never throws.
**Recovery**: the caller shows the error. This keeps PB-4 intact: no timer can be scheduled before `now` or at a non-comparable time.

### Scenario: runaway cascade

**Condition**: a 1,001st event would be processed at one virtual instant, counting the events of every `apply` call at that instant (R-30).
**Response**: the `apply` call that reaches the limit returns `ok: true` with `outcome.kind === "runaway"`, even if earlier calls at the same instant used most of the budget. The simulator is halted. It is a finding for the explorer (the `RunawayLoop` ghost), not an error.
**Recovery**: later `apply` calls return `{ code: "halted", reason: "runaway" }`. Callers start a new simulator to continue.

### Scenario: horizon reached

**Condition**: an `Advance` would pass 24 simulated hours.
**Response**: `now` stops at the horizon, `horizonReached: true`. No finding.
**Recovery**: none needed. The explorer reports the horizon as part of the explored bound.

### Scenario: internal invariant failure

**Condition**: a `TimerFired` for an unregistered timer, a `TimerFired` for an orphaned delay timer (its run is not live, is not `waiting`, or is waiting on a different `delayTimerId`), or `runs.start` in `handleFire` returning `undefined` because the automation still has a live run.
**Response**: `apply` returns `{ ok: false, error: { code: "internal_invariant" } }` and the simulator halts.
**Recovery**: this means an engine defect. A regression test is required (every bug gets one).

### Scenario: unsupported construct reaching the simulator

**Condition**: unknown service name, opaque action, write to an unseen entity.
**Response**: a `SimWarning` is recorded and the step is skipped (or the entity created for R-29). The run continues.
**Recovery**: warnings surface in the coverage panel together with the parser's.

## Testing Strategy

### Unit testing approach (Vitest)

Files under `packages/engine/test/sim/`.

- `queue.test.ts`: ordering by `(time, seq)`, FIFO among equal times, tombstones skipped by `peekTime`, cancelled entries never move the clock.
- `seededChoice.test.ts`: same inputs same output, key independence, occurrence sensitivity.
- `stateTrigger.test.ts`, `numericTrigger.test.ts`: one test per row R-01, R-04 to R-11, R-33, R-34 and R-40, including the inferred ones, each labelled with its register ID in the test name. These include:
  - "R-04: to [a, b] without from, a → b restarts the wait"
  - "R-04: from x, to [a, b], a → b cancels the wait and starts none"
  - "R-34: from-only wait survives on → off → unavailable and fires at start + for"
  - "R-34: from-only wait is cancelled when the entity returns to the state it left"
  - "R-34: overlapping waits for from [on, dim] both fire"
  - "R-33: absent old state never matches a trigger with from"
  - "R-11: numeric in_range wait is cancelled on leaving the range and not restarted by in-range changes"
  - "R-09: an in-range initial value is not armed and does not fire"
  - "R-09: an unknown initial value arms, so the first in-range value fires"
  - "R-09: abc between two in-range values does not cause a second fire"
  - "R-09: abc after an out-of-range value leaves the entity armed, so the next in-range value fires"
  - "R-11: in-range changes during a for wait do not restart it"
  - "R-11: abc during a for wait cancels it, and the next in-range value starts no wait unless re-armed"
  - "R-10: a value equal to the threshold does not match"
  - "R-40: nan matches"
- `numeric.test.ts`: `parseHaFloat` and `classifyNumeric` on the R-40 forms, each test named with its ID: accepted (`" 42 "`, `"+1.5"`, `"-.5"`, `"5."`, `"1e3"`, `"1_000"`, `"nan"`, `"NaN"`, `"inf"`, `"-Infinity"`), rejected as `error` (`""`, `"0x10"`, `"1__0"`, `"_1"`, `"1_"`, `"abc"`), and `no_match` for `null`, `unknown` and `unavailable`.
- `simulator.numeric.test.ts`: the R-09 and R-11 cases end to end where the simulator can produce the values. Initial values come from `initialStates` (including `"abc"`), and later values from a scripted stub `EnvironmentPort` through `scheduleSensorReport`, which writes `String(value)` (`String(NaN)` is `"NaN"`, which classifies as `match`). Mid-run `"abc"`, `unknown` and `unavailable` cannot be written by a sensor report, so those sequences are tested at the pure layer (`matchNumericTrigger`, `waitHolds`) with the exact strings.
- `waitHold.test.ts`: `waitHolds` for `stays`, `not_returned` and `in_range`; `holdForStateTrigger` for each combination of `from` and `to`.
- `simulator.waits.test.ts`: the R-34 cases end to end through a scripted stub `EnvironmentPort` (SP-20); "R-07: a change of one entity leaves waits on another entity alone"; "R-36: a new wait is not checked against the event that started it"; "R-37: a for expiry and a cancelling change at the same instant: the trigger fires".
- `conditions.test.ts`: `state`, `numeric_state`, `and`, `or`, `not`, opaque, left-to-right short-circuit and result recording ("R-38: …"), missing or non-numeric values in `numeric_state` conditions ("R-39a: …", including `unknown` and `unavailable` giving false and `"abc"` failing the leaf), and a `state` condition on an absent entity ("R-39b: …").
- `modes.test.ts`: `single` ignore, `restart` cancel, failing-condition behaviour under both modes ("R-14: …"), `queued`/`parallel` as `single`, and "R-35: one event matching two triggers of a `single` automation with no delay runs it twice".
- `actions.test.ts`: service mapping (R-28), no-change writes, unknown service warning, opaque action skip, `delay` 0.
- `commandResolver.test.ts`: each `EnvCommand` mapping (R-27) and the `unknown_area` error.
- `fixtures.test.ts`: S2 (`single`, `restart`) and S3 as simulated fixtures (SP-8 to SP-10). These are Hauntproof results only. The "real HA" columns stay empty until M9.
- `cascade.test.ts`: planted zero-delay loop yields `runaway` at the 1,001st event, then `halted`. "R-30: commands at the same instant share one count": with a small `cascadeBound` (set through `bounds`), several commands applied at one instant without a time advance each stay below the bound alone but exceed it together, and the last one returns `runaway`. The test first asserts each command's own event count, so the setup is checked rather than assumed. Variants: `Advance(0)` and `Advance("to_next_timer")` with no live scheduled event between the commands still give `runaway`; an `Advance` to a later instant between them does not.
- `horizon.test.ts`: SP-18.
- `simulator.validate.test.ts`: `invalid_duration` for negative and non-finite `delay` and `for:` durations (first offending one in IR order, zero accepted), and `RunTable.list()` order after a restart of a lower-index automation.
- `trace.test.ts`: SP-16 shape and causal links on S2.

Each register item has at least one test whose name contains its ID, so a missing test is easy to spot.

### Property-based testing approach

**Property test library**: fast-check inside Vitest, using `fcConfig` from `test/helpers/fc.ts`. fast-check prints the seed and path on failure, so a failing property is replayed with `{seed, path}`.

- `determinism.property.test.ts`: SP-1, with a random house generator (IR built directly, not via YAML) and random command lists. Run at least 1,000 iterations for the M2 gate ("determinism property holds for 1,000 runs"), using `numRuns: 1000` for this file only.
- `time.property.test.ts`: SP-2.
- `modes.property.test.ts`: SP-3, SP-4, SP-14.
- `numeric.property.test.ts`: SP-5, using a stub port that turns `SetAmbient` into sensor reports, plus random value sequences. At the pure layer, the sequences also include threshold-equal values, `unknown`, `unavailable`, `"abc"` and `"nan"`.

The lux feedback loop (S1) depends on the `numeric_state` rules R-08 to R-11 and R-40. Its lux triggers fire again on each cycle only because the light's own effect moves the reported value back out of range, which re-arms them. A mistake in arming can hide the loop or invent one, so these tests guard one of the two P0 ghosts.
- `cascade.property.test.ts`: SP-6, SP-7 over random pairs of automations that write each other's triggers.
- `ordering.property.test.ts`: SP-19.
- `waits.property.test.ts`: SP-20 over random state timelines for from-only `for:` triggers, compared with a brute-force reference that checks each wait's window directly.

Each property test logs the seed given to `createSimulator` in its failure message, because the simulator seed is separate from the fast-check seed. Both are needed to replay.

### Integration testing approach

- `parse → simulate` on small YAML fixtures: the S2 and S3 YAML goes through `parseAutomations`, then the simulator. This also proves that the legacy and modern renderings simulate to the same trace (a PB-1 consequence at the simulator level).
- The Hollow House fixture from P0-11 is not available yet. A Hollow House smoke test stays skipped, like `hollowHouse.test.ts`, until the fixture exists. No fabricated fixture is added.
- Golden JSON for the S2 and S3 traces lives in `fixtures/semantics/`, replacing the placeholder README table only after the files exist.

### Bugfix rule

Every bug found later gets a regression test or property, in a `bugfix-*` spec where applicable.

## Performance Considerations

- Event-jump time makes cost proportional to the number of events. A `for: 3600 s` wait costs one queue entry.
- Trigger matching scans every automation for each `StateChanged`. The Hollow House has 12 to 25 automations, so this is cheap. A map from entity id to `(automation, trigger)` list, built once in `createSimulator`, is a safe optimisation and is included in the design to keep per-event work small. Match order is still IR order (the lists are built in IR order).
- The trace grows with events. The explorer limits runs to 20 commands, and the cascade bound caps one instant at 1,000 events, so memory is bounded for a single run (about 20 commands times 1,000 events in the worst case).
- No timing numbers are claimed here. Performance is measured later by the benchmark script and reported with real output.

## Security Considerations

- Entity ids and strings from the IR are used only as map keys and text. Nothing is evaluated, no templates, no `eval`.
- No filesystem, environment, network or clock access. The only sources of variation are the seed and the command list.
- Opaque nodes are never executed. They are modelled as choices.
- Numeric parsing uses `parseHaFloat`, a fixed regular expression that mirrors Python `float()` (R-40). `""` and `"0x10"` are classified `error`, not numbers. `Number()` is applied only to strings that have already passed that check. The pattern is anchored and has no nested quantifiers over the same characters, so it cannot backtrack catastrophically.
- REQ-SEC1: nothing in the simulator transmits YAML, specs or results anywhere.

## Dependencies

- No new runtime dependencies. The simulator uses only TypeScript and the standard library, and the frozen types from `packages/engine/src/types.ts`.
- Test-only: `vitest` and `fast-check`, already in the workspace.
- Upstream: `parseAutomations` (M1) for the IR. Downstream: the environment model (M3, through `EnvironmentPort`), the explorer (M4, through `Simulator.apply` and `simulate`), the EARS monitors (M5, which read `TraceStep[]`), and causal annotation (M6, which reads `cause` data).

## Open Items for Review

1. **`Advance` with `to_next_timer` and no live scheduled event (R-41).** The design leaves time unchanged and emits the `env` step. It does not reset the cascade count (R-30). The explorer may prefer to skip such commands.





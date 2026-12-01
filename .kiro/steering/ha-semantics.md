---
inclusion: fileMatch
fileMatchPattern: "packages/engine/src/**"
---

# Home Assistant semantics

Source: docs/planning/03 §3.2, 01 §3–4, SOURCES.md §3, 07 §3. Items marked [inferred] or [assumption] are not verified HA facts.

#[[file:fixtures/semantics/README.md]]

## Triggers

| Trigger | Semantics |
|---|---|
| `state` with `to`/`from` | Fires on a matching transition. Attribute-only changes are ignored when `from`/`to` is set. |
| `state` + `for` | A wait starts on each matching transition. With `to` set (or neither `from` nor `to`), the wait is cancelled by any change away from the state that started it. With only `from` set, the wait continues until the entity returns to the state it left. Moving to another listed `to` state restarts the timer only if that transition also matches `from` (or `from` is unset); with `from: x, to: [a, b]`, a → b cancels the wait and starts none. Timers reset on restart or reload. `for: 0` behaves exactly like no `for:` ([state.py lines 231–233](https://github.com/home-assistant/core/blob/e8ded26fca255866f03899bc0e75f8c372c18ff9/homeassistant/components/homeassistant/triggers/state.py#L231-L233), `if not time_delta: call_action(); return`). Source: [state.py](https://github.com/home-assistant/core/blob/e8ded26fca255866f03899bc0e75f8c372c18ff9/homeassistant/components/homeassistant/triggers/state.py) and [event.py](https://github.com/home-assistant/core/blob/e8ded26fca255866f03899bc0e75f8c372c18ff9/homeassistant/helpers/event.py) at commit e8ded26 (`dev`). |
| `numeric_state` | Crossing uses an armed flag per trigger and entity. The old value is never read. A value that is out of range, `unknown` or `unavailable` arms the trigger. An in-range value fires only when the trigger is armed, and firing disarms it. A non-numeric value such as `"abc"` (anything else Python `float()` rejects) logs a warning and changes nothing: the armed flag stays as it was and nothing fires. At setup an entity is armed only if its value is out of range, `unknown` or `unavailable`. Thresholds are strict: a value equal to `above` or `below` does not match (HA rejects `v >= below` and `v <= above`, so `"nan"` matches). With `for`, the wait starts when an armed trigger sees an in-range value. In-range changes do not restart it. Leaving the range, `unknown`, `unavailable` or a non-numeric value cancels it. Waits never overlap. Conditions are evaluated when the wait expires. With `for: 0` the trigger fires as without `for`, after the armed check ([numeric_state.py lines 229–255](https://github.com/home-assistant/core/blob/e8ded26fca255866f03899bc0e75f8c372c18ff9/homeassistant/components/homeassistant/triggers/numeric_state.py#L229-L255)). Source: [numeric_state.py](https://github.com/home-assistant/core/blob/e8ded26fca255866f03899bc0e75f8c372c18ff9/homeassistant/components/homeassistant/triggers/numeric_state.py) and [conditions.py](https://github.com/home-assistant/core/blob/e8ded26fca255866f03899bc0e75f8c372c18ff9/homeassistant/helpers/condition/conditions.py) at commit e8ded26 (`dev`). |
| Setting a state to its current value | Produces no state-change event. Triggers react to changes, not states. |

**Never implement crossing by comparing old and new values.**

For a single-state `for:` trigger, leaving and returning restarts the timer. This is settled by HA source at commit e8ded26 (state.py, event.py). S3 still checks it against real HA; a source reading is not a test result.

## Conditions

Evaluated once, at trigger time.

## Modes

- `single`: a new trigger while running is ignored (logged "Already running"). Conditions are checked first, so a failing condition is "failed conditions", not "Already running".
- `restart`: conditions are checked first. If they fail, nothing happens and the current run continues. If they pass, the current run is stopped (including a running `delay` or wait) and a new run starts.

Source: `AutomationEntity.async_trigger` in [entity.py](https://github.com/home-assistant/core/blob/e8ded26fca255866f03899bc0e75f8c372c18ff9/homeassistant/components/automation/entity.py) checks conditions before `Script.async_run` in [script.py](https://github.com/home-assistant/core/blob/e8ded26fca255866f03899bc0e75f8c372c18ff9/homeassistant/helpers/script.py) applies the mode, at commit e8ded26 (`dev`). S2 and S5 check this against real HA.
- `queued` / `parallel`: not simulated in P0. Parsed and flagged "approximated as single".

## Delay and wait

`delay` accepts fixed durations (P0 supports fixed). A zero `delay` neither waits nor yields; the run continues with its next action ([script.py `_async_step_delay`, lines 1446–1457](https://github.com/home-assistant/core/blob/e8ded26fca255866f03899bc0e75f8c372c18ff9/homeassistant/helpers/script.py#L1446-L1457): `if not delay: ... return`). A wait reacts only to changes after it starts.

## Cascade ordering

HA documents no ordering guarantee. The simulator uses assumption **A-ORD** (see `architecture-and-tech.md`: FIFO at the current instant) and two separate assumptions: **A-ORD-2** (a run executes inline up to its first non-zero `delay`) and **A-ORD-3** (when one event matches several triggers, runs start in IR order). S1–S3 test end-to-end timing that depends on A-ORD, not A-ORD itself: same-instant order is not observable at the ±1 s real-HA tolerance. Do not describe any of them as an HA fact.

## Syntax

- 2024.10 introduced plural keys and renamed `platform` to `trigger`. The old syntax is still supported.
- The `service:` → `action:` rename date (once claimed as 2024.8) is not verified. The parser accepts both either way.

## Template sensors

State-based template entities update as soon as referenced data updates (zero delay). That is why the validation harness uses a `mode: restart` sensor-reporter automation with `delay: 2 s` for the lux sensor, not a plain template sensor.

## Termination

Cascade bound: 1,000 events per virtual instant, counted across commands and reset only when the clock advances (RunawayLoop). Horizon 24 simulated hours per run.

## Semantics scenarios (HA agreement)

| ID | Scenario | Expected |
|---|---|---|
| S1 | Lux feedback loop (motion on/lux below 50 → light on; lux above 300 → light off), reporter delay 2 s | Oscillation at about one flip per 2 s |
| S2 | `single` vs `restart` motion light (delay 10 s). Motion on t0, off t3, on t7 | `single`: light off at t10 with motion on. `restart`: light off at t17. |
| S3 | `state` + `for: 5 s`. Open t0, close t3, open t4 | Fires at t9, not t5 |
| S4 (P1) | `numeric_state` no re-fire (lux 400 → 350 → 320 → 280 → 330) | Fires at the first crossing only, and again only after dropping below then rising above |
| S5 (P1) | `restart` with a failing condition | Previous run is not restarted ("only restarts if its conditions are met") |

Real-HA timing tolerance in comparisons: ±1 s. Disagreements are classified as *our bug*, *our assumption (e.g. A-ORD)*, or *HA nondeterminism*, and are disclosed, never removed.

## Sources

- https://www.home-assistant.io/triggers/state/
- https://www.home-assistant.io/triggers/numeric_state/
- https://www.home-assistant.io/docs/automation/how-automations-react-to-changes/
- https://www.home-assistant.io/docs/automation/modes/
- https://www.home-assistant.io/docs/automation/condition/
- https://www.home-assistant.io/building-blocks/delay/
- https://www.home-assistant.io/building-blocks/wait_for_trigger/
- https://www.home-assistant.io/integrations/template/
- https://home-assistant.io/blog/2024/10/02/release-202410/

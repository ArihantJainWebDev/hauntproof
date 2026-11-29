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
| `state` + `for` | A pending wait starts on a matching transition and is cancelled by any non-matching change before expiry. With a `to` list, moving to another listed state restarts the timer. Timers reset on restart or reload. |
| `numeric_state` | Fires only on crossing from not-matching to matching. It does not keep firing while the value stays on the same side. With `for`, the value must stay in range for the duration. |
| Setting a state to its current value | Produces no state-change event. Triggers react to changes, not states. |

[inferred] For a single-state `for:` trigger, leaving and returning restarts the timer. Verified for `to` lists only. To be validated by HA scenario S3.

## Conditions

Evaluated once, at trigger time.

## Modes

- `single`: a new trigger while running is ignored (logged "Already running").
- `restart`: stops the current run, including a running `delay` or wait, then starts a new run only if the conditions pass.
- `queued` / `parallel`: not simulated in P0. Parsed and flagged "approximated as single".

## Delay and wait

`delay` accepts fixed durations (P0 supports fixed). A wait reacts only to changes after it starts.

## Cascade ordering

HA documents no ordering guarantee. The simulator uses assumption **A-ORD** (see `architecture-and-tech.md`: FIFO at the current instant). A-ORD is tested against real HA in S1–S3. Do not describe it as an HA fact.

## Syntax

- 2024.10 introduced plural keys and renamed `platform` to `trigger`. The old syntax is still supported.
- The `service:` → `action:` rename date (once claimed as 2024.8) is not verified. The parser accepts both either way.

## Template sensors

State-based template entities update as soon as referenced data updates (zero delay). That is why the validation harness uses a `mode: restart` sensor-reporter automation with `delay: 2 s` for the lux sensor, not a plain template sensor.

## Termination

Cascade bound 1,000 same-instant events (RunawayLoop). Horizon 24 simulated hours per run.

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

# Bugfix Requirements Document

## Introduction

The temporal simulator (`packages/engine/src/sim`) treats a zero duration as a real wait in two places where Home Assistant does not. The semantics-auditor found both. The user then checked them against Home Assistant source at commit e8ded26 (`dev`).

- **Bug 1, `delay: 0`.** In Home Assistant, `_async_step_delay` in [helpers/script.py](https://github.com/home-assistant/core/blob/e8ded26fca255866f03899bc0e75f8c372c18ff9/homeassistant/helpers/script.py) handles an empty delay with `if not delay: ... return`. A zero delay neither waits nor yields, and the run continues inline to the next action. Hauntproof (register row R-18, `sim/actions.ts`, and `advanceRun` in `sim/simulator.ts`) schedules a TimerFired event at the current instant and yields. In a same-instant cascade, a `mode: restart` re-trigger can then cancel the rest of the run, although Home Assistant would already have executed those actions inline.
- **Bug 2, `for: 0` on `state` and `numeric_state` triggers.** In Home Assistant, [triggers/state.py](https://github.com/home-assistant/core/blob/e8ded26fca255866f03899bc0e75f8c372c18ff9/homeassistant/components/homeassistant/triggers/state.py) runs `if not time_delta: call_action(); return`, and [triggers/numeric_state.py](https://github.com/home-assistant/core/blob/e8ded26fca255866f03899bc0e75f8c372c18ff9/homeassistant/components/homeassistant/triggers/numeric_state.py) runs `if time_delta: ... timer ... else: call_action()`. A zero `for:` fires exactly like no `for:`. Hauntproof (`sim/triggers/stateTrigger.ts` and `sim/triggers/numericTrigger.ts`) treats only an absent `for` as "no `for:`". For `for: 0` it starts a 0 ms wait, so a change away processed earlier at the same instant cancels the firing, and conditions are evaluated at the expiry instead of at the matching change.

Impact: findings, counterexamples and fix verdicts for configurations that contain `delay: 0` or `for: 0` can differ from Home Assistant behaviour. No golden house or sample uses these values today, so the stored golden outputs are expected to stay the same.

**Documentation in scope.** The fix updates the R-18 register row (`.kiro/specs/temporal-simulator/design.md`) and `.kiro/steering/ha-semantics.md`, citing the Home Assistant source lines above at commit e8ded26. Other text that describes the old behaviour and must agree with the fix: the module comments for R-18 in `sim/actions.ts` and `sim/simulator.ts`, temporal-simulator requirement 8.3 ("SHALL schedule a timer at the current Virtual_Instant and continue in FIFO order rather than inline"), and the R-37 sentence "With `for: 0`, plain queue order decides."

**Existing tests that encode the defect.** `test/sim/actions.test.ts` ("R-18: delay 0 continues in FIFO order, not inline") and the `for: 0` regression example in `test/sim/numeric.property.test.ts` ("R-37, PB-7: with for: 0 only the start write is checked ...", which expects the firing to be caused by a `timer` step) assert the old behaviour. They are rewritten to the corrected behaviour, not deleted.

**Process rules set by the user (for the design and tasks phases).**

1. Write a failing test for each bug first and show it failing: (a) a same-instant `mode: restart` cascade with `delay: 0`; (b) a `for: 0` trigger with a same-instant change away, for both `state` and `numeric_state`, with the `numeric_state` case keeping the armed-flag rule.
2. Then fix.
3. Run `pnpm golden`, the 1,000-run determinism gate (`test/sim/determinism.property.test.ts`, PB-3) and the four M7 acceptance tests, and report the results.
4. Run `pnpm verify` at the end.
5. Do not commit.

## Bug Analysis

### Current Behavior (Defect)

1.1 WHEN a run reaches a `delay` action with a duration of 0 THEN the system schedules a TimerFired event at the current instant, sets the run to `waiting` and yields, so every event already queued at that instant is processed before the run's next action, and the trace records an extra `timer` step

1.2 WHEN a `mode: restart` automation's run reaches `delay: 0` and an event queued earlier at the same instant re-triggers that automation with passing conditions THEN the system stops the run and removes its zero-delay timer, so the actions after the `delay: 0` never execute, although Home Assistant executes them inline before the re-trigger

1.3 WHEN a `state` trigger with `for: 0` matches a transition THEN the system starts a 0 ms wait instead of firing, and if a change away from the matched state is processed at the same instant before the wait's timer, the wait is cancelled and the trigger never fires

1.4 WHEN a `state` trigger with `for: 0` fires through its 0 ms wait THEN the system evaluates the automation's conditions at the wait's expiry, after other events at that instant, and records the automation step as caused by a `timer` step instead of the matching `state` step

1.5 WHEN an armed `numeric_state` trigger with `for: 0` sees an in-range value THEN the system disarms it and starts a 0 ms `in_range` wait instead of firing, and if an out-of-range, `unknown`, `unavailable` or non-numeric value is processed at the same instant before the wait's timer, the wait is cancelled and the trigger never fires

1.6 WHEN an armed `numeric_state` trigger with `for: 0` fires through its 0 ms wait THEN the system evaluates the automation's conditions at the wait's expiry and records the automation step as caused by a `timer` step instead of the matching `state` step

### Expected Behavior (Correct)

2.1 WHEN a run reaches a `delay` action with a duration of 0 THEN the system SHALL continue the run inline to its next action without scheduling a TimerFired event, without yielding, without setting the run to `waiting`, and without adding a `timer` step to the trace

2.2 WHEN a `mode: restart` automation's run reaches `delay: 0` and an event queued at the same instant would re-trigger that automation with passing conditions THEN the system SHALL execute the run's remaining actions, up to its next non-zero `delay` or its end, before that event is processed, so the re-trigger can only stop actions that come after a non-zero `delay`

2.3 WHEN a `state` trigger with `for: 0` matches a transition THEN the system SHALL fire on that transition exactly as it does for the same trigger without `for:`: no wait and no timer are created, the trigger description is the same, conditions are evaluated at the matching change, the automation step is caused by the matching `state` step, and a later change at the same instant cannot cancel the firing

2.4 WHEN an armed `numeric_state` trigger with `for: 0` sees an in-range value THEN the system SHALL disarm it and fire on that change exactly as it does for the same trigger without `for:`: no wait and no timer are created, conditions are evaluated at the matching change, and the automation step is caused by the matching `state` step

2.5 WHEN a disarmed `numeric_state` trigger with `for: 0` sees an in-range value THEN the system SHALL NOT fire, so two consecutive firings always have a non-matching value between them (armed-flag rule, PB-7)

### Unchanged Behavior (Regression Prevention)

3.1 WHEN a run reaches a `delay` action with a duration greater than 0 THEN the system SHALL CONTINUE TO schedule a timer at the current time plus the duration and suspend the run until it fires, and a `mode: restart` re-trigger with passing conditions SHALL CONTINUE TO stop the run and remove its delay timer (R-16, R-17, S2)

3.2 WHEN a run starts THEN the system SHALL CONTINUE TO execute its actions inline up to its first non-zero `delay` or its end, processing no other queued event in between (A-ORD-2), and SHALL CONTINUE TO follow A-ORD and A-ORD-3 for same-instant ordering

3.3 WHEN a `state` trigger has a `for:` greater than 0 THEN the system SHALL CONTINUE TO start a wait on each matching transition with the existing hold rules (R-04, R-05, R-06, R-34), fire at the expiry, and evaluate conditions at the expiry (R-13), so S3 still fires at t9 and not t5

3.4 WHEN a `numeric_state` trigger has a `for:` greater than 0 THEN the system SHALL CONTINUE TO start an `in_range` wait only for an armed entity, not restart it on in-range changes, cancel it on an out-of-range, `unknown`, `unavailable` or non-numeric value, and fire at the expiry (R-11, R-13)

3.5 WHEN a `numeric_state` trigger sees any value, with any `for:` value or none THEN the system SHALL CONTINUE TO apply the armed-flag rule unchanged: an out-of-range, `unknown` or `unavailable` value arms, a non-numeric value such as `"abc"` leaves the flag unchanged and fires nothing, an in-range value fires only when armed and firing disarms, and the old value is never read (R-08, R-09, PB-7)

3.6 WHEN a `for:` expiry and a cancelling change fall on the same instant for a `for:` greater than 0 THEN the system SHALL CONTINUE TO fire the expiry first (R-37)

3.7 WHEN a trigger or `delay` has no zero duration THEN the system SHALL CONTINUE TO produce the same trace, warnings, final states and results as before the fix

3.8 WHEN YAML containing `for: 0` or `delay: 0` is parsed THEN the system SHALL CONTINUE TO keep the value as written in the IR (`for: 0` on the trigger, a `delay` action with duration 0), with no parser change

3.9 WHEN the `for_stabilisation` fix template inspects an oscillating trigger with `for: 0` THEN the system SHALL CONTINUE TO treat that trigger as already having a `for:` key and leave it unpatched

3.10 WHEN `createSimulator` receives a trigger `for:` or `delay` duration of 0 THEN the system SHALL CONTINUE TO accept it, and SHALL CONTINUE TO reject a negative or non-finite duration with an `invalid_duration` error and never throw

3.11 WHEN a same-instant cascade does not quiesce THEN the system SHALL CONTINUE TO stop it at the 1,000-event cascade bound and report a RunawayLoop (PB-8), and `single` and `restart` SHALL CONTINUE TO satisfy PB-5 and PB-6

3.12 WHEN `pnpm golden` runs without regenerating THEN the system SHALL CONTINUE TO match every stored golden file, so the Quiet House still shows 0 ghosts and the Hollow House still shows the lux feedback loop and the `single`-mode premature-off ghost

3.13 WHEN the 1,000-run determinism gate runs (PB-3, `test/sim/determinism.property.test.ts`) THEN the system SHALL CONTINUE TO give identical traces, warnings, final states and results for identical inputs

3.14 WHEN the four M7 acceptance tests run (`test/fix/acceptance.restartMode.test.ts`, `test/fix/acceptance.motionClear.test.ts`, `test/fix/acceptance.hysteresis.test.ts`, `test/fix/acceptance.forStabilisation.test.ts`) THEN the system SHALL CONTINUE TO pass them, and the `for:`-only lux fix SHALL CONTINUE TO be reported as not fixed

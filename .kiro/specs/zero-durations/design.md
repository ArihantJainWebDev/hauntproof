# Zero Durations Bugfix Design

## Overview

The temporal simulator treats a zero duration as a real wait in two places where Home Assistant does not.

- **`delay: 0`.** `stepAction` in `packages/engine/src/sim/actions.ts` (lines 132–141) turns every `delay` into a yield point, and `advanceRun` in `packages/engine/src/sim/simulator.ts` (lines 674–677) schedules a TimerFired event at `now + 0` and sets the run to `waiting`. Every event already queued at that instant is then processed before the run continues. A same-instant `mode: restart` re-trigger can stop the run and drop the actions after the zero delay.
- **`for: 0`.** `matchStateTrigger` (`sim/triggers/stateTrigger.ts` line 30) and `matchNumericTrigger` (`sim/triggers/numericTrigger.ts` line 46) treat only `for === undefined` as "no `for:`". For `for: 0` they start a 0 ms wait. A same-instant change away that is processed before the wait's timer cancels the firing. When the wait survives, conditions are evaluated at the expiry and the automation step is caused by a `timer` step.

Home Assistant source at commit e8ded26 (`dev`) settles both cases:

| Case | HA source at e8ded26 | Behaviour |
|---|---|---|
| `delay: 0` | [`helpers/script.py` lines 1446–1457](https://github.com/home-assistant/core/blob/e8ded26fca255866f03899bc0e75f8c372c18ff9/homeassistant/helpers/script.py#L1446-L1457), `_async_step_delay`: `if not delay: # Handle an empty delay ... return` | No timer, no wait, no await. The script moves on to its next step. |
| `state` + `for: 0` | [`components/homeassistant/triggers/state.py` lines 231–233](https://github.com/home-assistant/core/blob/e8ded26fca255866f03899bc0e75f8c372c18ff9/homeassistant/components/homeassistant/triggers/state.py#L231-L233): `if not time_delta: call_action(); return` | Same path as no `for:`. `time_delta` is read at line 156. A zero `timedelta` is falsy in Python. |
| `numeric_state` + `for: 0` | [`components/homeassistant/triggers/numeric_state.py` lines 229–255](https://github.com/home-assistant/core/blob/e8ded26fca255866f03899bc0e75f8c372c18ff9/homeassistant/components/homeassistant/triggers/numeric_state.py#L229-L255): arm on no match (229–230), disarm only when armed (231–232), then `if time_delta:` (234) starts the wait, `else: call_action()` (254–255) | The armed check comes first. A zero `for:` then fires like no `for:`. |

The fix introduces one shared predicate, `effectiveWaitMs(ms)`, in a new module `packages/engine/src/sim/duration.ts`. It returns the duration when it is greater than 0 and `undefined` otherwise. The state and numeric matchers use it to decide "fire" or "start a wait", and `stepAction` uses it to decide "yield on a timer" or "continue inline". `advanceRun` gets one new no-op case for the continue step and contains no zero check of its own. The parser, the IR, `createSimulator` validation and the fix templates stay unchanged.

Documentation is brought in line: register row R-18 changes from Assumption to Verified (HA source), a new register row R-42 records the `for: 0` rule, the R-37 sentence about `for: 0` is replaced, and the requirement texts, steering file and module comments that describe the old behaviour are rewritten. Tests that encode the old behaviour are rewritten, not deleted. `for_stabilisation` stays unchanged, and its handling of `for: 0` is documented as a limitation in `.kiro/steering/limitations.md` and the README. Nothing under `validation/` is touched.

## Glossary

- **Bug_Condition (C)**: the simulator input contains a zero duration that the run reaches: a `delay` action with `duration === 0`, or a `state` or `numeric_state` trigger with `for === 0`. Defined formally in "Bug Condition" below.
- **Property (P)**: the desired behaviour for inputs in C. A zero duration behaves exactly as if it were absent: a zero `delay` is skipped inline, and a `for: 0` trigger behaves as the same trigger without `for:`.
- **Preservation**: the behaviour for inputs outside C (no zero duration anywhere in the IR). It must be byte-for-byte the same as before the fix: traces, warnings, final states, `ApplyResult` values, golden files and findings.
- **F / F'**: the simulator before the fix and after the fix.
- **`effectiveWaitMs(ms)`**: the new shared predicate in `sim/duration.ts`. Returns `ms` when `ms !== undefined && ms > 0`, otherwise `undefined`. "Undefined" means "no wait". It mirrors the Python truthiness test HA applies to a non-negative `timedelta` (`if not delay`, `if not time_delta`, `if time_delta`).
- **`erase(ir)`**: a test helper that removes every `delay` action with duration 0 and deletes the `for` key from every trigger whose `for` is 0. It changes nothing else.
- **`stepAction`**: the function in `sim/actions.ts` that says what one action asks the run to do (`writes`, `warning`, `delay`, and after the fix `continue`).
- **`advanceRun`**: the function in `sim/simulator.ts` that executes a run's actions inline up to the first yield (A-ORD-2).
- **`matchStateTrigger` / `matchNumericTrigger`**: the pure trigger matchers in `sim/triggers/`. They return `none`, `fire` or `start_wait`.
- **Armed flag**: the per-(automation, trigger, entity) flag of a `numeric_state` trigger (R-08, R-09). An in-range value fires only when the flag is set, and firing clears it.
- **A-ORD, A-ORD-2, A-ORD-3**: the simulator's ordering assumptions (`.kiro/steering/architecture-and-tech.md`). They are not Home Assistant facts. A-ORD-2 says a run executes inline up to its first yield. After the fix the first yield is the first non-zero `delay`.
- **Same instant**: one value of the virtual clock. Several events can be processed at one instant, in FIFO order of the queue key `(time, seq)` (A-ORD (b)).
- **Stub port**: `packages/engine/test/sim/helpers/stubPort.ts`, a scripted `EnvironmentPort` whose `reports` are scheduled as sensor reports at absolute times. Two reports at the same time give two same-instant writes in list order.

## Bug Details

### Bug Condition

The bug manifests when a run reaches a `delay` action of duration 0, or when a `state` or `numeric_state` trigger with `for: 0` matches a transition (for `numeric_state`: an in-range value while the entity is armed). F then creates a 0 ms timer (a delay timer or a `for:` wait) at the current instant instead of continuing or firing.

The input-level condition below is the one the property tests use to split the input space. It is an over-approximation: an IR can contain a zero duration that no run ever reaches, and then F and F' give the same output. Preservation is only claimed for inputs where the condition is false.

**Formal Specification:**
```
FUNCTION isBugCondition(X)
  INPUT: X = { ir: IR, commands: EnvCommand[], options: SimulatorOptions }
  OUTPUT: boolean

  RETURN EXISTS a IN X.ir.automations SUCH THAT
           (EXISTS t IN a.triggers SUCH THAT
              t.kind IN ["state", "numeric_state"] AND t.for = 0)
        OR (EXISTS d IN a.actions SUCH THAT
              d.kind = "delay" AND d.duration = 0)
END FUNCTION
```

The per-call condition for the pure functions, used by the unit tests:

```
FUNCTION isBugConditionAt(call)
  INPUT: call is one of
         stepAction(action, ctx)
         matchStateTrigger(t, c)
         matchNumericTrigger(t, c, armed)
  OUTPUT: boolean

  CASE call OF
    stepAction(action, ctx):
      RETURN action.kind = "delay" AND action.duration = 0
    matchStateTrigger(t, c):
      RETURN t.for = 0 AND transitionMatches(t, c)              // from/to rules, R-01, R-33
    matchNumericTrigger(t, c, armed):
      RETURN t.for = 0 AND classifyNumeric(c.new, t.above, t.below) = "match" AND armed
  END CASE
END FUNCTION
```

On these calls F returns `{ kind: "delay", until: now }` or `{ kind: "start_wait", forMs: 0, ... }`. F' must return "continue" or "fire".

### Examples

- **Same-instant restart with `delay: 0` (bugfix 1.2, 2.2).** Automation `r` has `mode: restart`, a `state` trigger on `sensor.probe` with neither `from` nor `to`, and actions `light.turn_on light.hall`, `delay: 0`, `switch.turn_on switch.fan`, `delay: 10 s`, `light.turn_off light.hall`. Two stub reports write `sensor.probe` to 1 and then 2 at t = 1 s.
  - F: the first change starts run 1, which turns the light on and yields on a 0 ms timer queued after the second change. The second change restarts `r` and cancels that timer. Run 2 also yields at the zero delay, and only run 2 writes `switch.fan`. The trace has `timer` steps at t = 1 s, and the `switch.fan` write is caused by the second automation step.
  - F': run 1 writes the light and the fan inline and yields on the 10 s timer. The second change restarts `r` and cancels the 10 s timer. Run 2's writes are no-change writes (R-03), so it adds no state steps, and it yields on its own 10 s timer. The `switch.fan` write is caused by the first automation step. No `timer` step exists at t = 1 s, and the light turns off at t = 11 s, caused by run 2.
- **`delay: 0` in FIFO order (bugfix 1.1, 2.1; current test `actions.test.ts` lines 181–227).** A: door on turns the light on, then `delay: 0`, then turns the switch on. B: light on turns a marker on.
  - F: env, door, A started, light, B started, marker, `timer`, switch. 6 events processed.
  - F': env, door, A started, light, switch, B started, marker. 5 events processed, no `timer` step.
- **`state` trigger `for: 0`, same-instant change away (bugfix 1.3, 1.4, 2.3).** A trigger `state sensor.probe to: "1" for: 0` turns `input_boolean.marker` on. Stub reports write 1 and then 2 at t = 1 s.
  - F: the change to 1 starts a 0 ms wait whose timer is queued after the change to 2. The change to 2 fails the wait's `stays` hold and cancels it. Nothing fires.
  - F': the change to 1 fires at once. The automation step is caused by the `state` step that wrote 1, and its description is `state sensor.probe 4 -> 1` (initial state 4), the same as without `for:`.
- **`numeric_state` trigger `for: 0`, same-instant change away, armed rule kept (bugfix 1.5, 1.6, 2.4, 2.5).** A trigger `numeric_state sensor.living_lux above: 300 for: 0`, initial `unknown` (armed). Stub reports: 600 and 5 at t = 1 s, 650 at t = 2 s, 700 at t = 3 s.
  - F: 600 disarms the trigger and starts a 0 ms `in_range` wait. The 5 write is processed before the wait's timer, cancels the wait and re-arms. Then 650 starts a new 0 ms wait, which fires through a `timer` step. 700 does nothing because the entity is disarmed. Fire times: [2 s], caused by a `timer` step.
  - F': 600 fires at once (cause: the 600 `state` step). 5 re-arms. 650 fires at once. 700 does nothing (disarmed, PB-7). Fire times: [1 s, 2 s], each caused by the `state` step of the matching value.
- **Current regression example `numeric.property.test.ts` lines 455–500 (bugfix 1.6).** `above: 300, for: 0`. The port queues a 5 report while the 600 write is handled.
  - F: fires once at t = 0 through a `timer` step that comes after the 5 write.
  - F': fires once at t = 0, caused by the 600 `state` step, before the 5 write is committed. The trace has no `timer` step.
- **Edge case: zero duration never reached.** An automation with `delay: 0` whose trigger never matches. F and F' give the same output. This is why `isBugCondition` is an over-approximation.
- **Edge case: `from`-only `state` trigger with `for: 0`.** `from: ["1"], for: 0`, stub reports 1 → 2 and 2 → 1 at the same instant. F starts a `not_returned` wait that the return cancels, so nothing fires. F' fires once on 1 → 2.

## Expected Behavior

### Preservation Requirements

**Unchanged Behaviors:**
- A `delay` greater than 0 schedules a timer at `now + duration` and suspends the run. A `mode: restart` re-trigger with passing conditions stops the run and removes that timer (R-16, R-17, S2) (bugfix 3.1).
- A run executes inline up to its first non-zero `delay`, and no other queued event is processed in between. A-ORD and A-ORD-3 order same-instant work as before (bugfix 3.2).
- A `state` trigger with `for:` greater than 0 starts a wait on every matching transition, with the hold rules R-04, R-05, R-06 and R-34. It fires at the expiry and evaluates conditions there (R-13). S3 still fires at t9, not t5 (bugfix 3.3).
- A `numeric_state` trigger with `for:` greater than 0 starts an `in_range` wait only for an armed entity, does not restart it on in-range changes, and cancels it on a `no_match` or `error` value (R-11, R-13) (bugfix 3.4).
- The armed-flag rule is unchanged for every `for:` value and for no `for:`. `no_match` arms. `error` (for example `"abc"`) leaves the flag alone and fires nothing. `match` fires only when armed, and firing disarms. The old value is never read (R-08, R-09, PB-7) (bugfix 3.5).
- For `for:` greater than 0, an expiry and a same-instant cancelling change still give "the expiry fires first" (R-37) (bugfix 3.6).
- With no zero duration in the IR, trace, warnings, final states and results are identical to F's (bugfix 3.7).
- The parser keeps `for: 0` and `delay: 0` as written in the IR. No parser change (bugfix 3.8).
- `for_stabilisation` still treats a trigger with `for: 0` as already having `for:` and leaves it unpatched (`fix/templates/forStabilisation.ts` lines 128–129, `o.trigger.for === undefined`) (bugfix 3.9).
- `createSimulator` still accepts 0 and still rejects negative and non-finite durations with `invalid_duration`, without throwing (`isValidDuration`, `simulator.ts` lines 87–90) (bugfix 3.10).
- Cascade bound (PB-8, RunawayLoop at 1,000 same-instant events), PB-5 and PB-6 hold (bugfix 3.11).
- `pnpm golden` matches every stored file without regenerating. Quiet House shows 0 ghosts, and Hollow House shows the lux feedback loop and the `single`-mode premature-off ghost (bugfix 3.12).
- The 1,000-run determinism gate (PB-3) passes (bugfix 3.13).
- The four M7 acceptance tests pass, and the `for:`-only lux fix is still reported as not fixed (bugfix 3.14).

**Scope:**
All inputs that do NOT contain a zero `for:` or a zero `delay` are completely unaffected by this fix. This includes:
- Every sample and golden house (`fixtures/samples/hollow-house`, `fixtures/samples/quiet-house`). Their `for:` and `delay:` values are 1 to 5 minutes. A repository search found no `for: 0`, `delay: 0` or `00:00:00` in `fixtures`, `apps/web/src` or `validation`.
- The S2 and S3 golden traces (`fixtures/semantics/*.trace.json`, `delay: 10 s`, `for: 5 s`).
- Triggers without `for:` and actions other than `delay`, in any IR.
- Opaque triggers, conditions and actions (R-23 to R-25). They carry no duration.

Inputs that do contain a zero duration but never reach it also give unchanged output.

## Hypothesized Root Cause

Reading the code confirms the causes below. The exploratory tests must still reproduce them on the unfixed code before the fix is written.

1. **Presence check instead of HA's truthiness check in the trigger matchers.**
   - `matchStateTrigger`, `stateTrigger.ts` line 30: `if (t.for === undefined) return { kind: "fire", ... }`, so `for: 0` falls through to `start_wait` with `forMs: 0` (line 31).
   - `matchNumericTrigger`, `numericTrigger.ts` line 46: the same check after the armed check at line 45, so an armed in-range value with `for: 0` gives `start_wait` (lines 50–56).
   - HA tests `not time_delta` / `if time_delta`, and a zero `timedelta` is falsy.

2. **Every `delay` is a yield point.**
   - `stepAction`, `actions.ts` line 138: `case "delay": return { kind: "delay", until: delayUntil(action, ctx.now) }`, and `delayUntil` (lines 117–121) returns `now + 0` for a zero duration.
   - `advanceRun`, `simulator.ts` lines 674–677: schedules `timers.startDelay(run.runId, step.until)`, sets `waiting` and returns. The comment at line 675 says "R-18 for duration 0".
   - HA's `_async_step_delay` returns before creating any future when the delay is empty.

3. **R-18 was recorded as a deliberate assumption that was never checked against HA source.** The register row (`.kiro/specs/temporal-simulator/design.md` line 84) gives the reason "Keeps 'delay' visible as a yield point". R-37 (line 103) accepts "With `for: 0`, plain queue order decides". Requirement 8.3 (`requirements.md` line 165) makes the zero timer mandatory.

4. **Tests encode the assumption, so nothing flagged it.** `actions.test.ts` lines 181–227 asserts the zero-delay `timer` step. `numeric.property.test.ts` lines 455–500 asserts that the `for: 0` firing is caused by a `timer` step. The run model in `modes.property.test.ts` (`runInline`, lines 113–124) stops at every `delay`, including 0. The horizon property (`horizon.test.ts` line 195) expects a `timer` step for a zero duration. `waits.property.test.ts` line 156 excludes `for: 0` because its reference "does not model" plain queue order.

## Correctness Properties

Property 1: Bug Condition - Zero durations behave as absent

_For any_ simulator input X = {ir, commands, options} where isBugCondition(X) holds, and with or without the stub port attached, the fixed simulator SHALL give a result JSON-equal to the result for erase(X) (the same input with every `delay: 0` action removed and every `for: 0` key deleted): the same trace, warnings, final states and last `ApplyResult`. In particular, a zero `delay` adds no `timer` step and no queue entry and never leaves the run `waiting`, so a same-instant `restart` re-trigger can stop only actions that come after a non-zero `delay`. A `for: 0` trigger fires on the matching change with the no-`for:` description, its automation step is caused by the matching `state` step, and conditions are evaluated at that change.

**Validates: Requirements 2.1, 2.2, 2.3, 2.4**

Property 2: Preservation - Absent and positive durations are unchanged

_For any_ simulator input X where isBugCondition(X) does not hold (no zero `for:` and no zero `delay` anywhere in the IR), the fixed simulator SHALL produce the same result as the original simulator: the same trace, warnings, final states and `ApplyResult` values. At the pure layer, `matchStateTrigger`, `matchNumericTrigger` and `stepAction` SHALL return the same value as the original functions for every trigger whose `for` is absent or greater than 0 and every `delay` greater than 0. This preserves `for:` waits and their hold rules, R-37 for positive `for:`, delay timers and restart cancellation, the cascade bound, PB-3 to PB-8, the golden files and the M7 acceptance results.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.6, 3.7, 3.11, 3.12, 3.13, 3.14**

Property 3: Bug Condition - `for: 0` keeps the armed-flag rule

_For any_ sequence of values written to the entity of a `numeric_state` trigger with `for: 0`, the fixed simulator SHALL fire that trigger only on the change of a value that classifies as `match` while the entity is armed. Each firing SHALL be caused by that value's `state` step at the same instant. Between two consecutive firings at least one written value SHALL classify as `no_match`, and an `error` value SHALL NOT count as re-arming.

**Validates: Requirements 2.4, 2.5, 3.5**

Property 4: Preservation - Parser, validation and fix template treat zero as written

_For any_ YAML automation whose trigger `for:` or `delay` is zero (for example `0`, `"00:00:00"`), the parser SHALL keep `for: 0` on the trigger and a `delay` action with duration 0 in the IR, `createSimulator` SHALL accept the IR, and `for_stabilisation` SHALL treat a `for: 0` trigger as already having a `for:` key. Negative and non-finite durations SHALL still return `invalid_duration` without throwing.

**Validates: Requirements 3.8, 3.9, 3.10**

## Fix Implementation

### Changes Required

Assuming the root cause analysis is correct:

**File**: `packages/engine/src/sim/duration.ts` (new)

**Function**: `effectiveWaitMs`

**Specific Changes**:
1. **Single zero-duration predicate.** Add:
   ```ts
   /**
    * The wait a trigger `for:` or a `delay` actually performs: `ms` when it is greater
    * than 0, otherwise `undefined` (no wait). Mirrors Home Assistant's truthiness test on
    * a non-negative timedelta at commit e8ded26: script.py `_async_step_delay`
    * (`if not delay`, lines 1454-1457), triggers/state.py (`if not time_delta`, lines
    * 231-233) and triggers/numeric_state.py (`if time_delta`, line 234). Register rows
    * R-18 and R-42. `createSimulator` rejects negative and non-finite durations first.
    */
   export function effectiveWaitMs(ms: TimeMs | undefined): TimeMs | undefined {
     return ms !== undefined && ms > 0 ? ms : undefined;
   }
   ```
   - It returns a value instead of being a type predicate. A predicate `ms is number` would narrow the false branch to `undefined`, which is wrong for 0.
   - `> 0` rather than `!== 0`, so the function matches Python truthiness on every valid input. Negative and NaN values never reach it from `createSimulator`.
   - Why a new module: it is shared by `sim/triggers/*` and `sim/actions.ts`. Neither `timers.ts` (the timer registry) nor `simulator.ts` (the event loop) is a natural home for a pure helper the matchers import. The register's "Isolated in" column names this module for R-18 and R-42.

**File**: `packages/engine/src/sim/triggers/stateTrigger.ts`

**Function**: `matchStateTrigger`

2. **`for: 0` fires like no `for:`.** Replace lines 30–31 with:
   ```ts
   const forMs = effectiveWaitMs(t.for); // R-42: for: 0 behaves as no for:
   if (forMs === undefined) return { kind: "fire", description: describeState(c) };
   return { kind: "start_wait", forMs, hold: holdForStateTrigger(t, c) };
   ```
   - The description is the no-`for:` one, so `annotate/trigger.ts` takes its `StateChanged` branch (lines 66–81) and needs no change.
   - Update the doc comment (lines 17–24) and the module header to name R-42.

**File**: `packages/engine/src/sim/triggers/numericTrigger.ts`

**Function**: `matchNumericTrigger`

3. **`for: 0` fires like no `for:`, after the armed check.** Keep line 45 (`if (!armed) return ...`) first, as in HA lines 229–232. Replace the `t.for === undefined` test at line 46 with `const forMs = effectiveWaitMs(t.for)`. Fire when it is `undefined`, otherwise return `start_wait` with `forMs`. The `armed: false` result is unchanged on both branches (firing and starting a wait both disarm).
   - Update the doc comment (lines 27–33): "`match` while armed: disarm and fire, or start an `in_range` wait when `for` is greater than 0 (R-08, R-11, R-42)".

**File**: `packages/engine/src/sim/actions.ts`

**Function**: `stepAction`, type `ActionStep`, `delayUntil`

4. **A zero `delay` continues inline.**
   - Add the variant `| { kind: "continue" }` to `ActionStep` (lines 51–54), documented as "a zero `delay`: no timer, no yield; the run goes on to its next action (R-18)".
   - In `stepAction` (line 138): `const waitMs = effectiveWaitMs(action.duration); return waitMs === undefined ? { kind: "continue" } : { kind: "delay", until: delayUntil(action, ctx.now) };`.
   - `delayUntil` (lines 117–121) stays. Its doc changes to "for a duration greater than 0".
   - The zero check lives here and only here for actions. R-18 is isolated in `sim/actions.ts`, and `advanceRun` only dispatches on the step kind.
   - Rewrite the module header R-18 bullet (lines 14–17): "R-18 (verified, HA source): a `delay` of 0 neither waits nor yields; the run continues to its next action. A `delay` greater than 0 yields until `now + duration`; the caller schedules that timer." The source line (line 5) keeps naming R-18.

**File**: `packages/engine/src/sim/simulator.ts`

**Function**: `advanceRun`, module header

5. **Handle the continue step and fix the comments.**
   - In the `switch (step.kind)` of `advanceRun` (lines 665–679), add `case "continue": break; // zero delay (R-18): no timer, no yield, no waiting`.
   - Line 675: drop the comment "R-18 for duration 0".
   - Rewrite the doc bullet at lines 646–648: "`delay` greater than 0: schedules the run's delay timer at `now + duration` and yields with status `waiting`. A zero `delay` neither waits nor yields; the run continues inline (R-18, verified from HA source)." Change "up to its first `delay`" (line 636) to "up to its first non-zero `delay`".
   - Rewrite the header bullet at lines 18–19: "A-ORD-2, inline execution up to the first non-zero `delay` (a zero `delay` continues inline, R-18): `advanceRun` (task 7.6)."
   - `isValidDuration` (lines 87–90) and `findInvalidDuration` are unchanged. Their comment "Zero is valid (R-18)" stays correct.

6. **Documentation brought in line** (no behaviour change). Every citation names commit e8ded26 and the line ranges in the table in the Overview.
   - `.kiro/specs/temporal-simulator/design.md`:
     - A-ORD-2 (line 45) and R-21 (line 87): "up to its first non-zero `delay`".
     - R-18 (line 84): status "Verified (HA source)". Decision: "No timer and no yield. The run continues to its next action inline, so a zero `delay` adds no trace step and no queue entry. What runs next follows A-ORD-2 (an assumption)." Why: `_async_step_delay` returns at once for an empty delay, script.py lines 1446–1457. Isolated in: `sim/actions.ts` (`stepAction`), `sim/duration.ts`.
     - New row R-42 after R-41 (line 108): "`for: 0` on `state` and `numeric_state` triggers | Verified (HA source) | Behaves exactly as the same trigger without `for:`: fires on the matching change, no wait, conditions at that change (R-12), same description. For `numeric_state` the armed check comes first, so a disarmed in-range value still does nothing (R-08). | state.py lines 231–233; numeric_state.py lines 229–255 | None yet. | `sim/triggers/stateTrigger.ts`, `sim/triggers/numericTrigger.ts`, `sim/duration.ts`".
     - R-37 (line 103): replace "With `for: 0`, plain queue order decides." with "With `for: 0` no wait is started (R-42), so the case does not arise."
     - Pseudocode at lines 851 and 936: use `effectiveWaitMs(t.for)`.
     - "Running actions" (lines 1058–1080): the `delay` branch continues when `a.duration` is 0. The postcondition becomes "`waiting` with exactly one pending delay timer of a non-zero `delay`".
     - Property 5 (line 1121): replace "With `for: 0`, only the start write is checked. Because the store applies writes immediately ... can see a same-instant cancelling value." with "A trigger with `for: 0` behaves as a trigger without `for` (R-42), so the without-`for` rule applies to it."
   - `.kiro/specs/temporal-simulator/requirements.md`:
     - Glossary A-ORD-2 (line 43) and criterion 8.4 (line 166): "up to its first non-zero `delay`".
     - 8.3 (line 165): "WHEN a `delay` action has a duration of zero, THE Simulator SHALL continue the Run inline to its next action without scheduling a timer, without yielding and without adding a trace step, following R-18."
     - 5.1 (line 118) and 6.5 (line 137): "with a `for:` greater than 0".
     - 6.2 (line 134): "without `for:` or with `for: 0`".
     - New criterion 5.9: "WHEN a `state` trigger with `for: 0` matches a transition, THE Simulator SHALL fire it exactly as the same trigger without `for:`, following R-42."
     - Traceability table: R-18 becomes "Verified (HA source) | 8.3". Add "R-42 | Verified (HA source) | 5.9, 6.2".
   - `.kiro/steering/ha-semantics.md`:
     - `state` + `for` row (line 17): add "`for: 0` behaves exactly like no `for:` (state.py lines 231–233, `if not time_delta: call_action(); return`)."
     - `numeric_state` row (line 18): add "With `for: 0` the trigger fires as without `for`, after the armed check (numeric_state.py lines 229–255)."
     - "Delay and wait" (line 37): add "A zero `delay` neither waits nor yields; the run continues with its next action (script.py `_async_step_delay`, lines 1446–1457: `if not delay: ... return`)."
     - Cascade ordering (line 43): "A-ORD-2 (a run executes inline up to its first non-zero `delay`)".
   - `.kiro/steering/architecture-and-tech.md` line 67: "up to its first non-zero `delay`". This is a one-phrase clarification so the steering does not contradict R-18. Apart from the `limitations.md` sentence below, it is the only steering change outside `ha-semantics.md`.
   - **Documented limitation: `for_stabilisation` and `for: 0`.** Add one sentence to each of two files. The wording follows the claims policy: no "safe", no "guaranteed", no numbers that are not reproducible from the repo.
     - `.kiro/steering/limitations.md`, section "Assumptions to disclose", as a new bullet after the "Hysteresis fix depends on ..." bullet: "A trigger with `for: 0` now behaves like the same trigger with no `for:`, but the `for_stabilisation` fix template still treats it as already having a `for:` and does not patch it."
     - `README.md`, section "## Limits and assumptions", "Assumptions" `<details>` block (the Assumptions list, lines 147–155), as a new bullet after the "**House rules.**" bullet and before the "**Unvalidated product assumptions:**" bullet: "**`for: 0`.** A trigger with `for: 0` now behaves like the same trigger with no `for:`, but the `for:` stabilisation fix still treats it as already having a `for:` and does not patch it."
   - `README.md`, section "## Limits and assumptions", "Assumptions" `<details>` block, "Cascade ordering (A-ORD)" bullet (line 152): change "A run executes synchronously up to its first `delay`" to "A run executes synchronously up to its first non-zero `delay`", matching the `architecture-and-tech.md` edit. Change only this phrase.
   - No other README or steering text changes in this fix.
   - Test-helper comments: `cascadeGen.ts` lines 37 and 40, `houseGen.ts` line 8, `modes.property.test.ts` lines 20–23, 86 and 530, `actions.test.ts` line 23. Each changes from "zero queues a timer" to "zero means no wait (R-18, R-42)".

7. **Not changed, by constraint or because no change is needed.**
   - Parser (`parse/triggers.ts` lines 150 and 167) and the IR: unchanged.
   - `fix/templates/forStabilisation.ts`: unchanged. A `for: 0` trigger is still "already has `for:`". After the fix a lux loop whose triggers have `for: 0` is found exactly like one without `for:`, but `for_stabilisation` will not patch it. This is a documented limitation, not an open item: change 6 adds the sentence to `.kiro/steering/limitations.md` and the README.
   - `annotate/trigger.ts`: unchanged (see change 2).
   - Golden files: unchanged. They are never regenerated in this fix.
   - **Out of scope: `validation/`.** No file under `validation/` is created, modified or deleted in this fix, because another person is regenerating `validation/REPORT.md` from real runs. In particular, R-18 and R-42 are not added to `validation/REPORT.md` or to anything else under `validation/`, even though that report lists register rows not validated against real HA (`.kiro/specs/ha-agreement/requirements.md` 15.6).

## Testing Strategy

### Validation Approach

The work follows the order the user set (bugfix.md, "Process rules"):

1. Write the three failing tests (a), (b) and (c) in a new file `packages/engine/test/sim/bugfix-zero-durations.test.ts` (named like `test/parse/bugfix-csp-jitless.test.ts`). Run them on the unfixed code and record the failure output: assertion message, expected and received values.
2. Baseline phase, still on the unfixed code, before any source change (see "Preservation Checking"):
   - Write the pure-layer differential property (Property 2) in `packages/engine/test/sim/bugfix-zero-durations.property.test.ts`, in a describe block named "Property 2: preservation, pure-layer differential". Run it with `pnpm -F @hauntproof/engine exec vitest --run test/sim/bugfix-zero-durations.property.test.ts -t "Property 2"`. It must pass on F. Record the command, the pass count and the logged fast-check seed. If it fails on F, the reference is not a verbatim copy of the original rule: fix the reference, never the source, and re-run.
   - Record the baseline digest, the suite pass counts and the verbatim outputs of `git status --porcelain -- validation` and `git diff --stat -- validation`. Both may be non-empty, because another person may be changing `validation/REPORT.md` in the working tree.
3. Implement changes 1 to 5.
4. Rewrite the tests that encode the old behaviour (list below), then update the documentation (change 6).
5. Run the gates and report each result with its command and the pass/fail counts from the real output:
   - `pnpm -F @hauntproof/engine exec vitest --run test/sim/bugfix-zero-durations.test.ts test/sim/bugfix-zero-durations.property.test.ts` (this re-runs the Property 2 differential from step 2, which must pass again on F')
   - `pnpm golden`, then `pnpm -F @hauntproof/engine exec vitest --run test/sim/golden.test.ts` without `UPDATE_GOLDEN` (the S2 and S3 golden traces are not part of `pnpm golden`)
   - `git status --porcelain -- fixtures packages/engine/test` shows no modified golden or fixture file
   - `git status --porcelain -- validation` and `git diff --stat -- validation` show that this fix changed nothing under `validation/` (compare each with the output recorded in step 2, since another person may be changing `validation/REPORT.md` at the same time)
   - `pnpm -F @hauntproof/engine exec vitest --run test/sim/determinism.property.test.ts` (PB-3, 1,000 runs per variant, the fast-check seed is logged)
   - `pnpm -F @hauntproof/engine exec vitest --run test/fix/acceptance.restartMode.test.ts test/fix/acceptance.motionClear.test.ts test/fix/acceptance.hysteresis.test.ts test/fix/acceptance.forStabilisation.test.ts`
   - `pnpm verify` last (typecheck, then all tests)
6. Do not commit. Leave the changes in the working tree for the user.

Testing rules from the steering apply throughout. No test or source change catches an exception and turns it into a result. Every property logs its fast-check seed (`fcConfig` prints seed and path on failure; files with a fixed seed log it with `console.info`), and simulator seeds go through `simSeedMessage`. No test asserts that a generator produced a case. Each case that matters has a fixed example, and generator counts are logged for information only.

### Exploratory Bug Condition Checking

**Goal**: Surface counterexamples that demonstrate the bug BEFORE implementing the fix. Confirm or refute the root cause analysis. If we refute, we will need to re-hypothesize.

**Test Plan**: Build IRs by hand and drive same-instant changes through scripted stub-port reports, so the order of events at one instant is fixed. Assert the F' behaviour from the Examples section. Run on the UNFIXED code. All three must fail, and the received values must show a 0 ms timer as the cause.

**Test Cases**:
1. **(a) Same-instant restart with `delay: 0`** (will fail on unfixed code). This is the restart example from "Examples": two reports at t = 1 s re-trigger `mode: restart` automation `r` (actions: light on, `delay: 0`, fan on, `delay: 10 s`, light off). Assert: the `switch.fan` state step's `cause.causedByStep` is the first automation step; the second automation step is `restarted`; no `timer` step at t = 1 s; after the command, exactly one pending delay timer, at 11 s; the light turns off at 11 s, caused by the second automation step. Also assert the trace JSON-equals the trace for `erase(ir)`.
2. **(b) `state` trigger `for: 0` with a same-instant change away** (will fail on unfixed code). Trigger `state sensor.probe to: ["1"] for: 0`, initial `"4"`, reports 1 then 2 at t = 1 s. Assert: one automation step at t = 1 s, `runOutcome: "started"`, caused by the `state` step that wrote 1, `triggerDescription` equal to the no-`for:` twin's; no `timer` step and no pending timer. Also assert the trace JSON-equals the trace with `for` removed.
3. **(c) `numeric_state` trigger `for: 0` with a same-instant change away, armed rule kept** (will fail on unfixed code). The numeric example from "Examples" (reports 600 and 5 at 1 s, 650 at 2 s, 700 at 3 s; initial `unknown`). Assert: fire times [1 000, 2 000]; each firing is caused by the `state` step of 600 and 650 respectively; 700 does not fire (disarmed); no `timer` step. Also assert equality with the no-`for` twin. A second case starts from initial `"400"` (in range, so not armed, R-09) with one report of 600: no firing. It passes on F and F' and pins the armed rule for `for: 0` on the disarmed path.
4. **Edge case: `from`-only `for: 0`** (may fail on unfixed code). From "Examples": `from: ["1"], for: 0`, 1 → 2 and 2 → 1 at one instant. Assert one firing. It lives in `waits.property.test.ts` as a fixed example next to the R-34 cases.

**Expected Counterexamples**:
- (a): the `switch.fan` write's cause is the second automation step, and `timer` steps appear at t = 1 s.
- (b): no automation step at all. The 0 ms wait was cancelled by the change to 2.
- (c): fire times `[2000]` instead of `[1000, 2000]`, and the firing at 2 s is caused by a `timer` step.
- Possible causes, to confirm against the received values: the presence check `for === undefined` in both matchers, `stepAction` mapping a zero delay to `{ kind: "delay", until: now }`, and `advanceRun` always scheduling a timer. If a test fails for another reason (for example the stub reports are not processed in list order), re-hypothesize before fixing.

### Fix Checking

**Goal**: Verify that for all inputs where the bug condition holds, the fixed function produces the expected behavior.

**Pseudocode:**
```
FOR ALL X WHERE isBugCondition(X) DO
  withPort    := [false, true]
  FOR ALL p IN withPort DO
    result := simulate_fixed(X.ir, X.commands, optionsFor(X, p))
    twin   := simulate_fixed(erase(X.ir), X.commands, optionsFor(X, p))
    ASSERT JSON(result.trace)      = JSON(twin.trace)
    ASSERT JSON(result.warnings)   = JSON(twin.warnings)
    ASSERT JSON(result.finalState) = JSON(twin.finalState)
    ASSERT JSON(result.last)       = JSON(twin.last)
  END FOR
END FOR

FOR ALL call WHERE isBugConditionAt(call) DO
  CASE call OF
    stepAction:          ASSERT stepAction_fixed(call).kind = "continue"
    matchStateTrigger:   ASSERT matchStateTrigger_fixed(call) = matchStateTrigger_fixed(withoutFor(call))
    matchNumericTrigger: ASSERT matchNumericTrigger_fixed(call) = matchNumericTrigger_fixed(withoutFor(call))
  END CASE
END FOR
```

`erase(X.ir)` contains no zero duration, so the twin runs only code that preservation keeps equal to F. Equality with the twin therefore means "behaves as HA does for no `for:` and no `delay`", which is the rule from HA source.

The generator plants the bug condition by construction. It draws a house with `houseWithCommandsArb()` (`test/sim/helpers/commands.ts`), inserts a `{ kind: "delay", duration: 0 }` at a drawn position of a drawn automation, and sets `for: 0` on a drawn `state` or `numeric_state` trigger when the house has one. So every case satisfies isBugCondition without asserting anything about the generator. The number of planted `for: 0` triggers is logged for information only.

### Preservation Checking

**Goal**: Verify that for all inputs where the bug condition does NOT hold, the fixed function produces the same result as the original function.

**Pseudocode:**
```
FOR ALL X WHERE NOT isBugCondition(X) DO
  ASSERT simulate_original(X) = simulate_fixed(X)
END FOR

FOR ALL call WHERE NOT isBugConditionAt(call) AND durations in call are absent or > 0 DO
  ASSERT original(call) = fixed(call)
END FOR
```

**Testing Approach**: Property-based testing is recommended for preservation checking because:
- It generates many test cases automatically across the input domain
- It catches edge cases that manual unit tests might miss
- It provides strong guarantees that behavior is unchanged for all non-buggy inputs

**Test Plan**: Observe behavior on UNFIXED code first, then write property-based tests capturing that behavior. F and F' cannot both run after the fix, so the comparison uses three checks.

1. **Baseline digest (scratch, not committed).** Before the fix, create `packages/engine/test/sim/zz-zero-durations-baseline.scratch.test.ts`. It runs fast-check with a fixed seed (logged) for 300 runs of `houseWithCommandsArb()`, mapped so every zero `for:` and every zero `delay` becomes 1 000 ms (so isBugCondition is false). For each case it runs `simulate` with and without the stub port and prints one SHA-256 over the JSON of all results. Run it on F, record the digest, run it again on F', and report both digests. They must be equal. Delete the file before `pnpm verify`.
2. **Pure-layer differential property (committed, written and run in the baseline phase, before the fix).** In `bugfix-zero-durations.property.test.ts`, reference functions copy the original decision rule verbatim: fire when `for === undefined`, otherwise `start_wait` with `for`; and for `delay`, `{ kind: "delay", until: now + duration }`. For random triggers with `for` absent or drawn from {1, 500, 1 000, 60 000}, random `from`/`to` lists, random transitions (including `null` old states and the R-40 value pool) and random armed flags, assert that the matchers and `stepAction` under test return values deep-equal to the reference. Run it on F in step 2 of "Validation Approach" (filtered with `-t "Property 2"`) before any source change. It must pass there, and the result is recorded: command, pass count and fast-check seed. After the fix it runs again in step 5 and must pass on F'. Report both runs.
3. **Existing suites as the oracle for zero-free behaviour.** Before the fix, run the full engine suite and `pnpm golden` on F and record the pass counts. After the fix, every test passes except the ones rewritten on purpose (listed below), with the same assertions for all positive durations.

**Test Cases**:
1. **Positive `for:` waits**: observe on unfixed code that S3 fires at t9 (golden `S3.trace.json`), and that the R-04, R-05, R-34 and R-37 cases in `simulator.waits.test.ts` and `waits.property.test.ts` pass. They must pass unchanged after the fix.
2. **Positive `delay` and restart**: observe S2 `single`/`restart` (golden traces, `modes.test.ts`, `cancellation.test.ts`) and PB-5/PB-6 in `modes.property.test.ts` on unfixed code. They must pass after the fix with the model change described below.
3. **Armed-flag rule for positive and absent `for:`**: observe Property 5 in `numeric.property.test.ts` (simulator and pure layer) on unfixed code. It must pass after the fix.
4. **Hollow and Quiet House**: observe `pnpm golden` (expected ghosts, MWP-6, lux-loop golden, annotate golden, four M7 acceptance tests) on unfixed code. It must pass unchanged after the fix.
5. **Parser, validation, fix template (Property 4)**: fixed examples. `for: "00:00:00"` and `for: 0` on a `state` and a `numeric_state` trigger, and `delay: "00:00:00"` / `delay: 0`, parse to `for: 0` and a `delay` of duration 0 (in `test/parse`, unless an existing test already covers them). `simulator.validate.test.ts` "R-18: accepts a zero delay and a zero for: on both trigger kinds" stays as is. Add a `forStabilisation.test.ts` case: `denYaml({ onLuxFor: "00:00:00", offLuxFor: "00:00:00" })` with `loopTrace()` gives the "already has a for: key" reason.

**Existing tests to rewrite (not delete) and generators**:

| File and lines | Current assertion | After the fix |
|---|---|---|
| `test/sim/actions.test.ts` lines 181–227, "R-18: delay 0 continues in FIFO order, not inline" | `timer` step between marker and switch; 6 events | Renamed "R-18 (HA source): delay 0 continues inline, without a timer". Channels: env, state (door), automation (A), state (light), state (switch), automation (B), state (marker). The switch write is caused by step 2. `stateStepIndex(SWITCH) < stateStepIndex(MARKER)`. 5 events. No pending timers or active runs. The trace equals the trace of the IR without the delay action. The describe title and line 23 drop "yield point". |
| `test/sim/numeric.property.test.ts` lines 455–500, "R-37, PB-7: with for: 0 only the start write is checked ..." | firing caused by a `timer` step that follows the 5 write | Renamed "R-42, PB-7: with for: 0 the trigger fires on the matching change, as without for:". One firing at t = 0. Its cause is the `state` step that wrote 600. No `timer` step in the trace. Writes still `["0=600", "0=5"]`. `fire.index < cancel.index`. The trace equals the no-`for` twin's. Moves out of the "R-37" describe block into a "R-42" block in the same file. |
| `test/sim/numeric.property.test.ts` lines 415–452, R-37 shrunk counterexample | asserts on trigger 0 (`below: 50, for: 2 000`) only; trigger 1 has `above: 300, for: 0` | Assertions unchanged. Trigger 1's firings at t = 0 and t = 5 000 now come from `state` steps instead of 0 ms timers. The trigger-0 wait timer still has the smaller `seq` at t = 5 000, so the asserted order and the `withForJustified` check hold. The IR stays as recorded, because it is a shrunk counterexample with a logged fast-check seed. Add a one-line comment that trigger 1's `for: 0` behaves as no `for:` (R-42). |
| `test/sim/numeric.property.test.ts` `checkWithFor` (lines 283–308) | treats `for: 0` firings with the "with for" window rule | For triggers with `for === 0`, also run the without-`for` crossing check (cause is a sensor write; a `no_match` value between consecutive firings). Extract the body of `checkWithoutFor` (lines 237–278) into a per-trigger helper that both call. `FOR_VALUES` (line 77) keeps 0, so random `for: 0` cases now check Property 3. |
| `test/sim/modes.property.test.ts` `runInline` (lines 113–124) and comments (lines 20–23, 86, 530) | the model stops at every `delay`, including 0 | The model skips a `delay` whose duration is 0 and stops only at a duration greater than 0. The test writes its own `action.duration > 0` check instead of importing `effectiveWaitMs`, so the reference stays independent of the code it checks. Comments cite R-18 as verified. |
| `test/sim/horizon.test.ts` line 195 | `timerSteps` equal `[c.timerAt]` whenever processed, including a zero duration | `processed && c.timerAt > c.startAt ? [c.timerAt] : []`, matching the existing `expectedEvents` rule (line 203). Add two fixed examples, "a zero delay schedules no timer" and "for: 0 fires on the matching change": no `timer` step, light state as for a processed timer, no pending timers. The generator hits zero only by chance, so the fixed examples carry that case. |
| `test/sim/waits.property.test.ts` lines 155–157 | `forMs` excludes 0, citing R-37 | Include 0: `fc.constantFrom(0, 500, 1_000, 2_000, 3_000, 5_000)`. With `for: 0` the reference already gives the right answer: `end = c.at`, so no later change can be strictly earlier, and every change whose old state is in `from` fires at its own time. Replace the comment with one citing R-42. Add the fixed `from`-only `for: 0` example (exploratory case 4). This shifts which random cases are drawn in this file. It cannot change any golden output, because this file writes no golden data. |
| `test/sim/helpers/cascadeGen.ts` lines 37–41 | `forArb` and `delayArb` include 0 | Values unchanged, so the drawn cases stay the same. Only the outcomes for zero cases change: a `for: 0` or `delay: 0` loop now behaves as a no-`for:`/no-delay loop and still stays at one instant. Comments change to "`for: 0` behaves as no `for:` (R-42)" and "`delay: 0` continues inline (R-18)". The cascade properties count events from the trace, so they need no other change. |
| `test/sim/helpers/houseGen.ts` lines 8, 31, 33 | `FOR_MS` and `DELAY_MS` include 0 | Values unchanged (same reasoning as `cascadeGen.ts`). The comment changes to "zero included: no wait, R-18 and R-42". |

Tests read and found unaffected, to be confirmed by the full run: `test/explore/commands.property.test.ts` lines 82–135 (`delay: 0` as the only action; the assertions are about command recording and `{ kind: "open" }`), `test/sim/simulator.validate.test.ts` line 98, `test/sim/cascade.test.ts`, `runaway.property.test.ts` and `apply.test.ts` ("zero-delay" there means no `delay` action), and the pure-layer Property 5 tests (`forSteps` is at least 1).

### Unit Tests

- `bugfix-zero-durations.test.ts`: the three exploratory cases (a), (b), (c), plus the disarmed `for: 0` numeric case. These are the regression tests the steering requires for each bug.
- Pure-function examples in the same file: `effectiveWaitMs` returns `undefined` for `undefined` and 0, and the value for 1 and 60 000. `stepAction` on `delay: 0` returns `{ kind: "continue" }`, and on `delay: 5 000` at `now = 2 000` returns `{ kind: "delay", until: 7 000 }`. `matchStateTrigger` with `for: 0` returns `fire` with the no-`for:` description. `matchNumericTrigger` with `for: 0`: armed and in range gives `{ armed: false, fire }`; disarmed and in range gives `{ armed: false, none }`; `no_match` gives `{ armed: true, none }`; `"abc"` keeps the flag and gives `none`.
- The rewritten `actions.test.ts` and `numeric.property.test.ts` examples, and the new `horizon.test.ts` and `waits.property.test.ts` fixed examples.
- Property 4 examples: parse, validate and `for_stabilisation` on zero durations.

### Property-Based Tests

All in `packages/engine/test/sim/bugfix-zero-durations.property.test.ts` unless stated. Each uses `fcConfig` and `simSeedArb`, and logs its fast-check seed.

- **Property 1 (fix checking), erasure equivalence**: planted-zero houses from `houseWithCommandsArb()`, with and without the stub port (`freshStubPort` as in `determinism.property.test.ts`). `simulate(ir)` JSON-equals `simulate(erase(ir))` on trace, warnings, final state and last result. The failure message names the first differing trace index, as `firstTraceDifference` does in the determinism test. On F this fails for any case where a planted zero delay is reached.
- **Property 1, pure layer**: random triggers with `for: 0` and random transitions and armed flags. The matcher result equals the result for the same trigger without `for`.
- **Property 2 (preservation), pure-layer differential** against the verbatim original rule, as described under "Preservation Checking". Written and run in the baseline phase: it passes on F (result recorded) and must pass again on F'.
- **Property 3, armed rule with `for: 0`**: in `numeric.property.test.ts`, the "with for" property now applies the crossing check to `for: 0` triggers. No new generator is needed, because `FOR_VALUES` already includes 0.
- **Existing properties that must stay green**: PB-3 (`determinism.property.test.ts`, 1,000 runs per variant), PB-4, PB-5 and PB-6 (`modes.property.test.ts`, with the updated run model), PB-7 (`numeric.property.test.ts`), PB-8 (`cascade.property.test.ts`, `runaway.property.test.ts`), Property 18 (`horizon.test.ts`, updated) and Property 20 (`waits.property.test.ts`, now with `for: 0`).

### Integration Tests

- **YAML to trace, `delay: 0` restart cascade**: the YAML form of exploratory case (a) (`mode: restart`, `delay: 0` written as `0` and as `"00:00:00"`) goes through `parseAutomations` to IR to `simulate`. The trace equals the hand-built IR's trace from the unit test. This checks parser and simulator together without a parser change.
- **Lux loop with `for: 0`**: a copy of the Hollow House lux-loop automations with `for: "00:00:00"` added to both lux triggers, explored with seed 42 and the default budget. The lux-loop finding's counterexample `commands` and `trace` equal those of the unmodified YAML. Compare only those fields, because source line numbers differ between the two YAML texts.
- **Golden and acceptance gates**: `pnpm golden` (expected ghosts, MWP-6, lux-loop golden, annotate golden, four M7 acceptance tests), `test/sim/golden.test.ts` (S2, S3) without regenerating, the 1,000-run determinism gate, and `pnpm verify`. Results are reported from the real command output, with no number filled in by hand.

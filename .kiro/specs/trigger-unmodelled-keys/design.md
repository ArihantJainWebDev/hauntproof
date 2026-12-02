# Trigger Unmodelled Keys Bugfix Design

## Overview

The parser drops keys it does not model, without a CoverageItem, in three mappers.

- **Triggers.** `mapTrigger` (`packages/engine/src/parse/triggers.ts` lines 78–170) reads fields by name from the `toJS` result (`fields`, line 93): `entity_id` (lines 100–118), `for` (lines 120–132), `from`/`to` (lines 134–146, `state` only) and `above`/`below` (lines 156–166, `numeric_state` only). It never lists the keys of the trigger mapping, so `attribute`, `not_from`, `not_to`, `value_template`, `options`, `enabled` and any unknown key are ignored and the trigger is returned as a modelled `StateTrigger` (line 152) or `NumericStateTrigger` (line 169).
- **Actions.** `mapAction` (`parse/actions.ts` lines 68–133) puts `enabled` in `ACTION_MODIFIER_KEYS` (line 20). That set is only used to name the type key of an unsupported action (line 96). The value of `enabled` is never read, so a `DelayAction` (line 86) or `ServiceAction` (line 132) is returned whatever `enabled` holds.
- **Conditions.** `mapCondition` (`parse/conditions.ts` lines 202–233), `mapLeaf` (lines 119–195) and `mapNested` (lines 98–117) never read `enabled`.

Home Assistant at core commit `e8ded26fca255866f03899bc0e75f8c372c18ff9` handles these keys as recorded in bugfix.md (key inventory, "How Home Assistant handles `enabled` on actions", "How Home Assistant handles `enabled` on conditions"). The source links below use the prefixes defined in bugfix.md ("Sources").

| Case | Home Assistant source at e8ded26 | Effect if Hauntproof ignores it |
|---|---|---|
| `attribute`, `not_from`, `not_to`, `value_template`, `options` on a trigger | S L64–L106, N L81–L105, TR L531–L533 | The trigger reacts to different changes than Hauntproof simulates |
| Unknown trigger key | Platform schemas without `ALLOW_EXTRA` [inferred: rejected] | Home Assistant refuses the config; Hauntproof analyses it |
| `enabled` on a trigger | CV L1964, TR L709–L719 | A false-like value: the trigger is never attached |
| `enabled` on an action | CV L1551–L1556, SC L795–L814 | A false-like value: the step is skipped; a template is rendered every time the step runs |
| `enabled` on a condition | CV L1622–L1626, CI L347–L368, CC L91–L101 | A false-like value: a disabled checker whose result is neutral |

The fix adds one small module, `packages/engine/src/parse/enabled.ts`, with `classifyEnabled` (a mirror of `cv.boolean`, CV L213–L226) and `enabledOpaqueReason`. The three mappers call it at the last point before they would return a modelled IR node. A trigger additionally gets a key allow-list check, done in YAML document order over the trigger's `YAMLMap` pairs. Every new Opaque node is built through the opaque path that mapper already uses (`makeOpaque`/`stubOpaque` in `triggers.ts`, `opaqueAction`/`recordOpaque` in `actions.ts`, `makeOpaque`/`recordOpaque` in `conditions.ts`), so each adds exactly one CoverageItem. A disabled `and`/`or`/`not` maps its children into a context whose `unsupported` list is discarded, so its children are validated (their diagnostics are kept) but add no IR node and no CoverageItem.

A disabled compound is counted the way an Opaque compound is counted today: one Construct, one CoverageItem, nothing for its children (see "Coverage counting for a disabled compound" under change 4). The only new thing is that its children's diagnostics are kept (bugfix 2.12).

Condition steps inside `actions:` (bugfix 3.17) get no code change. They are already Opaque today with the reason `"unsupported action type: <key>"` (`actions.ts` lines 91–103), and the new `enabled` check in `actions.ts` sits after that return, so it can never run for them.

No change to the frozen types (`IR`, `TraceStep`, `Finding`, `Counterexample`, `FixResult`), no new coverage kind, no new diagnostic for triggers or conditions, no catch block, and nothing changes under `packages/engine/src/sim`, `validation/`, `fixtures/` or any golden file. Documentation items 1 to 8 of bugfix.md ("Documentation in scope") are handled as listed in change 6 below. Change 6 also edits `README.md` line 75 and adds one disclosure bullet, which bugfix.md does not list (see change 6, item 9).

## Glossary

- **Bug_Condition (C)**: a trigger, action or condition that today's parser returns as a modelled IR node, and that carries a key the IR cannot represent: an unmodelled or unknown trigger key, or an `enabled` value that is not true-like. Defined formally in "Bug Condition" below.
- **Property (P)**: the desired result for inputs in C. The construct becomes one Opaque node with the reason from bugfix.md, adds exactly one CoverageItem, and adds no new diagnostic (except the existing "action treated as a no-op" warning for actions).
- **Preservation**: for inputs outside C, the parse result (automations, diagnostics, coverage) is byte-for-byte the same as before the fix, and so is everything downstream (simulator, explorer, monitors, fix templates, golden files).
- **F / F'**: `parseAutomations` before and after the fix.
- **Modelled today**: F maps the construct to `StateTrigger` or `NumericStateTrigger` (`triggers.ts` lines 152, 169); to `DelayAction` or `ServiceAction` (`actions.ts` lines 86, 132); to a `state`/`numeric_state` leaf or its list expansion into `and` (`conditions.ts` lines 191, 194); or to a written `and`/`or`/`not` (`conditions.ts` line 116), whatever its children map to.
- **Neutral trigger keys**: `trigger`, `platform`, `entity_id`, `for`, `id`, `alias`, `variables`, `note`. Accepted with any value.
- **Modelled trigger keys**: `from`, `to` (`state`); `above`, `below` (`numeric_state`).
- **Named trigger keys**: keys that change behaviour and have their own reason: `attribute` and `options` (both types), `not_from` and `not_to` (`state`), `value_template` (`numeric_state`). Reason `"<type> trigger with <key>"`.
- **Unknown trigger key**: any key that is neither neutral, modelled, named nor `enabled` for the trigger's type, for example `fro`, `from` on a `numeric_state` trigger, `above` or `value_template` on a `state` trigger, `match`, `<<`. Reason `"<type> trigger with unknown key: <key>"`.
- **True-like / false-like**: the `cv.boolean` sets (CV L213–L226). True-like: boolean `true`, a number not equal to 0 (including `NaN` and infinities), or a string that after lowercasing and stripping is one of `1`, `true`, `yes`, `on`, `enable`. False-like: boolean `false`, a number equal to 0 (including `-0`), or a string that becomes one of `0`, `false`, `no`, `off`, `disable`. Anything else (a template string, another string, `null`, a list, a mapping) is "other". A Stub is reported separately.
- **`classifyEnabled(value)`**: the new helper in `parse/enabled.ts`. Returns `{ kind: "on" }`, `{ kind: "off" }`, `{ kind: "stub", stub }` or `{ kind: "other" }`.
- **Offending key**: a trigger key that is named, unknown, or `enabled` with a value that is not true-like.
- **Discard context**: `{ ...ctx, unsupported: [] }`, a `ParseCtx` (`parse/context.ts`) that shares `diagnostics` and `expandedAnds` with the real one but collects CoverageItems into a list that is thrown away. `ParseCtx` is internal, not a frozen type.
- **Twin**: in tests, the same abstract automation rendered without its offending keys and without `enabled`. Twins are compared with `range` fields removed, as PB-1 does (`test/parse/legacyModern.property.test.ts`, `stripRanges`), because removing a key moves line numbers.
- **Condition step**: an item inside `actions:` that is a mapping with a `condition`, `and`, `or` or `not` key and no `action`, `service` or `delay` key. `mapAction` returns it as the Opaque action `"unsupported action type: <key>"` (`actions.ts` lines 91–103), whatever `enabled` holds. It is outside C (bugfix 3.17).
- **`FireOpaque`**: the explorer command that fires an Opaque trigger (`types.ts` line 183, R-23). An Opaque trigger never fires on a state change (`sim/simulator.ts` line 475).

## Bug Details

### Bug Condition

The bug manifests when a construct that F returns as a modelled IR node carries a key whose effect the IR cannot represent. F neither reads nor lists the key, so the IR describes different behaviour from Home Assistant and `coverage.unsupported` says nothing.

**Formal Specification:**
```
FUNCTION isBugCondition(X)
  INPUT: X : YAML text passed to parseAutomations
  OUTPUT: boolean

  RETURN (EXISTS trigger item t IN X SUCH THAT
            modelledToday(t) AND offendingKeys(t) ≠ ∅)
      OR (EXISTS action item a IN X SUCH THAT
            modelledToday(a) AND enabledNotOn(a))
      OR (EXISTS condition node c IN X, at any depth reached by mapCondition, SUCH THAT
            modelledToday(c) AND conditionOffendingKeys(c) ≠ ∅)     // 1.11, 1.12, 1.14
END FUNCTION

FUNCTION conditionOffendingKeys(c)
  ty := c.condition                                 // "state", "numeric_state", "and", "or", "not"
  RETURN [ k IN keysInDocumentOrder(c) WHERE        // YAMLMap items, not toJS
             (k ≠ "enabled" AND k ∉ CONDITION_KEYS(ty))  // bugfix.md condition inventory; "match" ∈ CONDITION_KEYS("state")
             OR (k = "enabled" AND classifyEnabled(c.enabled).kind ≠ "on") ]
END FUNCTION

FUNCTION offendingKeys(t)
  ty := type of t                                   // "state" or "numeric_state"
  RETURN [ k IN keysInDocumentOrder(t) WHERE
             k ∉ NEUTRAL ∪ MODELLED(ty)
             AND NOT (k = "enabled" AND classifyEnabled(t.enabled).kind = "on") ]
END FUNCTION

FUNCTION enabledNotOn(n)
  RETURN has(n, "enabled") AND classifyEnabled(n.enabled).kind ≠ "on"
END FUNCTION
```

`modelledToday` is evaluated on F, so a construct that F already makes Opaque for another reason (bugfix 3.3, 3.15, 3.16) is outside C even when it carries an offending key. A condition step inside `actions:` is one of these: F makes it Opaque at `actions.ts` lines 91–103 for every `enabled` value, so it is outside C (bugfix 3.17).

The per-call form, used by the unit tests:

```
FUNCTION isBugConditionAt(call)
  CASE call OF
    mapTrigger(item):        RETURN F(item).kind IN ["state", "numeric_state"] AND offendingKeys(item) ≠ ∅
    mapAction(item):         RETURN F(item).kind IN ["service", "delay"] AND enabledNotOn(item)
    mapCondition(node):      RETURN F(node) is a leaf, an expanded and, or a written and/or/not
                                    AND conditionOffendingKeys(node) ≠ ∅
  END CASE
END FUNCTION
```

**Expected behaviour (P):**
```
FUNCTION expectedBehavior(call, result, ctxDelta)
  // ctxDelta: CoverageItems and Diagnostics this call added
  k := first element of offendingKeys(item)           // triggers
       or of conditionOffendingKeys(item)             // conditions, 2.16
  e := classifyEnabled(item.enabled)                  // actions and conditions
  reason := CASE
    trigger AND k is named                → "<type> trigger with <k>"            // 2.1–2.3, 2.6
    trigger AND k is unknown              → "<type> trigger with unknown key: <k>" // 2.7
    condition AND k ≠ "enabled"           → "<type> condition with unknown key: <k>" // 2.15
    k = "enabled" OR enabledNotOn(item):
      e.kind = "off"                      → "<construct> disabled (enabled: false)"   // 2.4, 2.10, 2.12
      e.kind = "other"                    → "<construct> with non-boolean enabled"    // 2.5, 2.11, 2.13
      e.kind = "stub"                     → "value stubbed (<e.stub.tag>)"            // 2.5, 2.11, 2.13
  RETURN result = { kind: "opaque", reason, range: item.range }
     AND ctxDelta.unsupported = [ { automationId, reason, range: item.range } ]      // exactly one, 2.8
     AND ctxDelta.diagnostics = diagnosticsOf(F(item))
                                ++ (IF construct = action
                                    THEN [ warn("action treated as a no-op: " + reason) ]
                                    ELSE [])
     AND (construct = compound IMPLIES result has no children
                                   AND no CoverageItem from any child)              // 2.12, 2.15
     AND (construct = leaf IMPLIES no list expansion into and)                       // 2.12, 2.15
END FUNCTION
```

`<construct>` is `trigger`, `action` or `condition`. `diagnosticsOf(F(item))` are the diagnostics F produces for that item today, for example an unknown-domain warning from `checkEntityDomain` or the diagnostics of a disabled compound's children.

### Examples

- **`attribute` on a `state` trigger (bugfix 1.1, 2.1).** `- trigger: state` / `entity_id: sensor.phone` / `attribute: battery_level` / `to: "low"`.
  - F: `{ kind: "state", entityIds: ["sensor.phone"], to: ["low"], range }`, no CoverageItem. The simulator fires on a state change to `low`, which Home Assistant never compares.
  - F': `{ kind: "opaque", reason: "state trigger with attribute", range }`, one CoverageItem at the trigger's line, no new diagnostic.
- **`value_template` on a `numeric_state` trigger (1.3, 2.3).** `entity_id: sensor.x`, `value_template: "{{ state.attributes.t }}"`, `above: 20`. F: `NumericStateTrigger` with `above: 20`. F': Opaque `"numeric_state trigger with value_template"`.
- **`not_from` (1.2, 2.2).** `entity_id: light.a`, `not_from: unavailable`, `to: "on"`. F fires on `unavailable → on`, which Home Assistant excludes. F': Opaque `"state trigger with not_from"`.
- **`enabled: false` on a trigger (1.4, 2.4).** F: an active `StateTrigger`. F': Opaque `"trigger disabled (enabled: false)"`. In the simulator it no longer fires on state changes and fires only through `FireOpaque`.
- **First offending key in document order (2.8).** Keys in this order: `trigger`, `entity_id`, `not_to`, `attribute`. F': reason `"state trigger with not_to"`. With keys `trigger`, `entity_id`, `attribute`, `2` (an integer key), the reason is `"state trigger with attribute"`, although `toJS` lists the integer key `"2"` first (checked with yaml 2.9.1: `Object.keys` gives `["2", "trigger", ...]`). This is why the check reads the `YAMLMap` pairs, not `fields`.
- **Templated `enabled` on a service action (1.10, 2.11).** `- action: light.turn_on` / `target: { entity_id: light.hall }` / `enabled: "{{ is_state('input_boolean.guest', 'on') }}"`. F: `ServiceAction`. F': Opaque `"action with non-boolean enabled"`, one CoverageItem, the warning `"action treated as a no-op: action with non-boolean enabled"`. The simulator skips it with `opaque_action_skipped`.
- **Disabled compound with children (1.11, 2.12).** `- condition: or` / `enabled: false` / `conditions:` with a `condition: template` child and a `condition: state` child without `entity_id`.
  - F: `{ kind: "or", conditions: [Opaque "unsupported condition type: template", Opaque "invalid entity_id: missing"] }`, 2 CoverageItems, 1 error diagnostic `"state condition has no entity_id"`.
  - F': `{ kind: "opaque", reason: "condition disabled (enabled: false)", range }`, 1 CoverageItem (the compound's), the same error diagnostic. `coverage.total` counts the compound as one Construct (`countConditionConstructs`, `conditions.ts` lines 32–38), so it drops by 2 for this automation.
- **Classification edge cases.** `enabled: "off"`, `enabled: 0`, `enabled: 0.0`, `enabled: -0.0` are false-like. `enabled: "On "`, `enabled: " YES"`, `enabled: 2`, `enabled: .nan`, `enabled: .inf` are true-like. `enabled: null`, `enabled: ""`, `enabled: "maybe"`, `enabled: "2"`, `enabled: [true]` are other. `enabled: !secret x` is a Stub.
- **Edge case outside C (3.3, 3.15, 3.16).** A `template` trigger with `enabled: false` keeps `"unsupported trigger type: template"`. A `state` trigger without `entity_id` and with `attribute` keeps `"invalid entity_id: missing"` and its error. A `choose` action with `enabled: false` keeps `"unsupported action type: choose"`. A `state` condition with `attribute` and `enabled: false` keeps `"state condition with attribute"`. An `and` without `conditions` and with `enabled: false` keeps `"and condition without conditions"`.
- **Condition step inside `actions:`, outside C (3.17).** `- condition: state` / `entity_id: binary_sensor.m` / `state: "on"` / `enabled: false` as an action. F and F': `{ kind: "opaque", reason: "unsupported action type: condition", range }`, one CoverageItem and the warning `"action treated as a no-op: unsupported action type: condition"`. The same holds with `enabled` absent, `true`, a template or `!secret flag`, and with `enabled` written before `condition`. `- and: [...]` with `enabled: false` keeps `"unsupported action type: and"`. The reason never becomes `"action disabled (enabled: false)"`.

## Expected Behavior

### Preservation Requirements

**Unchanged Behaviors:**
- A `state` or `numeric_state` trigger that uses only neutral keys, its modelled keys and a true-like `enabled` parses to the same IR, diagnostics and coverage as today (bugfix 3.1, 3.2).
- A trigger that F makes Opaque keeps its reason, range, diagnostics and CoverageItem, also when it carries an offending key (3.3). The new check runs after every existing check.
- The type key is resolved as today by `resolveField` (`normalise.ts` lines 70–90), including the warning when both `trigger` and `platform` are present. Legacy and modern renderings parse to the same IR (PB-1) (3.4).
- Conditions, actions, `mode` and automation-level keys are handled as today except for `enabled` (2.10–2.13). `alias`, `continue_on_error` and `metadata` stay action modifier keys, and `enabled` stays skipped when naming the type key of an unsupported action (`actions.ts` line 96) (3.5).
- `parse` never throws (PB-2) and the fix adds no catch (3.6).
- The coverage invariant (ingest-and-ir Property 4) holds for every input, including inputs in C (3.7).
- Parsing the same text twice gives identical results (3.8).
- Nothing under `packages/engine/src/sim` changes. A trigger with `for: 0` still behaves as a trigger without `for:` (3.9).
- `pnpm golden` passes 51 of 51 tests without regenerating anything (3.10). The four M7 verdicts stay the same (3.11).
- Nothing under `validation/`, no golden file and no fixture changes. The frozen types are unchanged (3.12).
- A service or `delay` action without `enabled`, or with a true-like `enabled`, parses as today (3.13).
- A `state`, `numeric_state`, `and`, `or` or `not` condition at any depth, without `enabled` or with a true-like `enabled`, parses as today, including the list expansion into `and` (Req 8.14) (3.14).
- An action or condition that F makes Opaque keeps its reason, range, diagnostics and CoverageItem, also when it carries `enabled` (3.15, 3.16).
- A condition step inside `actions:` (`condition:` or the `and`/`or`/`not` shorthand keys) with `enabled` absent, true-like, false-like, non-boolean or a Stub keeps the Opaque action `"unsupported action type: <key>"`, its range, one CoverageItem and the warning `"action treated as a no-op: unsupported action type: <key>"`, with no other new diagnostic. The simulator still skips it with `opaque_action_skipped` and continues the run (3.17). No code is changed for this case.

**Scope:**
All inputs where `isBugCondition` is false are completely unaffected by this fix. This includes:
- Both sample houses (`fixtures/samples/hollow-house/automations.yaml`, `fixtures/samples/quiet-house/automations.yaml`). The only `value_template` in them is on a `template` trigger (hollow-house line 173, quiet-house line 175), which F already makes Opaque by type. Neither file contains `enabled`.
- Every other YAML file in the repository and every YAML text built by an engine, web or validation test or generator (see "Fixture and golden check" under Testing Strategy).
- Triggers of any type other than `state` and `numeric_state`, and conditions in shorthand form (`and:`, `or:`, `not:`, `condition:` holding a list, a template string). These are Opaque today and keep their current reasons.
- Condition steps inside `actions:`, whatever their `enabled` value (3.17). They are preservation cases with their own tests (see "Preservation Checking").

## Hypothesized Root Cause

Reading the code supports the causes below. The exploratory tests must still show the defect on the unfixed code before the fix is written.

1. **`mapTrigger` reads fields by name and has no allow-list.**
   - Values come from `fields` (`triggers.ts` line 93), the `toJS` result, by name only: lines 103, 109, 122, 135, 141, 157. No code lists the keys of `item.node`.
   - `mapLeaf` in `conditions.ts` lines 132–134 has a key check for conditions (`attribute`, `for`, `value_template`), but no matching check was written for triggers.

2. **`enabled` on actions is treated as a label, not a value.**
   - `ACTION_MODIFIER_KEYS` (`actions.ts` line 20) is used only at line 96 to skip modifier keys when naming the type key of an unsupported action. Nothing reads `data["enabled"]`.

3. **`enabled` on conditions is never read.**
   - `mapCondition` reads only `condition` (line 215). `mapLeaf` reads `entity_id`, `state`, `above`, `below` and the three unsupported keys. `mapNested` reads only `conditions` (line 107).

4. **No test or fixture exercises these keys on a modelled construct.**
   - The parse tests use `value_template` only on `template` triggers and conditions (`triggers.test.ts` lines 188, 218; `conditions.test.ts` line 198), and `enabled` only on a `choose` action (`actions.test.ts` line 172). The generators in `coverage.property.test.ts` (lines 87–89, 101–103), `determinism.property.test.ts` (line 17) and `legacyModern.property.test.ts` (lines 56–70) never put these keys on a `state` or `numeric_state` construct.

## Correctness Properties

Property 1: Bug Condition - Unmodelled trigger keys make the trigger Opaque

_For any_ `state` or `numeric_state` trigger that F maps to a modelled trigger and whose keys include a named or unknown key (with or without other offending keys, neutral keys and a true-like `enabled` around it), the fixed parser SHALL return one Opaque trigger whose reason is built from the first offending key in YAML document order (`"<type> trigger with <key>"` for a named key, `"<type> trigger with unknown key: <key>"` otherwise, or the `enabled` reason when `enabled` comes first), whose range is the trigger item's range, with exactly one more CoverageItem than its twin (same automation id, reason and range), and with diagnostics equal to the twin's after removing ranges. The trigger SHALL count as unsupported in the coverage totals.

**Validates: Requirements 2.1, 2.2, 2.3, 2.6, 2.7, 2.8, 2.9**

Property 2: Preservation - Inputs outside the bug condition parse identically

_For any_ YAML text where isBugCondition does not hold, the fixed parser SHALL produce the same automations, diagnostics and coverage as the original parser. This covers triggers with only neutral and modelled keys and a true-like or absent `enabled`; actions and conditions with a true-like or absent `enabled` at any depth, including the list expansion into `and`; and constructs that the original parser already makes Opaque, whatever keys or `enabled` values they carry. A `state` condition with `match` holding any value, including a Stub, SHALL parse exactly as the same condition without `match` (3.21). In particular, a condition step inside `actions:` SHALL keep the reason `"unsupported action type: <key>"`, one CoverageItem and the no-op warning for every `enabled` value, including a Stub.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.8, 3.13, 3.14, 3.15, 3.16, 3.17, 3.18, 3.19, 3.20, 3.21**

Property 3: Bug Condition - `enabled` that is not true-like makes the construct Opaque

_For any_ modelled trigger, service or `delay` action, or `state`, `numeric_state`, `and`, `or` or `not` condition at any depth, whose `enabled` value classifies as `off`, `other` or `stub` (and, for a trigger, whose first offending key is `enabled`), the fixed parser SHALL return one Opaque node with the reason `"<construct> disabled (enabled: false)"`, `"<construct> with non-boolean enabled"` or `"value stubbed (<tag>)"` and the construct's range, with exactly one CoverageItem for it. A disabled leaf SHALL NOT be expanded into `and`. A disabled compound SHALL have no children in the IR, and none of its children SHALL add a CoverageItem, while the diagnostics its children produce SHALL still be reported. Triggers and conditions SHALL add no new diagnostic. Actions SHALL add only the existing warning `"action treated as a no-op: <reason>"`. The simulator SHALL run such an action as a no-op with `opaque_action_skipped`, SHALL fire such a trigger only through `FireOpaque`, and SHALL resolve such a condition by the seeded choice (R-24).

**Validates: Requirements 2.4, 2.5, 2.10, 2.11, 2.12, 2.13, 2.14**

Property 4: Bug Condition - `enabled` classification matches `cv.boolean`

_For any_ value (booleans, numbers including `-0`, `NaN` and infinities, strings built from the ten `cv.boolean` words in any letter case padded with any Python or JavaScript whitespace, other strings, `null`, lists, mappings and Stubs), `classifyEnabled` SHALL return `on` exactly when the reference transcription of `cv.boolean` (CV L213–L226) returns `True`, `off` exactly when it returns `False`, `stub` for a Stub, and `other` when it raises.

**Validates: Requirements 2.4, 2.5, 2.10, 2.11, 2.12, 2.13, 3.2**

Property 5: Preservation - Parser-wide invariants hold on every input

_For any_ input, including inputs in the bug condition, the fixed parser SHALL never throw (PB-2), SHALL satisfy the coverage invariant (`coverage.total - coverage.supported === coverage.unsupported.length`, `coverage.supported <= coverage.total`, and `coverage.unsupported.length` equals the number of Opaque nodes plus the number of automations with `modeApproximated`), SHALL parse legacy and modern renderings to the same IR (PB-1), and SHALL return identical results for the same text.

**Validates: Requirements 2.9, 2.14, 2.17, 3.4, 3.6, 3.7, 3.8**

Property 6: Preservation - Downstream results are unchanged

_For any_ run of the simulator, explorer, monitors and fix templates on inputs outside the bug condition, the results SHALL be the same as before the fix: `pnpm golden` passes 51 of 51 tests without regenerating, the four M7 acceptance tests keep their verdicts, PB-3 holds, and no file under `packages/engine/src/sim`, `validation/`, `fixtures/` or any golden file changes.

**Validates: Requirements 3.9, 3.10, 3.11, 3.12**

Property 7: Bug Condition - an unknown condition key makes the condition Opaque

_For any_ `state`, `numeric_state`, `and`, `or` or `not` condition at any depth that the original parser returns as a modelled node and that carries one or more offending keys (a key not in the bugfix.md condition inventory for its type, or `enabled` that is not true-like), the fixed parser SHALL return one Opaque node with the condition's range and exactly one CoverageItem, whose reason is `"<type> condition with unknown key: <key>"` when the first offending key in YAML document order is an unknown key, and the `enabled` reason of Property 3 when it is `enabled`. `match` is never an offending key. A leaf SHALL NOT be expanded into `and`; a compound SHALL have no children in the IR and none of its children SHALL add a CoverageItem, while their diagnostics SHALL still be reported. No new diagnostic SHALL be added.

**Validates: Requirements 1.14, 1.15, 2.12, 2.13, 2.15, 2.16, 2.17**

## Fix Implementation

### Changes Required

Assuming the root cause analysis is correct:

**File**: `packages/engine/src/parse/enabled.ts` (new)

**Function**: `classifyEnabled`, `enabledOpaqueReason`

**Specific Changes**:
1. **One shared `enabled` classifier.**
   ```ts
   import type { Stub } from "../types";
   import { isStub } from "./stubs";

   export type EnabledValue =
     | { kind: "on" }
     | { kind: "off" }
     | { kind: "stub"; stub: Stub }
     | { kind: "other" };

   /** Characters Python's str.strip() removes (str.isspace()). JavaScript's trim() differs: it keeps \x1c-\x1f and \x85 and removes \ufeff. */
   const PY_SPACE = "\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
   const PY_STRIP = new RegExp(`^[${PY_SPACE}]+|[${PY_SPACE}]+$`, "g");
   const TRUE_WORDS: ReadonlySet<string> = new Set(["1", "true", "yes", "on", "enable"]);
   const FALSE_WORDS: ReadonlySet<string> = new Set(["0", "false", "no", "off", "disable"]);

   /**
    * Classifies an `enabled` value like Home Assistant's cv.boolean at core commit e8ded26
    * (helpers/config_validation.py lines 213-226): bool as is; a string lowercased, then
    * stripped, then matched against the two word sets; a number is true unless it equals 0.
    * Anything cv.boolean rejects is "other" (HA then reads it as a template, CV L1964,
    * L1551-L1556, L1622-L1626). A Stub is reported separately (Req 4.7). Never throws.
    */
   export function classifyEnabled(value: unknown): EnabledValue { ... }

   export function enabledOpaqueReason(construct: "trigger" | "action" | "condition", kind: "off" | "other"): string {
     return kind === "off" ? `${construct} disabled (enabled: false)` : `${construct} with non-boolean enabled`;
   }
   ```
   - Order inside `classifyEnabled`: `isStub` first, then `typeof value === "boolean"`, then `"string"` (`value.toLowerCase().replace(PY_STRIP, "")`), then `"number"` (`value !== 0`), else `other`.
   - `toLowerCase` is used as-is. For these ten ASCII words it agrees with Python's `str.lower()`: the only non-ASCII characters that lowercase to ASCII are `K` (U+212A, to `k`, which none of the words contains) and `İ` (U+0130, to `i` plus a combining dot, which then matches no word in either language).
   - YAML 1.2 (the `yaml` library) reads `on`, `off`, `yes` and `no` as strings, while Home Assistant's YAML 1.1 loader reads them as booleans. They classify the same either way.
   - A separate module because all three mappers use it. It has no state and no dependency on the YAML document.

**File**: `packages/engine/src/parse/triggers.ts`

**Function**: `mapTrigger`, new local `unmodelledKeyOpaque`

2. **Key allow-list check, last before the modelled returns.**
   - Add module constants:
     ```ts
     const NEUTRAL_TRIGGER_KEYS: ReadonlySet<string> = new Set(["trigger", "platform", "entity_id", "for", "id", "alias", "variables", "note"]);
     const MODELLED_TRIGGER_KEYS = { state: new Set(["from", "to"]), numeric_state: new Set(["above", "below"]) } as const;
     const NAMED_TRIGGER_KEYS = { state: new Set(["attribute", "not_from", "not_to", "options"]), numeric_state: new Set(["attribute", "value_template", "options"]) } as const;
     ```
   - The pair walk and key label below are implemented once in `parse/keyWalk.ts` and shared with the condition key check (change 4b).
   - Add `function unmodelledKeyOpaque(map: YAMLMap, type: "state" | "numeric_state", fields: Record<string, unknown>, opaque: (reason: string) => Opaque, stubbed: (stub: Stub) => Opaque): Opaque | undefined`. It walks `map.items` in order. For each pair it takes the key label (below). Neutral and modelled keys continue. `enabled` is classified from `fields["enabled"]`: `on` continues, `stub` returns `stubbed(stub)`, `off`/`other` return `opaque(enabledOpaqueReason("trigger", kind))`. A named key returns `opaque(\`${type} trigger with ${name}\`)`. Any other key returns `opaque(\`${type} trigger with unknown key: ${name}\`)`. No offending key returns `undefined`.
   - Key label: for a scalar key, `String(key.value)`, or the Stub's tag when the value is a Stub; for a null key, `"(empty key)"`; for a collection key, `"(non-scalar key)"`. The label is only used in the reason text.
   - `opaque` is the existing closure (line 86, `makeOpaque` with the trigger item's `range`), and `stubbed` is `(s) => stubOpaque(s, range, ctx, automationId)` (lines 37–39). Both add exactly one CoverageItem and no diagnostic.
   - Capture the narrowed map once, right after the `isMap(item.node)` check at lines 90–92: `const map = item.node as YAMLMap;` (the guard returns for every non-map node, so the cast states what the guard already established).
   - **State branch**: insert `const unmodelled = unmodelledKeyOpaque(map, "state", fields, opaque, stubbed); if (unmodelled) return unmodelled;` after the `to` checks (line 146) and before `const trigger: StateTrigger` (line 147), so it runs only where line 152 would return a modelled trigger.
   - **Numeric branch**: insert the same call with `"numeric_state"` after the `above`/`below` loop (lines 156–166) and before `if (forMs !== undefined) trigger.for = forMs;` (line 167), so it runs only where line 169 would return a modelled trigger.
   - Everything that returns earlier (lines 89–146 and 156–166) keeps its reason and diagnostics (bugfix 3.3). The domain warnings at lines 115–119 are pushed before the check, so they are kept for a trigger that becomes Opaque. They are not new diagnostics.
   - Update the doc comment (lines 71–77): "A key the IR cannot represent (`attribute`, `not_from`, `not_to`, `value_template`, `options`, any key not in the Home Assistant schema for the type) or an `enabled` value that is not true-like makes an otherwise modelled trigger Opaque. The first such key in YAML document order names the reason."

**File**: `packages/engine/src/parse/actions.ts`

**Function**: `mapAction`, new local `disabledAction`

3. **`enabled` check before the two modelled returns.**
   - Add `function disabledAction(data: Record<string, unknown>, range: SourceRange | undefined, ctx: ParseCtx, automationId: string): Opaque | undefined`. Returns `undefined` when `!("enabled" in data)` or the value classifies as `on`. A Stub returns `recordOpaque(stubbedOpaque(e.stub, range), ctx, automationId)`. `off` and `other` return `opaqueAction(enabledOpaqueReason("action", e.kind), range, ctx, automationId)`. Both paths add one CoverageItem and the existing no-op warning (lines 49–61).
   - **Delay**: inside `if ("ms" in result) {` (line 83), before `const delay: DelayAction` (line 84): `const disabled = disabledAction(data, range, ctx, automationId); if (disabled) return disabled;`.
   - **Service**: after the domain loop (lines 122–125), before `const action: ServiceAction` (line 126): the same two lines. The domain warnings of a disabled service action are kept, as for triggers.
   - `ACTION_MODIFIER_KEYS` (line 20) and its use at line 96 are unchanged (3.5). Its comment (line 19) gains: "The value of `enabled` is checked by `disabledAction` for service and delay actions."
   - **Condition steps (3.17): no code change, and a placement constraint.** A condition step has no service key (`hasService` is false, line 78) and no `delay` key, so it skips the delay branch (line 79) and returns at the `!hasService` branch (lines 91–103) with `"unsupported action type: <key>"`. `<key>` is the first key not in `ACTION_MODIFIER_KEYS` (line 96), so `enabled` never names it, wherever it is written. Both `disabledAction` calls sit after that return: one inside the delay branch, the other after the domain loop of the service branch. They can therefore never run for a condition step. The calls MUST NOT be moved earlier, for example right after the `isRecord` check (line 75) or before line 91, and no `enabled` check may be added on the `!hasService` path. Either would replace `"unsupported action type: <key>"` with an `enabled` reason, or for a Stub `enabled` with `"value stubbed (<tag>)"`, which breaks 3.15 and 3.17. The same holds for every other already-Opaque action path (lines 74, 75, 81, 88, 106, 109–111, 117, 120); `disabledAction` runs only where line 86 or line 132 would return.

**File**: `packages/engine/src/parse/conditions.ts`

**Function**: `mapLeaf`, `mapNested`, new locals `enabledOf` and `disabledCondition`

4. **`enabled` on leaves and compounds, at any depth.**
   - Add `function enabledOf(map: YAMLMap): EnabledValue | undefined`, returning `undefined` when `!map.has("enabled")`, else `classifyEnabled(toPlain(map.get("enabled", true)))`. `toPlain` (lines 41–53) keeps a Stub scalar's value as the Stub.
   - Add `function disabledCondition(e: EnabledValue, nodeRange, ctx, automationId): Opaque`. A Stub gives `recordOpaque(stubbedOpaque(e.stub, nodeRange), ctx, automationId)`. `off` and `other` give `makeOpaque(enabledOpaqueReason("condition", e.kind), nodeRange, ctx, automationId)`. Both add one CoverageItem and no diagnostic (lines 65–83).
   - **Leaf**: in `mapLeaf`, after the domain loop (lines 183–186) and before the list expansion (line 189): `const enabled = enabledOf(map); if (enabled && enabled.kind !== "on") return disabledCondition(enabled, nodeRange, ctx, automationId);`. A disabled leaf is one Opaque node, not expanded (2.12). Every earlier Opaque return, including the `attribute`/`for`/`value_template` check at lines 132–134, is unchanged (3.16).
   - **Compound**: in `mapNested`, after the Stub check (line 108) and the empty check (lines 110–112), before mapping the children (line 113):
     ```ts
     const enabled = enabledOf(map);
     const off = enabled !== undefined && enabled.kind !== "on";
     // A disabled compound's children are still validated, so their diagnostics are kept
     // (HA validates them too, CI L598-L617), but they are not part of the IR and add no
     // CoverageItem: they are mapped into a context whose CoverageItems are discarded.
     const childCtx: ParseCtx = off ? { ...ctx, unsupported: [] } : ctx;
     const conditions = nodes.map((child, i) => mapCondition(child, childCtx, automationId, env, [...path, "conditions", i]));
     if (off) return disabledCondition(enabled, nodeRange, ctx, automationId);
     return withRange({ kind, conditions }, nodeRange);
     ```
   - Nested children are mapped through `mapCondition`, so the leaf and compound checks reach every depth. A disabled compound inside a disabled compound maps its own children into a further discard context. That context still shares `diagnostics`.
   - The discard context was chosen over truncating `ctx.unsupported` after mapping. It leaves the shared list untouched, needs no index bookkeeping, and `expandedAnds` stays shared. That set is a `WeakSet` used only for membership checks on IR nodes, so entries for discarded children have no effect.
   - Shorthand forms, template strings and `condition:` holding a list stay Opaque with their current reasons (lines 210–230).
   - **Coverage counting for a disabled compound, checked against today's rule.**
     - How totals are computed today. `computeCoverage` (`parse/coverage.ts` lines 27–38) sets `total` to the sum of `countAutomationConstructs` (line 32) and `supported` to `total - unsupported.length` (line 34). `countAutomationConstructs` (lines 12–15) counts each trigger and action as one, the conditions through `countConditionConstructs`, and the mode as one. The `unsupported` list is `ctx.unsupported` sliced per automation in `parse/index.ts` line 85, using the `[unsupportedStart, unsupportedEnd)` indices taken in `parse/automation.ts` lines 144 and 190.
     - How an Opaque condition is counted today. `countConditionConstructs` (`conditions.ts` lines 32–38) counts a written `and`/`or`/`not` as 1 plus its children, an expanded list-form `and` as 1, and every other node as 1 (line 37). An Opaque node has no `conditions` field, so nothing under it is counted.
     - How today's Opaque compounds treat their children. Every path that makes a compound Opaque returns before any child is mapped: a Stub `conditions` value (`mapNested` line 108), an empty or missing `conditions` (lines 110–111; children are mapped only at lines 113–114), a Stub `condition:` value (line 216), and a shorthand `and:`/`or:`/`not:`, a `condition:` holding a list or an action-style `if:` (default branch, line 229). Their children get no IR node, no CoverageItem and no diagnostic. `test/parse/conditions.test.ts` lines 212–230 pins this: a `choose` item and an `if:` item with a nested `condition: state` child give exactly two CoverageItems. Lines 189–193 pin the Stub case.
     - Result. The design's rule matches today's rule on counting: a disabled compound is one Opaque node, counts as one Construct (line 37), adds one CoverageItem, and its children add no IR node and no CoverageItem. `coverage.total` and `coverage.supported` follow from the IR without any change to `coverage.ts`, and the coverage invariant holds because the discard context never adds to `ctx.unsupported`, so the per-automation slice indices stay correct.
     - One difference from today's Opaque compounds. Today no Opaque compound produces diagnostics from its children, because they are never mapped. A disabled compound does map its children (into the discard context), so their diagnostics are reported, as bugfix 2.12 requires. This changes only `diagnostics`, never `coverage`. It is the only way a disabled compound differs from an existing Opaque compound.

4b. **Condition key check (bugfix 1.14, 1.15, 2.15 to 2.17, 3.18 to 3.21), sharing the trigger key walk.**
   - **Shared module.** The pair walk and the key label of change 2 move to a new `packages/engine/src/parse/keyWalk.ts`: `keyLabel(key: unknown): string` (the label rule of change 2) and `firstOffendingKey(map: YAMLMap, allowed: ReadonlySet<string>, named: ReadonlySet<string>, enabledValue: unknown): Offending | undefined`, with `type Offending = { kind: "named" | "unknown"; label: string } | { kind: "enabled"; value: EnabledValue }`. It walks `map.items` in YAML document order (never `toJS`, so `<<` and integer keys are seen as written), skips allowed keys, classifies `enabled` with `classifyEnabled` and continues on `on`, and returns the first offending pair. `unmodelledKeyOpaque` in `triggers.ts` becomes a thin wrapper that calls it with `NEUTRAL_TRIGGER_KEYS ∪ MODELLED_TRIGGER_KEYS[type]` and `NAMED_TRIGGER_KEYS[type]` and maps the result to the reasons of change 2; trigger behaviour is unchanged by the move. The module imports only `yaml` types and `enabled.ts`; it has no catch.
   - **Allowed keys** (module constant in `conditions.ts`, from the bugfix.md condition inventory): `state`: `condition`, `entity_id`, `state`, `match`, `alias`, `note`, `enabled`; `numeric_state`: `condition`, `entity_id`, `above`, `below`, `alias`, `note`, `enabled`; `and`/`or`/`not`: `condition`, `conditions`, `alias`, `note`, `enabled`. The named set is empty for conditions. `attribute`, `for` and `value_template` never reach the walk on a leaf where they are handled, because the existing check at lines 132–134 returns first; on the other types they are unknown keys.
   - **`match`.** In the allowed set for `state` with any value, never read. A Stub under `match` is not read either, as today (`firstStub` runs only on the `state` value, line 155). So `match: any` and every other `match` value parse exactly as today (3.21).
   - **Leaf location.** One call, in `mapLeaf` after the domain loop (lines 183–186) and before the list expansion (line 189), replacing the `enabledOf` call of change 4 at the same place: `const off = firstOffendingKey(map, CONDITION_KEYS[type], EMPTY, toPlain(map.get("enabled", true))); if (off) return conditionKeyOpaque(type, off, nodeRange, ctx, automationId);`. It is therefore reached only where line 191 or line 194 would return a modelled node, and an Opaque leaf is one node, never expanded into `and`. Every earlier return keeps its reason, diagnostics and CoverageItem (3.16).
   - **Compound location.** In `mapNested`, after the Stub check (line 108) and the empty check (lines 110–112), the same call replaces `enabledOf`: `off` is computed before the children are mapped, the children are mapped into the discard context of change 4 when `off` is set, and the Opaque is created after the children, so the compound's CoverageItem goes to `ctx` and the children's to the discarded list. So a compound made Opaque by an unknown key is handled exactly like a disabled compound: one node, one CoverageItem, no child IR nodes or CoverageItems, children's diagnostics kept (2.15). It is reached only where line 116 would return.
   - **`conditionKeyOpaque`.** `unknown` gives `makeOpaque(\`${type} condition with unknown key: ${label}\`, nodeRange, ctx, automationId)`; `enabled` gives `disabledCondition(value, …)` of change 4 (reasons of 2.12, 2.13). One CoverageItem, no diagnostic.
   - Shorthand forms, template strings and `condition:` holding a list return before the type dispatch (lines 210–230) and never reach the walk (3.19).

5. **Not changed, by constraint or because no change is needed.**
   - `packages/engine/src/types.ts` (frozen types), `parse/coverage.ts`, `parse/normalise.ts`, `parse/automation.ts`, `parse/context.ts`: unchanged. The coverage totals follow from the IR through `computeCoverage`.
   - Everything under `packages/engine/src/sim`, `src/explore`, `src/spec`, `src/fix`, `src/annotate`: unchanged. New Opaque nodes are handled by the existing paths: R-23 (`FireOpaque`), R-24 (seeded condition), R-25 (no-op action).
   - `apps/web`: unchanged. The coverage panel lists `coverage.unsupported`. The gutter (`apps/web/src/editor/markers.ts`, `gutterMarkers`, lines 60–69) marks every Opaque trigger and condition with `UNKNOWN_PREFIX` and every Opaque action with `NO_OP_PREFIX`, at the node's range.
   - `fixtures/`, golden files and `validation/`: unchanged.
   - Condition steps inside `actions:` (3.17): no code change (see change 3).

6. **Documentation (bugfix.md "Documentation in scope", items 1 to 12).** The wording follows `.kiro/steering/limitations.md`. It does not claim full Home Assistant compatibility, does not say that every Home Assistant key is handled, and makes no safety claim. Sentences marked [inferred] in bugfix.md keep that status.
   - **Item 1, `README.md` line 155** ("**Attributes.**" bullet). Replace with: "**Attributes.** Attributes are not modelled, which differs from Home Assistant: a `state` trigger with neither `from` nor `to` never fires on an attribute-only change, and a trigger or condition with `attribute:` is treated as an unknown and listed in the coverage panel."
   - **Item 2, `.kiro/steering/limitations.md` line 50.** Replace with: "Attributes are not modelled, which differs from Home Assistant: a `state` trigger with neither `from` nor `to` never fires on an attribute-only change, and a trigger or condition with `attribute:` is treated as an unknown and listed in the coverage panel."
   - **Item 3, register row R-02, `.kiro/specs/temporal-simulator/design.md` line 68.** In the Decision column, after "...but cannot in the simulator.", add: "The parser makes a `state` or `numeric_state` trigger with an `attribute:` key Opaque (reason `<type> trigger with attribute`), so it is listed in the coverage panel and fires only through `FireOpaque` (R-23)." In the "Isolated in" column, after `sim/store.ts` (attributes field fixed to `{}`), add "; `parse/triggers.ts` (an `attribute:` key makes the trigger Opaque)". The other columns are unchanged.
   - **Items 4, 5 and 6** are three new bullets in each of two places: in `.kiro/steering/limitations.md` "Assumptions to disclose", directly after the Attributes bullet (line 50); and in the `README.md` "Assumptions" `<details>` list, directly after the "**Attributes.**" bullet (line 155) and before "**Default states.**". The README bullets carry the bold labels shown; the steering bullets use the same text without the label.
     - Item 4: "**Trigger `variables:`.** A trigger's `variables:` key is accepted and ignored. Hauntproof assumes it does not change which state changes fire the trigger; this is inferred from Home Assistant source and not tested against Home Assistant. A `variables` template that fails to render may stop the run in Home Assistant, but not in Hauntproof."
     - Item 5: "**Configs Home Assistant rejects.** Home Assistant's config validation rejects these configurations, but Hauntproof accepts and analyses them: a trigger with both `trigger:` and `platform:` (Hauntproof warns and uses `trigger:`), a `state` trigger whose `from` or `to` holds a number (Hauntproof reads it as a string), and a `numeric_state` trigger with neither `above` nor `below`, or with `above` greater than `below`; a `state` condition whose `state` value holds a number or a boolean (Hauntproof reads it as a string); and an action with both `action:` and `service:` (Hauntproof warns and uses `action:`)." This covers Out of scope (d) and (f) (bugfix item 12).
     - Item 6: "**`enabled`.** A trigger, condition or action with `enabled: false`, or with an `enabled` value that is neither true nor false (for example a template), is treated as an unknown and listed in the coverage panel. Such a trigger may fire at any point in a run and such a condition may pass or fail, although Home Assistant never fires a disabled trigger and skips a disabled condition. Such an action is never run, although Home Assistant renders a templated `enabled` each time the step runs and may run the action, so a ghost that needs that action can be missed. A condition used as a step inside `actions:` is always an unknown no-op, whatever its `enabled` value, including a template: the steps after it always run in Hauntproof, while Home Assistant stops the run when the condition fails, or, with a templated `enabled`, when the template renders true and the condition then fails. So Hauntproof can report a ghost that Home Assistant would not show, and can miss a ghost that needs the run to stop at that step."
   - **Item 7, Req 9.11 in `.kiro/specs/ingest-and-ir/requirements.md` line 177.** Keep the lead-in and items (a) to (g) as they are. Replace the text from "(h) an invalid `above`" to the end of the criterion with:

     > (h) an invalid `above` or `below` on a `numeric_state` condition (reasons `invalid numeric_state above`, `invalid numeric_state below`); (i) a `state` or `numeric_state` trigger that would otherwise be mapped and has a key the IR does not represent: `attribute` (reason `<type> trigger with attribute`), `not_from` or `not_to` on a `state` trigger (reasons `state trigger with not_from`, `state trigger with not_to`), `value_template` on a `numeric_state` trigger (reason `numeric_state trigger with value_template`), `options` (reason `<type> trigger with options`), or any key not listed for its type (reason `<type> trigger with unknown key: <key>`), where `<type>` is `state` or `numeric_state` and the first such key in YAML document order names the reason; (j) a `state` or `numeric_state` trigger, a `state`, `numeric_state`, `and`, `or` or `not` condition at any depth, or a service or fixed `delay` action, that would otherwise be mapped and whose `enabled` is false-like (reasons `trigger disabled (enabled: false)`, `condition disabled (enabled: false)`, `action disabled (enabled: false)`), neither true-like nor false-like (reasons `trigger with non-boolean enabled`, `condition with non-boolean enabled`, `action with non-boolean enabled`), or a Stub (reason `value stubbed (<tag>)`), where true-like and false-like follow Home Assistant's `cv.boolean`; a disabled `and`, `or` or `not` is one Opaque_Node, and its children add no node and no CoverageItem, while the Diagnostics they produce are still returned. (k) a `state`, `numeric_state`, `and`, `or` or `not` condition at any depth that would otherwise be mapped and has a key not listed for its type (reason `<type> condition with unknown key: <key>`), where the listed keys are `condition`, `entity_id`, `state`, `match`, `alias`, `note` and `enabled` for `state`, `condition`, `entity_id`, `above`, `below`, `alias`, `note` and `enabled` for `numeric_state`, and `condition`, `conditions`, `alias`, `note` and `enabled` for `and`, `or` and `not` (`attribute`, `for` and `value_template` stay under (d) and (e)); an `and`, `or` or `not` made Opaque this way is handled as a disabled one in (j); when (j) and (k) both apply, the first offending key in YAML document order names the reason. The error Diagnostic clause at the start of this criterion does not apply to (i), (j) and (k): they add no Diagnostic, except the no-op warning of criterion 5 for actions. A condition used as a step inside `actions:` stays under criterion 12 for every `enabled` value. The Parser SHALL NOT map these forms to a plain state or numeric check, because that would change their meaning.

     Criteria 10 and 12 are unchanged: criterion 10 already states that every Opaque_Node adds one item, and criterion 12 already names the type key while skipping `enabled`.
   - **Item 8, over-approximation claims: check done, recorded, no edit.** Re-checked for this design. The sentences about opaque handling are `README.md` line 145 ("Unsupported triggers and conditions become unknowns and both outcomes are explored. Unsupported actions become no-ops. Every one is listed in the coverage panel with its line number."), `.kiro/steering/limitations.md` line 42 ("… unsupported triggers/conditions are modelled as non-deterministic choice (over-approximation), unsupported actions as no-ops, all listed in the coverage panel.") and `README.md` line 75 (see item 9). None of them says or implies that opaque handling never misses a ghost. Both opaque-handling sentences limit the over-approximation wording to triggers and conditions and call actions only no-ops. So neither needs a qualification for opaque actions. Item 6 states that an action with a templated `enabled` is never run and that a ghost needing it can be missed, and that a condition step can cause both a reported and a missed ghost. This matches bugfix.md item 8.
   - **Item 9, `README.md` line 75.** The fix does not make "It never silently drops anything." true: the audit in bugfix.md lists keys that stay ignored, including `match` on a `state` condition (user decision: disclosed, not changed). The claims policy does not allow keeping a sentence known to be false. Replace the whole item with exactly:
     > 1. **Read.** The parser accepts legacy and modern spellings (`trigger`/`triggers`, `service`/`action`). Unsupported triggers, conditions and actions, and most trigger and condition keys it does not model, become explicit *unknowns* listed in the coverage panel. Some keys are ignored instead; the known cases are listed under **Ignored keys** in Limits and assumptions.
   - **Item 10, Ignored keys.** A new bullet in the README "Assumptions" `<details>` list directly after the item 6 (`enabled`) bullet, and the same text without the bold label in `.kiro/steering/limitations.md` "Assumptions to disclose" directly after the item 6 bullet. Exact text:
     > **Ignored keys.** Every key on `state` and `numeric_state` triggers and on `state`, `numeric_state`, `and`, `or` and `not` conditions is modelled, accepted as having no effect, or turned into an unknown, except `match` on a `state` condition. Actions and automations are not checked key by key. The keys below are ignored and get no coverage entry. They are the known cases found by reading the parser, not a complete list of Home Assistant keys.
     > - `match` on a `state` condition. With `match: any`, Home Assistant passes the condition when one listed entity matches; Hauntproof requires every listed entity to match. Other `match` values, which Home Assistant rejects, are ignored too.
     > - On a service action: `data` keys other than `entity_id`, `area_id` and `device_id` (for example `brightness: 0`, which turns a light off in Home Assistant); `data` or `target` given as a template; `data_template`, including an `entity_id` inside it; the `target` keys `floor_id`, `label_id` and `exclude`; and `service_template` next to `action` or `service`.
     > - Any other key on a service or `delay` action, including a second action type such as `delay` next to `action`. Home Assistant rejects these configs.
     > - On an automation: `initial_state: false` (the automation starts turned off in Home Assistant, but runs in Hauntproof) and any key Home Assistant does not accept.
     > - Accepted and ignored on the assumption, inferred from Home Assistant source and not tested, that they have no effect in the supported subset: `response_variable`, `continue_on_error`, `alias` and `note` on actions; `description`, `trace`, `max`, `max_exceeded`, `variables` and `trigger_variables` on automations; and `variables` on triggers (see **Trigger `variables:`**).
   - **Item 11, coverage-panel qualifiers.** `README.md` line 145: after "Every one is listed in the coverage panel with its line number." add exactly "Keys listed under **Ignored keys** are not unknowns and are not listed there." `.kiro/steering/limitations.md` line 42: after "all listed in the coverage panel." add exactly "Keys listed as ignored (see the ignored-keys item below) are not opaque nodes and are not listed in the coverage panel." `README.md` line 47 is not edited.
   - **Item 12, Out of scope (d) to (f).** (d) and (f) are added to the item 5 bullet above ("Configs Home Assistant rejects"). (e) is a new bullet directly after the item 5 bullet in both places (README with the label, steering without). Exact text:
     > **Input entities in `state` conditions.** A `state` condition whose `state` value names an `input_select`, `input_text`, `input_number`, `input_boolean` or `input_datetime` entity is compared with that text as a literal string. Home Assistant compares it with that entity's current state, so the condition can pass or fail differently.
   - No other README or steering text changes. `README.md` line 47 is not edited.
   - Code comments: the doc comments named in changes 2 to 4.

## Testing Strategy

### Validation Approach

The work follows the order the user set (bugfix.md, "Process rules set by the user"). Paths starting with `test/` or `src/` are relative to `packages/engine`. Commands run from the repository root.

1. Write the exploratory tests in a new file `packages/engine/test/parse/bugfix-trigger-unmodelled-keys.test.ts` (named like `test/parse/bugfix-csp-jitless.test.ts`). Run `pnpm -F @hauntproof/engine exec vitest --run test/parse/bugfix-trigger-unmodelled-keys.test.ts` on the UNFIXED code and record the real failure output: assertion message, expected and received values.
2. Baseline phase, still on the unfixed code, before any source change:
   - Create the scratch digest test (see "Preservation Checking", item 1), run it and record the digests and the fast-check seed.
   - Write the preservation properties (Property 2 and the generator extensions listed under "Property-Based Tests") and run them on F. They must pass. If one fails on F, the test or its reference is wrong: fix the test, never the source, and re-run.
   - Record the pass counts of `pnpm -F @hauntproof/engine test`, `pnpm -F @hauntproof/web test` and `pnpm golden` (51 of 51 at the time of writing).
   - Record verbatim the outputs of `git status --porcelain -- validation fixtures packages/engine/src/sim packages/engine/src/types.ts` and `git diff --stat -- validation`. They may be non-empty, because another person may be changing `validation/REPORT.md`.
3. Implement changes 1 to 4b.
4. Add the remaining properties, fixed examples and integration tests, then update the documentation (change 6).
5. Run the gates and report each result with its command and the real pass/fail counts (see "Re-verification and final gates").
6. Do not commit. Leave the changes in the working tree.

Steering rules apply throughout. Every property uses `fcConfig` (`test/helpers/fc.ts`; fast-check prints the seed and path on failure), and a property run with a fixed seed also logs that seed with `console.info`. No test asserts that a generator produced a case. Each case that matters has a fixed example, and generator counts are logged for information only. No test or source change catches an exception.

### Exploratory Bug Condition Checking

**Goal**: Surface counterexamples that demonstrate the bug BEFORE implementing the fix. Confirm or refute the root cause analysis. If we refute, we will need to re-hypothesize.

**Test Plan**: Each case is a short YAML automation with one modelled construct carrying the key under test, parsed with the public `parseAutomations`. The test asserts the F' result from "Expected behaviour (P)": the node equals `{ kind: "opaque", reason, range }`, `coverage.unsupported` has exactly one item with that reason and the node's range, and the diagnostics equal the twin's after removing ranges. The node assertion comes first, so on F the first failing assertion shows the modelled node that F returns. Run on the UNFIXED code. Every case below must fail.

**Test Cases**:
1. **`attribute` on a `state` trigger** (will fail on unfixed code). Expected reason `"state trigger with attribute"`. On F: received `{ kind: "state", entityIds: ["sensor.phone"], to: ["low"], range }`.
2. **`attribute` on a `numeric_state` trigger** (will fail). Expected `"numeric_state trigger with attribute"`. On F: received `{ kind: "numeric_state", entityIds: [...], above: 20, range }`.
3. **`not_from`** and **`not_to`** on a `state` trigger (two tests, will fail). Expected `"state trigger with not_from"` / `"state trigger with not_to"`. On F: received a `state` trigger.
4. **`value_template` on a `numeric_state` trigger** (will fail). Expected `"numeric_state trigger with value_template"`. On F: received a `numeric_state` trigger.
5. **`enabled: false` on a trigger** (will fail). Expected `"trigger disabled (enabled: false)"`. On F: received a `state` trigger.
6. **Templated `enabled` on a trigger** (`enabled: "{{ is_state('input_boolean.away', 'on') }}"`, will fail). Expected `"trigger with non-boolean enabled"`. On F: received a `state` trigger.
7. **`options` with `entity_id` at the top level** (will fail). Expected `"state trigger with options"`. On F: received a `state` trigger. A second test with `entity_id` only inside `options` passes on F and F': `"invalid entity_id: missing"` and its error (3.3).
8. **Unknown keys** (`fro` on a `state` trigger; `from` on a `numeric_state` trigger; `match`; `<<: *anchor`; will fail). Expected `"state trigger with unknown key: fro"`, `"numeric_state trigger with unknown key: from"`, `"state trigger with unknown key: match"`, `"state trigger with unknown key: <<"`. On F: received a modelled trigger.
9. **First key in document order** (will fail). Keys `not_to` then `attribute` give `"state trigger with not_to"`. Keys `attribute` then the integer key `2` give `"state trigger with attribute"`. On F: received a `state` trigger.
10. **Service action with `enabled: false`** and **with a templated `enabled`** (two tests, will fail). Expected `"action disabled (enabled: false)"` / `"action with non-boolean enabled"`, plus the warning `"action treated as a no-op: <reason>"`. On F: received `{ kind: "service", service: "light.turn_on", entityIds: ["light.hall"], range }` and no warning.
11. **`delay` action with `enabled: false`** and **with a templated `enabled`** (two tests, will fail). Same reasons. On F: received `{ kind: "delay", duration: 5000, range }`.
12. **Conditions** (`it.each` over 12 cases, will fail): `enabled: false` and a templated `enabled` on a `state` leaf, a `numeric_state` leaf, an `and`, an `or`, a `not`, and a `state` leaf nested inside an `and`. Expected `"condition disabled (enabled: false)"` / `"condition with non-boolean enabled"` on the node, and for the nested case on `conditions[0]` of the outer `and`, which stays modelled. On F: received `{ kind: "state", ... }`, `{ kind: "numeric_state", ... }` or `{ kind: "and" | "or" | "not", conditions: [...] }`.
13. **Disabled compound with children** (will fail). The `or` from "Examples". Expected: the node is Opaque `"condition disabled (enabled: false)"`; `coverage.unsupported` reasons equal `["condition disabled (enabled: false)"]`; diagnostics contain the error `"state condition has no entity_id"`. On F: received `{ kind: "or", conditions: [2 Opaque] }` and reasons `["unsupported condition type: template", "invalid entity_id: missing"]`.
14. **Stub `enabled`** on a trigger, a service action and a `state` leaf (`enabled: !secret flag`; three tests, will fail). Expected `"value stubbed (!secret)"`, and for the action the no-op warning. On F: received the modelled node.
15. **Unknown condition key on each type** (`it.each` over 6 cases, will fail; 1.14, 2.15): `value_template` on `state` → `"state condition with unknown key: value_template"`; `for` on `numeric_state` → `"numeric_state condition with unknown key: for"`; `id` on `state` → `"state condition with unknown key: id"`; `entity_id` on `and` → `"and condition with unknown key: entity_id"`; `<<: *anchor` on `or` → `"or condition with unknown key: <<"`; the typo `conditons` on a `not` that also has `conditions` → `"not condition with unknown key: conditons"`. Expected failure on F: the first assertion receives the modelled leaf or compound (`{ kind: "state" | "numeric_state" | "and" | "or" | "not", ... }`) instead of the Opaque, and `coverage.unsupported` is empty.
16. **Unknown key on a leaf nested inside a compound, and on a leaf with a list `entity_id`** (two tests, will fail; 2.15). `options` on a `state` leaf inside an `and`: expected `conditions[0]` is Opaque `"state condition with unknown key: options"` and the outer `and` stays modelled. `id` on a `state` leaf with `entity_id: [binary_sensor.a, binary_sensor.b]`: expected one Opaque node, not an expanded `and`. Expected failure on F: received `{ kind: "state", ... }` for the nested leaf, and the expanded `{ kind: "and", conditions: [2 state] }` for the list.
17. **Compound with an unknown key and children** (will fail; 2.15). An `or` with `id: x` whose children are a `condition: template` and a `state` leaf without `entity_id`. Expected: the node is Opaque `"or condition with unknown key: id"`, `coverage.unsupported` reasons equal `["or condition with unknown key: id"]`, and diagnostics still contain `"state condition has no entity_id"`. Expected failure on F: received `{ kind: "or", conditions: [2 Opaque] }` and reasons `["unsupported condition type: template", "invalid entity_id: missing"]`.
18. **Condition order cases** (three tests, will fail; 2.16). `enabled: false` then `foo: 1` on a `state` leaf → `"condition disabled (enabled: false)"`; `foo: 1` then `enabled: false` → `"state condition with unknown key: foo"`; `match: any` then `foo: 1` → `"state condition with unknown key: foo"` (`match` is not offending). Expected failure on F: received the modelled `state` leaf in all three.

**Expected Counterexamples**:
- In every case F returns the modelled node (`state`, `numeric_state`, `service`, `delay`, a leaf or a compound with its children), and `coverage.unsupported` has no item for it.
- Possible causes, to confirm against the received values: `mapTrigger` never lists keys; `mapLeaf` and `mapNested` never list keys (cases 15 to 18); `enabled` is never read in `actions.ts` or `conditions.ts`. If a case fails for another reason (for example the YAML does not reach the mapper because of a parse error), re-hypothesise before fixing.

### Fix Checking

**Goal**: Verify that for all inputs where the bug condition holds, the fixed function produces the expected behavior.

**Pseudocode:**
```
FOR ALL spec WHERE isBugCondition(render(spec)) DO
  result := parseAutomations_fixed(render(spec))
  twin   := parseAutomations_fixed(render(erase(spec)))   // erase: drop offending keys and enabled
  ASSERT nodes(result) = expectedNodes(spec)                // Opaque at each offending construct,
                                                           // outermost disabled compound only
  ASSERT unsupported(result) = reasonsInMappingOrder(spec) ++ already-Opaque items outside
                                                           // disabled compounds
  ASSERT stripRanges(diagnostics(result))
         = stripRanges(diagnostics(twin)) ++ noOpWarnings(newly Opaque actions)
  ASSERT coverageInvariant(result)
END FOR
```

`erase(spec)` has no offending construct, so its parse runs only code that preservation keeps equal to F. Comparing with the twin therefore checks "no new diagnostic" without running F.

The generators build the bug condition by construction. They draw modelled constructs only (valid entity ids, string `from`/`to`, number `above`/`below`, fixed durations) and then insert offending keys or `enabled` values at drawn positions. Every case satisfies isBugCondition without asserting anything about the generator. The number of cases per reason kind is logged for information only.

### Preservation Checking

**Goal**: Verify that for all inputs where the bug condition does NOT hold, the fixed function produces the same result as the original function.

**Pseudocode:**
```
FOR ALL X WHERE NOT isBugCondition(X) DO
  ASSERT parseAutomations_original(X) = parseAutomations_fixed(X)
END FOR
```

**Testing Approach**: Property-based testing is recommended for preservation checking because:
- It generates many test cases automatically across the input domain
- It catches edge cases that manual unit tests might miss
- It provides strong guarantees that behavior is unchanged for all non-buggy inputs

**Test Plan**: Observe behaviour on UNFIXED code first, then write property-based tests capturing that behaviour. F and F' cannot both run after the fix, so the comparison uses three checks, following the mechanism of zero-durations (its tasks 2 and 7.2: a scratch test with a fixed seed prints a SHA-256 digest on F and again on F', then is deleted).

1. **Baseline digest (scratch, not committed).** Before the fix, create `packages/engine/test/parse/zz-unmodelled-keys-baseline.scratch.test.ts`. It prints, with `console.info`, one SHA-256 digest per section over `JSON.stringify(parseAutomations(text))` (automations, coverage and diagnostics, ranges included) of every case, and one combined digest:
   - **Section A, repository YAML**: every `.yaml`/`.yml` file under `fixtures/`, `packages/engine/test/`, `apps/web/` (without `node_modules`) and `validation/`, read in sorted path order (55 files at the time of writing). This includes both sample houses.
   - **Section B, clean generated automations**: fast-check `fc.sample` with a fixed seed (logged), 300 automations rendered in legacy and modern syntax. Triggers use only neutral and modelled keys, with drawn `id`, `alias`, `variables`, `note` and drawn true-like `enabled` values (`true`, `"on"`, `" Yes"`, `1`, `.nan`). Actions and conditions (nested up to depth 3, with entity lists) carry no `enabled` or a true-like one. Conditions also carry drawn `alias` and `note`, and `state` conditions a drawn `match` (absent, `all`, `ALL`, `All`, `any`, `ANY`, `" all"`, `1`, `true`, `null`, `[all]`, `{a: 1}` or `!secret m`), and no unknown condition key (3.18, 3.21).
   - **Section C, already-Opaque constructs carrying offending keys or `enabled`** (outside C by definition): a `template` trigger with `attribute`; a `state` trigger without `entity_id` plus `not_from`; a `state` trigger with `from: {a: 1}` plus `enabled: false`; a `numeric_state` trigger with `above: hot` plus `value_template`; a Stub `entity_id` plus `options`; a `choose` action, a template `delay`, a `notify.phone` action and a Stub entity action, each with `enabled: false`; a `template` condition, a `state` condition with `attribute`, an `and` without `conditions`, a Stub condition and the `and:` shorthand, each with `enabled: false`, and the same five each with the unknown key `foo: 1` and with `match: any` (3.16, 3.19); a `state` condition without `entity_id` plus `id: x`; a `numeric_state` condition without a bound plus `for: 5`; a trigger with both `trigger:` and `platform:` (3.4).
   - **Section D, condition steps inside `actions:` (3.17)**: the 22 cases of the 3.17 matrix (see test case 6 below): `condition: state` (with `entity_id` and `state`) and the shorthand keys `and`, `or`, `not` (each holding one `state` condition), each with `enabled` absent, `false`, `true`, `"{{ is_state('input_boolean.guest', 'on') }}"` and `!secret flag`, plus two order cases with `enabled: false` written before `condition:` and before `and:`. Each sits between two `light.turn_on` service actions, so the digest also covers the actions around it.
   - **Section E, `match` and neutral condition keys (3.18, 3.21)**: fixed `state` conditions, top level and nested in an `and`, with a single entity and with `entity_id: [binary_sensor.a, binary_sensor.b]`, each with `match` absent, `all`, `ALL`, `All`, `any`, `ANY`, `" all"`, `1`, `[all]` and `!secret m`, plus `state`, `numeric_state`, `and`, `or` and `not` conditions with `alias` and `note`. A condition with no unknown key and a true-like or absent `enabled` digests identically on F and F', whatever its `match` value.
   - Run `pnpm -F @hauntproof/engine exec vitest --run test/parse/zz-unmodelled-keys-baseline.scratch.test.ts` on F and record the digests and seed. After the fix, run the same file unchanged and report both sets of digests. They must be equal. If one section differs, stop and report it; do not adjust the test. Delete the file before `pnpm verify` and confirm with `git status --porcelain` that it is gone.
2. **Committed preservation properties, written and run in the baseline phase.** In `packages/engine/test/parse/bugfix-trigger-unmodelled-keys.property.test.ts`, describe block "Property 2: preservation": for generated automations outside C (the Section B, C and D generators; the Section D generator draws a condition step kind, an `enabled` value from absent / true-like / false-like / template / Stub, and its position in the action list), the parse with neutral keys and true-like `enabled` inserted equals the parse of the same automation without them, compared with ranges removed. Conditions also get `alias`, `note` and, on `state` conditions, any drawn `match` value inserted (3.18, 3.21). For a condition step the inserted `enabled` may take any of the five drawn values, and the parse must still equal the parse without `enabled` (same reason `"unsupported action type: <key>"`, same CoverageItem, same warning). This holds on F (the keys are dropped, or ignored by the condition-step path) and must hold on F'. Run on F with `-t "Property 2"`, record the pass result and seed, and run again after the fix.
3. **Existing suites as the oracle.** Before the fix, run the full engine suite, the web suite and `pnpm golden` on F and record the pass counts. After the fix, every existing test passes unchanged (no existing test is rewritten, see below).

**Test Cases**:
1. **Neutral and true-like keys on triggers**: observe on F that `id`, `alias`, `variables`, `note` and `enabled: true`/`"on"`/`1` give the same IR as the bare trigger (ranges removed); the same after the fix (3.1, 3.2).
2. **Already-Opaque constructs**: observe on F the reasons and diagnostics of the Section C cases; the same after the fix (3.3, 3.15, 3.16).
3. **True-like `enabled` on actions and conditions, including list expansion**: observe on F; the same after the fix (3.13, 3.14).
4. **Type key resolution**: observe the "both present" warning on F (`normalise.test.ts` lines 101–107); the same after the fix (3.4).
5. **Sample houses and golden gates**: observe `pnpm golden` 51 of 51 on F; the same after the fix (3.10, 3.11).
6. **Condition steps inside `actions:` (3.17, bugfix process rule 2)**: fixed examples in `bugfix-trigger-unmodelled-keys.test.ts`, describe block "3.17 condition steps", written and run on F in the baseline phase (they must pass on F), and run again after the fix. One `it.each` over the step kinds `condition: state`, `and:`, `or:` and `not:` crossed with the `enabled` values absent, `false`, `true`, `"{{ is_state('input_boolean.guest', 'on') }}"` and `!secret flag` (20 cases), plus two order cases (`enabled: false` written before `condition:`, and before `and:`). Each case is one automation whose `actions:` list is `light.turn_on` on `light.hall`, the condition step, then `light.turn_off` on `light.hall`. Each asserts:
   - `actions[1]` equals `{ kind: "opaque", reason: "unsupported action type: <key>", range }`, where `<key>` is `condition`, `and`, `or` or `not`. For the Stub case the reason is still `"unsupported action type: condition"` (or `and`/`or`/`not`), not `"value stubbed (!secret)"`, and for the false-like case it is not `"action disabled (enabled: false)"`.
   - `coverage.unsupported` has exactly one item, with that reason and the step's range.
   - The diagnostics are exactly one warning `"action treated as a no-op: unsupported action type: <key>"` at the step's range, plus whatever the Stub resolution reports for `!secret` (observed on F and pinned as observed; the fix must not change it).
   - `actions[0]` and `actions[2]` are the two modelled service actions.
7. **`match` stays ignored (3.21)**: fixed examples in `bugfix-trigger-unmodelled-keys.test.ts`, describe block "3.21 match", written and run on F in the baseline phase (they must pass on F) and run again after the fix. `it.each` over `match: any`, `match: all`, `match: ANY`, `match: 1` and `match: !secret m` on a `state` condition with `entity_id: [binary_sensor.a, binary_sensor.b]`: the parse, ranges removed, equals the parse of the same condition without `match` (an expanded `and` of two `state` leaves), `coverage.unsupported` is empty and there is no diagnostic beyond the Stub resolution diagnostic observed on F for `!secret`.

**Existing tests that assert the old behaviour**: none. No test in the repository asserts that an offending key is dropped or that a non-true-like `enabled` is ignored on a modelled construct, so no test is rewritten. Searches used (all with ripgrep through the workspace search, plus two scripted scans):
- `\b(enabled|attribute|not_from|not_to|value_template|options|variables|note)\s*:` over `packages/engine/test/**`, and `enabled|attribute|not_from|not_to|value_template|options|variables|note|merge|<<` over `packages/engine/test/parse/**`.
- `\bmatch["']?\s*:` over `fixtures/**`, `packages/engine/test/**`, `apps/web/src/**`, `apps/web/test/**`, `apps/web/e2e/**`, `validation/**`, `bench/**` (re-run for this design): no YAML `match:` key; the hits are TypeScript object fields and test names in `test/sim/bugfix-zero-durations.property.test.ts`, `test/sim/integration.test.ts`, `test/sim/purity.test.ts`, `test/fix/hysteresis.property.test.ts`, `test/fix/motionClearOff.test.ts`, `test/fix/purity.test.ts` and `validation/src/secrets.mjs`/`.d.mts`.
- A Node script (re-run for this design) that parsed the same 55 YAML files and listed every key outside the bugfix.md condition inventory on a `state`, `numeric_state`, `and`, `or` or `not` condition: 27 conditions, no hit. Conditions inside TypeScript tests were checked by the bugfix.md "Existing tests" reading (`test/parse/conditions.test.ts`, `test/parse/coverage.property.test.ts` lines 93–116, `test/parse/neverThrows.property.test.ts` lines 65–69). A fixture that needs a change is a blocker: stop and report.
- `\b(enabled|attribute|not_from|not_to|value_template|options|variables|note|match)\s*:|<<\s*:` over `fixtures/**`, `apps/web/src/**`, `apps/web/test/**`, `apps/web/e2e/**`, `validation/scenarios/**`.
- `enabled|attribute|not_from|not_to` over `validation/**/*.ts`, `validation/**/*.mjs`, `bench/**`.
- `(trigger|platform)["']?\s*:\s*["']?(state|numeric_state)` over the non-parse engine test folders, and `trigger|platform` over `test/fix/arbitraries.ts` (its `GenTrigger` type, lines 258–261, has only modelled keys).
- A Node script that parsed every `.yaml`/`.yml` file under `fixtures/`, `packages/engine/test/`, `apps/web/` and `validation/` (55 files) with the `yaml` library and listed every key outside the allow-list on a `state`/`numeric_state` trigger and every `enabled` key anywhere: no result.
- A Node script that scanned TypeScript and JavaScript sources line by line for YAML `- trigger:`/`- platform:` blocks of type `state` or `numeric_state` and listed keys outside the allow-list: 85 blocks in `packages/engine/test`, `apps/web/test`, `apps/web/e2e` and `validation`, and 2 in `apps/web/src`, `bench`, `scripts` and `packages/engine/src`, with no hit. This scan is a heuristic. It does not see YAML built by `stringify` from objects; those were checked by reading `test/parse/legacyModern.property.test.ts`, `test/fix/arbitraries.ts`, `test/fix/motionClearOff.test.ts` lines 354–382 and `test/fix/propose.test.ts` lines 406–410. The baseline digest (Section A) is the definitive check for files.
- Condition steps inside `actions:` (re-checked for 3.17). `enabled` over `packages/engine/test/**`, `apps/web/test/**`, `apps/web/e2e/**`, `fixtures/**` and `validation/scenarios/**`: the only YAML `enabled:` key is `test/parse/actions.test.ts` line 172 (a `choose` action); every other hit is the `environmentEnabled` assumption, the `envRunArb({ enabled })` option or Playwright's `toBeEnabled`. `unsupported action type: (condition|and|or|not)\b` over the same folders: no hit. `-\s+condition:\s*(state|numeric_state|and|or|not|template)` over the test folders: every hit is under a `conditions:` key, except `test/parse/conditions.test.ts` lines 219–223, a `condition: state` inside an `if:` item under `conditions:` (see the table). A Node script that tracked the enclosing list key of every `- condition:`, `- and:`, `- or:` and `- not:` item in `.yaml`, `.yml`, `.ts`, `.tsx`, `.js` and `.mjs` files under `packages/engine/test`, `apps/web/test`, `apps/web/e2e`, `apps/web/src`, `fixtures` and `validation/scenarios` found no such item directly under `actions:`, `action:`, `sequence:`, `then:`, `else:` or `default:`. No existing test has a condition step inside `actions:`, with or without `enabled`, so the conclusion "no test is rewritten" still holds and the 3.17 tests are all new.

Tests read and found unaffected (they keep passing unchanged):

| File and lines | What it uses | Why unaffected |
|---|---|---|
| `test/parse/actions.test.ts` lines 171–175 | `alias` and `enabled: true` on a `choose` action | Already Opaque by type (3.15); `enabled` is true-like and still skipped when naming the type key (3.5) |
| `test/parse/triggers.test.ts` lines 186–227 | `value_template` on `template` triggers | Already Opaque by type (3.3) |
| `test/parse/conditions.test.ts` lines 75–86, 197–201 | `attribute`/`for` on a `state` condition; `value_template` on a `template` condition | Already Opaque (3.16) |
| `test/parse/coverage.property.test.ts` lines 87–89, 101–103, 154 | `value_template` on unsupported trigger and condition types; `{"variables": ...}` action | Opaque by type |
| `test/parse/determinism.property.test.ts` line 17 | `value_template` on a `template` trigger | Opaque by type |
| `test/parse/neverThrows.property.test.ts` line 26 | `<<: ` as a random fragment | Asserts only that `parse` does not throw |
| `test/parse/hollowHouse.test.ts`, `test/annotate/*`, `test/fix/*`, `test/explore/*` | Sample house and inline YAML | No offending key (scans above) |
| `apps/web/test/sources.test.tsx` lines 83–106 | `value_template` on `template` triggers | Opaque by type |
| `test/env/disabled.property.test.ts` line 14 | `envRunArb({ enabled: false })` | A generator option, not YAML |
| `test/parse/conditions.test.ts` lines 212–230 | `choose` and `if:` items (with a nested `condition: state`) under `conditions:`, asserting two `"condition without a type"` Opaques and two CoverageItems | Condition items, not condition steps in `actions:`; no `enabled`; already Opaque (3.16), and the nested child is never mapped |

**Fixture and golden check.** No fixture or golden output is expected to change, so there is no blocker.
- Both sample houses contain `value_template` only on `template` triggers (hollow-house line 173, quiet-house line 175) and no `enabled`. `apps/web/src/samples.ts` loads exactly those files (`import.meta.glob("../../../fixtures/samples/*/automations.yaml")`, line 11).
- `pnpm golden` (root `package.json`, `scripts.golden`) runs Vitest on nine files: `test/fixtures/expectedGhosts.test.ts`, `test/fix/hollowHouse.helpers.test.ts`, `test/explore/mwp6.test.ts`, `test/env/golden.luxloop.test.ts`, `test/annotate/hollowHouse.golden.test.ts` and the four `test/fix/acceptance.*.test.ts` files. "51" is Vitest's test count over those files. A run on the unfixed code during design gave `Test Files 9 passed (9)` and `Tests 51 passed (51)`.
- `git status --porcelain` before writing this design showed only `?? .kiro/specs/trigger-unmodelled-keys/`.

### Unit Tests

- `bugfix-trigger-unmodelled-keys.test.ts`: the exploratory cases 1 to 18, which are also the regression tests the steering requires.
- Fixed examples in the same file, passing on F and F':
  - `entity_id` only inside `options` keeps `"invalid entity_id: missing"`.
  - Every Section C case keeps its reason and diagnostics.
  - Neutral keys and each true-like form of `enabled` (`true`, `"on"`, `" YES "`, `1`, `-3.5`, `.inf`, `.nan`) on a trigger, a service action, a `delay` action, a leaf with an entity list (still expanded into `and`) and a compound give the twin's IR with ranges removed.
  - A trigger with both `trigger:` and `platform:` keeps its warning.
  - The 22 condition-step cases of "Preservation Checking", test case 6 (3.17).
  - The `match` cases of "Preservation Checking", test case 7 (3.21), including that `match: any` and `match: all` still parse as today.
  - Section E cases: conditions with `alias` and `note` give the twin's IR (3.18).
- Fixed examples after the fix:
  - `classifyEnabled`: `false`, `0`, `-0`, `0.0`, `"off"`, `" Disable\t"`, `"NO"` give `off`; `true`, `2`, `NaN`, `Infinity`, `"enable"`, `"1"` give `on`; `null`, `""`, `"maybe"`, `"2"`, `"{{ x }}"`, `[]`, `{}` give `other`; a Stub gives `stub`; `"\x1coff"` gives `off` (Python strips `\x1c`) and `"\ufeffoff"` gives `other` (Python keeps U+FEFF).
  - `enabledOpaqueReason` gives the six exact reason strings.
  - The domain warning of `light.turn_on` on `foo.bar` with `enabled: false` is still reported, followed by the no-op warning.
  - A disabled `and` nested in a disabled `or`: one Opaque, one CoverageItem, the nested children's diagnostics kept.
  - A disabled `and` inside an enabled `not`: the `not` stays modelled, `conditions[0]` is Opaque, and `countConditionConstructs` counts 2.
  - `coverage.total` for the disabled compound in "Examples" is 2 lower than for its twin, with 1 CoverageItem, so `coverage.supported` (`total - unsupported.length`, `coverage.ts` line 34) is 1 lower.
  - `keyWalk.ts`: `keyLabel` gives `<<`, `2`, `(empty key)` and `(non-scalar key)`; the trigger reasons of change 2 are unchanged after the move (cases 1 to 9 still pass).
  - An unknown key on an `and` nested in an enabled `not`: the `not` stays modelled and `conditions[0]` is Opaque `"and condition with unknown key: <key>"`.

### Property-Based Tests

All new properties go in `packages/engine/test/parse/bugfix-trigger-unmodelled-keys.property.test.ts` unless stated. Each uses `fcConfig`.

- **Property 1 (fix checking), trigger keys**: modelled `state`/`numeric_state` triggers (abstract spec, rendered in legacy or modern syntax, block or flow style) with 1 to 3 offending keys drawn from the named keys, unknown keys (`fro`, `match`, the other type's keys, `<<`, an integer key) and non-true-like `enabled`, inserted at drawn positions among neutral keys. Assert: Opaque with the reason of the first offending key in insertion order, the trigger's range, one more CoverageItem than the twin, and diagnostics equal to the twin's (ranges removed).
- **Property 3 (fix checking), `enabled`**: random condition trees (depth up to 3, leaves with single entities and lists, already-Opaque leaves such as `template`) and service and `delay` actions, with `enabled` drawn per node from absent / true-like / false-like / other / Stub. A reference function computes the expected IR (the outermost node with a non-true-like `enabled` becomes Opaque and its subtree disappears), the expected `coverage.unsupported` reasons in mapping order, and the expected diagnostics (the twin's plus one no-op warning per newly Opaque action). Assert equality with ranges removed.
- **Property 7 (fix checking), condition keys**: the Property 3 condition trees, with 0 to 2 unknown keys per node (drawn from `id`, `options`, `foo`, `<<`, an integer key, and the keys of the other condition types, for example `value_template` on `state`, `for` on `numeric_state`, `entity_id` on `and`), `enabled` drawn as in Property 3, and on `state` leaves a drawn `match` value (as in Section B), inserted at drawn positions. A reference function computes the expected IR: the outermost node whose first offending key in document order exists becomes Opaque with the reason of that key (unknown key or `enabled`, never `match`), its subtree disappears, and a leaf is not expanded. Assert the IR, `coverage.unsupported` reasons in mapping order and diagnostics (the twin's, ranges removed). Validates 2.15 to 2.17 and 3.21.
- **Property 4, classification**: the reference transcribes `cv.boolean` line by line from CV L213–L226 (`isinstance(value, bool)`, then `str` lowercased and stripped with Python's whitespace set, then `Number` `!= 0`, else raise). Values drawn from booleans, `fc.double()` (including `-0`, `NaN`, ±infinity), integers, the ten words with random letter case padded by characters drawn from the union of the Python and JavaScript whitespace sets, `fc.string()`, `null`, arrays, objects and Stubs. Assert that `classifyEnabled` agrees with the reference.
- **Property 2 (preservation)**: as described under "Preservation Checking", item 2. Written and run on F in the baseline phase.
- **Property 5, parser-wide invariants**: extend the generators of the existing properties so they also draw the new keys, without changing their assertions. All four must still pass on F in the baseline phase.
  - `test/parse/coverage.property.test.ts` (ingest-and-ir Property 4): add optional neutral keys, named keys, unknown keys and `enabled` values (true-like, false-like, template, Stub) to the `state` and `numeric_state` trigger branches (lines 81–86), an optional `enabled` to the service and `delay` branches of `action` (lines 118–162), and an optional `enabled` to the leaf conditions (lines 93–104) and the compound branch (lines 106–116); also optional `alias`, `note` and unknown condition keys on the five condition types and, on `state` leaves, a drawn `match` value (spellings of `all`, spellings of `any`, other strings, non-strings and Stubs).
  - `test/parse/legacyModern.property.test.ts` (PB-1): add optional `id`, `alias`, `note`, offending keys and `enabled` values to `stateTrigger` and `numericTrigger` (lines 56–70) and an optional `enabled` to conditions and actions, plus optional unknown condition keys and `match` values on `state` conditions. The legacy and modern renderings carry the same extra keys. The existing guard on error diagnostics (line 180) still holds, because the fix adds no error.
  - `test/parse/determinism.property.test.ts`: add the same optional keys to its `state` and `numeric_state` trigger records (lines 15–16), and unknown condition keys and `match` values to its condition records.
  - `test/parse/neverThrows.property.test.ts` (PB-2): add the fragments `"enabled: "`, `"attribute: "`, `"not_from: "`, `"options: "`, `"value_template: "`, `"match: "` to `YAML_TOKENS` (lines 23–32).
- **Existing properties that must stay green**: PB-3 (`test/sim/determinism.property.test.ts`, 1,000 runs per variant), the parse determinism property, ingest-and-ir Properties 1 and 4, and all simulator, explorer and fix properties (no change under `src/sim`).

### Integration Tests

- **Coverage panel and gutter for an `attribute:` trigger** (`apps/web/test/sources.test.tsx`, new case next to lines 83–100). YAML with a `state` trigger carrying `attribute: battery_level` goes through `parseAutomations` and `gutterMarkers`. The trigger's line has a marker labelled `UNKNOWN_PREFIX + "state trigger with attribute"`, and `coverage.unsupported` has one item at that line. The same for a service action with `enabled: false`: `NO_OP_PREFIX + "action disabled (enabled: false)"`. This is a new test in an existing file, not a rewrite.
- **Hollow House with one inserted key** (engine, `bugfix-trigger-unmodelled-keys.integration.test.ts`). The test reads `fixtures/samples/hollow-house/automations.yaml` (unchanged on disk) and inserts `attribute: brightness` into one `state` trigger, in memory. `coverage.unsupported` gains exactly one item with reason `"state trigger with attribute"` at that trigger's line, `coverage.supported` drops by 1, and every other automation's IR equals the original's with ranges removed.
- **Parse to simulate** (same file, public `parseAutomations` and `simulate`, seed 42 and logged with `simSeedMessage`, as in `test/sim/integration.test.ts`):
  - A motion light whose `light.turn_on` has `enabled: false`: a `Motion` command starts the run, no `light.hall` write appears, and the warnings contain `opaque_action_skipped` with detail `"opaque action skipped: action disabled (enabled: false)"`.
  - A motion light whose actions are `light.turn_on`, a condition step `condition: state` on `binary_sensor.door` (state `"on"`) with `enabled: false`, then `light.turn_off` (3.17). With the door off, a `Motion` command runs all three steps: the condition step is skipped with `opaque_action_skipped` and detail `"opaque action skipped: unsupported action type: condition"`, and both `light.hall` writes appear. The same run with a templated `enabled` gives the same trace. This pins the existing approximation disclosed in item 6; it passes on F and F'.
  - A motion light whose trigger has `enabled: false`: a `Motion` command starts no run. A `FireOpaque` command for that trigger starts one, and its automation step's description is `"opaque trigger fired by FireOpaque (trigger disabled (enabled: false))"`.
- **Re-verification and final gates** (after the fix). Report each command with its real output; no number is filled in by hand.
  - `pnpm -F @hauntproof/engine exec vitest --run test/parse/bugfix-trigger-unmodelled-keys.test.ts test/parse/bugfix-trigger-unmodelled-keys.property.test.ts test/parse/bugfix-trigger-unmodelled-keys.integration.test.ts`: all pass, including the 14 exploratory cases that failed on F.
  - The scratch digest test: digests equal to the baseline, then the file is deleted.
  - `pnpm golden`: 51 of 51 pass without regenerating. Quiet House shows 0 ghosts, and Hollow House shows the lux feedback loop and the `single`-mode premature-off ghost.
  - `pnpm -F @hauntproof/engine exec vitest --run test/sim/golden.test.ts` without `UPDATE_GOLDEN` (the S2 and S3 traces are not part of `pnpm golden`).
  - `pnpm -F @hauntproof/engine exec vitest --run test/sim/determinism.property.test.ts` (PB-3; report the logged seed).
  - `pnpm -F @hauntproof/engine exec vitest --run test/fix/acceptance.restartMode.test.ts test/fix/acceptance.motionClear.test.ts test/fix/acceptance.hysteresis.test.ts test/fix/acceptance.forStabilisation.test.ts`: `ghost_persists`, `no_violation_in_bound`, `no_violation_in_bound`, `ghost_persists`. The `for:`-only lux fix is still reported as not fixed.
  - `git status --porcelain -- validation fixtures packages/engine/src/sim packages/engine/src/types.ts` and `git diff --stat -- validation`: identical to the baseline outputs. No golden or fixture file is modified, and nothing under `validation/`, `src/sim` or `types.ts` changed because of this fix. If an output differs, report both versions; do not edit or revert anything under `validation/`.
  - `pnpm verify` last (typecheck, then all tests).

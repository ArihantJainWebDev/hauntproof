# Implementation Plan

## Overview

The tasks follow the user's process in order (bugfix.md, "Process rules set by the user"): failing tests first, preservation baseline, fix, check for tests that encode the old behaviour, new properties and fixed examples, documentation, re-verification, final checkpoint. Paths starting with `test/` or `src/` are relative to `packages/engine`. Run commands from the repository root. Do not commit at any point. Leave all changes in the working tree.

Out of scope for every task: nothing under `validation/`, `fixtures/`, `packages/engine/src/sim` or any golden file is modified, and the frozen types in `packages/engine/src/types.ts` (`IR`, `TraceStep`, `Finding`, `Counterexample`, `FixResult`) are unchanged. Task 8 checks this with `git status` and `git diff --stat` against the outputs recorded in task 2.

Steering rules that apply to every task: every property uses `fcConfig` from `test/helpers/fc.ts` (fast-check prints seed and path on failure), and a property run with a fixed seed also logs that seed with `console.info`. Simulator seeds go through `simSeedMessage` (`test/sim/helpers/seed.ts`). No test asserts that a generator produced at least one case of something: each case that matters has a fixed example, and generator counts are logged for information only. No test or source change catches an exception and turns it into a result. No task adds a `.yaml` or `.yml` file, because the scratch digest in task 2 reads every such file in the repository.

## Tasks

- [x] 1. Write the bug condition exploration tests (before the fix)
  - **Property 1: Bug Condition** - Unmodelled trigger and condition keys and non-true-like `enabled` make the construct Opaque
  - **CRITICAL**: Every test listed below as "will fail" MUST FAIL on the unfixed code. The failure confirms the bug exists.
  - **DO NOT attempt to fix the test or the code when it fails**
  - **NOTE**: The tests encode the expected behaviour. They validate the fix when they pass in task 3.6.
  - **GOAL**: Surface counterexamples that show the parser returning a modelled node with no CoverageItem
  - **Scoped PBT Approach**: The bug is deterministic, so each test is a concrete YAML case parsed with the public `parseAutomations`
  - Create `packages/engine/test/parse/bugfix-trigger-unmodelled-keys.test.ts`, named like `test/parse/bugfix-csp-jitless.test.ts`
  - Bug condition (design, "Bug Condition"): `isBugCondition(X)` holds when a trigger that the unfixed parser maps to `StateTrigger` or `NumericStateTrigger` has a non-empty `offendingKeys(t)` (a named key, an unknown key, or `enabled` that is not true-like), or a `ServiceAction`/`DelayAction`, or a `state`/`numeric_state` leaf, its `and` expansion, or a written `and`/`or`/`not` at any depth, has a non-empty `conditionOffendingKeys(c)` (a key not in the bugfix.md condition inventory for its type, or `enabled` whose `classifyEnabled` kind is not `on`; `match` is never offending)
  - Expected behaviour (design, "Expected behaviour (P)"): the node equals `{ kind: "opaque", reason, range: item.range }`; `coverage.unsupported` gains exactly one item with that automation id, reason and range; diagnostics equal the twin's with ranges removed (the twin is the same automation without the offending keys and without `enabled`, compared as in `stripRanges` of `test/parse/legacyModern.property.test.ts`), plus `"action treated as a no-op: <reason>"` for actions only; a disabled compound has no children in the IR and no CoverageItem from any child
  - Assert the node first, so the first failing assertion on the unfixed code shows the modelled node it returns
  - Test groups (all 18 from design, "Exploratory Bug Condition Checking"):
    1. `attribute` on a `state` trigger (will fail). Expected `"state trigger with attribute"`. Expected counterexample: `{ kind: "state", entityIds: ["sensor.phone"], to: ["low"], range }`
    2. `attribute` on a `numeric_state` trigger (will fail). Expected `"numeric_state trigger with attribute"`. Expected counterexample: a `numeric_state` trigger with `above: 20`
    3. `not_from` and `not_to` on a `state` trigger (two tests, will fail). Expected `"state trigger with not_from"` / `"state trigger with not_to"`. Expected counterexample: a `state` trigger
    4. `value_template` on a `numeric_state` trigger (will fail). Expected `"numeric_state trigger with value_template"`. Expected counterexample: a `numeric_state` trigger
    5. `enabled: false` on a trigger (will fail). Expected `"trigger disabled (enabled: false)"`. Expected counterexample: a `state` trigger
    6. Templated `enabled` on a trigger, `enabled: "{{ is_state('input_boolean.away', 'on') }}"` (will fail). Expected `"trigger with non-boolean enabled"`. Expected counterexample: a `state` trigger
    7. `options` with `entity_id` at the top level (will fail). Expected `"state trigger with options"`. Expected counterexample: a `state` trigger. Second test in this group, `entity_id` only inside `options`: keeps `"invalid entity_id: missing"` and its error (bugfix 3.3); passes on the unfixed and the fixed code
    8. Unknown keys: `fro` on a `state` trigger, `from` on a `numeric_state` trigger, `match`, and `<<: *anchor` (will fail). Expected `"state trigger with unknown key: fro"`, `"numeric_state trigger with unknown key: from"`, `"state trigger with unknown key: match"`, `"state trigger with unknown key: <<"`. Expected counterexample: a modelled trigger
    9. First offending key in document order (will fail): keys `not_to` then `attribute` give `"state trigger with not_to"`; keys `attribute` then the integer key `2` give `"state trigger with attribute"` (the check reads `YAMLMap` pairs, not `toJS` key order). Expected counterexample: a `state` trigger
    10. Service action with `enabled: false` and with a templated `enabled` (two tests, will fail). Expected `"action disabled (enabled: false)"` / `"action with non-boolean enabled"` plus the warning `"action treated as a no-op: <reason>"`. Expected counterexample: `{ kind: "service", service: "light.turn_on", entityIds: ["light.hall"], range }` and no warning
    11. `delay` action with `enabled: false` and with a templated `enabled` (two tests, will fail). Same reasons and warning. Expected counterexample: `{ kind: "delay", duration: 5000, range }`
    12. Conditions, `it.each` over 12 cases (will fail): `enabled: false` and a templated `enabled` on a `state` leaf, a `numeric_state` leaf, an `and`, an `or`, a `not`, and a `state` leaf nested inside an `and`. Expected `"condition disabled (enabled: false)"` / `"condition with non-boolean enabled"`; for the nested case on `conditions[0]` of the outer `and`, which stays modelled. Expected counterexample: `{ kind: "state", ... }`, `{ kind: "numeric_state", ... }` or `{ kind: "and" | "or" | "not", conditions: [...] }`
    13. Disabled compound with children (will fail): the `or` with `enabled: false`, a `condition: template` child and a `condition: state` child without `entity_id`, from design "Examples". Expected: the node is Opaque `"condition disabled (enabled: false)"`; `coverage.unsupported` reasons equal `["condition disabled (enabled: false)"]`; diagnostics contain the error `"state condition has no entity_id"`. Expected counterexample: `{ kind: "or", conditions: [2 Opaque] }` with reasons `["unsupported condition type: template", "invalid entity_id: missing"]`
    14. Stub `enabled` (`enabled: !secret flag`) on a trigger, a service action and a `state` leaf (three tests, will fail). Expected `"value stubbed (!secret)"`, and for the action the no-op warning. Expected counterexample: the modelled node
    15. Unknown condition key on each type, `it.each` over 6 cases (will fail): `value_template` on `state` → `"state condition with unknown key: value_template"`; `for` on `numeric_state` → `"numeric_state condition with unknown key: for"`; `id` on `state` → `"state condition with unknown key: id"`; `entity_id` on `and` → `"and condition with unknown key: entity_id"`; `<<: *anchor` on `or` → `"or condition with unknown key: <<"`; the typo `conditons` on a `not` that also has `conditions` → `"not condition with unknown key: conditons"`. Expected failure on the unfixed code: the first assertion receives the modelled `{ kind: "state" | "numeric_state" | "and" | "or" | "not", ... }` and `coverage.unsupported` is empty
    16. Unknown key on a nested leaf and on a list leaf (two tests, will fail): `options` on a `state` leaf inside an `and` gives `conditions[0]` Opaque `"state condition with unknown key: options"` with the outer `and` modelled; `id` on a `state` leaf with `entity_id: [binary_sensor.a, binary_sensor.b]` gives one Opaque node, not an expanded `and`. Expected failure: the nested modelled `state` leaf, and the expanded `{ kind: "and", conditions: [2 state] }`
    17. Compound with an unknown key and children (will fail): an `or` with `id: x`, a `condition: template` child and a `state` child without `entity_id`. Expected: Opaque `"or condition with unknown key: id"`, reasons `["or condition with unknown key: id"]`, diagnostics still contain `"state condition has no entity_id"`. Expected failure: `{ kind: "or", conditions: [2 Opaque] }` with reasons `["unsupported condition type: template", "invalid entity_id: missing"]`
    18. Condition order cases (three tests, will fail): `enabled: false` then `foo: 1` → `"condition disabled (enabled: false)"`; `foo: 1` then `enabled: false` → `"state condition with unknown key: foo"`; `match: any` then `foo: 1` → `"state condition with unknown key: foo"`. Expected failure: the modelled `state` leaf in all three
  - Run `pnpm -F @hauntproof/engine exec vitest --run test/parse/bugfix-trigger-unmodelled-keys.test.ts` on the UNFIXED code
  - **EXPECTED OUTCOME**: every "will fail" test FAILS; the second test of group 7 passes
  - Record the real failure output for each failing test (test name, assertion message, expected and received values) in the task result, and compare each received value with the expected counterexample above
  - **STOP RULE**: if any "will fail" test does not fail on the unfixed code, stop and report to the user with the real output. Do not proceed to task 2 or any later task.
  - If a test fails for a reason other than the modelled node (for example the YAML does not reach the mapper because of a parse error), stop and re-hypothesise the root cause before task 3
  - Mark the task complete when the tests are written, run, and the failure output is recorded
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10, 1.11, 1.12, 1.13, 1.14, 1.15, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.10, 2.11, 2.12, 2.13, 2.15, 2.16_

- [x] 2. Record the preservation baseline (before any fix)
  - **Property 2: Preservation** - Inputs outside the bug condition parse identically
  - **IMPORTANT**: Follow the observation-first methodology. Observe the unfixed code on inputs where `isBugCondition(X)` is false. Do not change any file under `packages/engine/src` in this task.
  - Create the temporary, uncommitted file `packages/engine/test/parse/zz-unmodelled-keys-baseline.scratch.test.ts` (design, "Preservation Checking" item 1)
    - It prints with `console.info` one SHA-256 digest per section over `JSON.stringify(parseAutomations(text))` (automations, coverage and diagnostics, ranges included) for every case, and one combined digest
    - Section A, repository YAML: every `.yaml`/`.yml` file under `fixtures/`, `packages/engine/test/`, `apps/web/` (without `node_modules`) and `validation/`, read in sorted path order. Also print the file count and a digest of the sorted path list (55 files at design time), so a changed file set is visible
    - Section B, clean generated automations: `fc.sample` with a fixed seed (logged), 300 automations rendered in legacy and modern syntax. Triggers use only neutral and modelled keys, with drawn `id`, `alias`, `variables`, `note` and drawn true-like `enabled` values (`true`, `"on"`, `" Yes"`, `1`, `.nan`). Actions and conditions (nested up to depth 3, with entity lists) carry no `enabled` or a true-like one. Conditions also carry drawn `alias` and `note`, and `state` conditions a drawn `match` (absent, `all`, `ALL`, `All`, `any`, `ANY`, `" all"`, `1`, `true`, `null`, `[all]`, `{a: 1}` or `!secret m`), and no unknown condition key
    - Section C, already-Opaque constructs carrying offending keys or `enabled`: a `template` trigger with `attribute`; a `state` trigger without `entity_id` plus `not_from`; a `state` trigger with `from: {a: 1}` plus `enabled: false`; a `numeric_state` trigger with `above: hot` plus `value_template`; a Stub `entity_id` plus `options`; a `choose` action, a template `delay`, a `notify.phone` action and a Stub entity action, each with `enabled: false`; a `template` condition, a `state` condition with `attribute`, an `and` without `conditions`, a Stub condition and the `and:` shorthand, each with `enabled: false`, and the same five each with `foo: 1` and with `match: any`; a `state` condition without `entity_id` plus `id: x`; a `numeric_state` condition without a bound plus `for: 5`; a trigger with both `trigger:` and `platform:`
    - Section D, condition steps inside `actions:` (3.17): the 22 cases of design "Preservation Checking" test case 6, each between two `light.turn_on` actions
    - Section E, `match` and neutral condition keys (3.18, 3.21): `state` conditions, top level and nested in an `and`, single entity and `entity_id: [binary_sensor.a, binary_sensor.b]`, each with `match` absent, `all`, `ALL`, `All`, `any`, `ANY`, `" all"`, `1`, `[all]` and `!secret m`; plus the five condition types with `alias` and `note`. Conditions without unknown keys, whatever their `match` value, must digest identically before and after the fix
  - Run `pnpm -F @hauntproof/engine exec vitest --run test/parse/zz-unmodelled-keys-baseline.scratch.test.ts` on the UNFIXED code. Record in the task notes, from the real output: the Section A to E digests, the combined digest, the Section A file count and path-list digest, and the fast-check seed
  - Write the committed preservation property in `packages/engine/test/parse/bugfix-trigger-unmodelled-keys.property.test.ts`, describe block "Property 2: preservation" (design, "Preservation Checking" item 2), using `fcConfig`
    - For generated automations outside the bug condition (the Section B to E generators), the parse with neutral keys (`id`, `alias`, `variables`, `note` on triggers; `alias`, `note` on conditions), true-like `enabled` values and, on `state` conditions, any `match` value inserted equals the parse of the same automation without them, compared with ranges removed
    - On the unfixed code this holds because the keys are dropped; after the fix it holds because they are accepted
  - Extend the generators of the four existing parser-wide properties (design Property 5), without changing any assertion:
    - `test/parse/coverage.property.test.ts` (ingest-and-ir Property 4, coverage invariant): optional neutral keys, named keys, unknown keys and `enabled` values (true-like, false-like, template, Stub) on the `state` and `numeric_state` trigger branches (lines 81–86); optional `enabled` on the service and `delay` branches of `action` (lines 118–162), on the leaf conditions (lines 93–104) and on the compound branch (lines 106–116); optional `alias`, `note` and unknown condition keys on the five condition types, and a drawn `match` value (spellings of `all`, spellings of `any`, other strings, non-strings, Stubs) on `state` leaves
    - `test/parse/legacyModern.property.test.ts` (PB-1): optional `id`, `alias`, `note`, offending keys and `enabled` values on `stateTrigger` and `numericTrigger` (lines 56–70), and optional `enabled` on conditions and actions, plus optional unknown condition keys and `match` values on `state` conditions. Legacy and modern renderings carry the same extra keys. The guard on error diagnostics (line 180) is unchanged
    - `test/parse/determinism.property.test.ts` (parse determinism): the same optional keys on its `state` and `numeric_state` trigger records (lines 15–16), and unknown condition keys and `match` values on its condition records
    - `test/parse/neverThrows.property.test.ts` (PB-2): add the fragments `"enabled: "`, `"attribute: "`, `"not_from: "`, `"options: "`, `"value_template: "`, `"match: "` to `YAML_TOKENS` (lines 23–32)
  - Run on the UNFIXED code and record the pass result and logged seed of each:
    - `pnpm -F @hauntproof/engine exec vitest --run test/parse/bugfix-trigger-unmodelled-keys.property.test.ts -t "Property 2"`
    - `pnpm -F @hauntproof/engine exec vitest --run test/parse/coverage.property.test.ts test/parse/legacyModern.property.test.ts test/parse/determinism.property.test.ts test/parse/neverThrows.property.test.ts`
    - If one fails on the unfixed code, the test or its reference is wrong: fix the test, never the source, and re-run
  - Run the existing suites on the UNFIXED code and record the pass/fail counts from the real output: `pnpm -F @hauntproof/engine test`, `pnpm -F @hauntproof/web test` and `pnpm golden` (51 of 51 at design time). The engine suite is expected to pass except the task 1 tests that fail on purpose
  - Run `git status --porcelain -- validation fixtures packages/engine/src/sim packages/engine/src/types.ts` and `git diff --stat -- validation` and record both outputs verbatim. They may be non-empty, because another person may be changing `validation/REPORT.md`. Task 8 compares against them
  - **EXPECTED OUTCOME**: the scratch test passes and prints the digests; the Property 2 preservation property and the four extended properties pass
  - Do not stage or commit the scratch file
  - Mark the task complete when the digests, seeds, pass results, pass counts and the two `git` outputs are recorded
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.10, 3.12, 3.13, 3.14, 3.15, 3.16, 3.17, 3.18, 3.19, 3.20, 3.21_

- [x] 3. Fix the parser so unmodelled trigger and condition keys and non-true-like `enabled` become Opaque

  - [x] 3.1 Add the shared `enabled` classifier
    - Create `packages/engine/src/parse/enabled.ts` with `EnabledValue` (`on` | `off` | `stub` with the Stub | `other`), `classifyEnabled(value: unknown): EnabledValue` and `enabledOpaqueReason(construct: "trigger" | "action" | "condition", kind: "off" | "other"): string` (design change 1)
    - Order inside `classifyEnabled`: `isStub` first; then a boolean as is; then a string, lowercased with `toLowerCase()`, stripped of Python's `str.strip()` whitespace set, and matched against `TRUE_WORDS` (`1`, `true`, `yes`, `on`, `enable`) and `FALSE_WORDS` (`0`, `false`, `no`, `off`, `disable`); then a number, `on` unless it equals 0 (so `-0` is `off`, `NaN` and infinities are `on`); anything else is `other`
    - The strip set is the Python whitespace set from the design (`\t\n\v\f\r`, `\x1c`–`\x1f`, space, `\x85`, `\xa0`, `\u1680`, `\u2000`–`\u200a`, `\u2028`, `\u2029`, `\u202f`, `\u205f`, `\u3000`), applied with an anchored regular expression. Do not use `String.prototype.trim` (it keeps `\x1c`–`\x1f` and `\x85` and removes `\ufeff`)
    - `enabledOpaqueReason` returns `"<construct> disabled (enabled: false)"` for `off` and `"<construct> with non-boolean enabled"` for `other`
    - Doc comment cites `cv.boolean` at HA core commit e8ded26 (CV L213–L226) and states that the function never throws
    - No state, no YAML document access, no `Date.now()`, no `Math.random()`, no catch
    - _Bug_Condition: enabledNotOn(n) where classifyEnabled(n.enabled).kind ≠ "on"_
    - _Expected_Behavior: classification equals the cv.boolean transcription (design Property 4); reason strings as in expectedBehavior_
    - _Preservation: true-like values classify as `on` and keep today's mapping (bugfix 3.2)_
    - _Requirements: 2.4, 2.5, 2.10, 2.11, 2.12, 2.13, 3.2_

  - [x] 3.2 Add the trigger key allow-list check in `triggers.ts`
    - In `packages/engine/src/parse/triggers.ts`, add `NEUTRAL_TRIGGER_KEYS` (`trigger`, `platform`, `entity_id`, `for`, `id`, `alias`, `variables`, `note`), `MODELLED_TRIGGER_KEYS` (`state`: `from`, `to`; `numeric_state`: `above`, `below`) and `NAMED_TRIGGER_KEYS` (`state`: `attribute`, `not_from`, `not_to`, `options`; `numeric_state`: `attribute`, `value_template`, `options`) (design change 2)
    - Implement the pair walk and key label once in the new `packages/engine/src/parse/keyWalk.ts` (`keyLabel`, `firstOffendingKey`, design change 4b) and make `unmodelledKeyOpaque` a thin wrapper over it
    - Add the local `unmodelledKeyOpaque(map, type, fields, opaque, stubbed)`. It walks `map.items` in YAML document order. Neutral and modelled keys continue. `enabled` is classified from `fields["enabled"]` with `classifyEnabled`: `on` continues, `stub` returns `stubbed(stub)`, `off`/`other` return `opaque(enabledOpaqueReason("trigger", kind))`. A named key returns `opaque("<type> trigger with <key>")`. Any other key returns `opaque("<type> trigger with unknown key: <key>")`. No offending key returns `undefined`
    - Key label: `String(key.value)` for a scalar key (the Stub's tag when the value is a Stub), `"(empty key)"` for a null key, `"(non-scalar key)"` for a collection key
    - `opaque` is the existing closure (line 86, `makeOpaque`); `stubbed` is `(s) => stubOpaque(s, range, ctx, automationId)` (lines 37–39). Use no other opaque path
    - Capture `const map = item.node as YAMLMap;` right after the `isMap(item.node)` guard (lines 90–92)
    - State branch: call the check after the `to` checks (line 146) and before `const trigger: StateTrigger` (line 147). Numeric branch: call it after the `above`/`below` loop (lines 156–166) and before `if (forMs !== undefined) trigger.for = forMs;` (line 167). The check runs only where line 152 or line 169 would return a modelled trigger; every earlier return keeps its reason and diagnostics, and the domain warnings (lines 115–119) are kept
    - Update the doc comment (lines 71–77) with the sentence from design change 2
    - _Bug_Condition: isBugConditionAt(mapTrigger(item)) where F(item).kind ∈ {state, numeric_state} AND offendingKeys(item) ≠ ∅_
    - _Expected_Behavior: one Opaque trigger, reason from the first offending key in document order, one CoverageItem, no new diagnostic (expectedBehavior, design Properties 1 and 3)_
    - _Preservation: triggers with only neutral and modelled keys and true-like `enabled`, and triggers already Opaque, are unchanged; type-key resolution and PB-1 unchanged (design Property 2)_
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 3.1, 3.3, 3.4, 3.6_

  - [x] 3.3 Add the `enabled` check in `actions.ts`
    - In `packages/engine/src/parse/actions.ts`, add the local `disabledAction(data, range, ctx, automationId)` (design change 3). It returns `undefined` when `!("enabled" in data)` or the value classifies as `on`; a Stub returns `recordOpaque(stubbedOpaque(e.stub, range), ctx, automationId)`; `off` and `other` return `opaqueAction(enabledOpaqueReason("action", e.kind), range, ctx, automationId)`. Both paths add one CoverageItem and the existing no-op warning (lines 49–61)
    - Delay: inside `if ("ms" in result) {` (line 83), before `const delay: DelayAction` (line 84), return the result of `disabledAction` when it is defined
    - Service: after the domain loop (lines 122–125), before `const action: ServiceAction` (line 126), the same. Domain warnings of a disabled service action are kept
    - `ACTION_MODIFIER_KEYS` (line 20) and its use at line 96 are unchanged; its comment (line 19) gains "The value of `enabled` is checked by `disabledAction` for service and delay actions."
    - _Bug_Condition: isBugConditionAt(mapAction(item)) where F(item).kind ∈ {service, delay} AND enabledNotOn(item)_
    - _Expected_Behavior: one Opaque action, one CoverageItem, the warning "action treated as a no-op: <reason>" and no other new diagnostic (expectedBehavior, design Property 3)_
    - _Preservation: actions without `enabled` or with a true-like one, and actions already Opaque, are unchanged; `enabled` is still skipped when naming the type key (design Property 2)_
    - _Requirements: 2.10, 2.11, 2.14, 3.5, 3.13, 3.15_

  - [x] 3.4 Add the `enabled` check in `conditions.ts` for leaves and compounds
    - In `packages/engine/src/parse/conditions.ts`, add the locals `enabledOf(map)` (returns `undefined` when `!map.has("enabled")`, else `classifyEnabled(toPlain(map.get("enabled", true)))`) and `disabledCondition(e, nodeRange, ctx, automationId)` (a Stub gives `recordOpaque(stubbedOpaque(e.stub, nodeRange), ctx, automationId)`; `off`/`other` give `makeOpaque(enabledOpaqueReason("condition", e.kind), nodeRange, ctx, automationId)`) (design change 4)
    - Leaf: in `mapLeaf`, after the domain loop (lines 183–186) and before the list expansion (line 189), return `disabledCondition(...)` when `enabled` is defined and not `on`. A disabled leaf is one Opaque node and is not expanded into `and`. Every earlier Opaque return, including lines 132–134, is unchanged
    - Compound: in `mapNested`, after the Stub check (line 108) and the empty check (lines 110–112), before mapping the children (line 113): when `enabled` is defined and not `on`, map the children into the discard context `{ ...ctx, unsupported: [] }` (shares `diagnostics` and `expandedAnds`), then return `disabledCondition(enabled, nodeRange, ctx, automationId)`. Otherwise map the children with `ctx` as today. Keep the comment from design change 4 explaining why children are still validated (CI L598–L617)
    - Shorthand forms, template strings and `condition:` holding a list stay Opaque with their current reasons (lines 210–230)
    - _Bug_Condition: isBugConditionAt(mapCondition(node)) where F(node) is a leaf, an expanded and, or a written and/or/not AND enabledNotOn(node)_
    - _Expected_Behavior: one Opaque condition, one CoverageItem, no new diagnostic; a disabled compound has no children in the IR, no child CoverageItem, and its children's diagnostics are kept (expectedBehavior, design Property 3)_
    - _Preservation: conditions without `enabled` or with a true-like one at any depth, including the list expansion into `and`, and conditions already Opaque, are unchanged (design Property 2)_
    - _Requirements: 2.12, 2.13, 2.14, 3.14, 3.16_

  - [x] 3.5 Add the condition key check in `conditions.ts`
    - Add `CONDITION_KEYS` in `packages/engine/src/parse/conditions.ts` from the bugfix.md condition inventory: `state`: `condition`, `entity_id`, `state`, `match`, `alias`, `note`, `enabled`; `numeric_state`: `condition`, `entity_id`, `above`, `below`, `alias`, `note`, `enabled`; `and`/`or`/`not`: `condition`, `conditions`, `alias`, `note`, `enabled` (design change 4b). `match` is allowed with any value and never read; a Stub under `match` stays unread, as today
    - One walk per condition with `firstOffendingKey` from `parse/keyWalk.ts` over `map.items` in YAML document order (not `toJS`). It covers unknown keys and `enabled`, and replaces the separate `enabledOf` calls of task 3.4 at the same two sites; the first offending key decides the reason
    - Leaf: in `mapLeaf` after the domain loop and before the list expansion, so it runs only where line 191 or 194 would return; an Opaque leaf is one node, never expanded into `and`
    - Compound: in `mapNested` after the Stub and empty checks; compute the result before mapping the children, map the children into the discard context of task 3.4 when it is set, then create the Opaque on `ctx`, so it runs only where line 116 would return and the compound is handled exactly like a disabled compound
    - Reasons: an unknown key gives `makeOpaque("<type> condition with unknown key: <label>")` (`<type>` is `state`, `numeric_state`, `and`, `or` or `not`, label as for triggers); `enabled` gives `disabledCondition`. One CoverageItem, no new diagnostic. Every existing Opaque or error path keeps precedence (lines 132–134, entity, state, bound and `conditions` checks, shorthands and template strings)
    - _Bug_Condition: isBugConditionAt(mapCondition(node)) where F(node) is a leaf, an expanded and, or a written and/or/not AND conditionOffendingKeys(node) ≠ ∅_
    - _Expected_Behavior: expectedBehavior from design, reason "<type> condition with unknown key: <key>" or the enabled reason of the first offending key (design Property 7)_
    - _Preservation: conditions with only inventory keys and true-like or absent `enabled`, any `match` value, already-Opaque conditions, shorthands and condition steps are unchanged (design Property 2)_
    - _Requirements: 1.14, 1.15, 2.15, 2.16, 2.17, 3.14, 3.16, 3.18, 3.19, 3.21_
  - [x] 3.6 Verify the bug condition exploration tests now pass
    - **Property 1: Expected Behavior** - Unmodelled trigger and condition keys and non-true-like `enabled` make the construct Opaque
    - **IMPORTANT**: Re-run the SAME tests from task 1. Do not write new tests or change their assertions
    - First run `pnpm typecheck`
    - Run `pnpm -F @hauntproof/engine exec vitest --run test/parse/bugfix-trigger-unmodelled-keys.test.ts`
    - **EXPECTED OUTCOME**: all tests PASS, including every "will fail" test from task 1. Report the pass counts from the real output
    - Confirm the constraints: `git status --porcelain -- packages/engine/src` lists only `parse/enabled.ts`, `parse/keyWalk.ts`, `parse/triggers.ts`, `parse/actions.ts` and `parse/conditions.ts`; no `catch` was added (search the five files)
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.10, 2.11, 2.12, 2.13, 2.15, 2.16_

  - [x] 3.7 Verify the preservation baseline still holds
    - **Property 2: Preservation** - Inputs outside the bug condition parse identically
    - **IMPORTANT**: Re-run the SAME scratch test and the SAME properties from task 2. Do not change them
    - Run `pnpm -F @hauntproof/engine exec vitest --run test/parse/zz-unmodelled-keys-baseline.scratch.test.ts`. **EXPECTED OUTCOME**: every digest, the file count and the path-list digest equal the task 2 values. Report both sets. If a section differs, stop and report it; do not adjust the test
    - Run the two commands from task 2 for the Property 2 preservation property and the four extended properties. **EXPECTED OUTCOME**: all PASS. Report pass results and logged seeds
    - Keep the scratch file for task 7.4
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.13, 3.14, 3.15, 3.16, 3.17, 3.18, 3.19, 3.20, 3.21_

- [x] 4. Check for tests that encode the old behaviour (design found none)
  - design.md ("Existing tests that assert the old behaviour") found no test that asserts a dropped key or an ignored `enabled` on a modelled construct, so no existing test is rewritten. This task verifies that conclusion after the fix
  - Re-run the searches listed in the design with ripgrep (workspace search):
    - `\b(enabled|attribute|not_from|not_to|value_template|options|variables|note)\s*:` over `packages/engine/test/**`
    - `enabled|attribute|not_from|not_to|value_template|options|variables|note|merge|<<` over `packages/engine/test/parse/**`
    - `\b(enabled|attribute|not_from|not_to|value_template|options|variables|note|match)\s*:|<<\s*:` over `fixtures/**`, `apps/web/src/**`, `apps/web/test/**`, `apps/web/e2e/**`, `validation/scenarios/**`
    - `enabled|attribute|not_from|not_to` over `validation/**/*.ts`, `validation/**/*.mjs`, `bench/**`
    - `\bmatch["']?\s*:` over `fixtures/**`, `packages/engine/test/**`, `apps/web/src/**`, `apps/web/test/**`, `apps/web/e2e/**`, `validation/**`, `bench/**` (design: no YAML `match:` key), and the design's Node scan of the 55 YAML files for condition keys outside the bugfix.md condition inventory (design: 27 conditions, no hit). A fixture that would need a change is a blocker: stop and report
    - `(trigger|platform)["']?\s*:\s*["']?(state|numeric_state)` over the non-parse engine test folders, and `trigger|platform` over `test/fix/arbitraries.ts`
  - For each hit outside the files written or extended in tasks 1 and 2, confirm it is one of the cases in the design's "Tests read and found unaffected" table or is otherwise outside the bug condition. If a hit is inside the bug condition and its test asserts the old behaviour, stop and report it to the user before changing it
  - Run `pnpm -F @hauntproof/engine test` and `pnpm -F @hauntproof/web test`; every test that existed before task 1 passes unchanged
  - List the four property generators extended in task 2, with assertions unchanged: `test/parse/coverage.property.test.ts` (coverage invariant, ingest-and-ir Property 4), `test/parse/legacyModern.property.test.ts` (PB-1), `test/parse/determinism.property.test.ts` (parse determinism), `test/parse/neverThrows.property.test.ts` (PB-2). Check with `git diff` on those four files that only generator code changed and no `expect` or assertion line changed
  - Report the search results, the pass counts, and the `git diff --stat` of the four files
  - _Requirements: 3.4, 3.5, 3.6, 3.7, 3.8_

- [x] 5. Add the design's properties and fixed examples
  - [x] 5.1 Write the trigger-key fix-checking property
    - **Property 1: Bug Condition** - Unmodelled trigger keys make the trigger Opaque
    - In `packages/engine/test/parse/bugfix-trigger-unmodelled-keys.property.test.ts`, using `fcConfig`
    - Generator: modelled `state`/`numeric_state` triggers (valid entity ids, string `from`/`to`, number `above`/`below`, fixed durations), rendered in legacy or modern syntax, block or flow style, with 1 to 3 offending keys drawn from the named keys, unknown keys (`fro`, `match`, the other type's keys, `<<`, an integer key) and non-true-like `enabled`, inserted at drawn positions among neutral keys. Every case satisfies `isBugCondition` by construction. Log the count per reason kind for information only
    - Assert: Opaque with the reason of the first offending key in insertion order, the trigger's range, one more CoverageItem than the twin (same automation id, reason, range), diagnostics equal to the twin's with ranges removed, and the trigger counted as unsupported
    - _Requirements: 2.1, 2.2, 2.3, 2.6, 2.7, 2.8, 2.9_

  - [x] 5.2 Write the `enabled` fix-checking property
    - **Property 3: Bug Condition** - `enabled` that is not true-like makes the construct Opaque
    - Same file, using `fcConfig`
    - Generator: random condition trees (depth up to 3, leaves with single entities and entity lists, already-Opaque leaves such as `template`) and service and `delay` actions, with `enabled` drawn per node from absent / true-like / false-like / other / Stub
    - A reference function computes the expected IR (the outermost node with a non-true-like `enabled` becomes Opaque and its subtree disappears), the expected `coverage.unsupported` reasons in mapping order, and the expected diagnostics (the twin's plus one no-op warning per newly Opaque action). Assert equality with ranges removed
    - _Requirements: 2.4, 2.5, 2.10, 2.11, 2.12, 2.13, 2.14_

  - [x] 5.3 Write the `enabled` classification property
    - **Property 4: Bug Condition** - `enabled` classification matches `cv.boolean`
    - Same file, using `fcConfig`
    - The reference transcribes `cv.boolean` line by line from CV L213–L226 at e8ded26: `isinstance(value, bool)`; then `str`, lowercased and stripped with Python's whitespace set; then a number `!= 0`; else raise (`other`). Write the reference's whitespace set independently in the test; do not import it from `enabled.ts`
    - Values: booleans, `fc.double()` (including `-0`, `NaN`, ±infinity), integers, the ten words in random letter case padded with characters from the union of the Python and JavaScript whitespace sets, `fc.string()`, `null`, arrays, objects and Stubs
    - Assert `classifyEnabled` agrees with the reference (`on` for `True`, `off` for `False`, `stub` for a Stub, `other` when it raises)
    - _Requirements: 2.4, 2.5, 2.10, 2.11, 2.12, 2.13, 3.2_

  - [x] 5.4 Re-run the preservation property written in task 2
    - **Property 2: Preservation** - Inputs outside the bug condition parse identically
    - **IMPORTANT**: The property was written and run on the unfixed code in task 2. Do not change it
    - Run `pnpm -F @hauntproof/engine exec vitest --run test/parse/bugfix-trigger-unmodelled-keys.property.test.ts -t "Property 2"` and report the pass result and seed
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.8, 3.13, 3.14, 3.15, 3.16, 3.17, 3.18, 3.19, 3.20, 3.21_

  - [x] 5.5 Re-run the parser-wide invariants with the extended generators
    - **Property 5: Preservation** - Parser-wide invariants hold on every input
    - **IMPORTANT**: The generators were extended in task 2. Do not change the assertions
    - Run `pnpm -F @hauntproof/engine exec vitest --run test/parse/coverage.property.test.ts test/parse/legacyModern.property.test.ts test/parse/determinism.property.test.ts test/parse/neverThrows.property.test.ts`; report pass results and seeds. These now cover inputs inside the bug condition (coverage invariant, PB-1, determinism, PB-2)
    - _Requirements: 2.9, 2.14, 2.17, 3.4, 3.6, 3.7, 3.8_

  - [x] 5.6 Run the downstream properties
    - **Property 6: Preservation** - Downstream results are unchanged
    - No new test file. Run `pnpm -F @hauntproof/engine exec vitest --run test/sim test/explore test/fix test/env test/spec test/annotate` and report the pass counts, including PB-3 (`test/sim/determinism.property.test.ts`) and its logged seed. The release gates for this property (golden, M7 verdicts, `git status`) run in task 8
    - _Requirements: 3.9, 3.10, 3.11, 3.12_

  - [x] 5.7 Add the fixed example tests to `bugfix-trigger-unmodelled-keys.test.ts`
    - Examples that hold on the unfixed and the fixed code (design, "Unit Tests"):
      - `entity_id` only inside `options` keeps `"invalid entity_id: missing"` (already in task 1, group 7)
      - Every Section C case of task 2 keeps its reason and diagnostics
      - Neutral keys and each true-like `enabled` (`true`, `"on"`, `" YES "`, `1`, `-3.5`, `.inf`, `.nan`) on a trigger, a service action, a `delay` action, a leaf with an entity list (still expanded into `and`) and a compound give the twin's IR with ranges removed
      - A trigger with both `trigger:` and `platform:` keeps its warning
      - The 22 condition-step cases (3.17) and the Section E cases of task 2 keep their parse
      - `match: any`, `match: all`, `match: ANY`, `match: 1` and `match: !secret m` on a `state` condition with `entity_id: [binary_sensor.a, binary_sensor.b]` parse exactly as the same condition without `match` (an expanded `and`), with no CoverageItem (3.21; `match: any` and `match: all` still parse as today)
    - Examples for the fixed code:
      - `classifyEnabled`: `false`, `0`, `-0`, `0.0`, `"off"`, `" Disable\t"`, `"NO"` give `off`; `true`, `2`, `NaN`, `Infinity`, `"enable"`, `"1"` give `on`; `null`, `""`, `"maybe"`, `"2"`, `"{{ x }}"`, `[]`, `{}` give `other`; a Stub gives `stub`; `"\x1coff"` gives `off`; `"\ufeffoff"` gives `other`
      - `enabledOpaqueReason` gives the six exact reason strings
      - `light.turn_on` on `foo.bar` with `enabled: false`: the domain warning is still reported, followed by the no-op warning
      - A disabled `and` nested in a disabled `or`: one Opaque, one CoverageItem, the nested children's diagnostics kept
      - A disabled `and` inside an enabled `not`: the `not` stays modelled, `conditions[0]` is Opaque, and `countConditionConstructs` counts 2
      - `coverage.total` for the disabled compound from design "Examples" is 2 lower than for its twin, with 1 CoverageItem, so `coverage.supported` (`total - unsupported.length`, `coverage.ts` line 34) is 1 lower
      - `keyLabel` gives `<<`, `2`, `(empty key)` and `(non-scalar key)`
      - An unknown key on an `and` nested in an enabled `not`: the `not` stays modelled and `conditions[0]` is Opaque `"and condition with unknown key: <key>"`
    - Run `pnpm -F @hauntproof/engine exec vitest --run test/parse/bugfix-trigger-unmodelled-keys.test.ts test/parse/bugfix-trigger-unmodelled-keys.property.test.ts` and report the pass counts
    - _Requirements: 2.4, 2.5, 2.10, 2.11, 2.12, 2.13, 2.15, 2.16, 3.1, 3.2, 3.3, 3.4, 3.13, 3.14, 3.15, 3.16, 3.17, 3.18, 3.21_

  - [x] 5.8 Write the condition-key fix-checking property
    - **Property 7: Bug Condition** - An unknown condition key makes the condition Opaque
    - Same file, using `fcConfig`
    - Generator: the task 5.2 condition trees with 0 to 2 unknown keys per node (`id`, `options`, `foo`, `<<`, an integer key, and other types' keys such as `value_template` on `state`, `for` on `numeric_state`, `entity_id` on `and`), `enabled` drawn as in 5.2, and a drawn `match` value on `state` leaves, inserted at drawn positions. Log counts per reason kind for information only
    - A reference computes the expected IR (the outermost node with an offending key becomes Opaque with the reason of its first offending key in document order, never `match`; its subtree disappears; a leaf is not expanded), the `coverage.unsupported` reasons in mapping order and the diagnostics (the twin's). Assert equality with ranges removed
    - _Requirements: 1.14, 1.15, 2.15, 2.16, 2.17, 3.21_
- [x] 6. Update the documentation to the fixed behaviour
  - Follow `.kiro/steering/limitations.md` and `.kiro/steering/product.md`: do not claim full Home Assistant compatibility, do not say that every Home Assistant key is handled, no "safe", "guaranteed" or proof wording, no numbers. Sentences marked [inferred] in bugfix.md keep that status. Use the exact sentences from design change 6

  - [x] 6.1 Update the "Attributes" sentences
    - `README.md` line ~155 ("**Attributes.**" bullet) becomes: "**Attributes.** Attributes are not modelled, which differs from Home Assistant: a `state` trigger with neither `from` nor `to` never fires on an attribute-only change, and a trigger or condition with `attribute:` is treated as an unknown and listed in the coverage panel."
    - `.kiro/steering/limitations.md` line ~50 becomes: "Attributes are not modelled, which differs from Home Assistant: a `state` trigger with neither `from` nor `to` never fires on an attribute-only change, and a trigger or condition with `attribute:` is treated as an unknown and listed in the coverage panel."
    - _Requirements: 2.1, 2.9_

  - [x] 6.2 Update register row R-02 in `.kiro/specs/temporal-simulator/design.md` (line ~68)
    - Decision column, after "...but cannot in the simulator.", add: "The parser makes a `state` or `numeric_state` trigger with an `attribute:` key Opaque (reason `<type> trigger with attribute`), so it is listed in the coverage panel and fires only through `FireOpaque` (R-23)."
    - "Isolated in" column, after `sim/store.ts` (attributes field fixed to `{}`), add "; `parse/triggers.ts` (an `attribute:` key makes the trigger Opaque)". Other columns unchanged
    - _Requirements: 2.1, 2.9_

  - [x] 6.3 Add the three new disclosure bullets
    - Place them in `.kiro/steering/limitations.md` "Assumptions to disclose", directly after the Attributes bullet, without the bold labels; and in the `README.md` "Assumptions" `<details>` list, directly after the "**Attributes.**" bullet and before "**Default states.**", with the bold labels
    - Trigger `variables:` ([inferred] limit): "**Trigger `variables:`.** A trigger's `variables:` key is accepted and ignored. Hauntproof assumes it does not change which state changes fire the trigger; this is inferred from Home Assistant source and not tested against Home Assistant. A `variables` template that fails to render may stop the run in Home Assistant, but not in Hauntproof."
    - Configs Home Assistant rejects (Out of scope (a) to (c), (d) and (f)), exact text from design change 6 item 5, ending "...or with `above` greater than `below`; a `state` condition whose `state` value holds a number or a boolean (Hauntproof reads it as a string); and an action with both `action:` and `service:` (Hauntproof warns and uses `action:`)."
    - `enabled` approximation: "**`enabled`.** A trigger, condition or action with `enabled: false`, or with an `enabled` value that is neither true nor false (for example a template), is treated as an unknown and listed in the coverage panel. Such a trigger may fire at any point in a run and such a condition may pass or fail, although Home Assistant never fires a disabled trigger and skips a disabled condition. Such an action is never run, although Home Assistant renders a templated `enabled` each time the step runs and may run the action, so a ghost that needs that action can be missed."
    - Input entities in `state` conditions (Out of scope (e), semantic deviation), directly after the Configs bullet: the exact text of design change 6 item 12
    - The `enabled` bullet uses the full text of design change 6 item 6, including the condition-step sentences
    - _Requirements: 2.4, 2.5, 2.10, 2.11, 2.12, 2.13, 2.14, 3.1, 3.4, 3.17_

  - [x] 6.4 Update Req 9.11 in `.kiro/specs/ingest-and-ir/requirements.md` (line ~177)
    - Keep the lead-in and items (a) to (g). Replace the text from "(h) an invalid `above`" to the end of the criterion with the block quoted in design change 6 item 7, including (k): a `state`, `numeric_state`, `and`, `or` or `not` condition with a key not listed for its type (reason `<type> condition with unknown key: <key>`), with the listed keys, `match` listed for `state`, compounds handled as disabled ones in (j), and the first offending key deciding when (j) and (k) both apply. (k) covers condition unknown keys only; `match` is not an Opaque case
    - _Requirements: 2.1, 2.7, 2.12, 2.15, 2.16_

  - [x] 6.5 Narrow README line 75, add the Ignored keys bullet and qualify the coverage-panel sentences
    - `README.md` line ~75: replace the whole "1. **Read.**" item with the exact text of design change 6 item 9
    - Ignored keys: add the exact bullet of design change 6 item 10 to the README "Assumptions" list (with label) and to `.kiro/steering/limitations.md` "Assumptions to disclose" (without label), each directly after the `enabled` bullet. It names `match: any` on a `state` condition, every ignored case of the bugfix.md action audit (service `data` keys other than `entity_id`/`area_id`/`device_id` incl. `brightness: 0`; templated `data`/`target` and `data_template`; `target.floor_id`/`label_id`/`exclude`; `service_template` and other extra keys incl. a second action-type key; extra `delay` keys; automation `initial_state: false` and unknown automation-level keys) and the accepted-as-neutral keys including trigger `variables`
    - Item 11: append the exact qualifier sentences of design change 6 item 11 to `README.md` line ~145 and `.kiro/steering/limitations.md` line ~42. `README.md` line 47 is not edited
    - Check the new text against `.kiro/steering/limitations.md` "Never claim": no "every key", no "never drops", no compatibility or safety claim
    - _Requirements: 1.8, 1.13, 1.15, 3.20, 3.21_

- [x] 7. Re-verify with integration tests and the digest baseline
  - [x] 7.1 Add the web coverage panel and gutter test
    - In `apps/web/test/sources.test.tsx`, a new case next to lines 83–100 (no existing case is rewritten): YAML with a `state` trigger carrying `attribute: battery_level` goes through `parseAutomations` and `gutterMarkers` (`apps/web/src/editor/markers.ts`). The trigger's line has a marker labelled `UNKNOWN_PREFIX + "state trigger with attribute"`, and `coverage.unsupported` has one item at that line. The same for a service action with `enabled: false`: `NO_OP_PREFIX + "action disabled (enabled: false)"`
    - Run `pnpm -F @hauntproof/web exec vitest --run test/sources.test.tsx` and report the pass count
    - _Requirements: 2.9, 2.14_

  - [x] 7.2 Add the Hollow House integration test
    - In `packages/engine/test/parse/bugfix-trigger-unmodelled-keys.integration.test.ts`: read `fixtures/samples/hollow-house/automations.yaml` (unchanged on disk) and insert `attribute: brightness` into one `state` trigger in memory
    - Assert: `coverage.unsupported` gains exactly one item with reason `"state trigger with attribute"` at that trigger's line, `coverage.supported` drops by 1, and every other automation's IR equals the original's with ranges removed
    - _Requirements: 2.1, 2.9, 3.1_

  - [x] 7.3 Add the parse-to-simulate integration tests
    - Same file, public `parseAutomations` and `simulate`, seed 42 logged with `simSeedMessage`, as in `test/sim/integration.test.ts`
    - A motion light whose `light.turn_on` has `enabled: false`: a `Motion` command starts the run, no `light.hall` write appears, and the warnings contain `opaque_action_skipped` with detail `"opaque action skipped: action disabled (enabled: false)"`
    - A motion light whose trigger has `enabled: false`: a `Motion` command starts no run; a `FireOpaque` command for that trigger starts one, and its automation step's description is `"opaque trigger fired by FireOpaque (trigger disabled (enabled: false))"`
    - Run `pnpm -F @hauntproof/engine exec vitest --run test/parse/bugfix-trigger-unmodelled-keys.integration.test.ts` and report the pass count
    - _Requirements: 2.9, 2.14, 3.9_

  - [x] 7.4 Re-run the digest baseline, compare, then delete the scratch test
    - **Property 2: Preservation** - Inputs outside the bug condition parse identically
    - **IMPORTANT**: Re-run the SAME scratch test from task 2 with the same fixed seed. Do not change it
    - Run `pnpm -F @hauntproof/engine exec vitest --run test/parse/zz-unmodelled-keys-baseline.scratch.test.ts`
    - **EXPECTED OUTCOME**: every digest, the file count and the path-list digest equal the task 2 values. Report both sets. If one differs, stop and report it; do not adjust the test
    - Delete `packages/engine/test/parse/zz-unmodelled-keys-baseline.scratch.test.ts` (as zero-durations did in its task 7.2) and confirm with `git status --porcelain` that it is gone
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.7, 3.8, 3.13, 3.14, 3.15, 3.16_

- [x] 8. Checkpoint - Run the final gates and report each result
  - Run `pnpm golden` and report the pass/fail counts: 51 of 51 without regenerating. Quiet House shows 0 ghosts; Hollow House shows the lux feedback loop and the `single`-mode premature-off ghost
  - Run `pnpm -F @hauntproof/engine exec vitest --run test/sim/golden.test.ts` without `UPDATE_GOLDEN` (S2 and S3 golden traces are not part of `pnpm golden`)
  - Run the PB-3 determinism gate: `pnpm -F @hauntproof/engine exec vitest --run test/sim/determinism.property.test.ts`; report the result and the logged fast-check seed
  - Run the four M7 acceptance tests: `pnpm -F @hauntproof/engine exec vitest --run test/fix/acceptance.restartMode.test.ts test/fix/acceptance.motionClear.test.ts test/fix/acceptance.hysteresis.test.ts test/fix/acceptance.forStabilisation.test.ts`. Confirm the verdicts: `restart_mode` `ghost_persists`, `motion_clear_off` `no_violation_in_bound`, `hysteresis` `no_violation_in_bound`, `for_stabilisation` `ghost_persists` (the `for:`-only lux fix is still reported as not fixed). **STOP RULE**: if any verdict changes, stop and report
  - Run `git status --porcelain -- validation fixtures packages/engine/src/sim packages/engine/src/types.ts` and `git diff --stat -- validation` and confirm each output is identical to the output recorded in task 2 (not that it is empty). No golden file, fixture, simulator file or frozen type changed. If an output differs, report both versions to the user; do not edit or revert any file under `validation/`
  - Confirm the scratch digest test is absent: it was deleted in task 7.4, as zero-durations did. `git status --porcelain` must not list `zz-unmodelled-keys-baseline.scratch.test.ts`
  - Run `pnpm -F @hauntproof/web test` and report the pass count
  - Run `pnpm verify` last (typecheck, then all tests)
  - **STOP RULES** (stop and report to the user, without adjusting tests, expected values or files): an exploration test passed on the unfixed code (task 1); a preservation digest differs after the fix (tasks 3.7, 7.4); `pnpm golden` is not 51 of 51 or anything under `fixtures/` changed; the PB-3 determinism gate fails; any M7 verdict changes; anything under `validation/` changes; an older test would have to change in a way design.md does not list (task 4); `pnpm verify` is not green
  - Report each command with its real pass/fail output. Do not fill in any number by hand
  - Do not commit. Leave the changes in the working tree. Ask the user if questions arise
  - _Requirements: 3.9, 3.10, 3.11, 3.12_

## Notes

### Out of scope (not tasks)

- **Nothing under `validation/` is modified.** Task 8 confirms that `git status --porcelain` and `git diff --stat -- validation` match the outputs recorded in task 2.
- **Out of scope (a) to (f) are disclosed, not changed in code** (bugfix.md, "Out of scope as code changes"). Task 6.3 adds the disclosures.
- **`match` on a `state` condition is disclosed, not changed in code** (user decision, bugfix 3.21). Task 6.5 adds it to Ignored keys.

# Implementation Plan: ingest-and-ir

## Overview

Implement the Home Assistant YAML parser in `packages/engine/src/parse/` in TypeScript, with the single public entry point `parseAutomations(text: string): IR`. The frozen types in `packages/engine/src/types.ts` are used as-is and no task changes them. Work proceeds bottom-up: tooling, diagnostics and YAML loading, shape and normalisation, leaf helpers (durations, entity targets, domains), trigger/condition/action mappers, automation assembly and coverage, then the orchestrator that wires everything together. Property tests use fast-check inside Vitest with at least 100 runs and a printed seed on failure. Out of scope: simulator, environment model, explorer, EARS parser, web UI, and any runtime network code.

## Tasks

- [x] 1. Set up tooling for packages/engine
  - [x] 1.1 Install dependencies and switch the test runner to Vitest
    - In `packages/engine`, add `yaml` and `zod` as dependencies and `fast-check` and `vitest` as devDependencies using `pnpm add`, so the exact versions chosen at install time are pinned in `package.json` and `pnpm-lock.yaml` (no ranges, no hand-written version numbers)
    - Change the engine `test` script from `node --test` to `vitest --run`
    - Add `packages/engine/vitest.config.ts` (include `test/**/*.test.ts`, Node environment)
    - Delete `packages/engine/test/placeholder.test.mjs`
    - Confirm `pnpm test` (root, `pnpm -r --if-present test`) and `pnpm typecheck` (root) still run from the repo root
    - Do not modify `packages/engine/src/types.ts`
    - _Requirements: 1.3, 2.3, 10.2_

  - [x] 1.2 Scaffold parse module skeleton and shared test helper
    - Create `packages/engine/src/parse/index.ts` exporting a placeholder `parseAutomations(text: string): IR` that returns an empty IR, so the root `tsconfig.json` (`packages/*/src/**/*.ts`) type-checks the new directory
    - Create `packages/engine/test/helpers/fc.ts` exporting a shared fast-check config (`numRuns: 100` minimum, seed reported on failure, e.g. `verbose` and the failing seed in the error message) for all property tests
    - Add one smoke test that imports `parseAutomations` and asserts it returns an object with `automations`, `coverage` and `diagnostics`
    - Verify `pnpm typecheck` and `pnpm test` pass
    - _Requirements: 6.1, 7.7, 7.8_

  - [x] 1.3 Remove passWithNoTests from the engine Vitest config
    - In `packages/engine/vitest.config.ts`, remove the `passWithNoTests` option now that a real test exists
    - Run `pnpm test` from the repo root and confirm it still passes
    - _Requirements: 10.2_

- [x] 2. Implement diagnostics, size cap and YAML document loading
  - [x] 2.1 Create diagnostics constructors, parse context and stub helper
    - `src/parse/diagnostics.ts`: `err`, `warn`, `info` constructors that require a non-empty `message`; export `INTERNAL_ERROR_PREFIX = "internal parser error"`
    - `src/parse/context.ts`: internal `ParseCtx` (`diagnostics`, `unsupported`, `totalConstructs`, `supportedConstructs`) created per call, with no module-level state
    - `src/parse/stubs.ts`: `isStub(node)` and a helper that builds the `value stubbed (<tag>)` Opaque node for the Req 4.7 rule
    - Add a range helper that converts a `yaml` node range plus `LineCounter` into a 1-based `SourceRange`
    - _Requirements: 4.7, 6.3, 6.4_

  - [x] 2.2 Implement the size cap check
    - `src/parse/sizeCap.ts`: `SIZE_CAP_BYTES = 2_097_152` and `checkSizeCap(text): Diagnostic | undefined` using `new TextEncoder().encode(text).length`
    - The error Diagnostic states the cap and the actual size, both in bytes
    - Accept text equal to the cap; reject only above it
    - The check runs before any YAML call and operates on a string only
    - _Requirements: 2.1, 2.2, 2.5, 12.1, 12.2_

  - [x] 2.3 Write unit tests for the size cap
    - Exactly at the cap passes, one byte over fails, multi-byte UTF-8 characters count as bytes not code units, message contains both numbers
    - _Requirements: 2.1, 2.2, 2.5, 12.2_

  - [x] 2.4 Implement YAML document loading with custom tag stubbing
    - `src/parse/yamlDocument.ts`: wrap `parseDocument(text, { customTags, maxAliasCount: 100, lineCounter })`, passing the alias limit explicitly on every parse
    - Resolve `!secret`, `!include`, `!input`, `!env_var` and `!include_dir_*` to a `Stub` with the real tag name and the tag's range; add the Req 4.2 Diagnostic containing "stubbed" and the tag name; never read files, directories or environment variables
    - Verify whether `yaml` `customTags` can match the `!include_dir_` prefix. If it can, use it. If not, catch these tags through the unknown-tag path and still produce a Stub carrying the real tag name and the Req 4.2 "stubbed" Diagnostic, not the Req 4.6 unknown-tag warning. Record the finding in a code comment
    - Unknown non-standard tags produce a warning Diagnostic with the tag's range and the value is treated as data
    - Map `document.errors` to one error Diagnostic each with 1-based line and column; map alias-limit exceeded to an error Diagnostic that names alias expansion; never throw
    - _Requirements: 1.3, 2.3, 2.4, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 5.1, 5.2, 5.3_

  - [x] 2.5 Write unit tests for custom tags
    - One test per tag: `!secret`, `!include`, `!input`, `!env_var`
    - One test per `!include_dir_*` suffix: `!include_dir_list`, `!include_dir_named`, `!include_dir_merge_list`, `!include_dir_merge_named`, plus one arbitrary suffix (for example `!include_dir_custom_x`); each yields a Stub with the real tag name, a "stubbed" Diagnostic naming the tag, and no Req 4.6 unknown-tag warning
    - An unknown tag such as `!foo` yields a warning with range and data treatment
    - A tag-resolution test with no filesystem or environment access (no file is read)
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6_

  - [x] 2.6 Write unit tests for YAML errors and alias limit
    - A single syntax error reports the correct 1-based line and column
    - Multiple syntax errors yield one error Diagnostic each
    - An alias bomb over 100 expansions yields an error Diagnostic naming alias expansion and does not throw
    - _Requirements: 2.3, 2.4, 5.1, 5.2, 5.3_

  - [x] 2.7 Use the internal-error prefix in yamlDocument catch blocks
    - In `src/parse/yamlDocument.ts`, the "YAML tag processing failed" catch block and the non-alias "YAML could not be converted to data" branch build their message with `INTERNAL_ERROR_PREFIX` from `diagnostics.ts` so Property 2 (task 9.3) detects internal failures there
    - Keep the alias-limit message unchanged
    - Add a unit test that the alias-bomb Diagnostic does NOT start with or contain `INTERNAL_ERROR_PREFIX`
    - Run `pnpm test`
    - _Requirements: 5.3, 6.3, 6.4_
- [x] 3. Checkpoint - Ensure all tests pass
  - Run `pnpm typecheck` and `pnpm test` from the repo root. Both must pass. Ask the user if questions arise.

- [x] 4. Implement shape detection, normalisation and schema validation
  - [x] 4.1 Implement shape detection
    - `src/parse/shape.ts`: classify the root value as `list`, `single-mapping`, `automation-key`, `stub`, `empty` or `unrecognised`
    - Empty, whitespace-only, comments-only and null documents give zero automations and an info Diagnostic that no automations were found, with no error
    - A Stub at the top level or as the `automation:` value gives zero automations and an info Diagnostic telling the user to paste the included file's contents
    - Any other unmatched value gives zero automations and an error Diagnostic that names the three accepted shapes
    - _Requirements: 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10, 4.12_

  - [x] 4.2 Implement legacy/modern normalisation
    - `src/parse/normalise.ts`: resolve `trigger`/`triggers`, `condition`/`conditions`, `action`/`actions` for the automation; `platform`/`trigger` per trigger item; `service`/`action` per action item
    - When both the legacy and modern key are present for the same field, emit a warning Diagnostic and use the modern key
    - Produce the internal `RawAutomation` type (not exported from `types.ts`) that keeps YAML nodes for range extraction
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.9_

  - [x] 4.3 Implement Zod schema validation at the parsing boundary
    - `src/parse/schema.ts`: Zod schemas for the normalised shape; a failing automation yields error Diagnostics with `path` (and `range` when resolvable) and is excluded, while sibling automations still parse
    - Scope failures for malformed `entity_id` to the single construct: an empty list becomes an Opaque node with reason `invalid entity_id: empty list` for conditions and `no entity target` for actions; a non-string element becomes an Opaque node with reason `invalid entity_id: non-string element`, with the offending index in the Diagnostic path
    - Non-number `above`/`below` yields an error Diagnostic with `path`
    - _Requirements: 10.1, 10.2, 10.4, 10.6, 13.4_

  - [x] 4.4 Write unit tests for shape, normalisation and schema
    - Each input shape (list, single mapping, `automation:` key), empty/whitespace/comments-only/null document, Stub top-level and Stub `automation:` value, unrecognised scalar
    - Legacy-only, modern-only and both-keys-present (warning, modern wins) for every normalised field
    - A failing automation does not remove valid siblings; Zod path is reported; empty and non-string `entity_id` cases; non-number `above`/`below`
    - _Requirements: 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10, 7.1, 7.2, 7.3, 7.4, 7.5, 7.9, 10.1, 10.4, 10.6_

- [x] 5. Implement leaf helpers: durations, entity targets, domains
  - [x] 5.1 Implement duration conversion
    - `src/parse/durations.ts`: `convertDuration(value, range)` returning `{ ms }` or `{ opaqueReason, diagnostic? }`
    - Order: template check (`{{` or `{%`, reason `duration is a template`, no Diagnostic) before string formats; then number >= 0 as seconds; `HH:MM:SS[.mmm]`; two-part `A:B` as hours and minutes; mapping with only `days`, `hours`, `minutes`, `seconds`, `milliseconds` and non-negative number values
    - Negative number or mapping value gives reason `negative duration` with an error Diagnostic
    - Anything else (plain numeric string such as `"5"`, unknown mapping key, empty mapping, other types) gives reason `unrecognised duration format` with a warning Diagnostic and no error
    - Never evaluates a template and never throws
    - _Requirements: 8.3, 8.6, 10.5, 10.7, 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7, 14.8_

  - [x] 5.2 Write property test for duration conversion
    - **Property 7: Duration conversion is total and ordered correctly**
    - Generate values from all listed classes; assert each lands in exactly one class, template wins over format checks, negative gives an error Diagnostic, unrecognised gives a warning and no error, and nothing throws
    - **Validates: Requirements 10.5, 10.7, 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7, 14.8**

  - [x] 5.3 Write unit tests for duration conversion
    - Boundaries: `0`, `"00:00:00"`, `"01:30:00.250"`, `"1:30"` equals 90 minutes, `"5"` unrecognised, mapping with unknown key, empty mapping, boolean, null, template containing `{%`
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7_

  - [x] 5.4 Implement action entity target resolution
    - `src/parse/entities.ts`: `resolveEntityIds(actionNode)` reading `target.entity_id`, then `entity_id`, then `data.entity_id`, each a string or list of strings, de-duplicated keeping first occurrence
    - `area_id` or `device_id` in `target`, at the top level or in `data` gives an Opaque reason naming the unsupported target type, even when `entity_id` is present
    - No entity ID gives reason `no entity target`
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5_

  - [x] 5.5 Implement domain classification
    - `src/parse/domains.ts`: `ACTION_DOMAINS`, `RECOGNISED_SENSE_DOMAINS`, `checkEntityDomain(entityId, range)` returning a warning Diagnostic naming the unknown domain, and `classifyService(service)`
    - Services outside `light.*`, `switch.*`, `input_boolean.*`, `lock.lock`, `lock.unlock` become Opaque with a reason naming the service and without the unknown-domain warning; a service without `domain.service` form yields an error Diagnostic and an Opaque node
    - _Requirements: 8.5, 9.6, 9.7, 10.3_

  - [x] 5.6 Write unit tests for entities and domains
    - Union order, de-duplication, single string vs list, `area_id`/`device_id` in each location, `entity_id` plus `area_id` still opaque, no target
    - Recognised and unknown domains for sensing entity IDs, `climate.*`, `lock.open`, unknown service domain, malformed service name
    - _Requirements: 9.6, 9.7, 10.3, 13.1, 13.2, 13.3, 13.4_

- [x] 6. Checkpoint - Ensure all tests pass
  - Run `pnpm typecheck` and `pnpm test` from the repo root. Both must pass. Ask the user if questions arise.

  - [x] 6.1 Apply code review fixes to durations, entities and steering
    - `src/parse/durations.ts`: remove the try/catch around `convertDuration`; it only receives plain values and must not catch exceptions, so internal bugs stay visible to Property 2
    - Add this rule to `.kiro/steering/testing-and-security.md`: "Only parseAutomations may catch unexpected exceptions, and it reports them with INTERNAL_ERROR_PREFIX. No other function may catch an exception and turn it into a normal result or diagnostic. Expected failures are returned as values, not thrown."
    - Check Home Assistant `homeassistant/helpers/config_validation.py` (`time_period`, `time_period_str`, `time_period_seconds`, `entity_ids`, `comp_entity_ids`). If HA accepts a numeric string such as `"5"` as seconds, convert it to seconds. If HA accepts a negative string such as `"-00:00:05"`, treat it as a negative duration (error). If HA accepts comma-separated `entity_id` strings, split on commas and trim. Cite the exact function checked in a code comment and report the findings. Change nothing for a form HA does not accept
    - `src/parse/entities.ts`: a non-string element in an action's `entity_id` makes the action Opaque with reason `invalid entity_id: non-string element` (matching triggers and conditions) instead of being silently dropped
    - Add a note to task 9.1: a `use_blueprint` automation becomes Opaque with reason `blueprint automation, not expanded`
    - Update `requirements.md` for any rule that changes
    - Add unit tests for each change, then run `pnpm typecheck` and `pnpm test`
    - _Requirements: 6.3, 6.4, 13.1, 13.4, 14.1, 14.2, 14.3, 14.6_
  - [x] 6.2 Amend catch rule, fix rangeAtPath catch, handle entity_id all/none
    - Amend the steering rule in `.kiro/steering/testing-and-security.md`: catching is also allowed directly around a third-party library call that throws for an expected reason (for example the yaml library's `toJS` alias limit). Such a catch must report unexpected errors with `INTERNAL_ERROR_PREFIX`. The `yamlDocument.ts` catches then comply
    - `src/parse/schema.ts` `rangeAtPath`: if the lookup cannot throw, remove the catch. If a yaml library call inside it can throw, keep it under the library exception and add a comment naming the call
    - `entity_id: all` makes the construct Opaque with reason `entity_id: all, not expanded`; `entity_id: none` makes it Opaque with reason `no entity target`. Apply this to actions, triggers and conditions, update `requirements.md` and `design.md`, and add unit tests
    - Run `pnpm typecheck` and `pnpm test`
    - _Requirements: 6.3, 6.4, 9.3, 13.4_
- [x] 7. Implement trigger, condition and action mappers
  - [x] 7.1 Implement the trigger mapper
    - `src/parse/triggers.ts`: map `state` (entityIds as string or list, `from`, `to`, `for`) and `numeric_state` (`above`, `below`, `for`) to the frozen IR nodes, converting `for` through `convertDuration`
    - `template` and any other type become Opaque with a reason naming the type; every Opaque adds a `CoverageItem`, and a Stub in a mapped field makes the whole trigger Opaque with `value stubbed (<tag>)`
    - Emit unknown-domain warnings via `checkEntityDomain`; continue after unsupported constructs
    - Treat all values as data; never evaluate templates
    - _Requirements: 4.7, 4.8, 8.1, 8.2, 8.3, 8.13, 9.1, 9.2, 9.3, 9.4, 9.8, 10.3, 10.5, 10.7, 14.8_

  - [x] 7.2 Implement the condition mapper
    - `src/parse/conditions.ts`: map `state`, `numeric_state`, `and`, `or`, `not` recursively
    - For a list-form `entity_id` with more than one entity, produce an `and` of single-entity conditions with the same `state` or `above`/`below` values; for exactly one entity produce a plain condition with no `and` node
    - `choose`, `if`, `time`, `template` and unknown types become Opaque with a reason and a `CoverageItem`; a Stub in a mapped field makes the whole condition Opaque
    - Count constructs as written: a list-form `entity_id` condition is one Construct, the generated `and` and its children are not counted, each nested child of a written `and`/`or`/`not` is counted, each Opaque is counted once
    - _Requirements: 4.7, 8.4, 8.13, 8.14, 9.1, 9.3, 9.4, 9.8, 9.9, 10.3, 11.7, 11.8_

  - [x] 7.3 Write property test for list-form entity_id expansion
    - **Property 6: List-form entity_id expansion preserves coverage and semantics**
    - For N >= 1 generated entity IDs and both `state` and `numeric_state`: N = 1 gives a plain condition, N > 1 gives an `and` of N single-entity conditions with identical `state` or `above`/`below`, and in both cases the condition contributes exactly one Construct to `Coverage.total`
    - **Validates: Requirements 8.14, 9.10, 11.7**

  - [x] 7.4 Implement the action mapper
    - `src/parse/actions.ts`: map `light.*`, `switch.*`, `input_boolean.*`, `lock.lock`, `lock.unlock` to `ServiceAction` with `entityIds` from `resolveEntityIds`, and `delay` to `DelayAction` through `convertDuration`
    - Unsupported services, unsupported targets, no entity target, bad service names, template/negative/unrecognised delays, and Stubs in mapped fields become Opaque with a `CoverageItem` and a warning Diagnostic that the action is treated as a no-op
    - Continue with the remaining actions after any unsupported one
    - _Requirements: 4.7, 8.5, 8.6, 8.13, 9.1, 9.3, 9.5, 9.6, 9.7, 9.8, 10.3, 13.1, 13.3, 13.4, 13.5, 14.8_

  - [x] 7.5 Write unit tests for the trigger, condition and action mappers
    - Each supported type, `for` forms, `template` trigger Opaque reason, `choose`/`if`/`time` condition Opaque, nested `and`/`or`/`not`, Stub in a mapped field (`!secret` entity ID) yields `value stubbed (!secret)`, negative and template durations, unsupported service, `climate.*` without the unknown-domain warning, no-op warning on Opaque actions, `CoverageItem` for each Opaque
    - _Requirements: 4.7, 8.1, 8.2, 8.4, 8.5, 8.6, 9.1, 9.2, 9.3, 9.5, 9.6, 9.9, 10.5_

- [x] 8. Implement automation ids and coverage computation
  - [x] 8.1 Implement automation id handling
    - `src/parse/automationId.ts`: use `String(id)` when an `id` is present (a Stub `id` counts as missing), otherwise `automation-<n>` with the 1-based list position
    - Post-pass over all automations in list order: keep the first plain id, suffix later duplicates with `-2`, `-3`, ..., and add a warning Diagnostic with the SourceRange for each renamed automation
    - _Requirements: 4.9, 8.11, 8.12, 8.15_

  - [x] 8.2 Implement coverage computation
    - `src/parse/coverage.ts`: `computeCoverage(...)` producing `total` from Constructs as written (triggers, conditions including nested children, actions, plus one mode Construct per automation), `unsupported` as the list of Opaque items and approximated modes, and `supported = total - unsupported.length`
    - Mode counts as supported for `single`, `restart`, absent or stubbed-defaulted-to-`single`, and unsupported for `queued` and `parallel`
    - Zero automations give `total` 0
    - _Requirements: 8.8, 9.10, 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 11.9_

  - [x] 8.3 Write unit tests for ids and coverage
    - Numeric `id`, missing `id`, Stub `id`, duplicate ids (`-2`, `-3` order and warnings), coverage counts with a mix of supported and Opaque constructs, `queued`/`parallel` mode counted as unsupported, an all-supported input with an empty `unsupported` list, zero-automation input
    - _Requirements: 4.9, 8.11, 8.12, 8.15, 9.10, 11.2, 11.3, 11.5, 11.6, 11.9_

  - [x] 8.4 Apply review decisions to conditions, actions, coverage and ids
    - Move the generated-`and` marker from the module-level `WeakSet` in `conditions.ts` onto `ParseCtx` so no module-level state remains (Req 6.4); update `countConditionConstructs`, `coverage.ts` and their tests accordingly
    - Accept the `computeCoverage(automations, CoverageItem[])` signature and update `design.md`
    - Accept the extra Opaque cases in `mapTrigger`/`mapCondition` (invalid `from`/`to` or `above`/`below`, missing `entity_id`, `attribute`/`for` on `state` conditions, `attribute`/`value_template` on `numeric_state` conditions, `numeric_state` with neither `above` nor `below`) and list them in `requirements.md`
    - `choose` and `if` are Home Assistant actions, not conditions: fix Req 9.9 in `requirements.md`. In `actions.ts` an action whose type key is not supported (`choose`, `if`, `repeat`, `wait_for_trigger`, `wait_template`, `event`, `scene`, `stop`, `variables`, `parallel`, `sequence`, or any other) becomes Opaque with reason `unsupported action type: <key>`. A condition item with no `condition` key keeps `condition without a type`
    - Duplicate ids: ids written in the YAML are always kept. A renamed duplicate takes the next free suffix that no other automation uses. Example: `a, a, a-2` becomes `a, a-3, a-2`. Update the unit test
    - Run `pnpm typecheck` and `pnpm test`
    - _Requirements: 6.4, 8.15, 9.3, 9.9, 11.2, 11.7_
- [x] 9. Assemble automations and wire the parser
  - [x] 9.1 Implement automation assembly
    - `src/parse/automation.ts`: build one `Automation` from a `RawAutomation`: `id`, `alias` (omit when a Stub), `mode` (`single` or `restart` as given; `queued`/`parallel` set `modeApproximated` with an "approximated as single" Diagnostic and a `CoverageItem` using the mode value's range; absent gives `single`; a Stub mode gives `single` with a warning), and the mapped triggers, conditions and actions
    - A Stub list item becomes one Automation with a single Opaque `value stubbed (<tag>)` in each of `triggers`, `conditions` and `actions`, `mode: "single"`, and an id derived from its position
    - A Stub as a whole `triggers`, `conditions` or `actions` value becomes a one-element list holding one Opaque `value stubbed (<tag>)`
    - A `use_blueprint` automation becomes Opaque with reason `blueprint automation, not expanded` (Req 8.16), with a `CoverageItem`; the blueprint is never expanded
    - _Requirements: 4.7, 4.8, 4.10, 4.11, 8.7, 8.8, 8.9, 8.10, 8.11, 8.12, 9.3_

  - [x] 9.2 Implement the `parseAutomations` orchestrator and export
    - Replace the placeholder in `src/parse/index.ts`: size cap, YAML load, shape detection, per-automation normalise, Zod, assemble, id de-duplication pass, coverage, in a single top-level `try/catch` that converts any internal error into an error Diagnostic starting with `internal parser error` and returns an IR
    - Share no module-level state between calls; use no `Date.now()`, no `Math.random()`, no filesystem, environment or network access
    - Add `packages/engine/src/index.ts` re-exporting `parseAutomations`
    - Run `pnpm typecheck` to confirm the new files type-check under the root `tsconfig.json`
    - _Requirements: 1.1, 1.2, 1.3, 2.1, 2.5, 6.1, 6.2, 6.3, 6.4, 8.13, 10.4, 12.1_

  - [x] 9.3 Write property test for never throwing and unit test for internal errors
    - **Property 2: Parser never throws, never hits an internal error, and every diagnostic has a message**
    - For arbitrary strings (including non-YAML text and YAML-ish fragments): no throw, every Diagnostic has a non-empty `message`, and no Diagnostic message starts with `internal parser error`
    - Separate unit test for Req 6.2: use `vi.mock` to make an internal module (for example `shape.ts`) throw, then assert the IR is returned and contains an error Diagnostic whose message starts with `internal parser error`
    - **Validates: Requirements 6.1, 6.2, 6.3**

  - [x] 9.4 Write property test for determinism
    - **Property 3: Parsing is deterministic**
    - For arbitrary strings, two calls return deeply equal IR values
    - **Validates: Requirements 6.4**

  - [x] 9.5 Write property test for the coverage invariant
    - **Property 4: Coverage invariant**
    - For arbitrary strings and for generated automation YAML: `total - supported === unsupported.length`, `supported <= total`, and `unsupported.length` equals the number of Opaque nodes across all automations plus the number of automations with `modeApproximated === true`
    - **Validates: Requirements 11.1, 11.2, 11.3, 11.4, 11.8, 11.9**

  - [x] 9.6 Write property test for the size cap boundary
    - **Property 5: Size cap boundary**
    - For strings at or below the cap, no size-cap Diagnostic appears and the YAML layer is called; for strings above the cap, the IR has zero automations and an error Diagnostic stating the cap and actual size in bytes, and the YAML layer is not called (use `vi.mock` of `yamlDocument.ts` as a spy)
    - Include boundary cases at exactly the cap and cap plus one byte, with multi-byte characters
    - **Validates: Requirements 2.1, 2.2, 2.5**

  - [x] 9.7 Write property test for legacy and modern syntax equivalence
    - **Property 1: Legacy and modern syntax parse identically**
    - Generator covers the Supported_Subset (state and numeric_state triggers, state/numeric_state/and/or/not conditions including list-form `entity_id`, light/switch/input_boolean/lock service actions, delay actions, `single`/`restart` modes) and renders each automation in both Legacy_Syntax and Modern_Syntax with the same entity lists
    - Parse both, strip all `range` fields, assert deep equality; at least 100 runs; seed printed on failure
    - **Validates: Requirements 7.6, 7.7, 7.8, 7.10**

  - [x] 9.8 Write integration unit tests for end-to-end parsing
    - Empty and comments-only input, single mapping, `automation:` key, Stub list item, Stub whole `actions` list, `queued` mode coverage item, one invalid automation alongside a valid one, mixed legacy and modern syntax, Stub `!include` as `automation:` value
    - _Requirements: 1.5, 1.6, 1.7, 1.9, 1.10, 4.10, 4.11, 4.12, 8.8, 10.4_

  - [x] 9.9 Add the Hollow House acceptance test as pending
    - Add `packages/engine/test/parse/hollowHouse.test.ts` with the Req 3.1 and 3.2 checks (12 to 25 automations, zero error Diagnostics) declared with `it.skip` or `it.todo`
    - Add a clear comment that the fixture is authored in milestone P0-11 and the test must be enabled then; do not create or fabricate the fixture
    - Do not record a parse-time target; parse time is measured after implementation
    - _Requirements: 3.1, 3.2, 3.3_

- [x] 10. Final checkpoint - Ensure all tests pass
  - Run `pnpm typecheck` and `pnpm test` from the repo root. Both must pass, with only the Hollow House test reported as skipped or todo. Ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for faster MVP.
- Each task references specific requirements for traceability.
- `packages/engine/src/types.ts` is frozen; no task changes it. Internal types (`RawAutomation`, `ParseCtx`, `Shape`) live in `src/parse/`.
- Dependency versions are chosen and pinned at install time in task 1.1.
- Property tests validate universal correctness properties; unit tests validate specific examples and edge cases.
- Requirement 3.1 stays pending until the Hollow House fixture exists (milestone P0-11).
- Requirement 12.3 (upload control) belongs to the web app spec and has no task here.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["2.1"] },
    { "id": 3, "tasks": ["2.2", "2.4"] },
    { "id": 4, "tasks": ["2.3", "2.5", "2.6"] },
    { "id": 5, "tasks": ["2.7"] },
    { "id": 6, "tasks": ["3"] },
    { "id": 7, "tasks": ["4.1", "4.2", "4.3", "5.1", "5.4", "5.5"] },
    { "id": 8, "tasks": ["4.4", "5.2", "5.3", "5.6"] },
    { "id": 9, "tasks": ["6", "6.1"] },
    { "id": 10, "tasks": ["7.1", "7.2", "7.4"] },
    { "id": 11, "tasks": ["7.3", "7.5", "8.1", "8.2"] },
    { "id": 12, "tasks": ["8.3", "9.1"] },
    { "id": 13, "tasks": ["9.2"] },
    { "id": 14, "tasks": ["9.3", "9.4", "9.5", "9.6", "9.7", "9.8", "9.9"] },
    { "id": 15, "tasks": ["10"] }
  ]
}
```

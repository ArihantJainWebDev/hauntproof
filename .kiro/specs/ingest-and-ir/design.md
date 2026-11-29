# Design Document

## Overview

The Parser is the single entry point that turns Home Assistant automation YAML text into the frozen `IR` type (`packages/engine/src/types.ts`). It lives in `@hauntproof/engine`, runs synchronously, never throws, and never touches the DOM, network, filesystem, environment, `Date.now()` or `Math.random()`.

Public API (new file `packages/engine/src/parse/index.ts`, re-exported from `packages/engine/src/index.ts`):

```ts
export function parseAutomations(text: string): IR;
```

This is the only exported function for this feature. Everything else in `src/parse/**` is internal.

## Architecture

```mermaid
flowchart TD
  A[Input_Text: string] --> B[Size_Cap check\nTextEncoder byte length]
  B -->|too big| Z1[IR: 0 automations + error Diagnostic]
  B -->|ok| C["yaml.parseDocument\nLineCounter, maxAliasCount=100,\ncustom tags -> Stub"]
  C -->|alias limit exceeded| Z2[error Diagnostic + IR without throwing]
  C --> D[Shape detection\nlist / single mapping / automation: key]
  D -->|no shape matches| Z3[IR: 0 automations + error Diagnostic]
  D -->|empty/whitespace/comments/null doc| Z4[IR: 0 automations + info Diagnostic]
  D -->|top value or automation: value is Stub| Z5[IR: 0 automations + info Diagnostic]
  D --> E[For each list item: normalise legacy/modern keys]
  E --> F[Zod schema validation per automation]
  F -->|fails| G[error Diagnostic with path; skip automation]
  F -->|passes| H[Map to Automation IR node]
  H --> H1[Triggers]
  H --> H2[Conditions incl. entity_id list expansion]
  H --> H3[Actions incl. entity target resolution]
  H --> H4[mode / id / alias resolution]
  H1 & H2 & H3 & H4 --> I[Opaque_Node + CoverageItem for unsupported constructs]
  I --> J[Duplicate-id renaming pass across all automations]
  J --> K[Coverage computation: total / supported / unsupported]
  K --> L[IR: automations, coverage, diagnostics]
```

All steps are pure, synchronous functions over immutable inputs. The YAML document (with its `LineCounter`) is threaded through every mapping step so every IR node and Diagnostic can carry a `SourceRange`.

## Components and Interfaces

Module layout under `packages/engine/src/parse/`:

| Module | Responsibility |
|---|---|
| `index.ts` | `parseAutomations(text): IR`. Orchestrates the pipeline in a single `try/catch` so any internal error becomes an error `Diagnostic` whose message starts with the fixed marker `internal parser error` (Req 6.2) instead of a throw. The marker is exported as the internal constant `INTERNAL_ERROR_PREFIX = "internal parser error"` from `diagnostics.ts` so tests can match it. |
| `sizeCap.ts` | `checkSizeCap(text): Diagnostic \| undefined`. `TextEncoder().encode(text).length` vs `SIZE_CAP_BYTES = 2_097_152`, run before any YAML call (Req 2.1, 2.5). |
| `yamlDocument.ts` | Wraps `parseDocument(text, { customTags, maxAliasCount: 100, lineCounter })`. Defines the custom tag resolvers for `!secret`, `!include`, `!include_dir_*` (matched by prefix), `!input`, `!env_var`, each producing a `Stub` node tagged with the matched tag name and range, and never touching disk/env (Req 4). Unknown non-standard tags get a warning Diagnostic and are treated as their underlying data (Req 4.6). `!include_dir_*` tags of any suffix (`!include_dir_list`, `!include_dir_named`, `!include_dir_merge_list`, `!include_dir_merge_named`, others) must become a Stub with the real tag name and the Req 4.2 "stubbed" Diagnostic, never the Req 4.6 unknown-tag warning (see "To verify during implementation"). Surfaces `yaml` library errors/warnings as position-carrying Diagnostics (Req 5) and alias-limit-exceeded as an error Diagnostic (Req 2.4). |
| `shape.ts` | Classifies the parsed `Document`'s root value into one of: `list`, `single-mapping`, `automation-key`, `stub` (top-level or `automation:` value), `empty` (null doc / blank / comments-only), `unrecognised`. Implements Req 1.4–1.10. |
| `normalise.ts` | Per raw automation mapping node: resolves `trigger`/`triggers`, `platform`/`trigger` (per trigger item), `condition`/`conditions`, `action`/`actions`, `service`/`action` (per action item). Emits a warning Diagnostic when both legacy and modern keys are present for the same field and prefers the modern key (Req 7.9). Produces a normalised, syntax-shape-independent intermediate (an internal `RawAutomation` type, not exported from `types.ts`). |
| `schema.ts` | Zod schemas for the normalised shape, used only to catch structurally malformed automations early (Req 10.1, 10.2, 10.4) — e.g. wrong types for keys the mapping step needs (list vs scalar is tolerated per Req 8.1; only true schema violations such as a non-object automation item fail here). A failing automation yields an error `Diagnostic` with a Zod `path` and is excluded from `IR.automations`, while sibling automations still parse (Req 10.4). |
| `durations.ts` | `convertDuration(value, range): { ms: number } \| { opaqueReason: string; diagnostic?: Diagnostic }`. Implements Req 14 in order: template check (14.5) before format checks (14.1–14.4), then negative (14.6), then unrecognised (14.7). Diagnostics: a template returns Opaque `duration is a template` with no Diagnostic of its own; a negative value returns Opaque `negative duration` with an **error** Diagnostic (Req 10.5, 14.6); a numeric string such as `"5"` is seconds and a leading `-` on a string duration (`"-00:00:05"`, `"-5"`) is negative (HA `time_period_seconds`, `time_period_str`); `convertDuration` has no try/catch; an unrecognised format (unknown mapping key, empty mapping, any other value type) returns Opaque `unrecognised duration format` with a **warning** Diagnostic and no error Diagnostic (Req 10.7, 14.7). |
| `entities.ts` | `resolveEntityIds(actionNode): { entityIds: string[] } \| { opaqueReason: string }`. Implements Req 13: union order `target.entity_id` → `entity_id` → `data.entity_id`, de-duplicated keeping first occurrence; `area_id`/`device_id` anywhere in `target`, top level, or `data` → opaque reason naming the unsupported target type; a non-string `entity_id` element or scalar → opaque reason `invalid entity_id: non-string element` (Req 13.6); a scalar string equal to `all` after lower-casing (HA `comp_entity_ids`, no strip) in any source → opaque reason `entity_id: all, not expanded` (checked before the non-string rule); `none` contributes no IDs; otherwise zero entity IDs → opaque reason `no entity target` (Req 13.7). Exports `entityMatchKeyword`. A top-level string is split on commas and trimmed (HA `cv.entity_ids`/`_entity_ids`); the same split is applied in `schema.ts` `validateEntityId`. |
| `domains.ts` | Constants: `ACTION_DOMAINS = {light, switch, input_boolean, lock}`, `RECOGNISED_SENSE_DOMAINS = {binary_sensor, sensor, input_number, person, group}`. `checkEntityDomain(entityId, range): Diagnostic \| undefined` for Req 10.3. `classifyService(service): {domain, service} \| opaque-reason` for Req 9.6/9.7. |
| `triggers.ts`, `conditions.ts`, `actions.ts` | Map one normalised trigger/condition/action node to the matching frozen IR node (`Trigger`, `Condition`, `Action`) or to an `Opaque` node, each returning any `CoverageItem`/`Diagnostic` side effects via a small internal accumulator object threaded through the call (no global/module state, so repeated calls are independent — supports Req 6.4 determinism). `conditions.ts` implements the Req 8.14 list-`entity_id` expansion into a synthetic `and` of single-entity conditions (or a plain condition for a one-element list), and Req 9 opaque handling for `time`/`template` and unknown condition types and the extra Opaque cases of Req 9.11; `actions.ts` makes any action without a supported type key (`choose`, `if`, `repeat`, ...) Opaque with reason `unsupported action type: <key>` (Req 9.12). The generated-`and` marker is `ctx.expandedAnds`, so no module-level state exists. |
| `automationId.ts` | Implements Req 8.11, 8.12 (id derivation) and the post-pass for Req 8.15 (duplicate id renaming with a warning Diagnostic per renamed automation, applied once per parse after all automations are mapped). Ids written in the YAML are always kept; a renamed duplicate, or a derived id equal to a written id, takes the smallest suffix `-2`, `-3`, … that no other automation uses, so `a, a, a-2` becomes `a, a-3, a-2`. `IdCarrier.derived` marks derived ids. |
| `stubs.ts` | Shared helper `isStub(node): node is Stub` and the Req 4.7 rule: if a Stub occupies a position the mapper needs to turn into a concrete IR value, the whole owning trigger/condition/action becomes `Opaque` with reason `` `value stubbed (<tag>)` ``. |
| `coverage.ts` | `computeCoverage(automations, unsupported: CoverageItem[], ctx: ParseCtx): Coverage`. `total` is counted from the automations; `unsupported` is the CoverageItem list the mappers recorded (so the count of Opaque nodes and approximated modes is its length); `ctx` supplies the generated-`and` marker (`ctx.expandedAnds`) needed to count a list-form condition as one Construct. Implements Req 11's construct-counting rules exactly (see Data Models below). |
| `diagnostics.ts` | Small constructors (`err`, `warn`, `info`) to keep every Diagnostic's `message` non-empty and consistently worded (Req 6.3). |

### Internal accumulator (not exported from `types.ts`)

```ts
// packages/engine/src/parse/context.ts (internal only)
interface ParseCtx {
  diagnostics: Diagnostic[];
  unsupported: CoverageItem[]; // becomes Coverage.unsupported
  totalConstructs: number;
  supportedConstructs: number;
  expandedAnds: WeakSet<object>; // 'and' nodes generated by Req 8.14 expansion; not Constructs (Req 11.7)
}
```

Every mapping function takes `(node, ctx, automationId)` and mutates `ctx` by appending; `parseAutomations` owns the single `ctx` instance for one call, so two calls never share state (Req 6.4).

## Data Models

No new types are added to `packages/engine/src/types.ts`. The design uses the frozen types as-is: `IR`, `Automation`, `Trigger` (`StateTrigger`, `NumericStateTrigger`, `Opaque`), `Condition` (`StateCondition`, `NumericStateCondition`, `and`/`or`/`not`, `Opaque`), `Action` (`ServiceAction`, `DelayAction`, `Opaque`), `Stub`, `Coverage`, `CoverageItem`, `Diagnostic`, `SourceRange`, `Duration`.

Internal-only types (defined in `src/parse/`, never exported from `types.ts`):

- `RawAutomation`: the post-normalisation, pre-Zod shape (`triggers: unknown[]`, `conditions: unknown[]`, `actions: unknown[]`, `mode?: unknown`, `id?: unknown`, `alias?: unknown`, each carrying its YAML node for range extraction).
- `ParseCtx`: shown above.
- `Shape`: `"list" | "single-mapping" | "automation-key" | "stub" | "empty" | "unrecognised"`.

### Construct counting (Req 11, Glossary "Construct")

`Coverage.total` for one automation = `triggers.length + conditions.length (flattened, including every nested child of a written and/or/not) + actions.length + 1 (mode)`, where:

- A list-form `entity_id` state/numeric_state condition is **one** construct, regardless of expansion (Req 8.14, 9.10, 11.7). The synthetic `and` node and its generated single-entity children are **not** counted.
- An `Opaque` node (trigger, condition — including a nested child that is itself opaque, or action) is one construct (Req 11.8).
- The mode is one construct: supported (`single`, `restart`, absent, or a stubbed mode defaulted to `single`) or unsupported (`queued`, `parallel`) (Req 11.9).

`Coverage.supported = Coverage.total - Coverage.unsupported.length` (Req 11.3), and `Coverage.unsupported.length` = number of `Opaque` nodes across all automations + number of automations with `modeApproximated === true` (Req 9.10).

### Design decision (not in requirements): Stub as one list item, or as a whole triggers/conditions/actions list

Status: accepted by user.

Requirements 1.10 and 4.7–4.12 cover a Stub as the *whole* automation list, or inside *one field* of a trigger/condition/action. They do not say what happens when:

(a) one item of the top-level automation list is itself a Stub (e.g. `- !include one.yaml`), or
(b) the whole `triggers:`/`conditions:`/`actions:` list of one automation is a Stub.

**Decision:** treat both the same way as Req 4.7 treats a Stub inside a construct field: the smallest enclosing unit becomes `Opaque` rather than being dropped or erroring.

- (a) A Stub list item becomes one `Automation` whose `triggers`, `conditions`, and `actions` are each a single-element array containing one `Opaque` node with reason `` `value stubbed (<tag>)` ``, `mode: "single"`, and `id` derived per Req 8.12 from its list position. It still counts toward `IR.automations` and contributes to `Coverage.total`/`unsupported` like any automation with one opaque trigger/condition/action. Rationale: Req 1.9/1.10 only special-case a Stub at the *whole-document* or *whole-automation-list* level; a Stub automation mixed in with real automations should not silently vanish (that would make `Coverage.total` and the automation count misleading) and should not error either, because a Stub is explicitly a "this value was not inlined" marker (Req 4.2), not malformed input. Treating it as one maximally-opaque automation is the conservative, information-preserving choice and reuses the existing Req 4.7 pattern instead of inventing a new one.
- (b) A Stub as the whole `triggers`/`conditions`/`actions` value is treated as that list being exactly `[Opaque{reason: "value stubbed (<tag>)"}]` — one opaque construct in that slot — rather than zero constructs. Rationale: same as above; Req 11.2 counts constructs "as the user wrote it", and a stubbed list is one written construct, consistent with how a stubbed single field already becomes one opaque construct under Req 4.7.

Both cases add the Req 4.2 "stubbed" Diagnostic plus the Req 4.7-style opaque Diagnostic, and add one `CoverageItem` each via Req 9.3.

### Design decision (not in requirements): empty `entity_id` list, or a non-string list element

Status: accepted by user.

Requirements 8.14 (conditions) and 13.1 (action entity targets) do not define behaviour for an empty `entity_id` list (`entity_id: []`) or a list containing a non-string element (e.g. `entity_id: [light.a, 42]`).

**Decision:**

- **`all` / `none`** (scalar string, lower-cased, not stripped, per HA `comp_entity_ids`) → the construct becomes `Opaque` with reason `entity_id: all, not expanded` / `no entity target`. Actions: no Diagnostic (HA accepts both in action targets, same as an empty list). Triggers and conditions: an error Diagnostic with `path`, same as an empty list, because HA validates their `entity_id` with `entity_ids_or_uuids`, which rejects both words (Req 13.7).
- **Empty list** → treated as "no entity target" for actions (reuses Req 13.4's existing `Opaque` reason `no entity target`), and for conditions as a schema failure on that condition under Req 10.1 (a `state`/`numeric_state` condition with zero entities is structurally invalid — there is nothing to expand into Req 8.14's `and`, and no plain single-entity form either), reported with an error Diagnostic and a `path`, with the condition's owning automation still subject to Req 10.4 (sibling automations unaffected; the condition's owning *construct* becomes an `Opaque` node with reason `invalid entity_id: empty list` so the automation itself is not dropped — the Zod schema failure is scoped to the single trigger/condition/action node, not to the whole automation).
- **Non-string element (actions)** → `resolveEntityIds` returns `opaqueReason: "invalid entity_id: non-string element"` instead of dropping the element (Req 13.6), matching triggers and conditions.
- **Non-string element** → Zod schema validation (`z.string()` per array element) rejects the array at that path, producing an error Diagnostic with the path identifying the offending index (Req 10.1), and the owning trigger/condition/action becomes `Opaque` with reason `invalid entity_id: non-string element`, same scoping as above.

Rationale: Req 10.1 already defines "schema validation failure → error Diagnostic with path", so routing both malformed-list cases through the existing schema-failure path is the smallest conservative extension, and scoping the failure to the single construct (rather than the whole automation) is consistent with Req 9.8 ("an unsupported construct does not stop parsing of the rest of the automation").

## Error Handling

- **Single top-level `try/catch`** in `parseAutomations`: any uncaught internal error (e.g. a defensive assertion) is converted to an error `Diagnostic` whose message is `"internal parser error: <message>"`. The fixed prefix `internal parser error` is the stable, testable marker (`INTERNAL_ERROR_PREFIX`), and no other Diagnostic may use it. The catch returns an `IR` with whatever automations were already built, or zero if the error occurred before any automation was mapped (Req 6.1, 6.2).
- **YAML-level errors** (syntax errors, alias-limit exceeded) come from the `yaml` library's `document.errors`/`document.warnings` and are mapped 1:1 to Diagnostics with `SourceRange` from `LineCounter` positions (Req 5.1–5.3, 2.4). Parsing continues with whatever partial document `yaml` produced; `yaml`'s own error recovery determines which automations, if any, remain parseable.
- **Schema errors** (Zod) are caught per-automation; one failing automation does not stop the others (Req 10.4). The `ZodError` is translated to one or more Diagnostics with `path` set to the Zod issue path translated into the `Diagnostic.path` shape, and `range` taken from the YAML node at that path when the node is resolvable.
- **Duration errors**: a negative Duration_Value is an error Diagnostic (Req 10.5, 14.6); an unrecognised Duration_Value is a warning Diagnostic, never an error (Req 10.7, 14.7); a template Duration_Value adds no Diagnostic of its own (Req 14.5). All three yield an `Opaque` node for the owning trigger or action.
- **Size cap and alias limit** are hard stops before/during YAML parsing respectively; both return normally (no throw) with an `IR` of zero automations (size cap) or whatever the `yaml` library produced before it hit the alias limit (Req 2.1, 2.4).
- Every Diagnostic constructor requires a non-empty `message` string (enforced by the `diagnostics.ts` constructors' types), satisfying Req 6.3 structurally rather than by runtime check alone.

## To verify during implementation

- **`!include_dir_*` matching in `yaml` customTags.** Check whether the `yaml` library's `customTags` can match a tag by prefix, so that `!include_dir_list`, `!include_dir_named`, `!include_dir_merge_list`, `!include_dir_merge_named` and any other suffix are all caught. If prefix matching is not possible, catch these tags in the unknown-tag path (the library's tag-resolution warning) and still convert them into a Stub that carries the real tag name, with the Req 4.2 "stubbed" Diagnostic and not the Req 4.6 unknown-tag warning. Add a unit test per suffix named above plus one arbitrary suffix.

## Testing Strategy

**Dev dependencies to add** (none currently present beyond the root `typescript` devDependency and `packages/engine`'s placeholder `node --test` script): `yaml` (eemeli), `zod`, `fast-check`, and `vitest` (plus `@vitest/*` as vitest itself requires) as dependencies/devDependencies of `packages/engine`. The existing `node --test` script and `test/placeholder.test.mjs` are replaced by a Vitest config and test suite per `.kiro/steering/testing-and-security.md`. No specific versions are pinned here; the implementation task pins exact versions in `package.json`/the lockfile per the "minimal dependency set, versions pinned" steering rule.

**Unit tests** (Vitest), one file per module in `src/parse/`, covering concrete examples and edge cases called out in requirements: each input shape (Req 1.5–1.10), size cap boundary (exactly at cap vs. one byte over, Req 2.1–2.2), each custom tag (Req 4), YAML syntax error position (Req 5), each duration format and its boundary (Req 14.1–14.7, including the `A:B` hours:minutes interpretation and the template-before-format-check ordering), entity-target union/order/dedup and `area_id`/`device_id`/no-target opaque cases (Req 13), duplicate-id suffixing order (Req 8.15), the two "Design decision" cases above, and recognised-vs-unknown entity domains (Req 10.3).

**Property-based tests** (fast-check inside Vitest, `fast-check` per steering, minimum 100 runs each, seed printed on failure per steering's "Seed logging" rule).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system—essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Legacy and modern syntax parse identically

For any automation generator restricted to the Supported_Subset (including state/numeric_state conditions with a list-form `entity_id`), rendering it in Legacy_Syntax and in Modern_Syntax and parsing both SHALL produce deeply equal `IR.automations[i]` values after removing all `range` fields from both.

**Validates: Requirements 7.6, 7.7, 7.8, 7.10**

### Property 2: Parser never throws, never hits an internal error, and every diagnostic has a message

For any string, including arbitrary non-YAML text, calling `parseAutomations` SHALL return an `IR` value without throwing, every `Diagnostic` in the result SHALL have a non-empty `message`, and no `Diagnostic` message SHALL start with `internal parser error`. Because the top-level catch converts internal exceptions into such a Diagnostic (Req 6.2), this last clause makes an internal exception fail the property with a shrunk counterexample instead of being hidden. Req 6.2 itself (conversion of an internal error into a Diagnostic) is covered by a separate unit test that forces an internal failure and asserts the marker is present.

**Validates: Requirements 6.1, 6.2, 6.3**

### Property 3: Parsing is deterministic

For any string, calling `parseAutomations` twice on the same input SHALL return deeply equal `IR` values.

**Validates: Requirements 6.4**

### Property 4: Coverage invariant

For any string, the resulting `IR.coverage` SHALL satisfy `coverage.total - coverage.supported === coverage.unsupported.length`, `coverage.supported <= coverage.total`, and `coverage.unsupported.length` SHALL equal the number of `Opaque` nodes across all automations plus the number of automations with `modeApproximated === true`.

**Validates: Requirements 11.1, 11.2, 11.3, 11.4, 11.8, 11.9**

### Property 5: Size cap boundary

For any string whose UTF-8 byte length is at most the Size_Cap, `parseAutomations` SHALL attempt to parse it (SHALL NOT return the size-cap error Diagnostic); for any string whose UTF-8 byte length exceeds the Size_Cap, `parseAutomations` SHALL return an `IR` with zero automations and an error Diagnostic stating the Size_Cap and the actual size in bytes, without calling into the YAML library.

**Validates: Requirements 2.1, 2.2, 2.5**

### Property 6: List-form entity_id expansion preserves coverage and semantics

For any state or numeric_state condition with a list of N entity IDs (N >= 1) rendered with that list, parsing SHALL produce: a plain single-entity condition when N = 1, or an `and` of N single-entity conditions each carrying the same `state` (or `above`/`below`) values when N > 1; and in both cases the condition SHALL count as exactly one Construct in `Coverage.total`.

**Validates: Requirements 8.14, 9.10, 11.7**

### Property 7: Duration conversion is total and ordered correctly

For any Duration_Value drawn from {non-negative number, `HH:MM:SS[.mmm]` string, `A:B` string, a days/hours/minutes/seconds/milliseconds mapping, a template string containing `{{` or `{%`, a negative number or mapping value, or an arbitrary unrecognised value}, `convertDuration` SHALL classify it into exactly one of: a millisecond value, a template-opaque result (checked before any format check), a negative-duration-opaque result (reason `negative duration`) with an error Diagnostic, or an unrecognised-format-opaque result (reason `unrecognised duration format`) with a warning Diagnostic and no error Diagnostic (including unknown mapping keys, the empty mapping, and other value types). The template case carries no Diagnostic of its own. Every input falls in exactly one class, with no throw.

**Validates: Requirements 10.5, 10.7, 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7, 14.8**

Each property test is implemented as a single fast-check-based Vitest test, configured for at least 100 runs, tagged with a comment in the form `Feature: ingest-and-ir, Property {number}: {property text}`, and prints the fast-check seed on failure.

---

Reviewed against `requirements.md`; ready for user review.

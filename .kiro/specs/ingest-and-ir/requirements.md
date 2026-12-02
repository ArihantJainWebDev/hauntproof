# Requirements Document

## Introduction

The ingest-and-ir feature turns Home Assistant automation YAML text into the typed intermediate representation (IR) that the rest of the Hauntproof engine consumes. It covers the Parser in `@hauntproof/engine` only: loading text, size and alias limits, custom-tag stubbing, normalising legacy and modern syntax, mapping the P0 supported subset to IR nodes, representing unsupported constructs as opaque nodes, and reporting diagnostics and coverage.

Sources: `docs/planning/02_FINAL_PRODUCT_REQUIREMENTS.md` §4 (MWP-1, MWP-2) and §5 (REQ-P1, REQ-P2); `docs/planning/03_FINAL_TECHNICAL_ARCHITECTURE.md` §3.1 and §5; `docs/planning/07_TESTING_AND_VALIDATION_PLAN.md` §2 (PB-1, PB-2); `.kiro/steering/*.md`.

Constraints:
- All output types are the frozen types in `packages/engine/src/types.ts`. This spec does not change them. Where a requirement seems to need a type change, it is recorded under Open Questions.
- The Parser supports a defined subset of Home Assistant automation syntax. It does not claim full Home Assistant compatibility.
- Out of scope: the temporal simulator, the environment model, the explorer, the EARS house-spec parser, and the web UI (including the upload control and the coverage panel rendering).
- The "Hollow House" fixture is authored in a later milestone (P0-11). Requirement 3.1 depends on that fixture being present and stays pending until then (Requirement 3.3).
- This spec sets no parse-time target. Parse time on the Hollow House fixture is measured and recorded after implementation, not specified now.
- Criteria labelled "Hauntproof addition, not from HA docs" (Requirements 4.6 and 7.9) are behaviours chosen by Hauntproof to keep the Parser total. Home Assistant documentation does not define them.

## Glossary

- **Parser**: The component in `@hauntproof/engine` that converts YAML text into an IR value and Diagnostics. Pure TypeScript with no DOM, no network, no `Date.now()` and no `Math.random()`.
- **IR**: The `IR` type in `packages/engine/src/types.ts`: `automations`, `coverage` and `diagnostics`.
- **Automation**: The `Automation` IR node, with `id`, optional `alias`, `mode`, optional `modeApproximated`, `triggers`, `conditions`, `actions` and optional `range`.
- **Diagnostic**: The `Diagnostic` type: `severity`, `message`, optional `suggestion`, optional `range`, optional `path`.
- **SourceRange**: The `SourceRange` type: 1-based `line` and `col` start and end positions, produced from the YAML `LineCounter`.
- **Stub**: The `Stub` value (`kind: "stub"`, `tag`, optional `range`) that replaces the value of a custom YAML tag.
- **Opaque_Node**: The `Opaque` value (`kind: "opaque"`, `reason`, optional `range`) that represents a construct outside the supported subset.
- **Coverage**: The `Coverage` type: `supported`, `total` and `unsupported` (a list of `CoverageItem`).
- **CoverageItem**: The `CoverageItem` type: `automationId`, `reason`, optional `range`.
- **Construct**: One countable unit of an Automation, counted as the user wrote it. The Constructs of an Automation are: each trigger; each condition as written, including every nested child of a written `and`, `or` or `not` condition; each action; and one mode construct for the Automation itself. A list-form `entity_id` condition is one Construct. The `and` node and the single-entity children that Requirement 8.14 generates from it are not Constructs. An Opaque_Node is one Construct.
- **Supported_Subset**: The P0 constructs listed in Requirement 8: state and numeric_state triggers; state, numeric_state, and, or and not conditions; light.*, switch.*, input_boolean.*, lock.lock, lock.unlock and fixed delay actions; single and restart modes.
- **Legacy_Syntax**: Keys `trigger:` with `platform:`, `service:`, `condition:` as a list key, and `action:` as the action list.
- **Modern_Syntax**: Keys `triggers:` with `trigger:` inside each item, `actions:` with `action:` inside each item, and `conditions:`.
- **Custom_Tag**: One of `!secret`, `!include`, `!include_dir_*` (any tag whose name begins with `!include_dir_`), `!input`, `!env_var`.
- **Input_Text**: The string passed to the Parser. The engine receives text only and never reads files.
- **Size_Cap**: The maximum Input_Text size accepted by the Parser: 2,097,152 bytes of UTF-8, measured with `TextEncoder` on the Input_Text.
- **Alias_Limit**: The explicit `maxAliasCount` value of 100 passed to the `yaml` library.
- **Entity_Target**: The entity IDs an action addresses, read from `target.entity_id`, `entity_id` and `data.entity_id` (Requirement 13).
- **Duration_Value**: A YAML value used for `for:` or `delay:` (Requirement 14).
- **Recognised_Entity_Domain**: An entity ID domain (the part before the first `.`) that is one of `light`, `switch`, `input_boolean`, `lock` (domains that actions address) or `binary_sensor`, `sensor`, `input_number`, `person`, `group` (domains that triggers and conditions sense). Any other entity ID domain is an unknown domain.

## Requirements

### Requirement 1: Load automation YAML locally

**User Story:** As a Home Assistant power user, I want to load my automation YAML without it leaving my browser, so that my home configuration stays private.

#### Acceptance Criteria

1. WHEN Input_Text is provided, THE Parser SHALL parse it locally without making any network request (REQ-P1).
2. THE Parser SHALL accept Input_Text as a string and SHALL NOT read the filesystem or the process environment.
3. WHEN the Parser parses Input_Text, THE Parser SHALL parse with the `yaml` library (eemeli) using `parseDocument` and a `LineCounter` so that every IR node and Diagnostic carries a SourceRange derived from 1-based line and column positions.
4. THE Parser SHALL return an IR value for every Input_Text, including empty, whitespace-only and comments-only text, and text whose document is null.
5. WHEN Input_Text is a top-level YAML list, THE Parser SHALL treat each list item as one automation.
6. WHEN Input_Text is a single YAML mapping that describes one automation, THE Parser SHALL treat the mapping as one automation.
7. WHEN Input_Text is a YAML mapping with an `automation:` key whose value is a list, THE Parser SHALL treat each list item as one automation.
8. IF Input_Text is not empty, not whitespace-only, not comments-only, its document is not null, its YAML value is not a Stub, and its YAML value matches none of the three input shapes, THEN THE Parser SHALL return an IR with zero automations and an error Diagnostic that names the three accepted shapes.
9. WHEN Input_Text is empty, contains only whitespace, contains only comments, or its document is null, THE Parser SHALL return an IR with zero automations and an info Diagnostic stating that no automations were found, and SHALL NOT return an error Diagnostic.
10. IF the top-level YAML value of Input_Text is a Stub, or the value of the `automation:` key is a Stub (for example `automation: !include automations.yaml`), THEN THE Parser SHALL return an IR with zero automations and an info Diagnostic that tells the user to paste the contents of the included file, and SHALL NOT return the error Diagnostic of criterion 8.

### Requirement 2: Reject oversized input and limit aliases

**User Story:** As a user, I want a clear message when my file is too large, so that I know why nothing loaded and the application stays responsive.

#### Acceptance Criteria

1. IF the UTF-8 byte size of Input_Text exceeds the Size_Cap, THEN THE Parser SHALL reject it before parsing, return an IR with zero automations, and return an error Diagnostic that states the Size_Cap and the actual size, both in bytes.
2. WHEN the UTF-8 byte size of Input_Text is equal to the Size_Cap or smaller, THE Parser SHALL parse it.
3. THE Parser SHALL pass the Alias_Limit (`maxAliasCount` of 100) explicitly to the `yaml` library on every parse.
4. IF the YAML alias expansion exceeds the Alias_Limit, THEN THE Parser SHALL stop expanding, return an error Diagnostic that names alias expansion as the cause, and return an IR without throwing.
5. THE Parser SHALL measure the byte size of Input_Text with `TextEncoder` and perform the Size_Cap check before any call to the `yaml` library.

### Requirement 3: Hollow House loads with a plausible automation count

**User Story:** As a user evaluating Hauntproof, I want the sample house to load, so that I can see the parsed automations before investigating.

#### Acceptance Criteria

1. WHEN the Hollow House fixture is parsed, THE Parser SHALL return an IR whose `automations` list contains between 12 and 25 Automation nodes (MWP-1a).
2. WHEN the Hollow House fixture is parsed, THE Parser SHALL return zero error-severity Diagnostics.
3. WHERE the Hollow House fixture is not yet present in the repository, THE acceptance test for criterion 1 SHALL be marked pending until the fixture is added in milestone P0-11.

### Requirement 4: Stub custom tags without crashing

**User Story:** As a user with `!secret` and `!include` in my files, I want the file to load with a clear note, so that I can still analyse the rest.

#### Acceptance Criteria

1. WHEN Input_Text contains a Custom_Tag, THE Parser SHALL replace the tagged value with a Stub whose `tag` field holds the tag name and whose `range` holds the tag's source position.
2. WHEN the Parser creates a Stub, THE Parser SHALL add a Diagnostic whose message states that the value was "stubbed" and names the tag, with the Stub's SourceRange (MWP-1b).
3. WHEN Input_Text contains `!secret`, `!include`, `!include_dir_*`, `!input` or `!env_var`, THE Parser SHALL return an IR without throwing.
4. THE Parser SHALL NOT read any file, directory or environment variable when resolving a Custom_Tag.
5. WHERE a Custom_Tag begins with `!include_dir_`, THE Parser SHALL treat it as a Custom_Tag regardless of the suffix.
6. IF a tag is not a Custom_Tag and is not a standard YAML tag, THEN THE Parser SHALL return a warning Diagnostic with the tag's SourceRange and SHALL treat the tagged value as data (Hauntproof addition, not from HA docs).
7. IF a Stub occupies a trigger, a condition, an action, or a field of one of them that the Parser maps to a concrete IR value (for example an entity ID, a service name, a state, `from`, `to`, `for`, `above`, `below` or a delay duration), THEN THE Parser SHALL represent the whole trigger, condition or action as an Opaque_Node whose `reason` is `value stubbed (<tag>)`, for example `value stubbed (!secret)`.
8. WHEN the Parser creates an Opaque_Node because of a Stub, THE Parser SHALL list that Opaque_Node in `Coverage.unsupported` as specified in Requirement 9.
9. IF the `id` of an automation is a Stub, THEN THE Parser SHALL treat the `id` as missing and derive `Automation.id` as specified in Requirement 8.12.
10. IF the `alias` of an automation is a Stub, THEN THE Parser SHALL omit `alias` from the Automation.
11. IF the `mode` of an automation is a Stub, THEN THE Parser SHALL set `mode` to `single` and return a warning Diagnostic with the Stub's SourceRange that states the mode was stubbed and defaulted to `single`.
12. IF the whole automation list, or the top-level value, is a Stub, THEN THE Parser SHALL apply Requirement 1.10.

### Requirement 5: Report YAML syntax errors with position

**User Story:** As a user, I want to see the line and column of a YAML error, so that I can fix my file.

#### Acceptance Criteria

1. IF Input_Text is not valid YAML, THEN THE Parser SHALL return an error Diagnostic whose SourceRange gives the 1-based line and column of the error (MWP-1d).
2. IF Input_Text contains a YAML syntax error, THEN THE Parser SHALL return an IR (possibly with zero automations) and SHALL NOT throw.
3. WHEN Input_Text contains multiple YAML syntax errors, THE Parser SHALL return one error Diagnostic per error reported by the `yaml` library.

### Requirement 6: Parser never throws

**User Story:** As a UI developer, I want the Parser to always return a result, so that the application never crashes on user input.

#### Acceptance Criteria

1. FOR ALL Input_Text strings, including arbitrary and non-YAML text, THE Parser SHALL return an IR and SHALL NOT throw an exception (PB-2).
2. IF an internal error occurs during parsing, THEN THE Parser SHALL convert the error into an error Diagnostic and return an IR.
3. FOR ALL Input_Text strings, THE Parser SHALL return an IR in which every Diagnostic has a non-empty `message`.
4. WHEN Input_Text is parsed twice, THE Parser SHALL return deeply equal IR values.

### Requirement 7: Normalise legacy and modern syntax

**User Story:** As a user, I want old-style and new-style automations to be understood the same way, so that the syntax I used does not change the analysis.

#### Acceptance Criteria

1. WHEN an automation uses `trigger:` or `triggers:`, THE Parser SHALL read the trigger list from whichever key is present.
2. WHEN a trigger item uses `platform:` or `trigger:` as its type key, THE Parser SHALL read the trigger type from whichever key is present.
3. WHEN an action item uses `service:` or `action:` as its service key, THE Parser SHALL read the service name from whichever key is present.
4. WHEN an automation uses `condition:` or `conditions:`, THE Parser SHALL read the condition list from whichever key is present.
5. WHEN an automation uses `action:` or `actions:` as its action list key, THE Parser SHALL read the action list from whichever key is present.
6. FOR ALL generated automations within the Supported_Subset, THE Parser SHALL produce identical IR for the Legacy_Syntax rendering and the Modern_Syntax rendering of the same automation, compared after removing `range` fields (PB-1, MWP-2a). Equivalence for Opaque_Nodes is not required.
7. THE property test for criterion 6 SHALL run at least 100 generated automations per run.
8. IF a property test for criterion 6 fails, THEN THE test runner SHALL print the fast-check seed.
9. IF an automation contains both the legacy key and the modern key for the same field, THEN THE Parser SHALL return a warning Diagnostic and use the modern key (Hauntproof addition, not from HA docs).
10. THE generator of the property test for criterion 6 SHALL include state and numeric_state conditions whose `entity_id` is a list, and SHALL use the same list in the Legacy_Syntax rendering and the Modern_Syntax rendering, so that the expansion of Requirement 8.14 is exercised.

### Requirement 8: Map the supported subset to IR

**User Story:** As a user, I want my common automations understood, so that the simulation reflects what my house does.

#### Acceptance Criteria

1. WHEN a trigger has type `state`, THE Parser SHALL produce a `StateTrigger` with `entityIds` (accepting a single string or a list), and `from`, `to` and `for` when present.
2. WHEN a trigger has type `numeric_state`, THE Parser SHALL produce a `NumericStateTrigger` with `entityIds`, and `above`, `below` and `for` when present.
3. WHEN a `for` value is present on a trigger, THE Parser SHALL convert it to a `Duration` in milliseconds according to Requirement 14.
4. WHEN a condition has type `state`, `numeric_state`, `and`, `or` or `not`, THE Parser SHALL produce the matching `Condition` node, with nested conditions parsed recursively.
5. WHEN an action calls a service in `light.*`, `switch.*` or `input_boolean.*`, or calls `lock.lock` or `lock.unlock`, THE Parser SHALL produce a `ServiceAction` with the service name and `entityIds` read according to Requirement 13.
6. WHEN an action is a `delay` with a Duration_Value that Requirement 14 converts, THE Parser SHALL produce a `DelayAction` with `duration` in milliseconds.
7. WHEN an automation has `mode: single` or `mode: restart`, THE Parser SHALL set `mode` to that value.
8. WHEN an automation has `mode: queued` or `mode: parallel`, THE Parser SHALL set `mode` to that value, set `modeApproximated` to true, return an info or warning Diagnostic stating that the mode is "approximated as single", and add a `CoverageItem` to `Coverage.unsupported` with the `automationId`, the reason "mode approximated as single" and the SourceRange of the mode value.
9. WHEN an automation has no `mode`, THE Parser SHALL set `mode` to `single`.
10. WHEN an automation has an `alias`, THE Parser SHALL copy it to `alias`.
11. WHEN an automation has an `id`, THE Parser SHALL use it as `Automation.id`, converting a numeric `id` with `String(id)`.
12. IF an automation has no `id`, THEN THE Parser SHALL set `Automation.id` to `automation-<n>`, where `<n>` is the 1-based position of the automation in the automation list.
13. THE Parser SHALL treat all parsed values as data and SHALL NOT evaluate Jinja templates or execute any code from Input_Text.
14. WHEN a `state` or `numeric_state` condition has an `entity_id` that is a list, THE Parser SHALL produce, for a list of more than one entity, an `and` condition whose children are one single-entity condition of the same type per listed entity, each with the same `state` values or the same `above` and `below` values, because Home Assistant requires all listed entities to match; and, for a list of exactly one entity, a plain single-entity condition and no `and` node.
15. IF two or more automations resolve to the same `Automation.id`, THEN THE Parser SHALL always keep an id written in the YAML (the first occurrence of each written id), SHALL rename each later repeat, and each derived id (`automation-<n>`) that equals a written id or an earlier derived id, to the id plus the smallest suffix `-2`, `-3` and so on that no other automation in the list uses (written ids anywhere in the list, including later ones, are reserved), so that `a`, `a`, `a-2` becomes `a`, `a-3`, `a-2`, and SHALL return a warning Diagnostic for each renamed automation with its SourceRange.
16. IF an automation contains a `use_blueprint` key, THEN THE Parser SHALL NOT expand the blueprint and SHALL represent the automation with an Opaque_Node whose `reason` is `blueprint automation, not expanded`, and SHALL list it in `Coverage.unsupported` as specified in Requirement 9.

### Requirement 9: Represent unsupported constructs as opaque nodes

**User Story:** As a user, I want to see what Hauntproof could not model, so that I know the limits of the result.

#### Acceptance Criteria

1. WHEN a trigger, condition or action is outside the Supported_Subset, THE Parser SHALL represent it as an Opaque_Node with a non-empty `reason` and the construct's SourceRange (REQ-P2, MWP-2b).
2. WHEN a trigger has type `template`, THE Parser SHALL represent it as an Opaque_Node whose `reason` names the `template` trigger type (MWP-2b).
3. WHEN the Parser creates an Opaque_Node, THE Parser SHALL add a `CoverageItem` to `Coverage.unsupported` with the owning `automationId`, the `reason` and the Opaque_Node's SourceRange.
4. WHEN an opaque node is a trigger or condition, THE Parser SHALL record it so that downstream components can treat it as a non-deterministic choice (over-approximation); the Parser SHALL NOT evaluate it.
5. WHEN an opaque node is an action, THE Parser SHALL add a warning Diagnostic stating that the action is treated as a no-op.
6. WHEN an action uses a service whose domain is not `light`, `switch`, `input_boolean` or `lock` (including a known Home Assistant domain such as `climate`, and a domain the Parser does not recognise), or uses a `lock` service other than `lock.lock` and `lock.unlock`, THE Parser SHALL represent it as an Opaque_Node whose `reason` names the service, and SHALL NOT return the unknown-domain warning of Requirement 10.3 for the service.
7. IF a service name has no `domain.service` form, THEN THE Parser SHALL return an error Diagnostic for that action with its SourceRange and represent the action as an Opaque_Node.
8. IF an automation contains an unsupported construct, THEN THE Parser SHALL continue parsing the remaining constructs and automations.
9. WHEN a condition has a `condition` type outside `state`, `numeric_state`, `and`, `or` and `not` (for example `time` or `template`), THE Parser SHALL represent it as an Opaque_Node whose `reason` is `unsupported condition type: <type>`; a condition item with no `condition` key SHALL be an Opaque_Node whose `reason` is `condition without a type`. `choose` and `if` are Home Assistant actions, not conditions, and are handled by criterion 12.
10. THE Parser SHALL list every Opaque_Node and every approximated mode in `Coverage.unsupported`, each once, so that `Coverage.unsupported.length` equals the number of Opaque_Nodes in all automations plus the number of automations with `modeApproximated` set to true. A list-form `entity_id` condition that Requirement 8.14 expands is one supported Construct and adds no item; if the whole condition is an Opaque_Node, it is one Opaque_Node and adds one item.
11. THE Parser SHALL also represent the following as an Opaque_Node, each with a CoverageItem and, where the value is malformed, an error Diagnostic with its path: (a) a `state` trigger whose `from` or `to` is not a string, a number or a list of them (reasons `invalid from value`, `invalid to value`); (b) a `numeric_state` trigger whose `above` or `below` is not a number (reasons `invalid above value`, `invalid below value`); (c) a `state` or `numeric_state` trigger or condition without `entity_id` (reason `invalid entity_id: missing`); (d) a `state` condition with `attribute` or `for` (reasons `state condition with attribute`, `state condition with for`); (e) a `numeric_state` condition with `attribute` or `value_template` (reasons `numeric_state condition with attribute`, `numeric_state condition with value_template`); (f) a `numeric_state` condition with neither `above` nor `below` (reason `numeric_state condition without above or below`); (g) a `state` condition without `state` or with an invalid value (reasons `state condition without state`, `invalid state value`); (h) an invalid `above` or `below` on a `numeric_state` condition (reasons `invalid numeric_state above`, `invalid numeric_state below`); (i) a `state` or `numeric_state` trigger that would otherwise be mapped and has a key the IR does not represent: `attribute` (reason `<type> trigger with attribute`), `not_from` or `not_to` on a `state` trigger (reasons `state trigger with not_from`, `state trigger with not_to`), `value_template` on a `numeric_state` trigger (reason `numeric_state trigger with value_template`), `options` (reason `<type> trigger with options`), or any key not listed for its type (reason `<type> trigger with unknown key: <key>`), where `<type>` is `state` or `numeric_state` and the first such key in YAML document order names the reason; (j) a `state` or `numeric_state` trigger, a `state`, `numeric_state`, `and`, `or` or `not` condition at any depth, or a service or fixed `delay` action, that would otherwise be mapped and whose `enabled` is false-like (reasons `trigger disabled (enabled: false)`, `condition disabled (enabled: false)`, `action disabled (enabled: false)`), neither true-like nor false-like (reasons `trigger with non-boolean enabled`, `condition with non-boolean enabled`, `action with non-boolean enabled`), or a Stub (reason `value stubbed (<tag>)`), where true-like and false-like follow Home Assistant's `cv.boolean`; a disabled `and`, `or` or `not` is one Opaque_Node, and its children add no node and no CoverageItem, while the Diagnostics they produce are still returned. (k) a `state`, `numeric_state`, `and`, `or` or `not` condition at any depth that would otherwise be mapped and has a key not listed for its type (reason `<type> condition with unknown key: <key>`), where the listed keys are `condition`, `entity_id`, `state`, `match`, `alias`, `note` and `enabled` for `state`, `condition`, `entity_id`, `above`, `below`, `alias`, `note` and `enabled` for `numeric_state`, and `condition`, `conditions`, `alias`, `note` and `enabled` for `and`, `or` and `not` (`attribute`, `for` and `value_template` stay under (d) and (e)); an `and`, `or` or `not` made Opaque this way is handled as a disabled one in (j); when (j) and (k) both apply, the first offending key in YAML document order names the reason. The error Diagnostic clause at the start of this criterion does not apply to (i), (j) and (k): they add no Diagnostic, except the no-op warning of criterion 5 for actions. A condition used as a step inside `actions:` stays under criterion 12 for every `enabled` value. The Parser SHALL NOT map these forms to a plain state or numeric check, because that would change their meaning.
12. WHEN an action has no supported type key (the service key `action` or `service`, or `delay`) and so is, for example, `choose`, `if`, `repeat`, `wait_for_trigger`, `wait_template`, `event`, `scene`, `stop`, `variables`, `parallel`, `sequence` or any other type, THE Parser SHALL represent it as an Opaque_Node whose `reason` is `unsupported action type: <key>`, where `<key>` is the action's type key as written (the first key other than `alias`, `enabled`, `continue_on_error` and `metadata`), with the no-op warning of criterion 5.

### Requirement 10: Report schema errors and unknown domains

**User Story:** As a user, I want malformed automations explained with a location, so that I can correct them.

#### Acceptance Criteria

1. IF an automation fails schema validation, THEN THE Parser SHALL return an error Diagnostic with a `path` that identifies the failing field and the SourceRange of that field when available.
2. WHEN schema validation is applied, THE Parser SHALL use Zod at the parsing boundary.
3. IF an entity ID in a trigger, condition or action that the Parser maps to concrete IR values has a domain that is not a Recognised_Entity_Domain, THEN THE Parser SHALL return a warning Diagnostic that names the unknown domain and the SourceRange of the value, and SHALL continue to parse the construct that contains the entity ID.
4. IF one automation fails schema validation, THEN THE Parser SHALL still return the other valid automations in the IR.
5. IF a Duration_Value is negative as defined in Requirement 14.6, THEN THE Parser SHALL return an error Diagnostic with its SourceRange and represent the owning trigger or action as an Opaque_Node whose `reason` is `negative duration`. A template Duration_Value is not an error and is handled by Requirement 14.5. An unrecognised Duration_Value is a warning and is handled by criterion 7.
6. IF a numeric trigger or condition field (`above`, `below`) is not a number, THEN THE Parser SHALL return an error Diagnostic with its `path`.
7. IF a Duration_Value has an unrecognised format as defined in Requirement 14.7, THEN THE Parser SHALL return a warning Diagnostic with its SourceRange, SHALL NOT return an error Diagnostic for that Duration_Value, and SHALL represent the owning trigger or action as an Opaque_Node whose `reason` is `unrecognised duration format`.

### Requirement 11: Compute coverage

**User Story:** As a user, I want a coverage summary, so that I know how much of my configuration was modelled.

#### Acceptance Criteria

1. THE Parser SHALL return `Coverage` with `supported`, `total` and `unsupported`.
2. THE Parser SHALL set `Coverage.total` to the number of Constructs, as defined in the Glossary, in the automations of the returned IR, so that an automation rejected under Requirement 10.4 contributes no Constructs.
3. THE Parser SHALL set `Coverage.supported` so that `Coverage.total` minus `Coverage.supported` equals `Coverage.unsupported.length`.
4. THE Parser SHALL ensure that `Coverage.supported` is less than or equal to `Coverage.total`.
5. WHEN every Construct is in the Supported_Subset and no automation has `modeApproximated` set to true, THE Parser SHALL return a `Coverage.unsupported` list with zero items.
6. WHEN Input_Text contains zero automations, THE Parser SHALL return `Coverage.total` equal to 0.
7. WHEN a list-form `entity_id` condition is expanded under Requirement 8.14, THE Parser SHALL count the condition as one Construct, as the user wrote it, and SHALL NOT count the generated `and` condition or its single-entity children, so that the expansion changes neither `Coverage.total` nor `Coverage.supported`.
8. THE Parser SHALL count each Opaque_Node as one Construct, whether it is a trigger, a condition (including a nested child) or an action.
9. WHEN an automation has a mode that is `single` or `restart`, or no mode, or a stubbed mode defaulted to `single`, THE Parser SHALL count the mode as one supported Construct; WHEN the mode is `queued` or `parallel`, THE Parser SHALL count the mode as one unsupported Construct.

### Requirement 12: Accept text input only

**User Story:** As a user, I want only text files to be read, so that a wrong file type cannot cause harm.

#### Acceptance Criteria

1. THE Parser SHALL accept only a string as input and SHALL NOT accept binary data.
2. WHEN the Size_Cap check runs, THE Parser SHALL run it on the UTF-8 byte size of the string before parsing, so that a caller that reads a `.yaml`, `.yml` or `.txt` file with `FileReader` as text receives the same rejection as a caller that pastes text of the same byte size.
3. WHERE the web app provides a file upload control, THE web app SHALL accept only `.yaml`, `.yml` and `.txt` files and SHALL read them as text (this requirement belongs to the web app spec and is recorded here for traceability).

### Requirement 13: Read entity targets of actions

**User Story:** As a user, I want the entities my actions address to be found however I wrote them, so that the simulation acts on the right devices.

#### Acceptance Criteria

1. WHEN an action contains `target.entity_id`, `entity_id` or `data.entity_id`, each with a value that is a string or a list of strings, THE Parser SHALL set the action's `entityIds` to the union of the values, treating a single string as a list of one entity. A string is split on commas and each part is trimmed, as Home Assistant does (`cv.entity_ids`, via `_entity_ids`, which `cv.comp_entity_ids` uses): `"light.a, light.b"` addresses two entities. List elements are not split. A string with an empty part (for example `"light.a,,light.b"`) is not valid in Home Assistant and is left unsplit.
2. THE Parser SHALL read the keys in this order to define first-seen order: `target.entity_id`, then `entity_id`, then `data.entity_id`; THE Parser SHALL remove duplicate entity IDs and keep the first occurrence of each.
3. IF `area_id` or `device_id` appears in the action's `target`, at the top level of the action, or in the action's `data`, THEN THE Parser SHALL represent the whole action as an Opaque_Node whose `reason` names the unsupported target type, even when an `entity_id` is also present.
4. IF an action calls a service in the Supported_Subset and Requirement 13.1 yields no entity ID, THEN THE Parser SHALL represent the action as an Opaque_Node whose `reason` is `no entity target`.
5. WHEN the Parser represents an action as an Opaque_Node under criterion 3, 4, 6 or 7, THE Parser SHALL list it in `Coverage.unsupported` as specified in Requirement 9.
6. IF an `entity_id` of an action (in `target`, at the top level, or in `data`) is not a string or a list of strings, or is a list with a non-string element, THEN THE Parser SHALL represent the whole action as an Opaque_Node whose `reason` is `invalid entity_id: non-string element`, as it does for triggers and conditions, and SHALL NOT silently drop the element.
7. IF an `entity_id` (action `target`, action top level, action `data`, or a trigger or condition) is a string that, after lower-casing only (no trimming), equals `all`, THEN THE Parser SHALL represent the whole construct as an Opaque_Node whose `reason` is `entity_id: all, not expanded`. IF it equals `none`, THEN the construct SHALL be an Opaque_Node whose `reason` is `no entity target`. This follows Home Assistant's `cv.comp_entity_ids` (`Any(entity_ids, All(Lower, Any(ENTITY_MATCH_ALL, ENTITY_MATCH_NONE)))`); a list such as `["all"]` or a string with surrounding whitespace is not the keyword. For an action, `all` wins over any other entity ID, and `none` contributes no entity IDs while other `entity_id` sources still count. No Diagnostic is added for an action (Home Assistant accepts both words in an action target). For a trigger or condition the Parser SHALL add an error Diagnostic with the `path` of the `entity_id`, as for an empty list, because Home Assistant validates those with `entity_ids_or_uuids`, which rejects both words.

### Requirement 14: Convert durations

**User Story:** As a user, I want `for:` and `delay:` values understood in every form Home Assistant accepts, so that timing in the simulation matches my configuration.

#### Acceptance Criteria

1. WHEN a Duration_Value is a number that is zero or greater, or a string that is a plain decimal number such as `"5"` or `"2.5"`, THE Parser SHALL interpret it as seconds and convert it to milliseconds. (Home Assistant `cv.time_period_seconds` applies `float(value)`, so a numeric string is accepted.)
2. WHEN a Duration_Value is a string in the form `HH:MM:SS` or `HH:MM:SS.mmm`, THE Parser SHALL convert it to milliseconds.
3. WHEN a Duration_Value is a string in the two-part form `A:B`, THE Parser SHALL interpret `A` as hours and `B` as minutes (the Home Assistant interpretation, not minutes and seconds) and convert it to milliseconds.
4. WHEN a Duration_Value is a mapping that has at least one of the keys `days`, `hours`, `minutes`, `seconds` and `milliseconds`, has no other keys, and has only values that are numbers of zero or greater, THE Parser SHALL convert the sum of the listed units to milliseconds.
5. WHEN a Duration_Value is a string that contains `{{` or `{%`, THE Parser SHALL treat it as a template, SHALL represent the owning trigger or action as an Opaque_Node whose `reason` is `duration is a template`, and SHALL NOT evaluate the template. THE Parser SHALL apply this check before the string-format checks of criteria 2 and 3.
6. IF a Duration_Value is a negative number, a negative numeric string such as `"-5"`, a string in the form of criterion 2 or 3 with a leading `-` such as `"-00:00:05"` (Home Assistant `cv.time_period_str` negates the offset; a zero offset stays zero), or a mapping with a negative value, THEN THE Parser SHALL represent the owning trigger or action as an Opaque_Node whose `reason` is `negative duration`, with the error Diagnostic of Requirement 10.5.
7. IF a Duration_Value is none of the forms in criteria 1 to 6 (for example a string that does not match `HH:MM:SS`, `HH:MM:SS.mmm` or `A:B`, a mapping with an unknown key, an empty mapping, or a value of any other type), THEN THE Parser SHALL represent the owning trigger or action as an Opaque_Node whose `reason` is `unrecognised duration format`, with the warning Diagnostic of Requirement 10.7 and no error Diagnostic.
8. WHEN the Parser represents a trigger or action as an Opaque_Node under criterion 5, 6 or 7, THE Parser SHALL list it in `Coverage.unsupported` as specified in Requirement 9. The Diagnostic severity is: none for criterion 5, error for criterion 6 (Requirement 10.5), and warning for criterion 7 (Requirement 10.7).

## Open Questions and Assumptions

There are no open questions. The two items previously listed here are resolved in design.md:

1. **Stubs in other positions** (a Stub as one item of the automation list, or as a whole `triggers`, `conditions` or `actions` list): resolved in design.md.
2. **Malformed entity ID lists** (an empty `entity_id` list, or a non-string list element): resolved in design.md.

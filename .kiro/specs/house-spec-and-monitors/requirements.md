# Requirements Document

## Introduction

The house-spec-and-monitors feature is milestone M5 in `docs/planning/08_IMPLEMENTATION_ROADMAP.md`: the EARS specification engine. It turns a short house specification, written in the three EARS patterns of `docs/planning/02_FINAL_PRODUCT_REQUIREMENTS.md` §6, into the frozen `Monitor` IR, prints that IR back as canonical text, and evaluates the monitors online over a simulator trace (`TraceStep[]`). It also provides the built-in oscillation monitor, which listens for flapping devices when the house spec has no rule for them. Malformed sentences are reported with their position and the nearest supported pattern.

Sources: `02` §4 (MWP-3), §5 (REQ-H1, REQ-SEC1), §6 (house-spec language), §8 (claims policy); `03_FINAL_TECHNICAL_ARCHITECTURE.md` §3.4 and §3.5; `06_KIRO_ENGINEERING_STRATEGY.md` §2; `07_TESTING_AND_VALIDATION_PLAN.md` §2 (PB-12); `08` M5; `packages/engine/src/types.ts`; `.kiro/steering/*.md`; `.kiro/specs/temporal-simulator/design.md` (trace mapping, R-26, "Initialisation emits no event and no trace step"); answers from the M2 owner to the first round of open questions.

Constraints:
- All inputs and outputs use the frozen types in `packages/engine/src/types.ts` (`Monitor`, `SpecAtom`, `SpecIsAtom`, `SpecNumericAtom`, `SpecCondition`, `HouseSpec`, `TraceStep`, `Violation`, `Diagnostic`, `SourceRange`, `GhostClass`, `IR`, `Layout`). This spec does not change them. Where a requirement seems to need a type change, it is recorded under Open Questions.
- Code lives only in `packages/engine/src/spec/`. Tests live in `packages/engine/test/spec/`. This feature does not modify `packages/engine/src/sim/` or `packages/engine/src/parse/`, and does not import from `packages/engine/src/sim/`.
- Out of scope: the temporal simulator (M2), the explorer and the decision to stop a run (M4), building `Finding` values (M4/M6), the `RunawayLoop` violation (produced from the simulator's runaway outcome by M4), the web editor and its squiggles (M8), and the end-to-end network assertion of MWP-3d, which belongs to the web app spec.
- All criteria are firm. No open questions remain (see Open Questions).
- Results are bounds, not proofs. No output of this feature uses the word "safe".

Dependencies and assumptions:
- **D-1 (M2 not built yet).** The names `snapshot().states`, `sim.now` and `TraceStep.cause` come from `.kiro/specs/temporal-simulator/design.md`. The simulator is not implemented yet, so these names can still change. To stay independent of M2 code, the Monitor_Runner takes only plain values: Initial_States as `Record<string, string>`, the Trace as `TraceStep[]` from `types.ts`, and the Observation_Time as a `number`.
- **D-2 (caller contract, M4).** The explorer passes `snapshot().states`, read before the first command, as Initial_States, and passes the simulator's current time (`sim.now`) as the Observation_Time after each command.
- **D-3 (cause field).** An automation-written TraceStep carries a `cause`; manual and environment TraceSteps carry none (temporal-simulator trace mapping).

## Glossary

- **Spec_Engine**: The house-spec module in `packages/engine/src/spec/`. Pure TypeScript with no DOM, no network, no `Date.now()`, no `Math.random()` and no LLM.
- **Spec_Parser**: The part of the Spec_Engine that converts Spec_Text into a `HouseSpec`. It consists of a hand-written Tokenizer and a hand-written recursive-descent parser.
- **Tokenizer**: The part of the Spec_Parser that splits one Line into Tokens with SourceRanges.
- **Pretty_Printer**: The part of the Spec_Engine that converts a `Monitor` into one canonical Sentence.
- **Monitor_Runner**: The part of the Spec_Engine that evaluates a list of `Monitor` values and the Oscillation_Monitor online over a Trace and returns `Violation` values.
- **Reference_Monitor**: A brute-force implementation of the monitor semantics, in `packages/engine/test/spec/`, used only by tests (PB-12).
- **Oscillation_Monitor**: The built-in monitor that reports a self-sustaining flapping entity without a house-spec sentence. Its violations use `Violation.monitor = "oscillation"`.
- **Spec_Text**: The string passed to the Spec_Parser.
- **Line**: One line of Spec_Text. Lines are separated by `\n`, `\r\n` or `\r`.
- **Comment**: The text from a `#` character to the end of its Line.
- **Sentence**: The content of one Line after removing the Comment, removing leading and trailing whitespace, removing one optional trailing `.`, and then removing trailing whitespace again, so that a Sentence never starts or ends with whitespace (for example the Line `rule .  # c` gives the Sentence `rule`). A Line whose Sentence is empty is a blank Line.
- **Token**: One whitespace-separated unit of a Sentence, with its SourceRange.
- **Keyword**: One of `THE`, `HOUSE`, `SHALL`, `NOT`, `FLIP`, `MORE`, `THAN`, `TIME`, `TIMES`, `IN`, `WHILE`, `WHEN`, `IS`, `FOR`, `LONGER`, `WITHIN`, `ABOVE`, `BELOW`, `AND`, `IF`, `THEN`, `WHERE`, or a Duration_Unit, matched case-insensitively.
- **Duration_Unit**: One of `second`, `seconds`, `minute`, `minutes`, `hour`, `hours`, matched case-insensitively.
- **Entity_ID_Token**: A Token that matches `^[a-z0-9_]+\.[a-z0-9_]+$`.
- **Integer_Token**: A Token that matches `^[0-9]+$`.
- **Threshold_Token**: A Token that matches `^-?[0-9]+(\.[0-9]+)?$`.
- **Significant_Digits**: The number of digits of a Threshold_Token counted as follows: remove the sign and the decimal point, then remove all leading zeros of the remaining digit string, and count the digits left (trailing zeros count). For example `0.000001` has 1, `-2.5` has 2, `300` has 3, `1.50` has 3, `007` has 1, and `0` and `-0.0` have 0. A decimal with at most 15 Significant_Digits converts to a JavaScript number whose shortest printed form has the same decimal value, so it prints back to an equivalent Threshold_Token.
- **Max_Threshold_Digits**: The limit of 15 Significant_Digits for a Threshold_Token.
- **State_Token**: A Token in a state position that is not a Keyword and consists only of the characters `A-Z`, `a-z`, `0-9`, `_`, `-`, `.` and `:`.
- **Ubiquitous_Pattern**: `THE HOUSE SHALL NOT <entity> FLIP MORE THAN <n> TIMES IN <duration>`. Produces a `Stability` Monitor.
- **State_Driven_Pattern**: `WHILE <condition> THE HOUSE SHALL NOT <entity> IS <state> FOR LONGER THAN <duration>`. Produces an `Invariant` Monitor.
- **Event_Driven_Pattern**: `WHEN <condition> THE HOUSE SHALL <entity> IS <state> WITHIN <duration>`. Produces a `Response` Monitor.
- **Supported_Pattern**: One of the Ubiquitous_Pattern, State_Driven_Pattern and Event_Driven_Pattern.
- **Condition_Clause**: One or more Atoms joined by `AND`. It maps to a `SpecCondition` (an array of `SpecAtom`).
- **Atom**: `<entity> IS <state>`, `<entity> IS NOT <state>`, `<entity> ABOVE <number>` or `<entity> BELOW <number>`. It maps to a `SpecIsAtom` or a `SpecNumericAtom`.
- **Known_Entities**: The set of entity IDs that the Spec_Parser accepts: every entity ID referenced by the IR (trigger `entityIds`, condition `entityId` at any nesting depth, service action `entityIds`) together with every entity ID in the optional Layout (`lights[].entityId`, `luxSensors`, `motionSensors`, `doors`).
- **Domain**: The part of an entity ID before the first `.`.
- **Fixed_State_Domain**: A Domain with a fixed set of Valid_States: `light`, `switch`, `input_boolean` and `binary_sensor` (`on`, `off`); `lock` (`locked`, `unlocked`); `person` (`home`, `not_home`); `group` (`on`, `off`, `home`, `not_home`). For every Fixed_State_Domain, `unknown` and `unavailable` are also Valid_States.
- **Valid_State**: A state that the Spec_Parser accepts for an entity of a Fixed_State_Domain, as listed under Fixed_State_Domain.
- **Trace**: A `TraceStep[]` produced by the temporal simulator, in index order, with non-decreasing `time` (PB-4).
- **Initial_States**: A `Record<string, string>` of each entity's state at virtual time 0, before the first TraceStep. The simulator emits no TraceStep for initial states; the caller supplies `snapshot().states` read before the first command (D-2).
- **Observation_Time**: The virtual time up to which the caller states that the Trace is complete, passed as a plain `number` (`now`). It is greater than or equal to the `time` of the last TraceStep passed so far. After `Advance(Δ)`, the simulator's `now` is later than the time of the `env` step it emitted, so the caller passes `now` as the Observation_Time after each command, and a Deadline can pass without a new TraceStep.
- **Finite_Number_State**: A state string that matches `^[+-]?([0-9]+(\.[0-9]*)?|\.[0-9]+)([eE][+-]?[0-9]+)?$` and for which `Number.isFinite(Number(state))` is true. For example `5`, `-2.5`, `.5` and `1e3` are Finite_Number_States; `" 5 "` (with spaces), `1_000`, `0x10`, `nan`, `inf`, `infinity`, `unknown`, `unavailable`, any other non-numeric string, and a numeric string whose value overflows to an infinity are not (Requirement 12.10).
- **Oscillation_Constants**: The named constants in `packages/engine/src/spec/` that fix the Oscillation_Monitor threshold: a maximum of 4 Automation_Flips and a window of 60,000 ms.
- **State_Timeline**: The state of each entity as a function of the Trace position: the Initial_States, updated by the `effect` of each TraceStep in index order.
- **Flip**: A TraceStep whose `effect` is present, whose `effect.old` is not null, and whose `effect.new` differs from `effect.old`, for a given entity.
- **Automation_Flip**: A Flip whose TraceStep has a `cause` (the state was written by an automation run, per the temporal-simulator trace mapping). A Flip from a manual or environment TraceStep, which has no `cause`, is not an Automation_Flip.
- **Stimulus_Step**: A TraceStep with channel `env` whose `EnvCommand` kind is not `Advance`.
- **Trace_Position**: The point at which the Monitor_Runner evaluates conditions: the Initial_States position (time 0, before the first TraceStep) and the position after each TraceStep.
- **Bad_Interval**: For an `Invariant` Monitor, a maximal run of consecutive Trace_Positions at which the `guard` is true and `forbidden.entityId` is in `forbidden.state`. It starts at time 0 when it begins at the Initial_States position, and otherwise at the time of the TraceStep after which the Invariant became bad (its Start_Step).
- **Forbidden_Entry_Step**: For an `Invariant` Monitor, a TraceStep after which `forbidden.entityId` is in `forbidden.state` in the State_Timeline and before which it was not (its state was another value or absent). A TraceStep that writes `forbidden.state` to an entity that is already in `forbidden.state` is not a Forbidden_Entry_Step.
- **Entry_Step**: For a Bad_Interval, the Forbidden_Entry_Step with the largest index that is less than or equal to the index of the interval's Start_Step, or none when the interval begins at the Initial_States position or no such TraceStep exists. Because `forbidden.entityId` stays in `forbidden.state` at every Trace_Position of the interval, no Forbidden_Entry_Step occurs inside the interval, so the Entry_Step is the same for every position of the interval.
- **Counted_Bad_Interval**: A Bad_Interval whose Entry_Step exists and has a `cause` (the forbidden state was written by an automation run, D-3). A Bad_Interval whose `forbidden.state` comes from the Initial_States (no Entry_Step) or from an Entry_Step without `cause` (an environment, sensor or manual write such as `ManualToggle`) is not a Counted_Bad_Interval and never produces a Violation.
- **Deadline**: For an Invariant, the start time of a Counted_Bad_Interval plus `toleranceMs`. For a Response, the time of the step that opened the window plus `withinMs`.
- **Ghost_Class**: The frozen `GhostClass` type: `poltergeist`, `phantom`, `runaway`, `unmet_response`.

## Requirements

### Requirement 1: Parse a house spec locally and totally

**User Story:** As a Home Assistant power user, I want to write my house rules as short sentences and have them read on my machine, so that my rules stay private and every mistake is reported instead of crashing the tool.

#### Acceptance Criteria

1. WHEN Spec_Text is provided, THE Spec_Parser SHALL return a `HouseSpec` with a `monitors` list and a `diagnostics` list.
2. THE Spec_Parser SHALL parse Spec_Text without any network request, file access or environment access (REQ-SEC1).
3. FOR ALL strings given as Spec_Text, THE Spec_Parser SHALL return a `HouseSpec` and SHALL NOT throw an exception.
4. WHEN the same Spec_Text and Known_Entities are parsed twice, THE Spec_Parser SHALL return deeply equal `HouseSpec` values.
5. THE Spec_Parser SHALL treat each non-blank Line as exactly one Sentence and SHALL ignore blank Lines and Comments.
6. WHEN Spec_Text contains no Sentence, THE Spec_Parser SHALL return zero monitors and zero error Diagnostics.
7. WHEN a Sentence parses and validates without an error Diagnostic, THE Spec_Parser SHALL add exactly one `Monitor` for that Sentence, in Line order, whose `sentence` field is the Sentence text and whose `range` starts at the Sentence's first character and ends just after its last character, so that neither the text nor the range ends in whitespace.
8. IF a Sentence produces one or more error Diagnostics, THEN THE Spec_Parser SHALL add no `Monitor` for that Sentence and SHALL continue with the next Line.
9. IF the UTF-8 byte size of Spec_Text, measured with `TextEncoder`, exceeds 65,536 bytes (64 KB), THEN THE Spec_Parser SHALL return zero monitors and one error Diagnostic stating the limit and the actual size in bytes, before tokenizing.

### Requirement 2: Tokenize sentences with positions

**User Story:** As a user, I want every error underlined at the right place, so that I can find and fix it.

#### Acceptance Criteria

1. THE Tokenizer SHALL give every Token a SourceRange with 1-based `line` and `col`, where `col` counts UTF-16 code units and `end` is the position just after the last character, matching the convention of the Parser's `toSourceRange`.
2. THE Tokenizer SHALL match Keywords and Duration_Units case-insensitively.
3. THE Tokenizer SHALL keep the case of entity IDs and states as written.
4. IF a Token contains a character outside `A-Z`, `a-z`, `0-9`, `_`, `-`, `.` and `:`, THEN THE Spec_Parser SHALL return an error Diagnostic whose range is that character and whose message names the character; a `"` or `'` character SHALL produce a message stating that quoted values are not supported.
5. THE Tokenizer SHALL accept spaces and tabs, in any number, as Token separators.
6. THE Spec_Parser SHALL accept a state only as one bare State_Token, so that a state containing a space or equal to a Keyword cannot be written in P0.

### Requirement 3: Ubiquitous pattern (Stability)

**User Story:** As a user, I want to say how often a device may flip, so that a flapping light is reported as a poltergeist.

#### Acceptance Criteria

1. WHEN a Sentence matches the Ubiquitous_Pattern, THE Spec_Parser SHALL produce a `Stability` Monitor with `entityId` from `<entity>`, `maxFlips` from `<n>` and `windowMs` from `<duration>`.
2. THE Spec_Parser SHALL accept both `TIME` and `TIMES` after `<n>`.
3. WHEN `THE HOUSE SHALL NOT light.living FLIP MORE THAN 3 TIMES IN 10 minutes` is parsed with `light.living` in Known_Entities, THE Spec_Parser SHALL produce `{kind: "Stability", entityId: "light.living", maxFlips: 3, windowMs: 600000}`.
4. THE Spec_Parser SHALL accept an `<n>` of 0 or greater.

### Requirement 4: State-driven pattern (Invariant)

**User Story:** As a user, I want to say which state must not last while a condition holds, so that a hall left dark during motion is reported as a phantom.

#### Acceptance Criteria

1. WHEN a Sentence matches the State_Driven_Pattern, THE Spec_Parser SHALL produce an `Invariant` Monitor with `guard` from the Condition_Clause, `forbidden` from `<entity> IS <state>` and `toleranceMs` from `<duration>`.
2. WHEN `WHILE binary_sensor.hall_motion IS on THE HOUSE SHALL NOT light.hall IS off FOR LONGER THAN 5 seconds` is parsed with both entities in Known_Entities, THE Spec_Parser SHALL produce `{kind: "Invariant", guard: [{kind: "is", entityId: "binary_sensor.hall_motion", state: "on", negated: false}], forbidden: {entityId: "light.hall", state: "off"}, toleranceMs: 5000}`.
3. IF the consequent of a State_Driven_Pattern Sentence is `<entity> IS NOT <state>`, THEN THE Spec_Parser SHALL return an error Diagnostic at the `NOT` Token stating that the forbidden state takes `IS <state>` only, because `Invariant.forbidden` has no negation.

### Requirement 5: Event-driven pattern (Response)

**User Story:** As a user, I want to say what the house must do soon after something happens, so that a door left unlocked after everyone leaves is reported as an unmet response.

#### Acceptance Criteria

1. WHEN a Sentence matches the Event_Driven_Pattern, THE Spec_Parser SHALL produce a `Response` Monitor with `trigger` from the Condition_Clause, `required` from `<entity> IS <state>` and `withinMs` from `<duration>`.
2. WHEN `WHEN group.family IS not_home THE HOUSE SHALL lock.front_door IS locked WITHIN 2 minutes` is parsed with both entities in Known_Entities, THE Spec_Parser SHALL produce `{kind: "Response", trigger: [{kind: "is", entityId: "group.family", state: "not_home", negated: false}], required: {entityId: "lock.front_door", state: "locked"}, withinMs: 120000}`.
3. IF the consequent of an Event_Driven_Pattern Sentence is `<entity> IS NOT <state>`, THEN THE Spec_Parser SHALL return an error Diagnostic at the `NOT` Token stating that the required state takes `IS <state>` only, because `Response.required` has no negation.

### Requirement 6: Conditions

**User Story:** As a user, I want to combine simple checks with AND, so that a rule applies only in the situation I mean.

#### Acceptance Criteria

1. WHEN a Condition_Clause contains `<entity> IS <state>`, THE Spec_Parser SHALL produce a `SpecIsAtom` with `negated: false`.
2. WHEN a Condition_Clause contains `<entity> IS NOT <state>`, THE Spec_Parser SHALL produce a `SpecIsAtom` with `negated: true`.
3. WHEN a Condition_Clause contains `<entity> ABOVE <number>` or `<entity> BELOW <number>`, THE Spec_Parser SHALL produce a `SpecNumericAtom` with `op` `above` or `below` and `value` from the Threshold_Token.
4. WHEN Atoms are joined by `AND`, THE Spec_Parser SHALL produce a `SpecCondition` with one `SpecAtom` per Atom, in written order.
5. IF a Threshold_Token has more than 15 Significant_Digits, THEN THE Spec_Parser SHALL return an error Diagnostic whose `range` is that Token and whose `message` is exactly "number has too many digits (max 15)", so that every accepted threshold prints back to an equivalent Threshold_Token; a Threshold_Token with exactly 15 Significant_Digits SHALL be accepted.
6. WHEN a Threshold_Token denotes negative zero, THE Spec_Parser SHALL store `value` as 0.
7. IF a Condition_Clause contains `OR`, a parenthesis or any connective other than `AND`, THEN THE Spec_Parser SHALL return an error Diagnostic at that Token stating that only `AND` is supported.

### Requirement 7: Durations and counts

**User Story:** As a user, I want to write durations the way I say them, so that the rule reads naturally.

#### Acceptance Criteria

1. WHEN a duration `<n> <unit>` is parsed, THE Spec_Parser SHALL convert it to milliseconds: 1,000 per second, 60,000 per minute and 3,600,000 per hour.
2. THE Spec_Parser SHALL accept singular and plural Duration_Units (`second`/`seconds`, `minute`/`minutes`, `hour`/`hours`) for any `<n>`.
3. IF the `<n>` of a duration is 0, THEN THE Spec_Parser SHALL return an error Diagnostic at that Token stating that durations must be positive (03 §3.5).
4. IF the `<n>` of a duration or of a flip count is not an Integer_Token, THEN THE Spec_Parser SHALL return an error Diagnostic at that Token stating that a whole number is expected.
5. IF a flip count or a converted duration exceeds `Number.MAX_SAFE_INTEGER`, THEN THE Spec_Parser SHALL return an error Diagnostic at that Token.

### Requirement 8: Report malformed sentences with position and nearest pattern

**User Story:** As a user, I want a malformed rule explained with where it went wrong and what shape it should have, so that I can correct it without reading a grammar (REQ-H1, MWP-3c).

#### Acceptance Criteria

1. IF a Sentence does not match a Supported_Pattern, THEN THE Spec_Parser SHALL return an error Diagnostic whose `range` is the first Token that does not fit, or the position just after the last Token when the Sentence ends early.
2. WHEN the Spec_Parser returns the Diagnostic of criterion 1, THE Spec_Parser SHALL state in `message` what was expected and what was found, for example "Expected `SHALL`, found `SHAL`".
3. WHEN the Spec_Parser returns the Diagnostic of criterion 1, THE Spec_Parser SHALL set `suggestion` to the template of the nearest Supported_Pattern.
4. WHEN a Sentence begins with `THE`, `WHILE` or `WHEN`, THE Spec_Parser SHALL take the Ubiquitous_Pattern, State_Driven_Pattern or Event_Driven_Pattern respectively as the nearest Supported_Pattern.
5. WHEN a Sentence begins with any other Token, THE Spec_Parser SHALL take as the nearest Supported_Pattern the one whose Keyword sequence has the smallest edit distance to the Sentence's Keyword sequence, with ties broken in the order Ubiquitous_Pattern, State_Driven_Pattern, Event_Driven_Pattern.
6. IF a Sentence begins with `IF` or `WHERE`, THEN THE Spec_Parser SHALL state in `message` that the `IF … THEN` and `WHERE` EARS patterns are not supported in this version.
7. IF a Token is required to be an entity and is not an Entity_ID_Token, THEN THE Spec_Parser SHALL return an error Diagnostic at that Token stating that an entity ID of the form `domain.object_id` is expected.
8. IF Tokens remain after a complete Supported_Pattern, THEN THE Spec_Parser SHALL return an error Diagnostic at the first remaining Token.

### Requirement 9: Validate entities and suggest the closest one

**User Story:** As a user, I want a typo in an entity ID caught with a suggestion, so that my rule watches the device I meant (MWP-3b).

#### Acceptance Criteria

1. THE Spec_Parser SHALL accept Known_Entities derived from an `IR` and an optional `Layout`.
2. IF an Entity_ID_Token is not in Known_Entities, THEN THE Spec_Parser SHALL return an error Diagnostic (severity error, not warning) at that Token whose `message` names the unknown entity, and SHALL add no Monitor for that Sentence (MWP-3b, 03 §3.5).
3. WHEN the Spec_Parser returns the Diagnostic of criterion 2 and Known_Entities is not empty, THE Spec_Parser SHALL set `suggestion` to the entity ID in Known_Entities with the smallest Levenshtein distance to the unknown entity, with ties broken by the lexicographically smallest entity ID.
4. WHEN a Sentence contains several Entity_ID_Tokens that are not in Known_Entities, THE Spec_Parser SHALL return one Diagnostic per unknown Token.
5. WHEN Known_Entities is empty, THE Spec_Parser SHALL return the Diagnostic of criterion 2 without a `suggestion`.

### Requirement 10: Validate states and numeric atoms by domain

**User Story:** As a user, I want an impossible state caught, so that a rule never silently watches for a state the device cannot have.

#### Acceptance Criteria

1. IF the state in an `IS` Atom, an Invariant `forbidden` or a Response `required` is not a Valid_State of the entity's Fixed_State_Domain, THEN THE Spec_Parser SHALL return an error Diagnostic at the state Token that lists the Valid_States, with `suggestion` set to the closest Valid_State by Levenshtein distance (ties broken lexicographically).
2. WHERE the entity's Domain is not a Fixed_State_Domain (for example `sensor` or `input_number`), THE Spec_Parser SHALL accept any State_Token as the state.
3. IF an `ABOVE` or `BELOW` Atom names an entity whose Domain is a Fixed_State_Domain, THEN THE Spec_Parser SHALL return an error Diagnostic at the `ABOVE` or `BELOW` Token stating that the entity has no numeric state.
4. THE Spec_Parser SHALL compare states case-sensitively, so that `On` is not a Valid_State of `light`.

### Requirement 11: Pretty printer and round-trip

**User Story:** As a developer, I want a canonical printed form of each monitor, so that the parser is tested by round-trip and reports can quote rules exactly.

#### Acceptance Criteria

1. THE Pretty_Printer SHALL print a `Monitor` as one Sentence in the canonical form of its Supported_Pattern: Keywords in upper case, single spaces, `TIMES` after the flip count, no trailing period.
2. THE Pretty_Printer SHALL print a duration with the largest Duration_Unit that divides it exactly (hours, then minutes, then seconds), in plural form for any count other than 1 and singular for 1.
3. THE Pretty_Printer SHALL print a numeric threshold in plain decimal notation without an exponent, using the digits of the shortest JavaScript form of the value, so that a value such as 0.0000001234567890123 prints as `0.0000001234567890123` and not as `1.234567890123e-7`.
4. FOR ALL generated valid `Monitor` values whose entities are in Known_Entities, whose durations are whole seconds and whose thresholds print with at most 15 Significant_Digits, parsing the printed Sentence SHALL produce exactly one Monitor that equals the original after removing `range` and `sentence` (round-trip property, 06 §2).
5. FOR ALL generated valid Sentences with varied Keyword case, extra whitespace (including whitespace before the trailing period), singular or plural units, an optional trailing period, an optional Comment and thresholds of at most 15 Significant_Digits, parse then print then parse SHALL produce Monitors equal to those of the first parse after removing `range` and `sentence`.
6. FOR ALL generated valid `Monitor` values, printing, parsing and printing again SHALL produce the same text as the first print (idempotence).
7. THE property tests of criteria 4, 5 and 6 SHALL each run at least 100 generated cases using the shared configuration in `test/helpers/fc.ts`, and SHALL print the fast-check seed on failure.

### Requirement 12: Reconstruct entity states from the trace

**User Story:** As the explorer's author, I want the monitors to see the same entity states as the simulator, so that a violation is a real disagreement between the house and the rule.

#### Acceptance Criteria

1. THE Monitor_Runner SHALL take Initial_States as a plain `Record<string, string>` input, in addition to the `Monitor` list and the Trace, without any change to `types.ts` (D-1, D-2).
2. THE Monitor_Runner SHALL derive the State_Timeline only from Initial_States and the `effect` field of each TraceStep.
3. THE Monitor_Runner SHALL evaluate every condition after each TraceStep, including intermediate states at the same virtual instant.
4. WHEN an entity has no entry in Initial_States and no earlier `effect`, THE Monitor_Runner SHALL treat the entity's state as absent: an `IS` Atom is false, an `IS NOT` Atom is true, and a numeric Atom is false.
5. WHEN the state of the entity of an `ABOVE <v>` Atom is a Finite_Number_State, THE Monitor_Runner SHALL evaluate the Atom as true exactly when the state's value is strictly greater than v.
6. WHEN the state of the entity of a `BELOW <v>` Atom is a Finite_Number_State, THE Monitor_Runner SHALL evaluate the Atom as true exactly when the state's value is strictly less than v.
7. IF the state of the entity of an `ABOVE` or `BELOW` Atom is absent or is not a Finite_Number_State (including `unknown`, `unavailable`, `nan`, infinities and any other non-numeric string), THEN THE Monitor_Runner SHALL evaluate the Atom as false.
8. THE Monitor_Runner SHALL apply the numeric rule of criteria 5 to 7 and 10, which is Hauntproof's own house-spec rule and differs from Home Assistant's `numeric_state`, without importing the simulator's numeric code.
9. THE Monitor_Runner SHALL evaluate a `SpecCondition` as the conjunction of its Atoms.
10. THE Monitor_Runner SHALL treat a state as a Finite_Number_State exactly when the state matches `^[+-]?([0-9]+(\.[0-9]*)?|\.[0-9]+)([eE][+-]?[0-9]+)?$` and `Number.isFinite(Number(state))` is true, so that `5`, `-2.5`, `.5` and `1e3` are accepted and `" 5 "`, `1_000`, `0x10` and `nan` are rejected.

### Requirement 13: Stability monitor

**User Story:** As a user, I want a device that flips more often than my rule allows reported, so that I find the poltergeist.

#### Acceptance Criteria

1. THE Monitor_Runner SHALL count, for a `Stability` Monitor, only the Automation_Flips of `entityId`, so that Flips from manual and environment TraceSteps are excluded.
2. WHEN an Automation_Flip at TraceStep k with time t brings the number of Automation_Flips of `entityId` with time in the half-open interval (t − `windowMs`, t] above `maxFlips`, THE Monitor_Runner SHALL report a Violation with `stepIndex` k and `time` t.
3. THE Monitor_Runner SHALL report at most one Violation per `Stability` Monitor: the one at the smallest step index.
4. WHILE every Flip of `entityId` in the Trace comes from a manual or environment TraceStep (for example a sensor), THE Monitor_Runner SHALL report no Violation for that `Stability` Monitor.

### Requirement 14: Invariant monitor

**User Story:** As a user, I want a forbidden state that lasts too long while the guard holds reported, so that I find the phantom (including the motion-light premature-off ghost).

#### Acceptance Criteria

1. THE Monitor_Runner SHALL treat an `Invariant` Monitor as bad at a Trace_Position when the `guard` is true and `forbidden.entityId` is in `forbidden.state`.
2. WHEN the Initial_States make the Invariant bad, THE Monitor_Runner SHALL start a Bad_Interval at time 0 and SHALL treat it as not a Counted_Bad_Interval, so that an Invariant is never violated from time 0 because of the Initial_States, however long that interval lasts.
3. WHEN the Invariant becomes bad after a TraceStep, THE Monitor_Runner SHALL start the Bad_Interval at that TraceStep's time; WHEN the Invariant stops being bad after a TraceStep, THE Monitor_Runner SHALL end the Bad_Interval at that TraceStep's time.
4. WHEN a Counted_Bad_Interval that started at time s is still bad at a TraceStep with time greater than s + `toleranceMs`, or at an Observation_Time greater than s + `toleranceMs`, THE Monitor_Runner SHALL report a Violation with `time` equal to s + `toleranceMs` and `stepIndex` equal to the index of the last TraceStep with time less than or equal to s + `toleranceMs`, or −1 when there is no such TraceStep ("before the first step").
5. WHEN a Counted_Bad_Interval ends at a time less than or equal to s + `toleranceMs`, THE Monitor_Runner SHALL report no Violation for that interval.
6. WHILE a Counted_Bad_Interval is open and the Observation_Time is less than or equal to s + `toleranceMs`, THE Monitor_Runner SHALL report no Violation for that interval (end of trace is not a violation).
7. WHEN an Observation_Time greater than s + `toleranceMs` is passed while the Counted_Bad_Interval is still open and no new TraceStep has been passed, THE Monitor_Runner SHALL report the Violation of criterion 4.
8. THE Monitor_Runner SHALL report at most one Violation per `Invariant` Monitor: the one with the earliest Deadline among its Counted_Bad_Intervals.
9. THE Monitor_Runner SHALL treat a Bad_Interval as a Counted_Bad_Interval exactly when its Entry_Step exists and has a `cause`, deciding this from the Trace and Initial_States alone (Glossary Forbidden_Entry_Step, Entry_Step, Counted_Bad_Interval).
10. IF the `forbidden.state` of a Bad_Interval comes from the Initial_States (no Entry_Step) or from an Entry_Step without `cause` (an environment, sensor or manual write such as `ManualToggle`), THEN THE Monitor_Runner SHALL report no Violation for that Bad_Interval, however long it lasts, and SHALL NOT change this when a later TraceStep in the same interval writes `forbidden.state` again to `forbidden.entityId`, with or without `cause`.
11. WHEN the `guard` becomes true after a TraceStep with time s while `forbidden.entityId` has stayed in `forbidden.state` since a Forbidden_Entry_Step with a `cause` at an earlier or the same time, THE Monitor_Runner SHALL treat the Bad_Interval that starts at that TraceStep as a Counted_Bad_Interval with start time s.
12. WHILE no Forbidden_Entry_Step of `forbidden.entityId` in the Trace has a `cause` (for example a forbidden state set only by Initial_States, sensors, the environment or by hand), THE Monitor_Runner SHALL report no Violation for that `Invariant` Monitor.

### Requirement 15: Response monitor

**User Story:** As a user, I want a required reaction that does not happen in time reported, so that I find the unmet response.

#### Acceptance Criteria

1. WHEN the `trigger` of a `Response` Monitor changes from false to true after a TraceStep with time t, THE Monitor_Runner SHALL open a response window [t, t + `withinMs`].
2. WHEN the Initial_States make the `trigger` true, THE Monitor_Runner SHALL open no window for that initial truth.
3. WHEN `required.entityId` is in `required.state` after the TraceStep that opened a window, or after any later TraceStep with time less than or equal to the window's Deadline, THE Monitor_Runner SHALL close the window as satisfied.
4. WHILE a window is open, THE Monitor_Runner SHALL keep the window open when the `trigger` becomes false again.
5. WHEN an unsatisfied window has a Deadline less than the time of a later TraceStep or less than the Observation_Time, THE Monitor_Runner SHALL report a Violation with `time` equal to the Deadline and `stepIndex` equal to the index of the last TraceStep with time less than or equal to the Deadline, including when the Deadline is passed by an Observation_Time alone, with no new TraceStep.
6. WHILE an unsatisfied window has a Deadline greater than or equal to the Observation_Time, THE Monitor_Runner SHALL report no Violation for that window (end of trace is not a violation).
7. THE Monitor_Runner SHALL report at most one Violation per `Response` Monitor: the one with the earliest Deadline.

### Requirement 16: Built-in oscillation monitor

**User Story:** As a user with no house rules yet, I want flapping devices reported anyway, so that the most common ghost is found without writing a spec.

#### Acceptance Criteria

1. WHERE the Oscillation_Monitor is enabled, THE Monitor_Runner SHALL watch every entity that has at least one Automation_Flip in the Trace and is not the `entityId` of a `Stability` Monitor in the Monitor list (criterion 7).
2. WHERE the Oscillation_Monitor is enabled, THE Monitor_Runner SHALL report a Violation for an entity when more than 4 Automation_Flips of that entity occur within a half-open interval (t − 60,000 ms, t] and no Stimulus_Step lies between the first and the last of those Automation_Flips.
3. THE Spec_Engine SHALL define the flip limit (4) and the window (60,000 ms) of the Oscillation_Monitor as exported Oscillation_Constants in `packages/engine/src/spec/`, with no change to `types.ts`.
4. THE Monitor_Runner SHALL enable the Oscillation_Monitor by default and SHALL accept an option that disables it.
5. WHEN the Oscillation_Monitor reports a Violation, THE Monitor_Runner SHALL set `monitor` to `"oscillation"`, `stepIndex` and `time` to those of the Automation_Flip that exceeded the threshold, and `sentence` to a fixed text that names the entity and states both Oscillation_Constants as numbers, for example "Built-in oscillation monitor: light.living flipped more than 4 times in 60 seconds with no outside event".
6. THE Monitor_Runner SHALL report at most one Oscillation_Monitor Violation per entity: the one at the smallest step index.
7. WHEN the Monitor list contains a `Stability` Monitor whose `entityId` is an entity, THE Monitor_Runner SHALL report no Oscillation_Monitor Violation for that entity, whether or not the `Stability` Monitor reports a Violation, so that the same loop is never reported twice; THE Monitor_Runner SHALL apply this rule itself, and SHALL NOT leave the deduplication to the explorer (M4).

### Requirement 17: Monitor API for the explorer

**User Story:** As the explorer's author (M4), I want an online monitor API with a stable contract, so that I can check each command's new steps without re-reading the whole trace.

#### Acceptance Criteria

1. THE Monitor_Runner SHALL provide an online interface that is created from a `Monitor` list, Initial_States (`Record<string, string>`) and Oscillation_Monitor options, accepts `TraceStep[]` values from `types.ts` in index order in calls of any size, and accepts an Observation_Time as a `number` after each command.
2. THE Monitor_Runner SHALL keep its own state between calls, so that the caller passes each TraceStep once.
3. THE Monitor_Runner SHALL provide a batch function that takes a `Monitor` list, a whole Trace, Initial_States, Oscillation_Monitor options and an optional Observation_Time, and returns the same Violations as the online interface given the same inputs.
4. WHEN the batch function is called without an Observation_Time, THE Monitor_Runner SHALL use the time of the last TraceStep, or 0 for an empty Trace.
5. THE Monitor_Runner SHALL return the list of Violations found so far, at most one per `Monitor` and one per entity for the Oscillation_Monitor, sorted by `time`, then `stepIndex`, then monitor order (spec Monitors in list order, then Oscillation_Monitor Violations by entity ID).
6. THE Monitor_Runner SHALL return the first Violation of the list of criterion 5, or none, as the first violation.
7. IF a TraceStep is passed whose `index` is not one greater than the previous TraceStep's index (or 0 for the first), whose `time` is less than the previous TraceStep's time, or whose `time` is less than the current Observation_Time, or IF an Observation_Time is passed that is less than the current Observation_Time or the last TraceStep's time, THEN THE Monitor_Runner SHALL return an error value that names the problem, SHALL NOT throw, and SHALL keep its earlier Violations unchanged.
8. FOR ALL Traces, Monitor lists, Initial_States and ways of splitting the Trace into calls, THE Monitor_Runner SHALL return the same Violations (chunking independence property).
9. WHEN the same inputs are given twice, THE Monitor_Runner SHALL return deeply equal results.

### Requirement 18: Violations and ghost classes

**User Story:** As the author of findings (M4/M6), I want each violation to carry its rule and class, so that the UI can show the broken sentence and the right ghost glyph.

#### Acceptance Criteria

1. WHEN a spec Monitor is violated, THE Monitor_Runner SHALL set `Violation.monitor` to that `Monitor` value and `Violation.sentence` to its `sentence` field.
2. THE Spec_Engine SHALL provide a pure function that maps a `Violation` to a Ghost_Class: `Stability` and `"oscillation"` to `poltergeist`, `Invariant` to `phantom`, `Response` to `unmet_response`, and `"runaway_loop"` to `runaway`.
3. THE Spec_Engine SHALL describe results only as violations found in the given Trace and SHALL NOT state that a house or rule is safe.

### Requirement 19: Agreement with a brute-force reference monitor

**User Story:** As a developer, I want the online monitors checked against a simple reference, so that an optimisation bug cannot hide a ghost (PB-12).

#### Acceptance Criteria

1. THE Reference_Monitor SHALL compute Violations directly from the definitions in Requirements 12 to 16 by rebuilding the full State_Timeline and checking every TraceStep and every Deadline, without incremental state.
2. FOR ALL generated Traces over a small entity set, generated `Monitor` lists of all three kinds, generated Initial_States and generated Observation_Times, THE Monitor_Runner and the Reference_Monitor SHALL return equal Violation lists (PB-12).
3. THE generator of criterion 2 SHALL produce same-instant steps, steps exactly at a Deadline, Flips exactly at a window edge, `unknown`, `unavailable`, `nan`, infinity and other non-numeric states, threshold-equal numeric values (with every generated threshold within 15 Significant_Digits), Observation_Times that pass a Deadline with no new TraceStep, Stimulus_Steps, steps with and without `cause`, and flapping entities both with and without a `Stability` Monitor in the Monitor list.
4. THE property tests of criterion 2 and Requirement 17.8 SHALL each run at least 100 generated cases using `test/helpers/fc.ts` and SHALL print the fast-check seed on failure.
5. THE Reference_Monitor SHALL apply the Counted_Bad_Interval rule of Requirement 14.9 to 14.12 by finding, for each Bad_Interval, its Entry_Step with a backward scan over the full State_Timeline from the interval's Start_Step, without an incremental flag and without importing or copying the Invariant evaluator.
6. THE generator of criterion 2 SHALL produce, for the `forbidden.entityId` of generated `Invariant` Monitors, Forbidden_Entry_Steps both with and without `cause`, Initial_States in which the Invariant is already bad, TraceSteps that write `forbidden.state` again to an entity already in `forbidden.state` (with and without `cause`), and `guard`s that become true after `forbidden.state` was entered.

### Requirement 20: The 02 §6 examples on handmade timelines

**User Story:** As a reviewer of M5, I want the three documented examples to parse and monitor correctly, so that the milestone exit condition in 08 is met.

#### Acceptance Criteria

1. WHEN a handmade Trace contains 4 Automation_Flips of `light.living` whose first and fourth are less than 10 minutes apart, THE Monitor_Runner SHALL report a Violation of the Stability example of Requirement 3.3 at the fourth flip; WHEN the Trace has only 3 Automation_Flips of `light.living`, THE Monitor_Runner SHALL report none.
2. WHEN a handmade Trace reproduces the S2 `single` timeline (motion on at 0 s with the light turned on by an automation, motion off at 3 s, on at 7 s, light off at 10 s by an automation TraceStep with a `cause`) with an Observation_Time of 16 s, THE Monitor_Runner SHALL report a Violation of the Invariant example of Requirement 4.2 with `time` 15,000 ms; WHEN the Observation_Time is 15 s, THE Monitor_Runner SHALL report none.
3. WHEN a handmade Trace sets `group.family` to `not_home` at 0 s and `lock.front_door` to `locked` at 2 minutes, THE Monitor_Runner SHALL report no Violation of the Response example of Requirement 5.2; WHEN the lock stays `unlocked` and the Observation_Time is 2 minutes plus 1 ms, THE Monitor_Runner SHALL report one Violation with `time` 120,000 ms.
4. WHEN a handmade Trace has Initial_States `binary_sensor.hall_motion` `off` and `light.hall` `on`, sets the motion sensor to `on` at 0 s (TraceStep 0), turns `light.hall` from `on` to `off` at 10 s by a TraceStep without `cause` (TraceStep 1, a `ManualToggle`), and has an Observation_Time of 60 s, THE Monitor_Runner SHALL report no Violation of the Invariant example of Requirement 4.2; WHEN TraceStep 1 instead has a `cause` (an automation's delayed `turn_off`), THE Monitor_Runner SHALL report one Violation with `time` 15,000 ms and `stepIndex` 1.

### Requirement 21: Engineering constraints

**User Story:** As a teammate, I want this module to follow the engine rules, so that it can run in the worker and in the explorer without surprises.

#### Acceptance Criteria

1. THE Spec_Engine SHALL place its source in `packages/engine/src/spec/` and its tests in `packages/engine/test/spec/`, and SHALL NOT modify files in `packages/engine/src/sim/`, `packages/engine/src/parse/` or `packages/engine/src/types.ts`.
2. THE Spec_Engine source SHALL contain no `try`/`catch`, no `throw` for expected failures, no `Date.now()`, no `Math.random()`, and no reference to `fetch`, `XMLHttpRequest`, `WebSocket` or other network APIs, checked by a test that scans the source files.
3. THE Spec_Parser SHALL be a hand-written Tokenizer and recursive-descent parser and SHALL use no parser generator, external grammar tool or LLM.
4. THE Spec_Engine SHALL import only from `packages/engine/src/types.ts` and its own files, with no import from `packages/engine/src/sim/` (D-1), checked by the source-scan test of criterion 2.
5. THE Spec_Engine SHALL return every expected failure as a Diagnostic or an error value, each with a non-empty message.

## Open Questions

Answers from the M2 owner resolved questions 1 to 11 of the first round; the resulting criteria above are firm. Proposals stated in that round that the answers did not contradict (absent-entity semantics 12.4, the Bad_Interval starting at time 0 in 14.2, no Response window for an initial truth in 15.2, the half-open flip window, the Stimulus_Step condition of 16.2, and the Fixed_State_Domain valid states) are treated as accepted. The two items of the second round were decided by the teammate:

- Stability and Oscillation_Monitor on the same entity: the Oscillation_Monitor skips any entity that has a `Stability` Monitor, and M5 applies this rule itself (Requirement 16.1, 16.7).
- Finite numbers: the proposed format is accepted (Glossary Finite_Number_State, Requirement 12.10).

A later review change was decided by the teammate:

- Invariant counts only automation-entered forbidden states, matching the FLIP rule (13.1, 13.4). This replaces the earlier rule that a Bad_Interval from the Initial_States is violated from time 0: such an interval now starts at time 0 but never produces a Violation (Glossary Counted_Bad_Interval, Requirements 14.2, 14.9 to 14.12, 19.5, 19.6, 20.4).

No open questions remain.

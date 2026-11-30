# Implementation Plan: House Spec and Monitors (M5)

## Overview

This plan builds the Spec_Engine in TypeScript inside `@hauntproof/engine`, following the module layout of `design.md`. Source files go under `packages/engine/src/spec/` and tests under `packages/engine/test/spec/`. The order is: diagnostics and ranges, line splitting and the Tokenizer, durations and thresholds, the recursive-descent parser, then entity and state validation, `parseHouseSpec`, the Pretty_Printer and its round-trip properties, then the runner primitives (finite numbers, State_Timeline, conditions), the four evaluators, the runner and ghost classes, the Reference_Monitor and the runner properties, and finally the public API, the 02 §6 examples and the source-scan test.

Every task and sub-task in this plan is required, including every unit test and every property-based test.

Rules that apply to every task:

- The frozen types in `packages/engine/src/types.ts` are imported and never changed. Spec-only types (`KnownEntities`, `MonitorOptions`, `MonitorResult`, `FeedResult`, `MonitorRunner`, `Evaluator`) live in `packages/engine/src/spec/`.
- Nothing under `packages/engine/src/sim/`, `packages/engine/src/parse/` or `packages/engine/src/types.ts` is modified. Code under `src/spec/` imports only from `../types` (or `../../types` from `monitors/`) and from other files in `src/spec/`.
- Code under `src/spec/` has no `try`/`catch`, no `throw`, no `Date.now()`, no `Math.random()`, no DOM and no network or file access. Every expected failure is a `Diagnostic` or a `FeedResult` error value with a non-empty message.
- No message, comment or test name says a house or rule is "safe". Results are violations found in the given Trace.
- Property tests use fast-check through `fcConfig` from `packages/engine/test/helpers/fc.ts` (100 runs, `verbose: 1`), so fast-check prints the seed and path on failure. Each property test is tagged `Feature: house-spec-and-monitors, Property N: ...` in its test name.
- Checkpoints run `pnpm verify` from the repository root (`pnpm typecheck && pnpm test`).

## Tasks

- [x] 1. Build the diagnostic, range and lexical foundations
  - [x] 1.1 Implement `spec/diagnostics.ts` and `spec/range.ts`
    - `diagnostics.ts`: own `err`, `warn`, `info` constructors and `DiagnosticExtras` (for `suggestion`), producing the frozen `Diagnostic` shape and guaranteeing a non-empty `message`; do not import from `parse/diagnostics.ts`
    - `range.ts`: `pos(line, col)`, `range(start, end)`, `charRange(line, col)` for a single character, and `afterLast(token)` for the position just after a Token; 1-based, `col` in UTF-16 code units, `end` just after the last character
    - _Requirements: 2.1, 2.4, 8.1, 21.4, 21.5_

  - [x] 1.2 Implement `spec/keywords.ts` and `spec/distance.ts`
    - `keywords.ts`: the Keyword set and the Duration_Unit set, matched case-insensitively; `isKeyword(text)` and `durationUnitMs(text)` (1,000 / 60,000 / 3,600,000, singular and plural)
    - `distance.ts`: iterative `levenshtein(a, b)` over strings and `keywordSeqDistance(a, b)` over lower-cased keyword lists
    - _Requirements: 2.2, 7.1, 7.2, 8.5, 9.3, 10.1_

  - [x] 1.3 Write unit tests for the foundations in `test/spec/foundation.test.ts`
    - Every constructor returns a non-empty `message`; `charRange` and `afterLast` give the expected 1-based positions, including a character after a surrogate pair
    - `isKeyword` accepts `the`, `The`, `THE`, `Seconds` and rejects `light.hall`, `on`; `durationUnitMs` for all six units in mixed case; `levenshtein` on known pairs (`""`/`abc` = 3, `kitten`/`sitting` = 3); `keywordSeqDistance` on keyword lists
    - _Requirements: 2.1, 2.2, 7.1, 7.2, 21.5_

- [x] 2. Split lines and tokenize sentences
  - [x] 2.1 Implement `spec/lines.ts`
    - `splitLines(text)` splits on `\n`, `\r\n` and `\r`, keeping each Line's 1-based line number
    - `toSentence(line)` removes the Comment (from the first `#` to the end of the Line), trims leading and trailing whitespace, drops one optional trailing `.`, and returns the Sentence text with its start column, or marks the Line blank
    - _Requirements: 1.5, 1.7_

  - [x] 2.2 Implement `spec/tokenize.ts`
    - `tokenize(sentence, lineNo, colOffset): { tokens, diagnostics }` splits on runs of spaces and tabs, keeps the original case, and gives each Token a `SourceRange`
    - The first character outside `A-Z a-z 0-9 _ - . :` in a Token yields an error Diagnostic whose range is that single character and whose message names it; `"` and `'` yield the message that quoted values are not supported
    - Export classification helpers used by the parser: `isEntityIdToken`, `isIntegerToken`, `isThresholdToken`, `isStateToken` (bare, not a Keyword)
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6_

  - [x] 2.3 Write unit tests for line splitting in `test/spec/lines.test.ts`
    - `\n`, `\r\n`, `\r` and mixed endings give the same Lines and line numbers; a Line that is only a Comment or whitespace is blank; `#` mid-line removes the rest; one trailing `.` is dropped and `..` keeps one; the start column accounts for leading whitespace
    - _Requirements: 1.5, 1.7_

  - [x] 2.4 Write unit tests for the Tokenizer in `test/spec/tokenize.test.ts`
    - Token ranges for a worked sentence with tabs and multiple spaces; Keyword case is matched case-insensitively while entity and state text keep their case
    - A bad character (`=`, `(`, `é`) gives a single-character range and a message naming it; `"` and `'` give the quoted-values message; a state that is a Keyword is not a State_Token
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6_

- [x] 3. Parse durations, counts and thresholds
  - [x] 3.1 Implement `spec/durations.ts`
    - `parseDuration(countTok, unitTok)`: Integer_Token check with the whole-number message, positive check with the durations-must-be-positive message, unit to milliseconds, singular or plural for any count, `Number.MAX_SAFE_INTEGER` overflow check; each error at the offending Token
    - `parseFlipCount(tok)`: Integer_Token, accepts 0, overflow check
    - _Requirements: 3.4, 7.1, 7.2, 7.3, 7.4, 7.5_

  - [x] 3.2 Implement `spec/threshold.ts`
    - `parseThreshold(tok)`: Threshold_Token check; error at the Token for more than 15 integer digits or more than 6 fraction digits; `-0` and `-0.0` stored as `0`
    - _Requirements: 6.3, 6.5, 6.6_

  - [x] 3.3 Write unit tests for durations and counts in `test/spec/durations.test.ts`
    - `5 seconds` = 5,000, `1 second` = 1,000, `2 minute` = 120,000, `1 hours` = 3,600,000, mixed-case units; `0 seconds` rejected as not positive; `1.5`, `-1`, `five` rejected as not a whole number; a count large enough to exceed `MAX_SAFE_INTEGER` after conversion rejected; flip count 0 accepted
    - _Requirements: 3.4, 7.1, 7.2, 7.3, 7.4, 7.5_

  - [x] 3.4 Write unit tests for thresholds in `test/spec/threshold.test.ts`
    - `300`, `-2.5`, `0.000001` accepted; 16 integer digits and 7 fraction digits rejected at the Token; `-0` and `-0.0` give `0` with `Object.is(value, 0)`; `1e3` and `.5` are not Threshold_Tokens
    - _Requirements: 6.3, 6.5, 6.6_

- [x] 4. Implement the recursive-descent parser for one sentence
  - [x] 4.1 Implement `spec/grammar.ts`
    - The three Supported_Pattern templates as data (ordered slot and keyword sequences) and their display templates for `suggestion`
    - `patternKeywordSequence(pattern)` for nearest-pattern selection and the canonical keyword text used later by the printer
    - _Requirements: 8.3, 8.4, 8.5, 11.1_

  - [x] 4.2 Implement `spec/atoms.ts` and `spec/conditions.ts`
    - `atoms.ts`: parse one Atom (`IS`, `IS NOT`, `ABOVE`, `BELOW`) into `SpecIsAtom` or `SpecNumericAtom`; a consequent parser that rejects `IS NOT` at the `NOT` Token with the Invariant or Response message; entity slot requires an Entity_ID_Token (domain.object_id message)
    - `conditions.ts`: one or more Atoms joined by `AND`, in written order; `OR`, a parenthesis or another connective is an error at that Token stating that only `AND` is supported
    - _Requirements: 4.3, 5.3, 6.1, 6.2, 6.3, 6.4, 6.7, 8.7_

  - [x] 4.3 Implement `spec/parseSentence.ts`
    - Dispatch on the first Token: `THE` → Ubiquitous, `WHILE` → State_Driven, `WHEN` → Event_Driven; `IF`/`WHERE` → the unsupported-patterns message; any other first Token → nearest pattern by `keywordSeqDistance`, ties Ubiquitous, State_Driven, Event_Driven
    - Produce a provisional `Stability`, `Invariant` or `Response` Monitor (accepting `TIME` and `TIMES`) or diagnostics; a mismatch reports the first Token that does not fit, or `afterLast` when the Sentence ends early, with an "Expected `X`, found `Y`" message and `suggestion` set to the nearest pattern template; Tokens after a complete pattern are an error at the first extra Token
    - Entity membership and state validation are not done here (task 6)
    - _Requirements: 3.1, 3.2, 3.3, 4.1, 4.2, 5.1, 5.2, 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.8, 21.3_

  - [x] 4.4 Write unit tests for the three patterns in `test/spec/parseSentence.test.ts`
    - The worked examples of Req 3.3, 4.2 and 5.2 give exactly the stated Monitor fields; `TIME` and `TIMES` both accepted; lower-case keywords accepted; `IS NOT` in the Invariant and Response consequent is rejected at the `NOT` Token with the matching message
    - _Requirements: 3.1, 3.2, 3.3, 4.1, 4.2, 4.3, 5.1, 5.2, 5.3_

  - [x] 4.5 Write unit tests for conditions in `test/spec/conditions.test.ts`
    - `IS` gives `negated: false`, `IS NOT` gives `negated: true`, `ABOVE`/`BELOW` give `op` and `value`; three Atoms joined by `AND` keep written order; `OR` and `(` are rejected at that Token with the only-`AND` message
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.7_

  - [x] 4.6 Write unit tests for malformed sentences in `test/spec/malformed.test.ts`
    - `THE HOUSE SHAL NOT ...` reports the `SHAL` Token with "Expected `SHALL`, found `SHAL`" and the Ubiquitous template as `suggestion`; a Sentence that ends early reports the position just after the last Token
    - `WHILE`/`WHEN` starts pick their patterns; a Sentence starting with another Token picks the nearest pattern by keyword distance, including a tie broken in pattern order; `IF ... THEN` and `WHERE ...` give the unsupported-patterns message; a non-entity in an entity slot gives the `domain.object_id` message; trailing Tokens are reported at the first extra Token
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8_

- [x] 5. Checkpoint: tokenizer and parser basics
  - Run `pnpm verify` from the repository root. Ensure all tests pass, ask the user if questions arise. This is a commit point.

  - [x] 5.1 Apply review fixes: threshold digit limit and sentence trimming
    - `src/spec/threshold.ts`: replace `MAX_THRESHOLD_INTEGER_DIGITS` (15) and `MAX_THRESHOLD_FRACTION_DIGITS` (6) with one `MAX_THRESHOLD_DIGITS = 15` limit on Significant_Digits (drop the sign and the `.`, strip all leading zeros, count the rest; trailing zeros count). Over the limit, return an error Diagnostic with the exact message `number has too many digits (max 15)` and the Token's range
    - Update `test/spec/threshold.test.ts`: accept exactly 15 Significant_Digits (`123456789012345`, `0.0000001234567890123` with 13, `-12345678901234.5`) and reject 16 (`123456789012345.6`, `1234567890123456`, `1.000000000000000`) with the exact message at the Token range; replace the old 16-integer-digit and 7-fraction-digit tests accordingly (`0.0000001` with 1 Significant_Digit is now accepted); keep `300`, `-2.5`, `0.000001` accepted and the `-0` tests
    - `src/spec/lines.ts`: in `toSentence`, trim trailing whitespace again after dropping the trailing `.`, so the Sentence text and its range never end in whitespace
    - Add unit tests in `test/spec/lines.test.ts`: `rule .` and `rule .  # c` both give the Sentence `rule` with its end column just after the `e`; a Line ` . ` is blank
    - Run `pnpm verify`
    - _Requirements: 1.5, 1.7, 6.5_

- [x] 6. Validate entities and states
  - [x] 6.1 Implement `spec/entities.ts`
    - `KnownEntities` type; `validateEntity(tok, known)` returns an error Diagnostic (severity error) naming the unknown entity, with `suggestion` the closest ID by `levenshtein`, ties lexicographic, and no `suggestion` when the set is empty; `domainOf(id)`
    - Internal helper `collectKnownEntities(ir, layout?)`: trigger `entityIds`, condition `entityId` at any nesting depth, service action `entityIds`, Layout `lights[].entityId`, `luxSensors`, `motionSensors`, `doors`; sorted and de-duplicated
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5_

  - [x] 6.2 Implement `spec/states.ts`
    - `FIXED_STATE_DOMAINS` table from the design (plus `unknown` and `unavailable` for every fixed domain)
    - `validateState(entityId, stateTok)`: case-sensitive Valid_State check for fixed domains, error at the state Token listing the Valid_States with the closest one as `suggestion` (ties lexicographic); any State_Token for other domains
    - `requireNumericDomain(entityId, opTok)`: error at the `ABOVE`/`BELOW` Token stating that the entity has no numeric state
    - _Requirements: 10.1, 10.2, 10.3, 10.4_

  - [x] 6.3 Write unit tests for entity validation in `test/spec/entities.test.ts`
    - Unknown `light.livng` suggests `light.living`; a tie picks the lexicographically smallest; empty Known_Entities gives no `suggestion`; severity is `error`; `collectKnownEntities` on a small IR and Layout includes nested condition entities and is sorted and de-duplicated
    - _Requirements: 9.1, 9.2, 9.3, 9.5_

  - [x] 6.4 Write unit tests for state validation in `test/spec/states.test.ts`
    - `light` with `on`, `off`, `unknown`, `unavailable` accepted; `On` rejected (case-sensitive) with `on` as `suggestion`; `lock` with `open` lists `locked`, `unlocked`, `unknown`, `unavailable`; `sensor` and `input_number` accept any State_Token; `ABOVE` on `light.hall` rejected at the `ABOVE` Token; `ABOVE` on `sensor.lux` accepted
    - _Requirements: 10.1, 10.2, 10.3, 10.4_

- [x] 7. Implement `parseHouseSpec`
  - [x] 7.1 Implement `spec/parseHouseSpec.ts`
    - Size cap first: `new TextEncoder().encode(text).length > 65_536` returns zero monitors and one error Diagnostic naming the 64 KB limit and the actual byte count, before tokenizing
    - For each Line: `toSentence`, skip blank, `tokenize`, `parseSentence`, then validate every entity (one Diagnostic per unknown Token), every state and every numeric atom; a Sentence with any error Diagnostic adds no Monitor; a clean Sentence adds one Monitor in Line order with `sentence` set to the Sentence text and `range` covering it
    - Pure and deterministic; no network, file or environment access
    - This file is not listed in the design's module table; it holds the orchestration the design's flowchart assigns to `parseHouseSpec`
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 9.2, 9.4_

  - [x] 7.2 Write unit tests for `parseHouseSpec` in `test/spec/parseHouseSpec.test.ts`
    - The three worked examples end to end with Known_Entities, including `sentence` and `range`; empty text and comment-only text give zero monitors and zero error Diagnostics; a bad Sentence between two good ones gives two monitors in Line order
    - A Sentence with two unknown entities gives two Diagnostics and no Monitor; size cap at exactly 65,536 bytes (no size-cap Diagnostic) and 65,537 bytes (zero monitors, one Diagnostic naming 65536 and 65537), measured with multi-byte characters as well
    - _Requirements: 1.1, 1.5, 1.6, 1.7, 1.8, 1.9, 9.2, 9.4_

  - [x] 7.3 Write property test for totality in `test/spec/parseHouseSpec.total.property.test.ts`
    - **Property 4: Parser is total and never throws**
    - Generate arbitrary strings, mixtures of valid and corrupted Sentences, and arbitrary Known_Entities; assert a `HouseSpec` is returned without throwing, every Diagnostic has a non-empty `message`, and the monitor count equals the number of Sentences with no error Diagnostic
    - **Validates: Requirements 1.1, 1.3, 1.7, 1.8, 21.5**

  - [x] 7.4 Write property test for determinism in `test/spec/parseHouseSpec.determinism.property.test.ts`
    - **Property 5: Parser determinism**
    - Parsing the same text and Known_Entities twice gives deeply equal `HouseSpec` values
    - **Validates: Requirements 1.4**

  - [x] 7.5 Write property test for the size cap in `test/spec/sizeCap.property.test.ts`
    - **Property 6: Size cap boundary**
    - Generate strings with UTF-8 length near 65,536 (ASCII and multi-byte fillers); at most 65,536 bytes never yields the size-cap Diagnostic; more yields zero monitors and exactly one error Diagnostic naming the limit and the actual byte count
    - **Validates: Requirements 1.9**

- [x] 8. Implement the Pretty_Printer and round-trip properties
  - [x] 8.1 Implement `spec/print.ts`
    - `printMonitor(m)`: canonical Sentence per pattern from `grammar.ts`, upper-case Keywords, single spaces, `TIMES` after the flip count, no trailing period
    - Duration with the largest unit that divides it exactly (hours, minutes, seconds), singular for 1 and plural otherwise; threshold in plain decimal without an exponent, written from the digits of `String(value)` (no trailing zeros; `1.234567890123e-7` prints as `0.0000001234567890123`)
    - _Requirements: 11.1, 11.2, 11.3_

  - [x] 8.2 Create spec generators in `test/spec/helpers/specGen.ts`
    - fast-check arbitraries for valid `Monitor` values of all three kinds over a given Known_Entities set, with whole-second durations, valid states per domain and thresholds within 15 significant digits
    - An arbitrary for valid surface-form Sentences: varied Keyword case, extra spaces and tabs, singular or plural units, optional trailing period, optional trailing Comment
    - A helper `stripMeta(m)` that removes `range` and `sentence`
    - _Requirements: 11.4, 11.5, 11.6_

  - [x] 8.3 Write unit tests for the printer in `test/spec/print.test.ts`
    - Printing the three worked Monitors gives the canonical Sentences; 3,600,000 ms prints `1 hour`, 7,200,000 `2 hours`, 90,000 `90 seconds`, 60,000 `1 minute`; thresholds `0.000001`, `-2.5`, `300` print without exponent
    - _Requirements: 11.1, 11.2, 11.3_

  - [x] 8.4 Write property test for the Monitor round trip in `test/spec/roundtrip.property.test.ts`
    - **Property 1: Monitor → print → parse round trip**
    - Using `specGen`, `parseHouseSpec(printMonitor(m), known)` gives exactly one Monitor equal to `m` after `stripMeta`
    - **Validates: Requirements 11.1, 11.2, 11.3, 11.4, 11.7**

  - [x] 8.5 Write property test for surface-form stability in `test/spec/surfaceForm.property.test.ts`
    - **Property 2: Surface-form parse → print → parse stability**
    - Parse a generated surface-form Sentence, print each Monitor, parse again; the Monitors are equal after `stripMeta`
    - **Validates: Requirements 11.5, 11.7, 2.2, 2.3, 2.5, 7.2**

  - [x] 8.6 Write property test for print idempotence in `test/spec/printIdempotence.property.test.ts`
    - **Property 3: Print idempotence**
    - `printMonitor` then parse then `printMonitor` gives the same text as the first `printMonitor`
    - **Validates: Requirements 11.6, 11.7**

- [x] 9. Checkpoint: parser, validation and printer
  - Run `pnpm verify` from the repository root. Ensure all tests pass, ask the user if questions arise.

- [x] 10. Implement runner primitives
  - [x] 10.1 Implement `spec/number.ts`
    - `parseFiniteNumberState(state)`: the anchored regex `^[+-]?([0-9]+(\.[0-9]*)?|\.[0-9]+)([eE][+-]?[0-9]+)?$`, then `Number(state)` must satisfy `Number.isFinite`, else `undefined`; no import of the simulator's numeric code
    - _Requirements: 12.5, 12.6, 12.7, 12.8, 12.10_

  - [x] 10.2 Implement `spec/timeline.ts`
    - `applyEffect(states, step)` returns the next state record without mutating the input; `flipOf(step, entityId)`, `isAutomationFlip(step)` (Flip with `cause` present) and `isStimulusStep(step)` (channel `env`, `EnvCommand.kind !== "Advance"`)
    - _Requirements: 12.2, 13.1, 16.1, 16.2_

  - [x] 10.3 Implement `spec/evalCondition.ts`
    - `evalCondition(cond, states)`: conjunction of Atoms; absent entity gives `IS` false, `IS NOT` true, numeric false; `ABOVE` strictly greater and `BELOW` strictly less on a Finite_Number_State, false otherwise
    - _Requirements: 12.4, 12.5, 12.6, 12.7, 12.9_

  - [x] 10.4 Write property test for the finite-number rule in `test/spec/number.property.test.ts`
    - **Property 7: Finite-number rule is strict**
    - For generated strings (including `unknown`, `unavailable`, `nan`, `inf`, `infinity`, `1e999`, padded and underscored numbers) `parseFiniteNumberState` returns a number exactly when the regex matches and `Number` is finite; an `ABOVE`/`BELOW` Atom over a rejected state evaluates to false; the generator always includes `5`, `-2.5`, `.5`, `1e3`, `" 5 "`, `1_000`, `0x10`, `nan`
    - **Validates: Requirements 12.5, 12.6, 12.7, 12.8, 12.10**

  - [x] 10.5 Write unit tests for finite numbers in `test/spec/number.test.ts`
    - `5`, `-2.5`, `.5`, `1e3`, `+7`, `5.` accepted with the right values; `" 5 "`, `1_000`, `0x10`, `nan`, `inf`, `Infinity`, `1e999`, `""` rejected
    - _Requirements: 12.10_

  - [x] 10.6 Write unit tests for the timeline in `test/spec/timeline.test.ts`
    - `applyEffect` leaves the input object unchanged; a step with `effect.old === null` is not a Flip; an unchanged value is not a Flip; a Flip with `cause` is an Automation_Flip and one without is not; `env` steps with `Advance` are not Stimulus_Steps and other `env` commands are
    - _Requirements: 12.2, 13.1, 16.1, 16.2_

  - [x] 10.7 Write unit tests for condition evaluation in `test/spec/evalCondition.test.ts`
    - Absent entity under `IS`, `IS NOT` and `ABOVE`; threshold-equal value is false for `ABOVE` and `BELOW`; `unknown`, `unavailable` and `nan` give false for numeric atoms; a conjunction is false when one Atom is false
    - _Requirements: 12.4, 12.5, 12.6, 12.7, 12.9_

- [x] 11. Implement the monitor evaluators
  - [x] 11.1 Implement `spec/monitors/evaluator.ts`
    - The internal `Evaluator` interface (`onStep`, `onObservation`, `violation`) and a shared helper that tracks the index of the last TraceStep with `time <= t` (or −1) for Deadline violations
    - _Requirements: 14.4, 15.5_

  - [x] 11.2 Implement `spec/monitors/stability.ts`
    - Count only Automation_Flips of `entityId` in the half-open window `(t − windowMs, t]`; report the first time the count exceeds `maxFlips` with that step's index and time; keep only the first
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 18.1_

  - [x] 11.3 Implement `spec/monitors/invariant.ts`
    - Bad when `guard` holds and `forbidden.entityId` is in `forbidden.state`; open at 0 when the Initial_States are bad; open and close at step times; report at `s + toleranceMs` when a later step time or Observation_Time exceeds it while still bad, with `stepIndex` the last step at or before the Deadline or −1; nothing when it closes in time or the Deadline is not yet passed; keep the earliest
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7, 14.8, 18.1_

  - [x] 11.4 Implement `spec/monitors/response.ts`
    - Open a window on a false→true `trigger` change after a step (none for initial truth); satisfy when `required` holds at the opening step or a later step with time at or before the Deadline; keep the window open when `trigger` turns false; report at the Deadline when a later step time or Observation_Time exceeds it, with the last step at or before the Deadline; keep the earliest Deadline
    - _Requirements: 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 18.1_

  - [x] 11.5 Implement `spec/monitors/oscillation.ts`
    - Export `OSCILLATION_MAX_FLIPS = 4` and `OSCILLATION_WINDOW_MS = 60_000`
    - Take `skip: ReadonlySet<string>` at construction and keep no accumulator for skipped entities; per other entity, report when more than 4 Automation_Flips lie in `(t − 60_000, t]` with no Stimulus_Step between the first and last of them; `monitor: "oscillation"`, `stepIndex` and `time` of the exceeding flip, `sentence` built from the entity ID and both constants; one per entity, smallest step index
    - _Requirements: 16.1, 16.2, 16.3, 16.5, 16.6, 16.7_

  - [x] 11.6 Write unit tests for the Stability evaluator in `test/spec/stability.test.ts`
    - Count exceeds `maxFlips` at the right step; a flip exactly `windowMs` after the first is outside the window; manual and environment flips are ignored; only the first violation is kept; `maxFlips` 0 fires on the first Automation_Flip
    - _Requirements: 13.1, 13.2, 13.3, 13.4_

  - [x] 11.7 Write unit tests for the Invariant evaluator in `test/spec/invariant.test.ts`
    - Bad from time 0 through Initial_States; closing exactly at the Deadline gives no violation; an Observation_Time past the Deadline with no new step gives a violation at `s + toleranceMs`; `stepIndex` −1 when no step lies at or before the Deadline; same-instant intermediate bad states open an interval; only the earliest Deadline is kept
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7, 14.8, 12.3_

  - [x] 11.8 Write unit tests for the Response evaluator in `test/spec/response.test.ts`
    - Initial truth opens no window; `required` already holding at the opening step satisfies; satisfaction exactly at the Deadline counts; trigger turning false keeps the window open; an Observation_Time past the Deadline alone reports the violation; Deadline equal to the Observation_Time reports nothing; only the earliest Deadline is kept
    - _Requirements: 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7_

  - [x] 11.9 Write unit tests for the Oscillation evaluator in `test/spec/oscillation.test.ts`
    - The constants are exported with values 4 and 60,000; 5 Automation_Flips in 60 s fire at the fifth; a Stimulus_Step between the first and last flip prevents the violation; 4 flips do not fire; the `sentence` contains the entity ID, `4` and `60`; an entity in `skip` never reports; one violation per entity
    - _Requirements: 16.2, 16.3, 16.5, 16.6, 16.7_

- [x] 12. Implement the runner and ghost classes
  - [x] 12.1 Implement `spec/runner.ts`
    - `MonitorOptions`, `MonitorResult`, `FeedResult`, `MonitorRunner`; `createMonitorRunner(monitors, initialStates, options)` builds a working copy of the states, one evaluator per spec Monitor in list order, `stabilityEntities` from every `Stability` Monitor, and the Oscillation evaluator with that set as `skip` unless `options.oscillation === false`
    - `feed(steps, now)` validates index contiguity, non-decreasing step time, step time not below the current Observation_Time, and `now` not below the previous Observation_Time or the last step time, before any mutation; on failure returns `{ kind: "error", message, result }` with state unchanged
    - Calls `onStep` for every step after applying its effect, then `onObservation(now)`; `current()` sorts by `time`, `stepIndex`, then monitor order (spec Monitors in list order, oscillation by entity ID) and sets `first`
    - `runMonitors(monitors, trace, initialStates, options?, observationTime?)` feeds the whole Trace once with the given Observation_Time, or the last step's time, or 0
    - _Requirements: 12.1, 12.2, 12.3, 16.4, 16.7, 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 17.7, 17.9, 18.1_

  - [x] 12.2 Implement `spec/ghost.ts`
    - `ghostClassOf(v)`: `Stability` and `"oscillation"` → `poltergeist`, `Invariant` → `phantom`, `Response` → `unmet_response`, `"runaway_loop"` → `runaway`
    - _Requirements: 18.2_

  - [x] 12.3 Write unit tests for the runner in `test/spec/runner.test.ts`
    - Each ordering error (index gap, first index not 0, time going back, step time below the Observation_Time, Observation_Time going back or below the last step time) returns an error value naming the problem and keeps earlier violations; the caller's `initialStates` object is not mutated
    - Violations are sorted by time, step index and monitor order, and `first` is the head or `undefined`; `runMonitors` without an Observation_Time uses the last step time, or 0 for an empty Trace; `oscillation: false` disables the built-in monitor; `Violation.monitor` and `sentence` come from the violated Monitor
    - _Requirements: 16.4, 17.4, 17.5, 17.6, 17.7, 18.1_

  - [x] 12.4 Write unit tests for ghost classes in `test/spec/ghost.test.ts`
    - One case per mapping, including `"oscillation"` and `"runaway_loop"`
    - _Requirements: 18.2_

- [x] 13. Checkpoint: runner and evaluators
  - Run `pnpm verify` from the repository root. Ensure all tests pass, ask the user if questions arise.

- [x] 14. Reference monitor and runner properties
  - [x] 14.1 Implement the Reference_Monitor in `test/spec/helpers/reference.ts`
    - Recompute Violations from the definitions of Requirements 12 to 16 with no incremental state: rebuild the full State_Timeline, check every TraceStep and every Deadline against the Observation_Time, apply the same Stability-entity skip for oscillation, and sort as the runner does
    - Use its own small helpers (finite-number check, flip checks) written from the requirement text, not imports of the evaluator files
    - _Requirements: 19.1_

  - [x] 14.2 Create trace generators in `test/spec/helpers/traceGen.ts`
    - Arbitraries for Traces over a small entity set with contiguous indices and non-decreasing times, Monitor lists of all three kinds, Initial_States and Observation_Times
    - Bias toward same-instant steps, steps exactly at a Deadline, Flips exactly at a window edge, `unknown`, `unavailable`, `nan`, `inf` and other non-numeric states, threshold-equal values, Observation_Times past a Deadline with no new step, Stimulus_Steps, steps with and without `cause`, and flapping entities with and without a `Stability` Monitor
    - An arbitrary for splitting a Trace into contiguous chunks with per-chunk Observation_Times
    - _Requirements: 19.3_

  - [x] 14.3 Write property test for reference agreement in `test/spec/reference.property.test.ts`
    - **Property 8: Monitors agree with the brute-force reference (PB-12)**
    - `runMonitors` and the Reference_Monitor return equal Violation lists for generated inputs
    - **Validates: Requirements 19.1, 19.2, 19.3, 19.4, 12, 13, 14, 15, 16**

  - [x] 14.4 Write property test for chunking independence in `test/spec/chunking.property.test.ts`
    - **Property 9: Online vs batch / chunking independence**
    - For every generated split (including single-step chunks and the whole Trace), the online runner and `runMonitors` return deeply equal, identically sorted results; running the same inputs twice gives deeply equal results
    - **Validates: Requirements 17.2, 17.3, 17.5, 17.8, 17.9, 19.4**

  - [x] 14.5 Write property test for ordering rejection in `test/spec/ordering.property.test.ts`
    - **Property 10: Runner rejects bad ordering without losing state**
    - After a valid prefix, a bad step or Observation_Time returns `kind: "error"` with a non-empty message, does not throw, and `current()` equals its value before the bad call
    - **Validates: Requirements 17.7**

  - [x] 14.6 Write property test for violation uniqueness in `test/spec/uniqueness.property.test.ts`
    - **Property 11: At most one violation per monitor and per oscillation entity**
    - At most one Violation per spec Monitor and per oscillation entity; the list is sorted by time, step index and monitor order; `first` is the head
    - **Validates: Requirements 13.3, 14.8, 15.7, 16.6, 17.5, 17.6**

  - [x] 14.7 Write property test for the oscillation skip in `test/spec/oscillationSkip.property.test.ts`
    - **Property 12: No oscillation violation for an entity with a Stability monitor**
    - With oscillation enabled, no oscillation Violation names a `Stability` entity; the oscillation Violations for other entities equal those for the same inputs with all `Stability` Monitors removed
    - **Validates: Requirements 16.1, 16.7**

- [x] 15. Public API, documented examples and engineering checks
  - [x] 15.1 Wire the public API in `spec/index.ts`
    - Re-export `parseHouseSpec`, `printMonitor`, `runMonitors`, `createMonitorRunner`, `ghostClassOf`, `OSCILLATION_MAX_FLIPS`, `OSCILLATION_WINDOW_MS` and the types `KnownEntities`, `MonitorOptions`, `MonitorResult`, `FeedResult`, `MonitorRunner`; no logic
    - The design also re-exports these from `packages/engine/src/index.ts`, which is outside `src/spec/`. Ask the user before making that one-line edit; if declined, leave `src/index.ts` unchanged
    - _Requirements: 16.3, 17.1, 17.3, 18.2_

  - [x] 15.2 Write the 02 §6 example and demo-loop tests in `test/spec/examples.test.ts`
    - Import through `src/spec/index.ts`; parse each example Sentence with `parseHouseSpec`, then run handmade Traces
    - Stability: 4 Automation_Flips of `light.living` within 10 minutes report at the fourth; 3 report none
    - Invariant (S2 `single` timeline: motion on 0 s, off 3 s, on 7 s, light off 10 s): Observation_Time 16 s reports `time` 15,000; 15 s reports none
    - Response: `group.family` `not_home` at 0 s and lock `locked` at 2 min reports none; lock `unlocked` with Observation_Time 120,001 ms reports one Violation at 120,000
    - Demo loop: `light.living` flipping 5 times in 60 s by automation with no outside event gives exactly one oscillation Violation with an empty spec; exactly one `Stability` Violation and no oscillation one with `THE HOUSE SHALL NOT light.living FLIP MORE THAN 3 TIMES IN 10 minutes`; a `Stability` Monitor with a high `maxFlips` that never fires still suppresses the oscillation Violation; `ghostClassOf` gives `poltergeist`, `phantom` and `unmet_response`
    - _Requirements: 16.7, 18.1, 18.2, 20.1, 20.2, 20.3_

  - [x] 15.3 Write the source-scan test in `test/spec/sourceScan.test.ts`
    - Read every `.ts` file under `packages/engine/src/spec/` recursively as text and assert no `try`, `catch`, `throw`, `Date.now`, `Math.random`, `fetch`, `XMLHttpRequest`, `WebSocket`, `process.`, `require(` or `node:` import
    - Every import path resolves inside `src/spec/` or to `src/types.ts`; none resolves into `src/sim/` or `src/parse/`
    - No string literal contains the word `safe` as a whole word (case-insensitive, so `MAX_SAFE_INTEGER` does not match)
    - _Requirements: 1.2, 18.3, 21.1, 21.2, 21.3, 21.4_

- [x] 16. Final checkpoint
  - Run `pnpm verify` from the repository root. Ensure all tests pass, ask the user if questions arise.

- [x] 17. Apply review change: Invariant counts only automation-entered forbidden states
  - [x] 17.1 Update `spec/monitors/invariant.ts` to the Counted_Bad_Interval rule
    - Track, per evaluator, `inForbidden` (from the Initial_States, absent is not in `forbidden.state`) and `entryHasCause` (initially `false`: Initial_States count as no cause)
    - After each step's effect: when `forbidden.entityId` changes into `forbidden.state` in the State_Timeline (from another value or absent), set `entryHasCause = step.cause !== undefined`; a write of `forbidden.state` to an entity already in it changes nothing
    - Open each Bad_Interval as `{ s, counted: entryHasCause }`; an interval that is bad at the Initial_States position opens as `{ s: 0, counted: false }`
    - Apply the unchanged Deadline, `time` and `stepIndex` rules only to counted intervals; an uncounted interval never reports
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7, 14.8, 14.9, 14.10, 14.11, 14.12_

  - [x] 17.2 Update the Reference_Monitor in `test/spec/helpers/reference.ts` to the new rule
    - For each Bad_Interval, find its Entry_Step by a backward scan over the full State_Timeline from the interval's Start_Step; count the interval only when the Entry_Step exists and has a `cause`; an interval that begins at the Initial_States position never counts
    - Write the helper from the text of Requirement 14.9–14.12, independently of `spec/monitors/invariant.ts` (no import, no copy)
    - Update `test/spec/helpers/traceGen.ts` only if needed so that Forbidden_Entry_Steps occur both with and without `cause`, Initial_States are sometimes already bad, `forbidden.state` is sometimes written again to an entity already in it (with and without `cause`), and guards sometimes become true after the forbidden state was entered
    - _Requirements: 14.9, 14.10, 14.11, 14.12, 19.1, 19.3, 19.5, 19.6_

  - [x] 17.3 Update affected unit tests and add the new Invariant tests
    - Update the "bad from time 0" cases in `test/spec/invariant.test.ts`: Initial_States with the forbidden state and a true guard now give no violation, however late the Observation_Time
    - Update `test/spec/runner.test.ts` and `test/spec/examples.test.ts` wherever a test relies on an Invariant violated from the Initial_States (for example `BAD_INITIAL` in the ordering, `first`, default Observation_Time and error-recovery tests): set the forbidden state by a TraceStep with `cause` instead, and keep each test's original intent
    - Add in `test/spec/invariant.test.ts`: a `ManualToggle`-style write (no `cause`) turning the light off while motion is on gives no violation; an automation's delayed `turn_off` (with `cause`) gives a violation at s + `toleranceMs`; Initial_States forbidden plus guard give no violation; the guard becoming true after an automation set the forbidden state gives a violation at the guard step's time plus `toleranceMs`; an automation re-writing `off` after a manual `off` gives no violation
    - Add the Requirement 20.4 example in `test/spec/examples.test.ts` through `parseHouseSpec`: no `cause` at 10 s gives no violation at Observation_Time 60 s; `cause` at 10 s gives one violation with `time` 15,000 and `stepIndex` 1
    - _Requirements: 14.2, 14.9, 14.10, 14.11, 14.12, 17.4, 17.5, 17.6, 17.7, 20.2, 20.4_

  - [x] 17.4 Add the rule to `.kiro/steering/limitations.md`
    - One line in "Assumptions to disclose", next to the FLIP line: house-spec `WHILE` (Invariant) rules count a forbidden state only when an automation set it, so a forbidden state from the starting states, a sensor, the environment or a manual change (for example `ManualToggle`) never produces a violation
    - _Requirements: 14.10, 14.12, 18.3_

  - [x] 17.5 Checkpoint: review change
    - Run `pnpm verify` from the repository root. Property 8 (PB-12) and the other spec properties must pass. Ensure all tests pass, ask the user if questions arise.
    - _Requirements: 19.2, 19.4, 19.5, 19.6_

## Notes

- Every task and sub-task is required. None may be skipped.
- Each task references requirement criteria for traceability; property tests cite their design property and the design's Validates line.
- `spec/parseHouseSpec.ts` (task 7.1) and `spec/monitors/evaluator.ts` (task 11.1) are not in the design's module table. They hold logic the design places in `parseHouseSpec` and in the internal `Evaluator` contract.
- Editing `packages/engine/src/index.ts` (task 15.1) is the only change outside `src/spec/` that the design calls for, and it waits for the user's approval.
- Task 17 applies a later review change (Invariant counts only automation-entered forbidden states, Requirement 14.9–14.12). The completed tasks 11 to 16 describe the earlier rule and stay as they are; where they conflict with task 17, task 17 and the current requirements win.
- Task 17.4 edits `.kiro/steering/limitations.md`, which is outside `packages/engine/`.
- The simulator (M2), explorer (M4) and web editor (M8) are out of scope. Tests build `TraceStep[]` values by hand or by generator and never import from `src/sim/`.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2"] },
    { "id": 1, "tasks": ["1.3", "2.1", "2.2", "3.1", "3.2", "4.1"] },
    { "id": 2, "tasks": ["2.3", "2.4", "3.3", "3.4", "4.2"] },
    { "id": 3, "tasks": ["4.3", "4.5"] },
    { "id": 4, "tasks": ["4.4", "4.6"] },
    { "id": 5, "tasks": ["5.1"] },
    { "id": 6, "tasks": ["6.1", "6.2", "8.1", "8.2"] },
    { "id": 7, "tasks": ["6.3", "6.4", "7.1", "8.3"] },
    { "id": 8, "tasks": ["7.2", "7.3", "7.4", "7.5", "8.4", "8.5", "8.6"] },
    { "id": 9, "tasks": ["9"] },
    { "id": 10, "tasks": ["10.1", "10.2", "11.1", "12.2"] },
    { "id": 11, "tasks": ["10.3", "10.5", "10.6", "11.2", "11.5", "12.4"] },
    { "id": 12, "tasks": ["10.4", "10.7", "11.3", "11.4", "11.6", "11.9"] },
    { "id": 13, "tasks": ["11.7", "11.8", "12.1"] },
    { "id": 14, "tasks": ["12.3"] },
    { "id": 15, "tasks": ["13"] },
    { "id": 16, "tasks": ["14.1", "14.2", "15.1"] },
    { "id": 17, "tasks": ["14.3", "14.4", "14.5", "14.6", "14.7", "15.2", "15.3"] },
    { "id": 18, "tasks": ["16"] },
    { "id": 19, "tasks": ["17.1", "17.2", "17.4"] },
    { "id": 20, "tasks": ["17.3"] },
    { "id": 21, "tasks": ["17.5"] }
  ]
}
```

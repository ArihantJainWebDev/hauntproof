# Design Document

## Overview

The Spec_Engine (milestone M5) turns a short house specification, written in the three EARS patterns of `02` §6, into the frozen `Monitor` IR, prints that IR back as canonical text, and evaluates the monitors online over a simulator `TraceStep[]`. It also provides the built-in oscillation monitor that flags self-sustaining flapping even when the house spec has nothing to say about an entity.

All of this is pure TypeScript. It lives only in `packages/engine/src/spec/`, with tests in `packages/engine/test/spec/`. It uses no DOM, no network, no filesystem, no `Date.now()`, no `Math.random()`, no LLM, and it never throws: every expected failure is returned as a `Diagnostic` or an error value. It imports only from `packages/engine/src/types.ts` and its own files (Req 21.1–21.5).

Public API (new file `packages/engine/src/spec/index.ts`, re-exported from `packages/engine/src/index.ts`):

```ts
// Parsing
export function parseHouseSpec(text: string, known: KnownEntities): HouseSpec;

// Pretty-printing
export function printMonitor(m: Monitor): string;

// Monitoring — batch
export function runMonitors(
  monitors: Monitor[],
  trace: TraceStep[],
  initialStates: Record<string, string>,
  options?: MonitorOptions,
  observationTime?: number,
): MonitorResult;

// Monitoring — online (incremental)
export function createMonitorRunner(
  monitors: Monitor[],
  initialStates: Record<string, string>,
  options?: MonitorOptions,
): MonitorRunner;

// Ghost classification
export function ghostClassOf(v: Violation): GhostClass;

// Built-in oscillation thresholds (Req 16.3)
export const OSCILLATION_MAX_FLIPS: 4;
export const OSCILLATION_WINDOW_MS: 60_000;
```

Supporting public types (declared in `src/spec/`, **not** added to `types.ts`, per Req 12.1 / 16.3 / 21.1):

```ts
export interface KnownEntities {
  /** Every entity ID the IR and optional Layout reference (Req 9.1). Sorted, de-duplicated. */
  ids: string[];
}

export interface MonitorOptions {
  /** Oscillation monitor on by default (Req 16.4). The skip of entities that have a
   *  Stability monitor (Req 16.7) is always applied and has no option. */
  oscillation?: boolean;
}

export interface MonitorResult {
  violations: Violation[]; // sorted (Req 17.5); at most one per Monitor, one per entity for oscillation
  first: Violation | undefined; // Req 17.6
}

/** Rejected input is returned, never thrown (Req 17.7). */
export type FeedResult =
  | { kind: "ok"; result: MonitorResult }
  | { kind: "error"; message: string; result: MonitorResult };

export interface MonitorRunner {
  /** Feed the next contiguous TraceStep[] and the new Observation_Time. */
  feed(steps: TraceStep[], observationTime: number): FeedResult;
  /** Current violations, sorted (Req 17.5). Pure read, no state change. */
  current(): MonitorResult;
}
```

## Architecture

```mermaid
flowchart TD
  subgraph Parse["parseHouseSpec(text, known)"]
    A[text] --> B[Size_Cap check\nTextEncoder bytes vs 65536]
    B -->|over 64 KB| Z1[HouseSpec: 0 monitors + 1 error Diagnostic]
    B -->|ok| C[Split into Lines on \\n \\r\\n \\r]
    C --> D[Per Line: strip Comment, trim, drop one trailing dot, trim end again]
    D -->|blank| SKIP[ignore]
    D -->|Sentence| E[Tokenizer: Tokens with SourceRange]
    E --> F[Recursive-descent parser\nby first keyword THE/WHILE/WHEN]
    F -->|error diagnostics| G[add diagnostics, no Monitor, next Line]
    F -->|ok| H[Validate entities / states / numerics]
    H -->|error| G
    H -->|ok| I[one Monitor, in Line order]
    G & I --> J[HouseSpec: monitors + diagnostics]
  end

  subgraph Run["runMonitors / createMonitorRunner"]
    K[initialStates] --> L[State_Timeline\nupdated by each TraceStep.effect]
    M[TraceStep in index order] --> L
    L --> N[Per Monitor incremental evaluator\nStability / Invariant / Response]
    R[Monitor list] --> S[stabilityEntities set\nentityId of every Stability monitor]
    S --> O
    L --> O[Oscillation evaluator per flipping entity\nskips entities in stabilityEntities]
    P[Observation_Time after each step] --> N
    P --> O
    N & O --> Q[Violations sorted by time, stepIndex, monitor order]
  end
```

Every function is pure and synchronous over immutable inputs. The parser threads the current Line's base position so every Token and Diagnostic carries a 1-based `SourceRange`. The runner keeps per-monitor accumulators between `feed` calls; a fresh batch call builds a runner, feeds the whole trace once, and reads the result (Req 17.3), so batch and online share one code path.

## Components and Interfaces

Module layout under `packages/engine/src/spec/`:

| Module | Responsibility |
|---|---|
| `index.ts` | Re-exports the public API above. No logic beyond wiring. |
| `diagnostics.ts` | Own `err` / `warn` / `info` constructors and `DiagnosticExtras`, each guaranteeing a non-empty `message` (Req 21.5). **Not** imported from `parse/diagnostics.ts` — see "Design decision: own diagnostic constructors". |
| `range.ts` | `pos(line, col)`, `range(start, end)`, `charRange(line, col)` (a single-character range for Req 2.4), and `afterLast(token)` (the position just after a Token, for end-of-sentence errors, Req 8.1). 1-based, `col` counts UTF-16 code units, `end` is just after the last character (Req 2.1), matching `parse/range.ts` conventions without importing it. |
| `lines.ts` | `splitLines(text)`: splits on `\n`, `\r\n`, `\r`, keeping each Line's 1-based line number and start column. `toSentence(line)`: removes the Comment (first unquoted `#` to end of line — there are no quotes in P0, so the first `#`), trims, drops one optional trailing `.`, then trims trailing whitespace again, and reports whether the Line is blank. The second trim means the Sentence text and its range never end in whitespace (Req 1.7), which matters because the web editor underlines that range: `rule .` and `rule .  # c` both give the Sentence `rule`, whose range ends just after the `e`. |
| `tokenize.ts` | `tokenize(sentence, lineNo, colOffset): { tokens: Token[]; diagnostics: Diagnostic[] }`. Splits on runs of spaces/tabs (Req 2.5), keeps original case (Req 2.3), assigns each Token a `SourceRange`. Scans each Token for a character outside `A-Z a-z 0-9 _ - . :`; the first bad character yields an error Diagnostic at that single character, naming it, with the quote-specific message for `"`/`'` (Req 2.4). Classification (Keyword, Duration_Unit, Entity_ID_Token, Integer_Token, Threshold_Token, State_Token) is done lazily by the parser via helpers here, so the Tokenizer stays dumb. |
| `keywords.ts` | The `Keyword` set and `Duration_Unit` set, matched case-insensitively; `isKeyword(text)`, `durationUnitMs(text)`. |
| `grammar.ts` | The three `Supported_Pattern` keyword templates as data (ordered token-kind sequences), used both by the parser and by the nearest-pattern suggestion (Req 8.3–8.5) and the pretty-printer templates (Req 11.1). |
| `cursor.ts` | The Token cursor shared by `atoms.ts`, `conditions.ts` and `parseSentence.ts`. `TokenCursor` holds one Sentence's Tokens, a read position `pos` and the nearest-pattern `suggestion`; `Parsed<T>` is `{ ok: true; value } \| { ok: false; diagnostic }`. Helpers: `createCursor`, `peek`, `advance`, `atEnd`, `isKw` (case-insensitive Keyword match, Req 2.2), `expectKeyword`, `expected` ("Expected X, found Y" at the Token or at `endRange`, Req 8.1, 8.2), `endRange` (just after the last Token, Req 8.1), `rangeOf`, `describeFound` and `fail` (attaches `suggestion`, Req 8.3). A parse function never consumes a Token it does not recognise; the first failure stops parsing the Sentence. The cursor is local to one Sentence, so parsing stays deterministic (Req 1.4). |
| `parseSentence.ts` | Recursive-descent parser for one Sentence. Dispatches on the first Token: `THE` → Ubiquitous, `WHILE` → State_Driven, `WHEN` → Event_Driven (Req 8.4); `IF`/`WHERE` → the unsupported-pattern message (Req 8.6); anything else → nearest pattern by keyword-sequence edit distance (Req 8.5). Produces a provisional monitor plus diagnostics; trailing Tokens after a complete pattern are an error at the first extra Token (Req 8.8). It returns at most one Diagnostic per Sentence and does no entity or state validation. Exports: `parseSentence(tokens): Parsed<ParsedSentence>`; `ParsedSentence` (`ParsedStability \| ParsedInvariant \| ParsedResponse`, each holding the provisional `MonitorBody` and the Tokens of every entity, state, count and duration so the caller can report Req 9 and Req 10 errors at the right Token); `MonitorBody` (a `Monitor` without `sentence` and `range`); `completeMonitor(body, sentence, range)`, which adds the fields only `parseHouseSpec` knows (Req 1.7); `entityTokensOf(parsed)`, every `<entity>` Token in written order (Req 9.4); and `nearestPattern(tokens)` (Req 8.4, 8.5). |
| `conditions.ts` | Parses a Condition_Clause: one or more Atoms joined by `AND`, mapping each to `SpecIsAtom` / `SpecNumericAtom` in written order (Req 6.1–6.4). Rejects `OR`, parentheses and other connectives at the offending Token (Req 6.7). |
| `atoms.ts` | Parses one Atom (`IS` / `IS NOT` / `ABOVE` / `BELOW`), including the `NOT`-in-consequent rejection for Invariant/Response (Req 4.3, 5.3). |
| `durations.ts` | `parseDuration(countTok, unitTok)`: Integer_Token check (Req 7.4), positive check (Req 7.3), unit→ms (Req 7.1), plural/singular acceptance (Req 7.2), `MAX_SAFE_INTEGER` overflow check (Req 7.5). `parseFlipCount(tok)`: Integer_Token, `>= 0` (Req 3.4), overflow (Req 7.5). |
| `threshold.ts` | `parseThreshold(tok)`: validates the Threshold_Token, enforces at most `MAX_THRESHOLD_DIGITS = 15` Significant_Digits (Req 6.5), maps `-0` to `0` (Req 6.6), returns the numeric `value`. Significant_Digits are counted by removing the sign and the `.`, stripping all leading zeros, and counting what is left (`0.000001` → 1, `-2.5` → 2, `300` → 3, `1.50` → 3). Over the limit it returns an error Diagnostic with the exact message `number has too many digits (max 15)` and the Token's range. The single constant replaces the earlier `MAX_THRESHOLD_INTEGER_DIGITS` (15) and `MAX_THRESHOLD_FRACTION_DIGITS` (6), which together allowed 21 digits. A JavaScript number holds only 15 to 17 decimal digits exactly, so a 21-digit token could parse to a value that prints back differently. See "Design decision: 15 significant digits". |
| `entities.ts` | `validateEntity(tok, known)`: Entity_ID_Token shape (Req 8.7); membership in Known_Entities with closest-by-Levenshtein `suggestion`, ties lexicographic, no suggestion when the set is empty (Req 9.2–9.5). `domainOf(id)`. |
| `states.ts` | `FIXED_STATE_DOMAINS` table (Req Glossary Fixed_State_Domain) and `validateState(entityId, stateTok)`: valid-state check for fixed-state domains with closest-valid suggestion (Req 10.1), any `State_Token` accepted for other domains (Req 10.2), case-sensitive comparison (Req 10.4); `requireNumericDomain(entityId, opTok)` rejects numeric atoms on fixed-state domains (Req 10.3). |
| `distance.ts` | `levenshtein(a, b)` for entity and state suggestions; `keywordSeqDistance(a, b)` over keyword-kind sequences for nearest-pattern selection. Pure, iterative, bounded. |
| `print.ts` | `printMonitor(m)`: canonical Sentence per pattern (Req 11.1), largest-unit duration with correct plural (Req 11.2), plain-decimal threshold without exponent (Req 11.3): take the digits and exponent of `String(value)` (the shortest form that parses back to the same number) and write them out as a plain decimal, so `1.234567890123e-7` prints as `0.0000001234567890123`. No fixed fraction-digit cap. |
| `number.ts` | `parseFiniteNumberState(state): number \| undefined`. Implements Finite_Number_State: the regex `^[+-]?([0-9]+(\.[0-9]*)?|\.[0-9]+)([eE][+-]?[0-9]+)?$`, then `Number(state)` must be finite (`Number.isFinite`), else `undefined` (Req 12.5–12.8, 12.10). Accepts `5`, `-2.5`, `.5`, `1e3`; rejects `" 5 "`, `1_000`, `0x10`, `nan`. Used only by the runner. |
| `timeline.ts` | `applyEffect(states, step)` returns the next `Record<string,string>` (structurally; the runner keeps a mutable working copy internally but never mutates the caller's input). `flipOf(step, entityId)` and `isAutomationFlip(step)` implement Flip and Automation_Flip (Glossary): `effect` present, `effect.old !== null`, `effect.new !== effect.old`; automation-caused iff `step.cause` present. `isStimulusStep(step)`: channel `env` and `EnvCommand.kind !== "Advance"`. |
| `evalCondition.ts` | `evalCondition(cond, states)`: conjunction of atoms (Req 12.9); `IS`/`IS NOT` with absent-state semantics (Req 12.4), numeric atoms via `number.ts` with the strict finite rule (Req 12.5–12.7). |
| `monitors/stability.ts` | Incremental `Stability` evaluator (Req 13). |
| `monitors/invariant.ts` | Incremental `Invariant` evaluator (Req 14), counting only Counted_Bad_Intervals (Req 14.9–14.12). |
| `monitors/response.ts` | Incremental `Response` evaluator (Req 15). |
| `monitors/oscillation.ts` | Incremental Oscillation evaluator (Req 16) and the `OSCILLATION_MAX_FLIPS` / `OSCILLATION_WINDOW_MS` constants. Takes a `skip: ReadonlySet<string>` at construction and ignores every Automation_Flip of an entity in it (Req 16.1, 16.7). |
| `runner.ts` | `createMonitorRunner` and `runMonitors`: owns the State_Timeline, the per-monitor evaluators, order/time validation (Req 17.7), and violation sorting (Req 17.5). At construction it builds `stabilityEntities`, the set of `entityId` values of every `Stability` monitor in the list, and passes it to the Oscillation evaluator as `skip` (Req 16.7). |
| `ghost.ts` | `ghostClassOf(violation)` (Req 18.2). |

### Internal evaluator contract (not exported from `types.ts`)

Each monitor evaluator is a small object with its own accumulator, driven by the runner:

```ts
// internal to src/spec/
interface Evaluator {
  /** Called once per TraceStep, after the State_Timeline has been updated by this step. */
  onStep(step: TraceStep, states: Readonly<Record<string, string>>): void;
  /** Called with the new Observation_Time after each feed (and once per batch). */
  onObservation(now: number): void;
  /** The single Violation this evaluator has decided on, if any (Req 13.3/14.8/15.7/16.6). */
  violation(): Violation | undefined;
}
```

The runner holds one `Evaluator` per spec Monitor (in list order) plus, when enabled, one Oscillation evaluator that internally tracks a per-entity sub-accumulator keyed by entity ID, for every entity not in `stabilityEntities` (Req 16.7). The monitor list is fixed at construction, so `stabilityEntities` never changes during a run and the skip cannot depend on how the Trace is chunked. `onStep` sees the state **after** this step's effect is applied, and the runner calls each evaluator for every step so same-instant intermediate states are observed (Req 12.3). Because each evaluator only ever accumulates and settles on its first qualifying violation, feeding the trace in any chunking yields identical results (Req 17.8).

## Data Models

No new types are added to `packages/engine/src/types.ts`. The design consumes the frozen `Monitor`, `SpecAtom`, `SpecIsAtom`, `SpecNumericAtom`, `SpecCondition`, `HouseSpec`, `TraceStep`, `Violation`, `Diagnostic`, `SourceRange`, `GhostClass`. The `KnownEntities`, `MonitorOptions`, `MonitorResult`, `FeedResult`, `MonitorRunner` and `Evaluator` types above are declared only in `src/spec/`.

### Known_Entities construction

`KnownEntities.ids` is built by the caller (M4) from the IR and optional Layout: every trigger `entityIds`, every condition `entityId` at any nesting depth, every service action `entityIds`, plus Layout `lights[].entityId`, `luxSensors`, `motionSensors`, `doors` (Glossary Known_Entities, Req 9.1). The Spec_Engine takes the finished, de-duplicated, sorted list and does not reach into IR/Layout itself, keeping it independent of M4. A small internal helper `collectKnownEntities(ir, layout?)` is provided for callers and tests, but `parseHouseSpec` accepts the plain `KnownEntities` value.

### State_Timeline

The timeline is `Initial_States` (a `Record<string,string>`), updated by the `effect` of each TraceStep in index order (Req 12.2). An entity with no initial entry and no earlier effect is **absent**: `IS` is false, `IS NOT` is true, numeric atoms are false (Req 12.4). The runner keeps one working `Map<string,string>` and never mutates the caller's `initialStates` object.

### Fixed_State_Domain table

| Domain | Valid states (plus `unknown`, `unavailable`) |
|---|---|
| `light`, `switch`, `input_boolean`, `binary_sensor` | `on`, `off` |
| `lock` | `locked`, `unlocked` |
| `person` | `home`, `not_home` |
| `group` | `on`, `off`, `home`, `not_home` |

Any other domain (e.g. `sensor`, `input_number`) is not fixed-state: any `State_Token` is accepted as a state (Req 10.2), and numeric atoms are allowed (Req 10.3). Comparison is case-sensitive, so `On` is not valid for `light` (Req 10.4).

### Design decision (not in requirements): own diagnostic constructors, no import from `parse/`

Status: proposed.

Req 21.4 restricts the Spec_Engine to importing only from `packages/engine/src/types.ts` and its own files. `parse/diagnostics.ts` is neither `types.ts` nor a Spec_Engine file, so importing its `err`/`warn`/`info` is **not** allowed under 21.4, and the source-scan test of Req 21.2/21.4 would need a `parse/` allowance that the requirement does not grant. Decision: `src/spec/diagnostics.ts` defines its own identical-shaped constructors. They are a few lines, duplication is cheaper than widening the import rule, and it keeps the two engines independent. The `INTERNAL_ERROR_PREFIX` concept from the parser is not needed here because this engine has no top-level catch (it has no `try`/`catch` at all, Req 21.2); every failure is produced as a value at the point it is detected.

### Design decision (not in requirements): nearest-pattern keyword sequences

Status: proposed.

Req 8.5 compares "the Sentence's Keyword sequence" to each pattern's keyword sequence by edit distance. The keyword sequence of a Sentence is the subsequence of its Tokens that are Keywords (including Duration_Units), in order, lower-cased. Each pattern's keyword sequence is the fixed list of Keywords in its template (entity/state/number/duration slots are skipped). Edit distance is standard Levenshtein over those keyword lists. Ties break Ubiquitous, State_Driven, Event_Driven (Req 8.5). This is recorded because "Keyword sequence" is otherwise undefined.

### Design decision: 15 significant digits

Status: accepted (code review).

Req 6.5 limits a Threshold_Token to 15 Significant_Digits in total. Counting rule: drop the sign and the `.`, strip every leading zero of the remaining digit string, count the rest (trailing zeros count). Examples: `0.000001` → 1, `-2.5` → 2, `300` → 3, `0.0000001234567890123` → 13 (accepted), `123456789012345` → 15 (accepted), `123456789012345.6` → 16 (rejected), `1.000000000000000` → 16 (rejected).

Why this guarantees the round trip: an IEEE 754 double has 53 bits of mantissa, so any decimal with at most 15 significant digits maps to a distinct double (15 = `DBL_DIG`). `String(Number(text))` returns the shortest digit string that parses back to that double. The written digits are such a string, and no shorter decimal of a different value maps to the same double, so the shortest form has the same decimal value as the token, with trailing zeros removed. `print.ts` writes those digits as a plain decimal, which parses back to the same `value`. The old limit of 15 integer plus 6 fraction digits allowed 21 digits, and a value such as `123456789012345.123456` does not survive the round trip.

The integer part is at most 15 digits, so `String(value)` never uses a positive exponent; small values such as `1.234567890123e-7` use a negative exponent, and `print.ts` expands it. Tokens with more than about 300 leading fraction zeros fall in the subnormal range or underflow to 0. For those, `parse(print(value))` still returns the same number, but the printed digits may differ from the written ones. The generators stay in the normal range.

### Design decision: Invariant counts only automation-entered forbidden states

Status: accepted (teammate decision, matches the FLIP rule).

Context: the first version reported an Invariant whenever the guard and the forbidden state held together for longer than `toleranceMs`, including from time 0 when the Initial_States were already bad, and when a person or a sensor set the forbidden state. Hauntproof looks for misbehaving automations. A light that a person switches off while motion is on, or a light that is already off when the run starts, is not an automation's fault. The FLIP rule already counts only Automation_Flips (Req 13.1, 13.4).

Decision: a Bad_Interval produces a Violation only when it is a Counted_Bad_Interval, meaning its Entry_Step (the most recent Forbidden_Entry_Step at or before the interval's Start_Step) exists and has a `cause` (Req 14.9). Initial_States count as "no cause" (Req 14.2, 14.10). The Deadline, `time` and `stepIndex` rules of Req 14.4–14.8 are unchanged and apply to Counted_Bad_Intervals only.

The entry is defined by the State_Timeline changing into `forbidden.state` (from another value or absent), not by `effect.old`, and a write of `forbidden.state` to an entity already in it is not an entry. Because the entity stays in `forbidden.state` for the whole interval, its Entry_Step is unique and fixed when the interval opens.

Consequences:
- An Invariant can no longer be violated from time 0 through the Initial_States. The old "bad from time 0" example (Initial_States bad, Observation_Time past `toleranceMs`, Violation with `stepIndex` −1) now reports nothing.
- A guard that becomes true later, while an automation set the forbidden state earlier and it has stayed since, still counts, with `s` = the time of the guard's TraceStep (Req 14.11).
- A Counted_Bad_Interval starts at or after its Entry_Step, whose time is at most `s`, so `stepIndex` −1 of Req 14.4 can no longer occur for an Invariant. The rule text is kept unchanged.
- An Invariant on an entity changed only by sensors, the environment or by hand can't be violated (Req 14.12), in the same way as a FLIP rule on a sensor. This is disclosed in `.kiro/steering/limitations.md`.

Alternatives considered: (a) keep counting every Bad_Interval. Rejected by the teammate: it reports manual actions and starting conditions as ghosts. (b) Use the most recent write of `forbidden.entityId`, including writes that keep the value. Rejected: an automation re-writing `off` to a light a person already turned off would turn a manual state into a violation, and the attribution could change in the middle of an interval.

## Monitor Semantics (key algorithms)

These restate Requirements 13–16 as the incremental algorithm each evaluator runs. The Reference_Monitor (tests, Req 19) recomputes the same definitions from scratch over the full timeline without incremental state.

### Flip and Automation_Flip

For entity `e` at step `k`: a **Flip** is `step.effect` present with `effect.entityId === e`, `effect.old !== null`, `effect.new !== effect.old`. It is an **Automation_Flip** iff `step.cause` is present (Glossary; Req 13.1, 16.1). Manual/environment steps carry no `cause` and never count.

### Stability (Req 13)

Keep the list of times of Automation_Flips of `entityId` seen so far. On each Automation_Flip at step `k`, time `t`, count how many recorded flip times lie in the half-open window `(t − windowMs, t]` (including this one). When that count exceeds `maxFlips` and no violation is set yet, set the violation `{ monitor, sentence, stepIndex: k, time: t }`. Only the first (smallest step index) is kept (Req 13.2, 13.3). If every Flip of `entityId` is manual/environment, no count ever rises and no violation is reported (Req 13.4).

### Invariant (Req 14)

"Bad" at a Trace_Position means `guard` is true and `forbidden.entityId` is in `forbidden.state` (Req 14.1). Only Counted_Bad_Intervals can produce a violation (Req 14.9; see "Design decision: Invariant counts only automation-entered forbidden states").

Accumulator, besides the violation and the index of the last step seen:
- `inForbidden`: whether `forbidden.entityId` is in `forbidden.state` at the last Trace_Position. Initialised from the Initial_States (an absent entity is not in it).
- `entryHasCause`: whether the most recent Forbidden_Entry_Step had a `cause`. Initialised to `false`, because Initial_States count as no cause (Req 14.2, 14.10).
- `open`: the current Bad_Interval as `{ s, counted }`, or none. When the Initial_States are bad, `open = { s: 0, counted: false }` (Req 14.2).

On each step, with `states` the State_Timeline after the step's effect:
1. Deadline check for the open interval, as before, but only when `open.counted` is true (see the list below).
2. Entry tracking: `nowIn = states[forbidden.entityId] === forbidden.state`. If `!inForbidden && nowIn`, this step is a Forbidden_Entry_Step: set `entryHasCause = step.cause !== undefined`. Then set `inForbidden = nowIn`. A step that writes `forbidden.state` while `inForbidden` is already true leaves `entryHasCause` unchanged (Req 14.10). The check uses the State_Timeline, not `effect.old`, so an entry from an absent state counts and the Initial_States need no TraceStep.
3. Interval tracking: `nowBad = evalCondition(guard, states) && nowIn`. If the Invariant becomes bad, open `{ s: step.time, counted: entryHasCause }`; if it stops being bad, close the interval (Req 14.3). When the guard becomes true while the forbidden state was entered earlier by a step with `cause`, `entryHasCause` is still `true`, so the interval counts (Req 14.11).

Because `entryHasCause` changes only at a Forbidden_Entry_Step and none occurs inside a Bad_Interval, `counted` read at opening equals the Entry_Step's `cause` for the whole interval. The accumulator holds only plain values, so chunking independence (Req 17.8) is unaffected.

While a counted interval is open with start `s`, its Deadline is `s + toleranceMs` (unchanged rules):
- On a step with `time > s + toleranceMs` while still bad, or on an `onObservation(now)` with `now > s + toleranceMs` while still bad, report a violation with `time = s + toleranceMs` and `stepIndex` = index of the last TraceStep with `time <= s + toleranceMs`, or `−1` when there is no such step (Req 14.4, 14.7). For a counted interval the Entry_Step itself has `time <= s`, so `−1` does not occur in practice.
- A counted interval that closes at a time `<= s + toleranceMs` reports nothing (Req 14.5).
- An open counted interval whose Deadline is `>= now` reports nothing — end of trace is not a violation (Req 14.6).
- An interval with `counted: false` never reports, however long it stays open (Req 14.10, 14.12).

At most one violation per Invariant, the one with the earliest Deadline among Counted_Bad_Intervals (Req 14.8); since intervals are processed in time order and the first qualifying Deadline is kept, that is the earliest.

Examples (the Invariant of Req 4.2, `toleranceMs` 5,000):
- Initial_States motion `on`, light `off`, no steps, Observation_Time 60 s: Bad_Interval from 0, not counted, no violation.
- Motion `on` at 0 s; light `on` → `off` at 10 s without `cause` (`ManualToggle`); Observation_Time 60 s: no violation (Req 20.4).
- Same, but the 10 s step has a `cause` (delayed `turn_off`): violation at `time` 15,000, `stepIndex` 1 (Req 20.4).
- Light turned `off` by an automation at 2 s while motion is `off`; motion `on` at 4 s; Observation_Time 10 s: counted interval from 4 s, violation at `time` 9,000 (Req 14.11).
- Initial_States motion `on`, light `on`; light turned `off` by hand at 2 s, then an automation writes `off` again at 3 s; Observation_Time 60 s: the 3 s step is not a Forbidden_Entry_Step, so no violation (Req 14.10).

### Response (Req 15)

Track whether `trigger` is currently true and a set of open windows (each a Deadline `t + withinMs` with the opening step time `t`). When `trigger` goes false→true after a step at time `t`, open a window (Req 15.1); an initial truth opens no window (Req 15.2). A window is satisfied and closed when `required.entityId` is in `required.state` at the opening step or any later step with `time <= Deadline` (Req 15.3). A window stays open when `trigger` later goes true→false (Req 15.4). An unsatisfied window reports a violation when a later step's `time` or an `onObservation(now)` exceeds its Deadline, with `time = Deadline` and `stepIndex` = index of the last TraceStep with `time <= Deadline` (Req 15.5); while `Deadline >= now` it reports nothing (Req 15.6). At most one violation per Response, the earliest Deadline (Req 15.7). Because `required` already holding at the opening step satisfies immediately, only genuinely unmet windows survive.

### Oscillation (Req 16)

At construction the runner builds `stabilityEntities = new Set(monitors.filter(m => m.kind === "Stability").map(m => m.entityId))`. The Oscillation evaluator ignores every Automation_Flip of an entity in that set: it keeps no accumulator for it and never reports a violation for it, whether or not the `Stability` monitor fires (Req 16.1, 16.7). This way the user's own FLIP rule is the only report for that loop, and the demo shows one Poltergeist card per loop. The rule lives in M5; M4 does no deduplication.

For every other entity with at least one Automation_Flip, keep the sequence of its Automation_Flip steps and the set of Stimulus_Step times. On each Automation_Flip at step `k`, time `t`: consider the Automation_Flips of that entity with time in `(t − 60_000, t]`. If more than `OSCILLATION_MAX_FLIPS` (4) of them exist and no Stimulus_Step lies strictly between the first and last of those flips (by time/position), report a violation `{ monitor: "oscillation", sentence: <fixed text naming entity + both constants>, stepIndex: k, time: t }` (Req 16.2, 16.5). One per entity, smallest step index (Req 16.6). Enabled by default; `options.oscillation === false` disables it (Req 16.4). The sentence text is built from `OSCILLATION_MAX_FLIPS` and `OSCILLATION_WINDOW_MS / 1000`, e.g. `Built-in oscillation monitor: light.living flipped more than 4 times in 60 seconds with no outside event` — the numbers appear in the text (Req 16.5).

### Ordering and validation (Req 17)

`feed(steps, now)` validates before mutating: each step's `index` must be exactly one greater than the previous (0 for the very first); `time` must be `>= ` the previous step's time and `>= ` the current Observation_Time; `now` must be `>= ` the previous Observation_Time and `>= ` the last step's time. On any violation it returns `{ kind: "error", message, result }` with the message naming the problem, leaves all accumulators and earlier violations unchanged, and does not throw (Req 17.7). `current()` and the `result` field return violations sorted by `time`, then `stepIndex`, then monitor order (spec monitors in list order, oscillation violations after, by entity ID) (Req 17.5), with `first` the head or `undefined` (Req 17.6). `runMonitors` builds a runner, feeds the whole trace in one call with the given Observation_Time (or the last step's time, or 0 for an empty trace, Req 17.4), and returns `current()` — identical to any online chunking (Req 17.3, 17.8). Same inputs give deeply equal results (Req 17.9).

## Error Handling

- **No `try`/`catch`, no `throw`** anywhere in `src/spec/` (Req 21.2). Every expected failure is a `Diagnostic` (parsing/validation) or a `FeedResult` error value (runner ordering), each with a non-empty message (Req 21.5).
- **Size cap**: `parseHouseSpec` measures `new TextEncoder().encode(text).length`; over 65,536 bytes it returns zero monitors and one error Diagnostic naming the 64 KB limit and the actual byte count, before tokenizing (Req 1.9).
- **Per-Sentence isolation**: a Sentence that produces one or more error Diagnostics adds no Monitor and parsing continues with the next Line (Req 1.8). A Sentence that validates cleanly adds exactly one Monitor in Line order with its `sentence` and `range` set (Req 1.7).
- **Empty input**: no Sentence → zero monitors and zero error Diagnostics (Req 1.6); blank Lines and Comments are ignored (Req 1.5).
- **Runner ordering**: out-of-order index/time or a backwards Observation_Time is an error value, not a thrown error, and prior violations are preserved (Req 17.7).

## Testing Strategy

**Dev dependencies**: reuse the engine's existing `vitest` + `fast-check` setup and the shared `test/helpers/fc.ts` (`fcConfig`, `numRuns: 100`, `verbose: 1`). No new dependencies. Tests live only in `packages/engine/test/spec/`.

**Unit tests** (Vitest), concrete examples and edge cases from the requirements:
- Tokenizer positions and the bad-character / quote messages (Req 2.1–2.6).
- The three worked parse examples (Req 3.3, 4.2, 5.2) and the `IS NOT` consequent rejections (Req 4.3, 5.3).
- Conditions: `IS`, `IS NOT`, `ABOVE`/`BELOW`, `AND` chains, `OR`/parenthesis rejection (Req 6).
- Thresholds: exactly 15 Significant_Digits accepted and 16 rejected with `number has too many digits (max 15)` at the Token (for example `0.0000001234567890123` accepted with 13, `123456789012345.6` rejected with 16), `-0` → 0 (Req 6.5, 6.6).
- Sentence trimming: `rule .` and `rule .  # c` give the Sentence `rule` with a range that ends just after it (Req 1.7).
- Durations/counts: unit conversion, plural/singular, zero-duration rejection, non-integer, overflow (Req 7).
- Malformed sentences: first-bad-token and end-of-sentence positions, expected/found message, nearest-pattern suggestion, `IF`/`WHERE` message, non-entity token, trailing tokens (Req 8).
- Entity validation and suggestions, including empty Known_Entities (Req 9).
- State/domain validation and numeric-on-fixed-domain rejection, case sensitivity (Req 10).
- Size cap boundary at exactly 65,536 vs one byte over (Req 1.9).
- The handmade-timeline examples of Req 20 (Stability at 4th flip vs none at 3; Invariant S2 timeline, with the light turned off by an automation step with `cause`, at 16 s vs none at 15 s; Response satisfied vs violation at 120,000 ms + 1 ms; Req 20.4 below).
- Invariant counts only automation-entered forbidden states (Req 14.2, 14.9–14.12, 20.4), in `test/spec/invariant.test.ts` and `test/spec/examples.test.ts`:
  - A `ManualToggle`-style step (no `cause`) turning `light.hall` off while motion is on gives no violation at Observation_Time 60 s.
  - An automation's delayed `turn_off` (with `cause`) at 10 s while motion is on gives a violation with `time` 15,000 and `stepIndex` 1 (s + `toleranceMs`).
  - Initial_States with the forbidden state and a true guard give no violation, however late the Observation_Time; this replaces the old "bad from time 0, `stepIndex` −1" case.
  - The guard becoming true after an automation set the forbidden state gives a violation at the guard step's time plus `toleranceMs`.
  - An automation re-writing `forbidden.state` to an entity already in it after a manual entry gives no violation.
- Runner tests that relied on an Invariant being violated from the Initial_States (ordering, `first`, default Observation_Time, error recovery in `test/spec/runner.test.ts`) make the forbidden state come from a TraceStep with `cause` instead.
- Ghost classification for each monitor kind and `"oscillation"`/`"runaway_loop"` (Req 18.2).
- Oscillation sentence text contains the entity ID and both constants (Req 16.5), constants exported (Req 16.3).
- Demo loop with and without a FLIP rule: `light.living` flipping 5 times in 60 s by automation with no outside event reports exactly one oscillation Violation when the spec is empty, and exactly one Violation (the `Stability` one, no oscillation one) when the spec has `THE HOUSE SHALL NOT light.living FLIP MORE THAN 3 TIMES IN 10 minutes`; a `Stability` monitor with a high `maxFlips` that never fires still suppresses the oscillation Violation (Req 16.7).
- Finite-number examples: `5`, `-2.5`, `.5`, `1e3` accepted; `" 5 "`, `1_000`, `0x10`, `nan` rejected (Req 12.10).

**Source-scan test** (Req 21.2, 21.4): scans every file under `src/spec/` and asserts no `try`/`catch`, no `throw`, no `Date.now`, no `Math.random`, no `fetch`/`XMLHttpRequest`/`WebSocket`, and no import whose path resolves outside `src/spec/` except `../types`.

**Property-based tests** (fast-check, `fcConfig`, ≥100 runs each, seed printed on failure per the steering "Seed logging" rule and Req 11.7 / 19.4). Each is tagged `Feature: house-spec-and-monitors, Property {n}: {text}`.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system—essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

This feature is a parser, a printer and a set of evaluators over structured data — pure functions with large input spaces — so property-based testing applies throughout.

### Property 1: Monitor → print → parse round trip

For all generated valid `Monitor` values whose entities are in Known_Entities, whose durations are whole seconds and whose thresholds print with at most 15 Significant_Digits, parsing `printMonitor(m)` with those Known_Entities produces exactly one Monitor equal to `m` after removing `range` and `sentence`.

**Validates: Requirements 11.1, 11.2, 11.3, 11.4**

### Property 2: Surface-form parse → print → parse stability

For all generated valid Sentences with varied Keyword case, extra spaces and tabs, singular or plural units, an optional trailing period (with or without whitespace before it), an optional trailing Comment and thresholds of at most 15 Significant_Digits, parsing then printing then parsing again yields Monitors equal to those of the first parse after removing `range` and `sentence`.

**Validates: Requirements 11.5, 2.2, 2.3, 2.5, 7.2**

### Property 3: Print idempotence

For all generated valid `Monitor` values, `printMonitor` then parse then `printMonitor` produces the same text as the first `printMonitor`.

**Validates: Requirements 11.6**

### Property 4: Parser is total and never throws

For all strings given as Spec_Text with any Known_Entities, `parseHouseSpec` returns a `HouseSpec` without throwing, every `Diagnostic` has a non-empty `message`, and the number of monitors equals the number of Sentences that produced no error Diagnostic.

**Validates: Requirements 1.1, 1.3, 1.7, 1.8, 21.5**

### Property 5: Parser determinism

For all strings and Known_Entities, parsing the same input twice returns deeply equal `HouseSpec` values.

**Validates: Requirements 1.4**

### Property 6: Size cap boundary

For all strings whose UTF-8 byte length is at most 65,536, `parseHouseSpec` does not return the size-cap error Diagnostic; for all strings whose UTF-8 byte length exceeds 65,536, it returns zero monitors and one error Diagnostic naming the limit and the actual byte count.

**Validates: Requirements 1.9**

### Property 7: Finite-number rule is strict

For all state strings, `parseFiniteNumberState` returns a number exactly when the string matches the Finite_Number_State regex and `Number(string)` is finite, and `undefined` otherwise; in particular `unknown`, `unavailable`, `nan`, `inf`, `infinity`, other non-numeric strings and overflow-to-infinity literals return `undefined`. Consequently an `ABOVE`/`BELOW` atom over such a state evaluates to false. The generator always includes the fixed examples `5`, `-2.5`, `.5`, `1e3` (accepted) and `" 5 "`, `1_000`, `0x10`, `nan` (rejected).

**Validates: Requirements 12.5, 12.6, 12.7, 12.8, 12.10**

### Property 8: Monitors agree with the brute-force reference (PB-12)

For all generated Traces over a small entity set, generated Monitor lists of all three kinds, generated Initial_States and generated Observation_Times, `runMonitors` and the Reference_Monitor return equal Violation lists. The generator produces same-instant steps, steps exactly at a Deadline, Flips exactly at a window edge, `unknown`/`unavailable`/`nan`/infinity/other non-numeric states, threshold-equal numeric values, Observation_Times that pass a Deadline with no new TraceStep, Stimulus_Steps, steps with and without `cause`, and flapping entities both with and without a `Stability` monitor. The Reference_Monitor applies the same skip as the runner: it computes the set of `Stability` entity IDs from the Monitor list and checks oscillation only for the other entities (Req 16.7).

The Reference_Monitor applies the Counted_Bad_Interval rule without an incremental flag (Req 19.5): it lists every Bad_Interval from the full State_Timeline, and for one whose Start_Step has index j it scans the steps j, j−1, …, 0 for the first one after which `forbidden.entityId` is in `forbidden.state` and before which it was not. The interval counts only when that step exists and has a `cause`; an interval that begins at the Initial_States position never counts. Its helpers are written from the text of Req 14.9–14.12, not imported or copied from `monitors/invariant.ts`. The generator also produces forbidden-state entries with and without `cause`, already-bad Initial_States, re-writes of `forbidden.state` to an entity already in it (with and without `cause`), and guards that become true after the forbidden state was entered (Req 19.6).

**Validates: Requirements 19.1, 19.2, 19.3, 19.5, 19.6, 13, 14, 15, 16, 12**

### Property 9: Online vs batch / chunking independence

For all generated Traces, Monitor lists, Initial_States and Observation_Times, and all ways of splitting the Trace into contiguous `feed` calls (including single-step and whole-trace), the online runner and the batch `runMonitors` return deeply equal, identically sorted Violation lists.

**Validates: Requirements 17.2, 17.3, 17.5, 17.8, 17.9**

### Property 10: Runner rejects bad ordering without losing state

For all generated valid prefixes followed by a step or Observation_Time that violates the index/time ordering rules, `feed` returns an error value naming the problem, does not throw, and leaves `current()` equal to its value before the bad call.

**Validates: Requirements 17.7**

### Property 11: At most one violation per monitor and per oscillation entity

For all generated Traces and Monitor lists, the result contains at most one Violation per spec Monitor and at most one oscillation Violation per entity, and the list is sorted by `time`, then `stepIndex`, then monitor order.

**Validates: Requirements 13.3, 14.8, 15.7, 16.6, 17.5, 17.6**

### Property 12: No oscillation violation for an entity with a Stability monitor

For all generated Traces, Monitor lists, Initial_States and Observation_Times, with the Oscillation_Monitor enabled, no Violation with `monitor: "oscillation"` names an entity that is the `entityId` of a `Stability` monitor in the list; and the oscillation Violations for every other entity are the same as those returned for the same inputs with all `Stability` monitors removed from the list.

**Validates: Requirements 16.1, 16.7**

Each property test is a single fast-check-based Vitest test using `fcConfig` (≥100 runs), tagged as above, printing the seed on failure.

## Open Items

Both questions from `requirements.md` were decided by the teammate and are now firm requirements:

- **Stability and Oscillation_Monitor on the same entity.** The Oscillation_Monitor skips every entity that has a `Stability` monitor, and M5 applies this rule itself (Req 16.1, 16.7; see Oscillation (Req 16), Property 8 and Property 12).
- **Which strings are finite numbers.** The proposed regex plus `Number.isFinite` is accepted (Req 12.10; see `number.ts` and Property 7).
- **Invariant and manual or initial forbidden states.** Review change decided by the teammate: only Counted_Bad_Intervals produce a violation (Req 14.2, 14.9–14.12; see "Design decision: Invariant counts only automation-entered forbidden states", Invariant (Req 14) and Property 8).

No open questions remain.

---

Reviewed against `requirements.md`; ready for user review.

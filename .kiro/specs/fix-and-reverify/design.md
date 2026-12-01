# Design Document

## Overview

Fix and re-verify (M7, P0-08) adds a `Fix_Engine` under `packages/engine/src/fix/`. For one `Finding` from the explorer it proposes deterministic fix templates, patches the user's own automation YAML text (keeping comments), shows a unified diff with source line numbers, writes fixed "Why this might work" / "What it assumes" text, and then re-checks the patch: it replays the stored counterexample on the patched automations and runs four fresh explorations, with the window-independent loop check active on every run. Every result is phrased as a bound and never as a proof.

The feature is split into two steps, matching `FixService` in `apps/web/src/services/types.ts` and screen 3 of the UI spec:

- **Proposal step** (`proposeFixes`): cheap. For each built template it returns a `Fix_Proposal` (applicable) or a `Not_Applicable` value. No simulation runs here.
- **Re-verification step** (`reverifyFix`): takes one `Fix_Proposal` and the `Fix_Input` and returns a `Fix_Report` wrapping the frozen `FixResult`.

### Scope and boundaries

- All code lives in `packages/engine/src/fix/`. The only edit outside it is the re-export block in `packages/engine/src/index.ts`. Requirements 1 and the Constraints section allow this one export edit; the design adds `export { proposeFixes, reverifyFix, ... } from "./fix"` and `export type { ... } from "./fix"` there.
- The feature does **not** change `src/types.ts`, `src/sim/`, `src/env/`, `src/spec/`, `src/explore/`, `src/annotate/`, `src/parse/`, or `apps/web/`. It imports from them read-only. F-19 explicitly permits read-only imports of explorer internals (`executeRun`, the key table, `createLoopCheck`, `isLoopCheckViolation`), so the Replay_Check imports `src/explore/run.ts` and `src/explore/keys.ts` directly rather than re-implementing them.
- Frozen types `FixResult`, `FixTemplateId`, `ReverifyOutcome`, `ExploredBound`, `Finding`, `Counterexample`, `Budget`, `Assumptions` are used unchanged. The fourth template (`motion_clear_off`) sets `FixResult.template` to the closest frozen id `"for_stabilisation"` (F-03) and carries its real name in M7's own `templateName` field.
- Pure TypeScript. No `Date.now()`, `Math.random()`, DOM, or network. Time reaches the explorer only through the caller's injected clock. Expected failures are returned as values. The one allowed `catch` wraps the `yaml` library's document edit/serialise call and reports unexpected errors with `FIX_INTERNAL_ERROR_PREFIX`.

### Research findings that shaped the design

I verified the following against the real code, because the design depends on it:

1. **The Hollow House release blockers actually reproduce.** Running `explore` on the Hollow House with seed 42 and the default budget, then applying each template as a text edit and re-exploring with seed 42 plus the three F-16 fresh seeds, I observed:
   - `hysteresis` (set `above: 300` → `1000`): the lux-loop poltergeist on `light.living_room` disappears on all four seeds; the hallway phantom remains (a pre-existing ghost). This matches Requirement 15.2 (`no_violation_in_bound` for the lux-loop identity).
   - `for_stabilisation` (add `for: "00:01:00"` to the two lux triggers): the lux loop is still found on all four fresh seeds, now as a **loop-check** poltergeist (`poltergeist:loop@light.living_room`) rather than the windowed spec monitor. This confirms the loop check is what keeps the slowed loop visible, so the Verdict is `ghost_persists` as Requirement 15.1 / MWP-10c / release blocker 4 demand.
   - `restart_mode` on the hallway automation: the hallway phantom remains on all four seeds, matching `expectedFixOutcomes` in `expected.json` (Requirement 15.3).
   - `motion_clear_off` on the hallway automation: the hallway phantom disappears on all four seeds (only the lux loop remains, a pre-existing ghost), matching Requirements 18.1 and 18.2.
   These are observed engine outputs, not guarantees; the acceptance tests assert them against the deployed build.

2. **YAML round-trips exactly.** `parseDocument(text).toString()` reproduces the Hollow House file byte-for-byte **after CRLF→LF normalisation**. The repo's `.gitattributes` forces `eol=lf`, and `applyUnifiedDiff` splits on `"\n"`, so the Fix_Engine normalises `\r\n`→`\n` on input and works in LF throughout. This is recorded as a design decision (D-FIX-1) because a template that preserved CRLF would break the diff round trip on Windows checkouts.

3. **The Replay_Check needs a key that never matches, to collect the full trace.** `executeRun(env, seed, rule, commands)` with `rule = { kind: "new", known, entitiesWithFinding }` stops at the first new violation, which is wrong for a replay that must run every stored command. Using `{ kind: "target", key }` stops only on that exact key. I confirmed that running the stored lux-loop commands on the patched IR with a target key that cannot occur (a sentinel) leaves `outcome: "open"` and still records the rejected keys and the full trace, and feeding that trace to a fresh `createLoopCheck()` reports the slowed loop. So the Replay_Check runs `executeRun` with a sentinel target key, then classifies the resulting trace itself via the key table and a fresh loop check, rather than relying on the explorer's stop rule. (D-FIX-2.)

4. **Fresh seed values for base 42 (F-16).** `freshSeed(j) = segmentSeed((42 ^ 0x7F4A7C15) | 0, j)` gives `247599964`, `160894484`, `-889320678` for `j = 1, 2, 3`. These are pinned in a unit test (Requirement 10.2). `segmentSeed` is the explorer's existing murmur3 finaliser; reusing it keeps one hashing function in the engine.

## Architecture

```mermaid
flowchart TD
  Caller["Caller (web FixService, tests)"] -->|Fix_Input| Propose["proposeFixes"]
  Propose -->|validate| V1["validateInput (source_mismatch, finding_not_in_ir, finding_not_in_findings)"]
  Propose --> Templates["templates[]: restart_mode, hysteresis, for_stabilisation, motion_clear_off"]
  Templates -->|applicability| App["applicability rules (read IR, Layout, counterexample trace)"]
  Templates -->|apply| Patch["patchDocument (yaml parseDocument edit) -> Patched_YAML"]
  Patch --> Reparse["parseAutomations(Patched_YAML) = Patched_IR"]
  Reparse -->|compare Expected_Edit_IR| Mismatch{"differ?"}
  Mismatch -->|yes| PM["patch_mismatch"]
  Mismatch -->|no| Diff["computeDiff -> FixResult.diff"]
  Diff --> Proposal["Fix_Proposal | Not_Applicable"]

  Caller -->|Fix_Proposal + Fix_Input| Reverify["reverifyFix"]
  Reverify --> Budget["resolveBudget (invalid_budget)"]
  Reverify --> Replay["Replay_Check: executeRun on Patched_IR, sentinel key, fresh Loop_Check"]
  Reverify --> Fresh["4x explore on Patched_IR (Budget.seed + 3 fresh seeds)"]
  Replay --> Combine["combineVerdict (F-18 precedence, Ghost_Identity, Pre/New ghosts)"]
  Fresh --> Combine
  Combine --> Text["verdictText (bounded, no banned words)"]
  Text --> Report["Fix_Report { FixResult, templateName, ... }"]
```

The explorer (`explore`), the parser (`parseAutomations`), the environment helpers (`effectiveContribution`, `DEFAULT_ASSUMPTIONS`), the loop check (`createLoopCheck`, `isLoopCheckViolation`), `executeRun`, and the key table are consumed; none is modified.

### Module layout (`packages/engine/src/fix/`)

| File | Responsibility |
|---|---|
| `index.ts` | Public surface: `proposeFixes`, `reverifyFix`, `FIX_INTERNAL_ERROR_PREFIX`, and the M7 types. Re-exported from `src/index.ts`. |
| `types.ts` | M7 types (`FixInput`, `FixProposal`, `NotApplicable`, `FixReport`, `ProposeResult`, `ReverifyResult`, `FixError`, `TemplateName`). Imports frozen types from `../types`, never redefines them. |
| `input.ts` | `validateInput`: Requirement 1.3, 1.4, 1.6 checks and `irEqualIgnoringRanges`. |
| `propose.ts` | `proposeFixes`: runs each template in fixed order, assembles entries. |
| `reverify.ts` | `reverifyFix`: budget check, Replay_Check, four explorations, verdict, text, report. |
| `templates/registry.ts` | `TEMPLATE_ORDER` and the `Template` interface; the droppable group (`motion_clear_off`) is one array entry removable without touching the others. |
| `templates/restartMode.ts` | Requirement 3. |
| `templates/hysteresis.ts` | Requirement 4. |
| `templates/forStabilisation.ts` | Requirement 5. |
| `templates/motionClearOff.ts` | Requirements 17, 18 (optional, built last, droppable). |
| `templates/oscillation.ts` | Shared helper: oscillating-trigger detection from a trace (F-07), used by `for_stabilisation`. |
| `yamlEdit.ts` | `editDocument` / `serialise` wrappers around `parseDocument`; the one allowed `try/catch`; CRLF normalisation (D-FIX-1); key-style detection. |
| `diff.ts` | `computeDiff`: Myers line diff → unified diff in the F-13 format, compatible with `applyUnifiedDiff`. |
| `patchedIr.ts` | `expectedEditIr`, `comparePatchedIr` (F-14, `patch_mismatch`). |
| `replayCheck.ts` | Replay_Check via `executeRun` + fresh loop check (F-19, D-FIX-2). |
| `explorations.ts` | The four Fresh_Explorations, seed derivation (F-16), bound aggregation (F-20), progress fan-in. |
| `identity.ts` | `Ghost_Identity` from a `Finding`/`Violation` using the explorer key table; Pre_Existing vs New classification (F-17). |
| `verdict.ts` | `combineVerdict` (F-18) and `verdictText` (Requirement 13). |
| `text.ts` | Fixed per-template rationale/assumes strings; the banned-word guard. |

## Components and Interfaces

All M7 types are defined in `fix/types.ts`. Frozen types are imported from `../types`.

```ts
import type {
  Assumptions, Budget, Counterexample, Finding, FixResult, FixTemplateId,
  IR, Layout, Monitor, ReverifyOutcome, TraceStep,
} from "../types";
import type { ExploreError } from "../explore";

/** F-03: wider than the frozen FixTemplateId. */
export type TemplateName =
  | "restart_mode" | "hysteresis" | "for_stabilisation" | "motion_clear_off";

export const FIX_INTERNAL_ERROR_PREFIX = "internal fix error";

/** F-01. The clock and progress callback are optional. */
export interface FixInput {
  finding: Finding;            // Original_Finding
  findings: Finding[];         // Original_Findings (must contain `finding`)
  ir: IR;                      // Original_IR
  yaml: string;                // Original_YAML
  monitors: Monitor[];
  layout: Layout;
  budget: Budget;
  assumptions: Assumptions;
  clock?: () => number;        // ms, monotonic; passed through to the explorer
  onProgress?: (p: FixProgress) => void;
}

export interface FixProgress {
  sequences: number;     // summed across fresh explorations so far
  seedIndex: number;     // 0..3, current Reverify_Seed
  totalRuns: number;     // 4 * Budget.numRuns
}

/** Which automation (and triggers) a template edits. */
export interface FixTarget {
  automationId: string;
  triggerIndexes: number[];    // empty when the template edits no trigger
}

/** F-11: returned for a template that does not apply. */
export interface NotApplicable {
  templateName: TemplateName;
  applicable: false;
  reason: string;
}

/** One applicable template before re-verification. */
export interface FixProposal {
  templateName: TemplateName;
  template: FixTemplateId;     // frozen id; "for_stabilisation" for motion_clear_off (F-03)
  applicable: true;
  target: FixTarget;           // the first edit in F-10 order; a template may edit several automations
  patchedYaml: string;
  patchedIr: IR;
  diff: string;                // F-13 unified diff
  rationale: string;           // "Why this might work"
  assumes: string[];           // "What it assumes"
}

export type ProposalEntry = FixProposal | NotApplicable;

/** Verdict precedence and replay result go into the frozen FixResult; extras ride here. */
export interface FixReport {
  fixResult: FixResult;        // frozen; .outcome = combined Verdict, .replayedOriginal = Replay_Check
  templateName: TemplateName;  // carries "motion_clear_off"
  patchedYaml: string;
  freshOutcome: ReverifyOutcome;     // fresh-only result (F-18)
  replayDivergence: number | null;   // first differing trace step, or null (9.6)
  preExistingGhosts: Finding[];      // 11.8
  newGhosts: Finding[];              // 11.7
  verdictText: string;               // Requirement 13
  reverifySeeds: number[];           // 14.4
  originalSeed: number;              // counterexample seed (14.4)
  originalPath: string;              // counterexample path (14.4)
}

export type FixError =
  | { code: "source_mismatch"; automationId: string }           // 1.3
  | { code: "finding_not_in_ir"; automationId: string }         // 1.4
  | { code: "finding_not_in_findings" }                         // 1.6
  | { code: "invalid_budget"; field: keyof Budget }             // 1.5
  | { code: "patch_mismatch"; templateName: TemplateName; automationId: string } // 6.5
  | { code: "internal"; message: string }                       // 6.6 (FIX_INTERNAL_ERROR_PREFIX)
  | { code: "replay_failed"; detail: string }                   // 9.7
  | { code: "explore_failed"; error: ExploreError; seed: number }; // 10.5

export type ProposeResult =
  | { ok: true; entries: ProposalEntry[] }
  | { ok: false; error: FixError };

export type ReverifyResult =
  | { ok: true; report: FixReport }
  | { ok: false; error: FixError };

export function proposeFixes(input: FixInput): ProposeResult;
export function reverifyFix(input: FixInput, proposal: FixProposal): ReverifyResult;
```

### Template interface

```ts
export interface Template {
  name: TemplateName;
  frozenId: FixTemplateId;
  /** Applicability + edit. Returns a proposal, Not_Applicable, or a hard error. */
  propose(ctx: TemplateCtx): ProposalEntry | { error: FixError };
}
```

`TEMPLATE_ORDER` is `[restartMode, hysteresis, forStabilisation, motionClearOff]`. Dropping the optional group is removing the last array element and the `motionClearOff.ts` file; no other template references it (Requirement 17 separability note).

`TemplateCtx` carries the validated `FixInput`, the candidate automations in `involvedAutomationIds` order, the parsed `yaml` Document, and helpers (`effectiveContribution`, the oscillation detector). Each template file owns its applicability predicate and its edit on the Document. A template edits every candidate automation or trigger its rule matches (F-10); the edits are listed in `involvedAutomationIds` order, then ascending trigger index, and `FixProposal.target` is the first edit.

### Interaction with the explorer

- **Replay_Check** (`replayCheck.ts`, F-19, D-FIX-2): build a `RunEnv` with `Patched_IR`, the input monitors, layout, and assumptions; call `executeRun(env, counterexample.seed, { kind: "target", key: SENTINEL }, counterexample.commands)` where `SENTINEL` is a key that cannot occur. Feed the resulting trace to a fresh `createLoopCheck()`. Then classify: compute every candidate violation's `Ghost_Identity` from the monitors result and the loop-check result and compare to the Original_Finding's identity. `Replay_Divergence` is the index of the first trace step that differs from `counterexample.trace` (compared field by field), else `null`. If `executeRun` returns `outcome: { kind: "error" }` because the simulator or environment rejected `Patched_IR`, return `replay_failed` (9.7).
- **Fresh_Explorations** (`explorations.ts`): four `explore` calls on `Patched_IR`, seeds `[Budget.seed, freshSeed(1), freshSeed(2), freshSeed(3)]`, each with the full `Fix_Input` budget and the injected clock, so each gets its own `timeoutMs` (F-20, 12.3). The loop check already runs inside `explore` on every run, satisfying 10.3. Progress callbacks are summed (12.5). `ExploredBound` aggregates per F-20: `sequences` = sum of the four `bound.sequences`; `seeds` = concatenation of each exploration's `bound.seeds`; `maxCommands` = `Budget.maxCommands`; `timedOut` = any timed out. An exploration error becomes `explore_failed` (10.5).

## Data Models

- **Ghost_Identity** = `{ ghostClass: GhostClass; entity: string }`. Derived from a `Finding` by splitting its `id` at the first `:` (ghost class) and taking the key's entity after `@`, or equivalently from a `Violation` + source via the explorer's `violationKey`/`keyString`. For a poltergeist whose Original_Finding entity is the Oscillating_Entity, a loop-check violation on that entity has the same identity (F-17, 11.2), because the explorer already keys a slowed loop as `loop@<entity>` and M7 treats `poltergeist` + entity as the identity regardless of `loop` vs `spec:<i>` vs `oscillation` monitor key. This is the one place M7 deliberately widens the explorer's key equality, and it is isolated in `identity.ts`.
- **Expected_Edit_IR**: `Original_IR` with the template's edit applied directly to the IR structure (e.g. `mode: "restart"`, trigger `for: 60000`, new `above` number, appended automation). Compared to `Patched_IR` with `irEqualIgnoringRanges`, which strips every `range`/`SourceRange` field before a deep compare (F-14).
- **Reverify_Seeds**: `[Budget.seed, freshSeed(1), freshSeed(2), freshSeed(3)]` with `freshSeed(j) = segmentSeed((Budget.seed ^ 0x7F4A7C15) | 0, j)` (F-16).
- **Constants** (`fix/constants.ts`): `HYSTERESIS_MARGIN_LUX = 50` (F-05), `FOR_STABILISATION_MS = 60_000` written as `"00:01:00"` (F-06), `FRESH_SEED_XOR = 0x7F4A7C15`.
- **Hysteresis value** (F-04): `Highest_Ambient_Lux + Area_Light_Sum + HYSTERESIS_MARGIN_LUX`, where `Highest_Ambient_Lux = max(Object.values(assumptions.ambientLux))` with its level name, and `Area_Light_Sum = Σ effectiveContribution(light, assumptions)` over every light the Area lists. For the Hollow House living room: `600 + 350 + 50 = 1000` (Requirement 15.7).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system—essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Generative testing applies here: template application is a pure transformation of YAML/IR, the diff and verdict logic are pure functions over structured data, and there are strong universal invariants (round trips, idempotence, bounds). Each property below is implemented as a single fast-check property with at least 100 runs, carries a tag naming this feature and the property number and text, and prints the fast-check seed and path on failure.

### Property 1: Patch round trip to the intended IR

*For any* generated automation YAML document (legacy or modern syntax, with comments) on which a template applies, the `Patched_IR` automations equal the `Expected_Edit_IR` automations ignoring source ranges, and `Patched_IR` has no error diagnostic absent from `Original_IR`.

**Validates: Requirements 3.2, 4.2, 5.2, 6.1, 6.4, 16.1, 17.2**

### Property 2: Comments survive patching

*For any* generated document on which a template applies, every comment line present in `Original_YAML` is present in `Patched_YAML`.

**Validates: Requirements 6.2, 16.2**

### Property 3: Edits use the target's key style

*For any* generated document on which a template applies, every key the edit writes uses the target automation's existing style (`trigger`/`platform`/`service` for legacy, `triggers`/`trigger`/`action` for modern), checked both on inserted keys and on the appended motion-clear automation.

**Validates: Requirements 6.3**

### Property 4: Diff round trip and line numbering

*For any* generated applicable proposal, applying `FixResult.diff` to `Original_YAML` with the `applyUnifiedDiff` algorithm yields `Patched_YAML`; every removed/context row's text equals `Original_YAML` at its `-`-side line number; every added/context row's text equals `Patched_YAML` at its `+`-side line number; and every hunk has at most three context lines at each edge.

**Validates: Requirements 7.1, 7.2, 7.3, 7.4, 16.3**

### Property 5: Idempotence of each template

*For any* generated document and template, if the first application is applicable, applying the same template to the resulting `Patched_YAML`/`Patched_IR` with the same Original_Finding returns `Not_Applicable`.

**Validates: Requirements 2.5, 16.4**

### Property 6: Proposal entries are complete, ordered, and scoped

*For any* generated document and Original_Finding, the proposal returns exactly one entry per built template in the order `restart_mode`, `hysteresis`, `for_stabilisation`, `motion_clear_off`; every applicable entry's edited automation ids are in `involvedAutomationIds`; the edits are listed in that order, then ascending trigger index, and the target is the first edit; and every automation not edited is unchanged in `Patched_IR` ignoring ranges.

**Validates: Requirements 2.1, 2.3, 2.4**

### Property 7: Hysteresis threshold and applicability

*For any* generated layout, assumptions, and `numeric_state` triggers with an `above` on an Area lux sensor in involved automations that turn a light in that Area off, the template raises exactly the triggers whose current `above` is below `Highest_Ambient_Lux + Area_Light_Sum + HYSTERESIS_MARGIN_LUX` and whose `below`, if any, exceeds that value, and is applicable exactly when at least one such trigger exists; each raised trigger's new `above` equals the sum for its own Area, with `Area_Light_Sum` computed through `effectiveContribution` over every light in the Area.

**Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.6**

### Property 8: Oscillating-trigger selection for `for_stabilisation`

*For any* generated counterexample trace for a poltergeist on an entity, the triggers `for_stabilisation` patches are exactly the `state`/`numeric_state` triggers of involved automations whose `CausalLink` appears on two or more Automation_Flips of that entity and that lack a `for:`; and the template is `Not_Applicable` exactly when no such trigger exists or the finding is not a poltergeist.

**Validates: Requirements 5.1, 5.2, 5.3, 5.4**

### Property 9: Motion-clear applicability

*For any* generated document and involved automations, an involved automation matches the Motion_Clear_Template exactly when it has a `state` trigger `to: "on"` on an Area motion sensor and an action list ending in a fixed `delay` then a `turn_off` on entities an earlier `turn_on` in the same automation enabled, and that `delay` is its only `delay` action; the template is applicable exactly when at least one involved automation matches and the document is not a single mapping, and it then patches exactly the matching involved automations in `involvedAutomationIds` order. Otherwise the Not_Applicable reason is the single-mapping reason when a match exists, else the multiple-delays reason (naming the first involved automation that fails only the only-delay condition, with its delay count) when one exists, else the no-match reason.

**Validates: Requirements 17.1**

### Property 10: Rationale and assumes content

*For any* generated applicable proposal, `FixResult.rationale` contains the id and alias of every edited automation, the edited key, and the old and new values of each change rendered verbatim; `FixResult.assumes` contains the template's fixed caveat and every computed value the template used; and all entity ids, automation ids, and HA keys appear verbatim.

**Validates: Requirements 8.1, 8.2, 8.3, 8.4**

### Property 11: No banned words in any rendered text

*For any* template rendered with arbitrary (including adversarial) field values, and for every verdict text over generated bounds and sentences, the output contains none of the words "safe", "proves", "proven", "guaranteed".

**Validates: Requirements 13.7**

### Property 12: Ghost identity is well defined

*For any* `Finding`, the `Ghost_Identity` computed from its `id` equals the identity computed from its `violation` via the explorer key table and `ghostClassOf`; and a loop-check poltergeist on the Oscillating_Entity has the same identity as the Original_Finding's poltergeist on that entity.

**Validates: Requirements 11.1, 11.2**

### Property 13: Verdict combination and precedence

*For any* generated set of Replay_Check and Fresh_Exploration findings with assigned identities, `combineVerdict` yields `ghost_persists` iff the Original_Finding's identity appears in the replay or any fresh exploration, else `new_ghost_introduced` iff any New_Ghost exists, else `no_violation_in_bound`; the carried counterexample follows 11.6/11.7; every Pre_Existing_Ghost and New_Ghost is listed; `FixResult.outcome` holds the combined Verdict and the report's `freshOutcome` holds the fresh-only result; and whenever the Verdict is `no_violation_in_bound`, `FixResult.replayedOriginal` is `no_violation_in_bound`.

**Validates: Requirements 10.4, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 11.9**

### Property 14: Replay reproduces the original on the unpatched IR

*For any* planted house explored to a finding, running the Replay_Check with `Original_IR` in place of `Patched_IR` reproduces the stored trace (Replay_Divergence `null`) and yields `ghost_persists` with the Original_Finding's identity.

**Validates: Requirements 9.1, 9.3, 9.6**

### Property 15: Explored-bound aggregation

*For any* generated per-exploration bounds and progress event sequences, the aggregated `ExploredBound.sequences` is their sum, `seeds` is their in-order concatenation, `maxCommands` is `Budget.maxCommands`, `timedOut` is their disjunction, and the summed progress total equals four times `Budget.numRuns`.

**Validates: Requirements 12.1, 12.2, 12.4, 12.5**

### Property 16: Verdict text is a bound in the required shape

*For any* generated Verdict, bound, and violated sentence, the verdict text matches the required template for that verdict (no-violation sentence with N, K and seed; "Ghost persists." / "New ghost introduced." prefixes; the minutes-and-seconds flip period for a poltergeist; the time-limit and pre-existing-ghost appendices when applicable).

**Validates: Requirements 13.1, 13.2, 13.3, 13.4, 13.5, 13.6**

### Property 17: Determinism

*For any* generated small house, finding, and small budget, `proposeFixes` and `reverifyFix` called twice with equal inputs and no clock return deep-equal results.

**Validates: Requirements 14.1**

### Property 18: Written durations round-trip through the parser

*For any* duration a template writes (the `for:` strings), parsing the patched automation yields the same milliseconds the Expected_Edit_IR used.

**Validates: Requirements 5.2, 17.2**

## Error Handling

- Every expected failure is a value in `FixError`; nothing is thrown out of `proposeFixes`/`reverifyFix`. Validation order in `proposeFixes`: `finding_not_in_findings` (1.6), `finding_not_in_ir` (1.4), `source_mismatch` (1.3). `reverifyFix` first runs `resolveBudget`; a rejection becomes `invalid_budget` with the explorer's field and no run starts (1.5).
- `patch_mismatch` (6.5) is returned per template from the proposal step when `Patched_IR` diverges from `Expected_Edit_IR` or gains an error diagnostic; it names the first differing automation id. It is a hard error for that template entry, surfaced as `{ error }` and converted by `proposeFixes` into `{ ok: false, error }` only if it occurs (an engine defect), otherwise templates that merely do not apply return `Not_Applicable`.
- `internal` (6.6) comes only from the single `try/catch` in `yamlEdit.ts` around the `yaml` document edit/serialise, with a message starting `FIX_INTERNAL_ERROR_PREFIX`. This is the sole catch in `src/fix/`, matching the testing-and-security rule (only `parseAutomations` and a catch directly around a throwing third-party call may catch).
- `replay_failed` (9.7) carries the simulator/environment rejection code from `executeRun`. `explore_failed` (10.5) carries the `ExploreError` and the offending Reverify_Seed.
- The Fix_Engine reads time only through `input.clock`, passed to each `explore` call; with no clock every exploration runs its full `numRuns` (12.6) and results are machine-independent (14.1, 15.6).

## Testing Strategy

Tests live in `packages/engine/test/fix/`. The suite pairs example/edge/smoke tests for concrete behaviour with the property tests above.

### Property tests
- One fast-check property per correctness property (Properties 1–18), ≥100 runs, tagged `Feature: fix-and-reverify, Property <n>: <text>`, printing the seed and path on failure (16.5). Generators cover legacy and modern syntax, documents with comments, layouts with and without `contributionLux`, thresholds on both sides of the hysteresis value, traces with flips from different triggers, and both motion-clear-applicable and inapplicable automations.
- Generator case counts (e.g. how many generated documents were applicable) are logged for information only and never asserted (16.7, steering rule against "at least one" assertions). Any specific case the properties rely on is also covered by a fixed example test rather than by trusting the generator.

### Example, edge, and smoke tests
- Not_Applicable reasons, each `FixError` value, and the F-18 verdict precedence are covered by fixed examples (16.6): `finding_not_in_findings`, `finding_not_in_ir`, `source_mismatch`, `invalid_budget` per field, `patch_mismatch` via an injected faulty template, `internal` via the yaml guard, `replay_failed`, `explore_failed`.
- Pinned F-16 fresh seeds for base 42 (10.2); clock fan-out example (12.3) and the no-clock full-run example (12.6); progress summing example (12.5); `restart_mode` applicability table and the ignored-run citation (3.1, 3.3, 3.4); `for_stabilisation` rationale wording (5.5); banned-word source scan over `src/fix` strings plus the rendered-template scan (13.7, 14.2, 14.3).
- A source scan asserts no `Date.now`, `performance`, `Math.random`, DOM, or network use in `src/fix`, and no `throw`/`catch` outside the single `yamlEdit.ts` guard (14.2, 14.3).

### Acceptance tests (Hollow House, seed 42, default budget, no clock)
One file selects each Original_Finding from `fixtures/samples/expected.json` by matching `ghostClass`, `violation.sentence`/`monitorSentence`, and `involvedAutomationIds` (15.4), logs the seed and counterexample path of every Fix_Report (15.5), and runs with no clock (15.6):
- **15.1 / MWP-10c / release blocker 4**: `for_stabilisation` on the lux-loop finding → Verdict `ghost_persists`. Research confirmed the slowed loop stays visible through the loop check on all four seeds. **If a run produces any other verdict, the implementer stops and reports to the user; the test, expected verdict, budget, and seed are not changed to make it pass.**
- **15.2**: `hysteresis` on the lux-loop finding → `no_violation_in_bound`; assert the new `above` equals `600 + 350 + HYSTERESIS_MARGIN_LUX = 1000` for `sensor.living_room_lux` (15.7).
- **15.3**: `restart_mode` on the hallway phantom finding → `ghost_persists`, matching `expectedFixOutcomes`.
- **18.1 / 18.2** (only while the Motion_Clear_Template is built): motion-clear on the hallway phantom → `no_violation_in_bound`, and the lux loop, if found during that re-verification, is listed as a Pre_Existing_Ghost, not a New_Ghost.

### Risk note recorded for implementation
The acceptance verdicts above are observed engine outputs, not guarantees. The implementer must re-confirm them on the deployed build; a divergence on 15.1/15.2/15.3/18.x is a release-blocker signal to surface, not to tune away.

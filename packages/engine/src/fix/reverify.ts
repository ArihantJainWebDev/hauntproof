/**
 * Re-verification step (Requirements 1.2, 1.5, 6.7, 8.5, 9.1, 10.1, 11.5, 14.1, 14.3,
 * 14.4; F-02, F-15, F-18, F-19, F-20).
 * Source: .kiro/specs/fix-and-reverify/design.md, architecture diagram ("reverifyFix"),
 * "Interaction with the explorer" and "Error Handling".
 *
 * `reverifyFix(input, proposal)` runs, in order:
 * 1. `resolveBudget(input.budget)`. A rejection returns `invalid_budget` with the
 *    explorer's field (its `value` is dropped) and starts no run (1.5). Every later step
 *    uses the resolved budget.
 * 2. The Replay_Check of the Original_Finding's counterexample on `proposal.patchedIr`
 *    (9.1, F-19). An error is `replay_failed` (9.7).
 * 3. The four Fresh_Explorations on `proposal.patchedIr` (10.1, F-15). An error is
 *    `explore_failed` with the Reverify_Seed (10.5).
 * 4. `combineVerdict` (F-17, F-18), then `verdictText` (Requirement 13).
 *
 * It returns a Fix_Report wrapping the frozen `FixResult`:
 * - `findingId`, `template` (frozen id), `patchedIr`, `diff`, `rationale` and `assumes`
 *   come from the proposal; `assumptions` is the Fix_Input's (8.5).
 * - `replayedOriginal` is the Replay_Check result, `outcome` the combined Verdict (11.5,
 *   F-18), `bound` the aggregated Fresh_Exploration bound (F-20).
 * - The report adds `templateName`, `patchedYaml` (6.7), `freshOutcome` (11.5),
 *   `replayDivergence` (9.6), the Pre_Existing_Ghost and New_Ghost lists (11.7, 11.8),
 *   `verdictText`, the Reverify_Seeds and the counterexample seed and path (14.4).
 *
 * Trust in the proposal: the design does not ask `reverifyFix` to re-check the proposal,
 * so it does not. It assumes `proposal` came from `proposeFixes(input)` with the same
 * Fix_Input: `proposal.patchedIr` is `parseAutomations(proposal.patchedYaml)` (checked by
 * the proposal step against Expected_Edit_IR, F-14) and the proposal was made for
 * `input.finding`. It also does not repeat the proposal step's input validation (1.3,
 * 1.4, 1.6). A caller that mixes inputs gets a report about `proposal.patchedIr` and
 * `input.finding`, not an error.
 *
 * Pure apart from the injected clock and progress callback, which reach only the explorer:
 * no Date.now, no Math.random, no throw, no catch. Equal inputs with no clock give
 * deep-equal results (14.1).
 */

import { resolveBudget } from "../explore/validate";
import type { FixResult } from "../types";
import { runFreshExplorations } from "./explorations";
import { runReplayCheck } from "./replayCheck";
import type { FixInput, FixProposal, FixReport, ReverifyResult } from "./types";
import { combineVerdict, verdictText } from "./verdict";

/** The re-verification step (Requirement 1.2, F-02). */
export function reverifyFix(input: FixInput, proposal: FixProposal): ReverifyResult {
  // 1.5: the explorer's own budget validation, before any run.
  const resolved = resolveBudget(input.budget);
  if (!resolved.ok) return { ok: false, error: { code: "invalid_budget", field: resolved.error.field } };
  const runInput: FixInput = { ...input, budget: resolved.budget };

  // 9.1: the stored counterexample on Patched_IR.
  const replay = runReplayCheck(runInput, proposal.patchedIr);
  if (!replay.ok) return { ok: false, error: replay.error };

  // 10.1: four Fresh_Explorations on Patched_IR.
  const fresh = runFreshExplorations(runInput, proposal.patchedIr);
  if (!fresh.ok) return { ok: false, error: fresh.error };

  // F-17, F-18: Verdict, Fresh_Outcome, replayedOriginal and the ghost lists.
  const combined = combineVerdict(runInput, replay.result, fresh.explorations);
  if (!combined.ok) return { ok: false, error: combined.error };
  const verdict = combined.result;

  // Requirement 13.
  const text = verdictText({
    verdict: verdict.verdict,
    originalIdentity: replay.result.originalIdentity,
    originalSentence: input.finding.violation.sentence,
    bound: fresh.bound,
    budgetSeed: resolved.budget.seed,
    preExistingGhosts: verdict.preExistingGhosts,
  });
  if (!text.ok) return { ok: false, error: text.error };

  const fixResult: FixResult = {
    findingId: input.finding.id,
    template: proposal.template,
    patchedIr: proposal.patchedIr,
    diff: proposal.diff,
    rationale: proposal.rationale,
    assumes: [...proposal.assumes],
    replayedOriginal: verdict.replayedOriginal,
    outcome: verdict.verdict,
    bound: fresh.bound,
    assumptions: input.assumptions,
  };

  const report: FixReport = {
    fixResult,
    templateName: proposal.templateName,
    patchedYaml: proposal.patchedYaml,
    freshOutcome: verdict.freshOutcome,
    replayDivergence: replay.result.replayDivergence,
    preExistingGhosts: verdict.preExistingGhosts,
    newGhosts: verdict.newGhosts,
    verdictText: text.text,
    reverifySeeds: fresh.seeds.slice(),
    originalSeed: input.finding.counterexample.seed,
    originalPath: input.finding.counterexample.path,
  };

  return { ok: true, report };
}

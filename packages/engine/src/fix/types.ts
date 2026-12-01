/**
 * M7 fix-and-reverify types.
 * Source: .kiro/specs/fix-and-reverify/design.md, "Components and Interfaces".
 *
 * Frozen types are imported from ../types and never redefined here.
 */

import type {
  Assumptions,
  Budget,
  Counterexample,
  ExploredBound,
  Finding,
  FixResult,
  FixTemplateId,
  IR,
  Layout,
  Monitor,
  ReverifyOutcome,
  TraceStep,
} from "../types";
import type { ExploreError } from "../explore";

// Counterexample, ExploredBound and TraceStep are not referenced yet; they are
// imported per task 1.1 for the M7 modules that build on these types.

/** F-03: wider than the frozen FixTemplateId. */
export type TemplateName =
  | "restart_mode"
  | "hysteresis"
  | "for_stabilisation"
  | "motion_clear_off";

/** Prefix of every `internal` error message (Requirement 6.6, 14.3). */
export const FIX_INTERNAL_ERROR_PREFIX = "internal fix error";

/** F-01. The clock and progress callback are optional. */
export interface FixInput {
  /** Original_Finding. */
  finding: Finding;
  /** Original_Findings (must contain `finding`). */
  findings: Finding[];
  /** Original_IR. */
  ir: IR;
  /** Original_YAML. */
  yaml: string;
  monitors: Monitor[];
  layout: Layout;
  budget: Budget;
  assumptions: Assumptions;
  /** ms, monotonic; passed through to the explorer. */
  clock?: () => number;
  onProgress?: (p: FixProgress) => void;
}

export interface FixProgress {
  /** Summed across fresh explorations so far. */
  sequences: number;
  /** 0..3, current Reverify_Seed. */
  seedIndex: number;
  /** 4 * Budget.numRuns. */
  totalRuns: number;
}

/** Which automation (and triggers) a template edits. */
export interface FixTarget {
  automationId: string;
  /** Empty when the template edits no trigger. */
  triggerIndexes: number[];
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
  /** Frozen id; "for_stabilisation" for motion_clear_off (F-03). */
  template: FixTemplateId;
  applicable: true;
  /** The first edit in F-10 order; a template may edit several involved automations. */
  target: FixTarget;
  patchedYaml: string;
  patchedIr: IR;
  /** F-13 unified diff. */
  diff: string;
  /** "Why this might work". */
  rationale: string;
  /** "What it assumes". */
  assumes: string[];
}

export type ProposalEntry = FixProposal | NotApplicable;

/** Verdict precedence and replay result go into the frozen FixResult; extras ride here. */
export interface FixReport {
  /** Frozen; .outcome = combined Verdict, .replayedOriginal = Replay_Check. */
  fixResult: FixResult;
  /** Carries "motion_clear_off". */
  templateName: TemplateName;
  patchedYaml: string;
  /** Fresh-only result (F-18). */
  freshOutcome: ReverifyOutcome;
  /** First differing trace step, or null (9.6). */
  replayDivergence: number | null;
  /** 11.8 */
  preExistingGhosts: Finding[];
  /** 11.7 */
  newGhosts: Finding[];
  /** Requirement 13. */
  verdictText: string;
  /** 14.4 */
  reverifySeeds: number[];
  /** Counterexample seed (14.4). */
  originalSeed: number;
  /** Counterexample path (14.4). */
  originalPath: string;
}

export type FixError =
  | { code: "source_mismatch"; automationId: string } // 1.3
  | { code: "finding_not_in_ir"; automationId: string } // 1.4
  | { code: "finding_not_in_findings" } // 1.6
  | { code: "invalid_budget"; field: keyof Budget } // 1.5
  | { code: "patch_mismatch"; templateName: TemplateName; automationId: string } // 6.5
  | { code: "internal"; message: string } // 6.6 (FIX_INTERNAL_ERROR_PREFIX)
  | { code: "replay_failed"; detail: string } // 9.7
  | { code: "explore_failed"; error: ExploreError; seed: number }; // 10.5

export type ProposeResult =
  | { ok: true; entries: ProposalEntry[] }
  | { ok: false; error: FixError };

export type ReverifyResult =
  | { ok: true; report: FixReport }
  | { ok: false; error: FixError };

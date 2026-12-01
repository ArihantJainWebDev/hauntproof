/**
 * Public surface of fix and re-verify (M7, P0-08).
 * Source: .kiro/specs/fix-and-reverify/design.md, "Module layout" and "Components and Interfaces".
 */
import { proposeFixes as proposeWithTemplates } from "./propose";
import type { FixInput, ProposeResult } from "./types";

export { reverifyFix } from "./reverify";
export { FIX_INTERNAL_ERROR_PREFIX } from "./types";
export type {
  FixError,
  FixInput,
  FixProgress,
  FixProposal,
  FixReport,
  FixTarget,
  NotApplicable,
  ProposalEntry,
  ProposeResult,
  ReverifyResult,
  TemplateName,
} from "./types";

/**
 * The proposal step (Requirement 1.2, F-02), with the design's public signature
 * `proposeFixes(input)`. The internal implementation also takes a template list for tests;
 * that parameter and the internal `Template` type stay out of the public surface.
 */
export function proposeFixes(input: FixInput): ProposeResult {
  return proposeWithTemplates(input);
}

// Declarations for src/claims.mjs (Requirement 1.15: `.ts` files import it and allowJs is off).
// Summary mirrors `Summary` in src/verdict.ts structurally; it is not imported from there.
export interface ClaimsSummaryEntry {
  id: string;
  verdict: "agree" | "disagree" | "not_run";
  runs: number;
  disagreementClass?: string;
}

export interface ClaimsSummary {
  scenariosRun: number;
  scenariosAgree: number;
  perScenario: ClaimsSummaryEntry[];
  disagreeOrNotRun: string[];
}

export interface SourceText {
  file: string;
  text: string;
}

export type ClaimMismatchKind = "agree_count" | "run_count" | "no_complete_run_set" | "unverifiable";

export interface ClaimMismatch {
  file: string;
  line: number;
  statement: string;
  kind: ClaimMismatchKind;
  stated?: number;
  expected?: number;
  message: string;
}

export interface ClaimStatement {
  file: string;
  line: number;
  statement: string;
  agree: number | null;
  run: number | null;
}

export declare const RUNS_FOR_COMPLETE_SET: 3;
export declare function findClaimStatements(source: SourceText): ClaimStatement[];
export declare function isValidSummary(summary: unknown): summary is ClaimsSummary;
export declare function hasCompleteRunSet(summary: ClaimsSummary | null | undefined): boolean;
export declare function checkClaims(input: {
  readme?: SourceText | null;
  trustStripSources?: SourceText[];
  summary?: ClaimsSummary | null;
}): { ok: boolean; statements: ClaimStatement[]; mismatches: ClaimMismatch[] };

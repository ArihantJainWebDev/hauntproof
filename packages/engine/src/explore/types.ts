/**
 * Types for the explorer (M4).
 * Source: .kiro/specs/explorer/design.md, "Components and Interfaces".
 *
 * The frozen shared types in ../types are imported and never redefined here.
 * Types only: no runtime code.
 */

import type { EnvError } from "../env";
import type { SimError } from "../sim";
import type {
  Assumptions,
  Budget,
  EnvCommand,
  IR,
  InvestigationResult,
  Layout,
  Monitor,
  TimeMs,
  TraceStep,
  Violation,
} from "../types";

export interface ExploreOptions {
  /** Default DEFAULT_ASSUMPTIONS from src/env. */
  assumptions?: Assumptions;
  /** Missing fields default to DEFAULT_BUDGET. */
  budget?: Partial<Budget>;
  initialStates?: Record<string, string>;
  /** Milliseconds, monotonic. Without it there is no timeout (X-04). */
  clock?: () => number;
  /** Called after each Run (Requirement 9.6). Its return value is ignored. */
  onProgress?: (progress: ExploreProgress) => void;
}

export interface ExploreInput {
  ir: IR;
  /** HouseSpec.monitors, already parsed by the caller (X-12). */
  monitors: Monitor[];
  layout: Layout;
  options?: ExploreOptions;
}

export interface ExploreProgress {
  /** Runs executed so far. */
  sequences: number;
  findings: number;
  numRuns: number;
}

/** Counts that do not fit the frozen result types (X-12, Requirement 11.2). */
export interface ExploreStats {
  segments: number;
  /** Runaways with no automation involved (X-10). */
  runLimits: number;
  shrinkCandidates: number;
  minimalityReruns: number;
  /** Runs whose violations all had keys already known or not eligible. */
  duplicateViolations: number;
  runsSkippedAfterDeadline: number;
}

export type ExploreError =
  | { code: "invalid_budget"; field: keyof Budget; value: unknown }
  | { code: "simulator_rejected"; error: SimError }
  | { code: "environment_rejected"; error: EnvError }
  /** A SimError or a monitor feed error during a Run: an engine defect (D-6). */
  | { code: "run_failed"; detail: string; seed: number; commands: EnvCommand[] };

export type ExploreResult =
  | { ok: true; result: InvestigationResult; stats: ExploreStats }
  | { ok: false; error: ExploreError };

/**
 * X-09. `entity` is the entity id, or, for a runaway, the sorted automation ids
 * joined with ",".
 */
export interface ViolationKey {
  monitorKey: string;
  entity: string;
}

export interface ReplayInput extends ExploreInput {
  seed: number;
  path: string;
}

export type ReplayResult =
  | { ok: true; commands: EnvCommand[]; trace: TraceStep[]; violation: Violation; time: TimeMs }
  | { ok: false; error: { code: "invalid_path" | "replay_mismatch" | "internal"; message: string } };

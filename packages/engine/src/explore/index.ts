/**
 * Public surface of the explorer (M4).
 * Source: .kiro/specs/explorer/design.md, "Module layout".
 */

export { DEFAULT_BUDGET, ENGINE_VERSION } from "./defaults";
export { explore } from "./explore";
export { createLoopCheck, isLoopCheckViolation, LOOP_CHECK_MIN_FLIPS, LOOP_CHECK_SENTENCE_PREFIX } from "./loopCheck";
export type { LoopCheck } from "./loopCheck";
export { replay } from "./replay";
export type {
  ExploreError,
  ExploreInput,
  ExploreOptions,
  ExploreProgress,
  ExploreResult,
  ExploreStats,
  ReplayInput,
  ReplayResult,
  ViolationKey,
} from "./types";

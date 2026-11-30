/**
 * Public surface of the explorer (task 9.4). Requirements 6.1, 10.1, 11.1.
 */
import { describe, expect, it } from "vitest";
import {
  createLoopCheck,
  DEFAULT_BUDGET,
  ENGINE_VERSION,
  explore,
  isLoopCheckViolation,
  LOOP_CHECK_MIN_FLIPS,
  LOOP_CHECK_SENTENCE_PREFIX,
  replay,
} from "../../src/index";
import type {
  ExploreError,
  ExploreInput,
  ExploreOptions,
  ExploreProgress,
  ExploreResult,
  ExploreStats,
  LoopCheck,
  ReplayInput,
  ReplayResult,
  ViolationKey,
} from "../../src/index";
import { EMPTY_IR, luxLoopLayout } from "./helpers/houses";

describe("engine entry point exports the explorer API", () => {
  it("exports the functions and constants", () => {
    expect(typeof explore).toBe("function");
    expect(typeof replay).toBe("function");
    expect(typeof createLoopCheck).toBe("function");
    expect(typeof isLoopCheckViolation).toBe("function");
    expect(DEFAULT_BUDGET).toEqual({ numRuns: 300, maxCommands: 20, timeoutMs: 8_000, seed: 42 });
    expect(ENGINE_VERSION).toBe("0.0.0");
    expect(LOOP_CHECK_MIN_FLIPS).toBe(5);
    expect(LOOP_CHECK_SENTENCE_PREFIX).toBe("Built-in loop check:");
  });

  it("exports the types, usable together", () => {
    const options: ExploreOptions = { budget: { numRuns: 2 } };
    const input: ExploreInput = { ir: EMPTY_IR, monitors: [], layout: luxLoopLayout(), options };
    const result: ExploreResult = explore(input);
    expect(result.ok).toBe(true);
    if (result.ok) {
      const stats: ExploreStats = result.stats;
      expect(stats.segments).toBe(1);
    }
    const progress: ExploreProgress = { sequences: 0, findings: 0, numRuns: 1 };
    const key: ViolationKey = { monitorKey: "loop", entity: "light.x" };
    const error: ExploreError = { code: "invalid_budget", field: "seed", value: 0.5 };
    const loop: LoopCheck = createLoopCheck();
    const replayInput: ReplayInput = { ...input, seed: 1, path: "x" };
    const replayed: ReplayResult = replay(replayInput);
    expect(replayed.ok).toBe(false);
    expect([progress.numRuns, key.monitorKey, error.code, loop.violations().length]).toEqual([1, "loop", "invalid_budget", 0]);
  });
});

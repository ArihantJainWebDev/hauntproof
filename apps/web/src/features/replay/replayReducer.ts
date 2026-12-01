import type { TraceStep } from "@hauntproof/engine";
import { checkTrace, clampIndex } from "./traceProjection";

/**
 * Replay state machine (haunted-twin-ui design). `token` changes whenever a
 * pending playback timer must be ignored, so a stale tick can never move the
 * selection.
 */
export type ReplayState =
  | { status: "idle" }
  | { status: "failed"; reason: string }
  | {
    status: "ready" | "playing" | "paused" | "complete";
    length: number;
    index: number;
    token: number;
    reducedMotion: boolean;
    /** Index of the first violating step. */
    violation: number;
    /** Where the current playback stops: the violation when it started before it, else the last step. */
    stopAt: number;
  };

export type ReplayAction =
  | { type: "open"; trace: readonly TraceStep[]; violationStepIndex: number; reducedMotion: boolean }
  | { type: "play" }
  | { type: "pause" }
  | { type: "step"; delta: 1 | -1 }
  | { type: "home" }
  | { type: "end" }
  | { type: "select"; index: number }
  | { type: "tick"; token: number }
  | { type: "reducedMotion"; value: boolean }
  | { type: "close" };

export const REPLAY_IDLE: ReplayState = { status: "idle" };

type Active = Extract<ReplayState, { length: number }>;

function moveTo(state: Active, index: number): Active {
  const next = clampIndex(index, state.length);
  const status = state.status === "playing" ? "paused" : next === state.length - 1 && state.status === "complete" ? "complete" : "ready";
  return { ...state, index: next, status, token: state.token + 1 };
}

export function replayReducer(state: ReplayState, action: ReplayAction): ReplayState {
  if (action.type === "open") {
    const check = checkTrace(action.trace, action.violationStepIndex);
    if (!check.ok) return { status: "failed", reason: check.reason };
    const last = action.trace.length - 1;
    return { status: "ready", length: action.trace.length, index: 0, token: 0, reducedMotion: action.reducedMotion, violation: action.violationStepIndex, stopAt: last };
  }
  if (action.type === "close") return REPLAY_IDLE;
  if (state.status === "idle" || state.status === "failed") return state;

  switch (action.type) {
    case "play": {
      // Reduced motion: the replay is stepped by hand, never auto-advanced.
      if (state.reducedMotion || state.status === "playing" || state.length < 2) return state;
      const index = state.index >= state.length - 1 ? 0 : state.index;
      // A counterexample can run long past its violation (the lux loop ends with Advance 10 min: 1,205 steps,
      // violation at step 49). Playback from before the violation stops there; Play again continues to the end.
      const stopAt = index < state.violation ? state.violation : state.length - 1;
      return { ...state, status: "playing", index, stopAt, token: state.token + 1 };
    }
    case "pause":
      return state.status === "playing" ? { ...state, status: "paused", token: state.token + 1 } : state;
    case "step":
      return moveTo(state, state.index + action.delta);
    case "home":
      return moveTo(state, 0);
    case "end":
      return moveTo(state, state.length - 1);
    case "select":
      return moveTo(state, action.index);
    case "tick": {
      if (state.status !== "playing" || action.token !== state.token) return state;
      const index = state.index + 1;
      if (index < state.stopAt) return { ...state, index, token: state.token + 1 };
      return state.stopAt >= state.length - 1
        ? { ...state, index: state.length - 1, status: "complete", token: state.token + 1 }
        : { ...state, index: state.stopAt, status: "paused", token: state.token + 1 };
    }
    case "reducedMotion":
      return {
        ...state,
        reducedMotion: action.value,
        ...(action.value && state.status === "playing" ? { status: "paused" as const, token: state.token + 1 } : {}),
      };
  }
}

/** 1 simulated minute ≈ 1.5 s, at least 450 ms per step so each stays readable, at most 4 s. */
export const PLAYBACK_SCALE = 1500 / 60_000;
export const MIN_STEP_MS = 450;
export const MAX_STEP_MS = 4000;

export function playbackDelay(trace: readonly TraceStep[], index: number): number {
  const gap = (trace[index + 1]?.time ?? trace[index]?.time ?? 0) - (trace[index]?.time ?? 0);
  return Math.min(MAX_STEP_MS, Math.max(MIN_STEP_MS, gap * PLAYBACK_SCALE));
}

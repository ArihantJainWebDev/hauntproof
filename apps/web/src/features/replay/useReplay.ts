import { useEffect, useReducer } from "react";
import type { TraceStep } from "@hauntproof/engine";
import { playbackDelay, replayReducer, REPLAY_IDLE } from "./replayReducer";

/** Connects the replay reducer to a playback timer. The timer is cleared on every state change and on unmount. */
export function useReplay(trace: readonly TraceStep[], violationStepIndex: number, reducedMotion: boolean, initialIndex = 0) {
  const [state, dispatch] = useReducer(replayReducer, REPLAY_IDLE);

  useEffect(() => {
    dispatch({ type: "open", trace, violationStepIndex, reducedMotion });
    // `select` clamps, and the reducer ignores it when the trace failed its check.
    if (initialIndex > 0) dispatch({ type: "select", index: initialIndex });
    return () => dispatch({ type: "close" });
    // Reduced-motion changes are dispatched separately and must not reset the selection.
    // The initial index applies only when a trace opens.
  }, [trace, violationStepIndex]);

  useEffect(() => {
    dispatch({ type: "reducedMotion", value: reducedMotion });
  }, [reducedMotion]);

  useEffect(() => {
    if (state.status !== "playing") return;
    const token = state.token;
    const timer = window.setTimeout(() => dispatch({ type: "tick", token }), playbackDelay(trace, state.index));
    return () => window.clearTimeout(timer);
  }, [state, trace]);

  return { state, dispatch };
}

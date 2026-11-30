import { useEffect, useReducer } from "react";
import type { TraceStep } from "@hauntproof/engine";
import { playbackDelay, replayReducer, REPLAY_IDLE } from "./replayReducer";

/** Connects the replay reducer to a playback timer. The timer is cleared on every state change and on unmount. */
export function useReplay(trace: readonly TraceStep[], violationStepIndex: number, reducedMotion: boolean) {
  const [state, dispatch] = useReducer(replayReducer, REPLAY_IDLE);

  useEffect(() => {
    dispatch({ type: "open", trace, violationStepIndex, reducedMotion });
    return () => dispatch({ type: "close" });
    // Reduced-motion changes are dispatched separately and must not reset the selection.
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

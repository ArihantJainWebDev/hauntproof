import { useCallback, useEffect, useReducer, useRef } from "react";
import type { Budget, IR } from "@hauntproof/engine";
import { IDLE, investigationReducer } from "../../state/investigationReducer";
import type { InvestigationHandle, InvestigationService } from "../../services/types";

interface Request {
  ir: IR;
  spec: string;
  budget: Budget;
}

/** Connects the run-state reducer to an InvestigationService. */
export function useInvestigation(service: InvestigationService) {
  const [state, dispatch] = useReducer(investigationReducer, IDLE);
  const handle = useRef<InvestigationHandle | null>(null);
  const nextRunId = useRef(0);
  const lastRequest = useRef<Request | null>(null);

  const start = useCallback((ir: IR, spec: string, budget: Budget) => {
    handle.current?.cancel();
    const runId = ++nextRunId.current;
    lastRequest.current = { ir, spec, budget };
    dispatch({ type: "start", runId });
    handle.current = service.start(ir, spec, budget, (event) => {
      if (event.kind !== "progress" && runId === nextRunId.current) handle.current = null;
      dispatch({ type: "event", runId, event });
    });
  }, [service]);

  /** Sends the cancel request and returns to idle synchronously (Req 7.7). */
  const cancel = useCallback(() => {
    handle.current?.cancel();
    handle.current = null;
    nextRunId.current += 1;
    dispatch({ type: "cancel" });
  }, []);

  const reset = useCallback(() => {
    handle.current?.cancel();
    handle.current = null;
    nextRunId.current += 1;
    dispatch({ type: "reset" });
  }, []);

  const retry = useCallback(() => {
    const request = lastRequest.current;
    if (request) start(request.ir, request.spec, request.budget);
  }, [start]);

  useEffect(() => () => handle.current?.cancel(), []);

  return { state, start, cancel, retry, reset, lastBudget: () => lastRequest.current?.budget ?? null };
}

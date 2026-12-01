/**
 * Message handling inside the engine Web Worker (haunted-twin-ui 1.2). Pure at
 * the boundary: it receives protocol requests, calls the injected engine, and
 * posts protocol events. No DOM, network or React. `engine.worker.ts` binds it
 * to `self`; tests inject a fake or the real engine.
 */
import type { AnnotateError, AnnotateInput, AnnotateResult, Diagnostic, ExploreError, ExploreInput, ExploreResult, HouseSpec, IR, KnownEntities, Layout } from "@hauntproof/engine";
import { DEFAULT_ASSUMPTIONS } from "@hauntproof/engine";
import { PROTOCOL_VERSION, type FindingAnnotation, type WorkerEvent, type WorkerRequest } from "./protocol";

/** The engine functions the worker calls, typed from `@hauntproof/engine`'s public entry. */
export interface EngineApi {
  explore(input: ExploreInput): ExploreResult;
  parseHouseSpec(text: string, known: KnownEntities): HouseSpec;
  collectKnownEntities(ir: IR, layout?: Layout): KnownEntities;
  annotateCounterexample(input: AnnotateInput): AnnotateResult;
}

export const SPEC_HAS_ERRORS = "The house spec has errors. Fix the marked lines, then hold the séance again.";
export const FIXES_NOT_CONNECTED = "Fixes are not connected to the engine in this build yet.";

/** Plain-language failure text. It names the problem and never repeats YAML, spec or entity text. */
export function exploreErrorMessage(error: ExploreError): string {
  switch (error.code) {
    case "invalid_budget":
      return `The budget is not valid (${String(error.field)}). Reset the budget and try again.`;
    case "simulator_rejected":
      return "The simulator could not load these automations.";
    case "environment_rejected":
      return "The environment model could not load this layout.";
    case "run_failed":
      return `An exploration run failed inside the engine (seed ${error.seed}).`;
  }
}

/** Why a counterexample has no step explanations. Plain language; never repeats YAML or entity text. */
export function annotateErrorMessage(error: AnnotateError): string {
  switch (error.code) {
    case "invalid_trace":
      return "The stored trace could not be read, so the steps have no explanations.";
    case "environment_rejected":
      return "The environment model could not load this layout, so the steps have no explanations.";
    case "simulator_rejected":
      return "The simulator could not load these automations, so the steps have no explanations.";
    case "trace_mismatch":
      return `Replaying the counterexample diverged at step ${error.firstDifferentIndex + 1}, so the steps have no explanations.`;
  }
}

const hasErrors = (diagnostics: Diagnostic[]) => diagnostics.some((d) => d.severity === "error");

export function createEngineHandler(engine: EngineApi, post: (event: WorkerEvent) => void, clock: () => number) {
  const cancelled = new Set<string>();

  const start = (request: Extract<WorkerRequest, { kind: "start" }>) => {
    const { runId, ir, spec, layout, budget, environment = true } = request;
    const fail = (message: string) => post({ version: PROTOCOL_VERSION, kind: "failed", id: runId, scope: "investigation", message });
    const house = engine.parseHouseSpec(spec, engine.collectKnownEntities(ir, layout));
    if (hasErrors(house.diagnostics)) {
      fail(SPEC_HAS_ERRORS);
      return;
    }
    const startedAt = clock();
    const outcome = engine.explore({
      ir,
      monitors: house.monitors,
      layout,
      options: {
        budget,
        clock,
        // Only the switch is the caller's; every other assumption stays at the engine defaults.
        ...(environment ? {} : { assumptions: { ...DEFAULT_ASSUMPTIONS, environmentEnabled: false } }),
        onProgress: ({ sequences }) => {
          if (!cancelled.has(runId)) post({ version: PROTOCOL_VERSION, kind: "progress", runId, sequences, elapsedMs: Math.max(0, Math.round(clock() - startedAt)) });
        },
      },
    });
    if (cancelled.delete(runId)) return;
    if (!outcome.ok) {
      fail(exploreErrorMessage(outcome.error));
      return;
    }
    const { result } = outcome;
    // A timed-out run with findings is still evidence: report it with its bound (timedOut stays visible).
    if (result.bound.timedOut && result.findings.length === 0) {
      post({ version: PROTOCOL_VERSION, kind: "timeout", runId, bound: result.bound, assumptions: result.assumptions });
      return;
    }
    // M6: explain every step of every counterexample, from the same IR and layout the explorer used.
    const annotations: FindingAnnotation[] = result.findings.map((finding) => {
      const annotated = engine.annotateCounterexample({ ir, layout, counterexample: finding.counterexample });
      return annotated.ok
        ? { findingId: finding.id, ok: true, annotation: annotated.annotation }
        : { findingId: finding.id, ok: false, reason: annotateErrorMessage(annotated.error) };
    });
    if (cancelled.delete(runId)) return;
    post({ version: PROTOCOL_VERSION, kind: "done", runId, result, annotations });
  };

  return (request: WorkerRequest) => {
    if (request.version !== PROTOCOL_VERSION) return;
    switch (request.kind) {
      case "start":
        start(request);
        return;
      case "cancel":
        // `explore` is synchronous, so a cancel is read after its run ends; the client also terminates the worker.
        cancelled.add(request.runId);
        return;
      case "fix":
        post({ version: PROTOCOL_VERSION, kind: "failed", id: request.requestId, scope: "fix", message: FIXES_NOT_CONNECTED });
        return;
      case "reverify":
        post({ version: PROTOCOL_VERSION, kind: "failed", id: request.requestId, scope: "reverify", message: FIXES_NOT_CONNECTED });
        return;
    }
  };
}

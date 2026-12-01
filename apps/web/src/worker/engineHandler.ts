/**
 * Message handling inside the engine Web Worker (haunted-twin-ui 1.2). Pure at
 * the boundary: it receives protocol requests, calls the injected engine, and
 * posts protocol events. No DOM, network or React. `engine.worker.ts` binds it
 * to `self`; tests inject a fake or the real engine.
 */
import type {
  AnnotateError,
  AnnotateInput,
  AnnotateResult,
  Diagnostic,
  ExploreError,
  ExploreInput,
  ExploreResult,
  FixError,
  FixInput,
  FixProgress,
  FixProposal,
  HouseSpec,
  IR,
  KnownEntities,
  Layout,
  ProposeResult,
  ReverifyResult,
} from "@hauntproof/engine";
import { DEFAULT_ASSUMPTIONS } from "@hauntproof/engine";
import { PROTOCOL_VERSION, type FindingAnnotation, type WorkerEvent, type WorkerRequest } from "./protocol";

/** The engine functions the worker calls, typed from `@hauntproof/engine`'s public entry. */
export interface EngineApi {
  explore(input: ExploreInput): ExploreResult;
  parseHouseSpec(text: string, known: KnownEntities): HouseSpec;
  collectKnownEntities(ir: IR, layout?: Layout): KnownEntities;
  annotateCounterexample(input: AnnotateInput): AnnotateResult;
  proposeFixes(input: FixInput): ProposeResult;
  reverifyFix(input: FixInput, proposal: FixProposal): ReverifyResult;
}

export const SPEC_HAS_ERRORS = "The house spec has errors. Fix the marked lines, then hold the séance again.";
/** A fix-check progress event is posted every this many sequences, and at the last one. */
export const FIX_PROGRESS_EVERY = 25;
const STALE_SEANCE = "Hold a new séance, then open Fix again.";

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

/**
 * Plain-language text for a fix-engine error. It names the problem and never repeats
 * YAML, spec, automation or entity text (the error values carry automation ids).
 */
export function fixErrorMessage(error: FixError): string {
  switch (error.code) {
    case "source_mismatch":
      return `automations.yaml does not match the automations this séance checked. ${STALE_SEANCE}`;
    case "finding_not_in_ir":
      return `This ghost names an automation that is not in the séance's automations. ${STALE_SEANCE}`;
    case "finding_not_in_findings":
      return `This ghost is not one of the séance's findings. ${STALE_SEANCE}`;
    case "invalid_budget":
      return `The budget is not valid (${String(error.field)}). Reset the budget and hold a new séance.`;
    case "patch_mismatch":
      return `The ${error.templateName} template made a patch that does not match the change it planned, so no fix is shown. This is an engine defect.`;
    case "internal":
      return "The fix engine stopped with an internal error. This is an engine defect.";
    case "replay_failed":
      return "Replaying the stored counterexample on the patch failed inside the engine.";
    case "explore_failed":
      return `A re-verification run failed inside the engine (seed ${error.seed}).`;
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

  /**
   * Proposes every template, then re-verifies each applicable one in engine order. Each
   * template gets its own report or failure, so one failing template does not hide the
   * others. Synchronous like `start`: the client stops a superseded check by terminating.
   */
  const fix = (request: Extract<WorkerRequest, { kind: "fix" }>) => {
    const { requestId, spec, finding, findings, ir, yaml, layout, budget, assumptions } = request;
    const fail = (message: string) => post({ version: PROTOCOL_VERSION, kind: "failed", id: requestId, scope: "fix", message });
    const house = engine.parseHouseSpec(spec, engine.collectKnownEntities(ir, layout));
    if (hasErrors(house.diagnostics)) {
      fail(SPEC_HAS_ERRORS);
      return;
    }
    const input: FixInput = { finding, findings, ir, yaml, monitors: house.monitors, layout, budget, assumptions, clock };
    const proposed = engine.proposeFixes(input);
    if (!proposed.ok) {
      fail(fixErrorMessage(proposed.error));
      return;
    }
    post({ version: PROTOCOL_VERSION, kind: "fix-proposals", requestId, entries: proposed.entries });
    for (const entry of proposed.entries) {
      if (!entry.applicable) continue;
      const { templateName } = entry;
      const onProgress = ({ sequences, seedIndex, totalRuns }: FixProgress) => {
        if (sequences % FIX_PROGRESS_EVERY === 0 || sequences === totalRuns) {
          post({ version: PROTOCOL_VERSION, kind: "fix-progress", requestId, templateName, sequences, seedIndex, totalRuns });
        }
      };
      const verified = engine.reverifyFix({ ...input, onProgress }, entry);
      post(verified.ok
        ? { version: PROTOCOL_VERSION, kind: "fix-report", requestId, templateName, report: verified.report }
        : { version: PROTOCOL_VERSION, kind: "fix-template-failed", requestId, templateName, message: fixErrorMessage(verified.error) });
    }
    post({ version: PROTOCOL_VERSION, kind: "fix-done", requestId });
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
        fix(request);
        return;
    }
  };
}

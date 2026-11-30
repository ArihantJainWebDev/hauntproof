/**
 * Message handling inside the engine Web Worker (haunted-twin-ui 1.2). Pure at
 * the boundary: it receives protocol requests, calls the injected engine, and
 * posts protocol events. No DOM, network or React. `engine.worker.ts` binds it
 * to `self` once the explorer (M4) exports `explore`.
 *
 * The engine API mirrors `.kiro/specs/explorer/design.md` ("explore(input)").
 */
import type { Budget, Diagnostic, EnvCommand, HouseSpec, InvestigationResult, IR, KnownEntities, Layout, Monitor } from "@hauntproof/engine";
import { PROTOCOL_VERSION, type WorkerEvent, type WorkerRequest } from "./protocol";

export interface ExploreProgress {
  sequences: number;
  findings: number;
  numRuns: number;
}

export type ExploreError =
  | { code: "invalid_budget"; field: keyof Budget; value: unknown }
  | { code: "simulator_rejected"; error: unknown }
  | { code: "environment_rejected"; error: unknown }
  | { code: "run_failed"; detail: string; seed: number; commands: EnvCommand[] };

export type ExploreResult = { ok: true; result: InvestigationResult } | { ok: false; error: ExploreError };

export interface ExploreInput {
  ir: IR;
  monitors: Monitor[];
  layout: Layout;
  options?: { budget?: Partial<Budget>; clock?: () => number; onProgress?: (p: ExploreProgress) => void };
}

export interface EngineApi {
  explore(input: ExploreInput): ExploreResult;
  parseHouseSpec(text: string, known: KnownEntities): HouseSpec;
  collectKnownEntities(ir: IR, layout?: Layout): KnownEntities;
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

const hasErrors = (diagnostics: Diagnostic[]) => diagnostics.some((d) => d.severity === "error");

export function createEngineHandler(engine: EngineApi, post: (event: WorkerEvent) => void, clock: () => number) {
  const cancelled = new Set<string>();

  const start = (request: Extract<WorkerRequest, { kind: "start" }>) => {
    const { runId, ir, spec, layout, budget } = request;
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
    post({ version: PROTOCOL_VERSION, kind: "done", runId, result });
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

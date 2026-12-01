import { PROTOCOL_VERSION, parseWorkerEvent, type WorkerRequest } from "../worker/protocol";
import { INVESTIGATION_UNAVAILABLE } from "./investigationStub";
import type { InvestigationEvent, InvestigationService } from "./types";

/** The part of the Worker API the client uses, so tests can pass a fake. */
export interface WorkerPort {
  postMessage(message: WorkerRequest): void;
  terminate(): void;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export interface WorkerClientOptions {
  /** Starts the engine worker, or null while the build has no engine worker. */
  createWorker: (() => WorkerPort) | null;
  engineVersion: string;
  /** Shown when `createWorker` is null. Defaults to INVESTIGATION_UNAVAILABLE. */
  unavailableReason?: string;
}

export const WORKER_CRASHED = "The engine worker stopped unexpectedly.";
export const LAYOUT_REQUIRED = "This séance needs a layout.json with the rooms, lights and sensors. Load a sample or add a layout, then hold the séance again.";

/**
 * Worker-backed InvestigationService. Each run gets a local run ID; events for
 * any other run are dropped, so nothing arrives after a cancel or a newer start.
 * Without a worker factory it reports itself unavailable and never starts.
 */
export function createWorkerInvestigationService(options: WorkerClientOptions): InvestigationService {
  if (!options.createWorker) {
    return {
      available: false,
      unavailableReason: options.unavailableReason ?? INVESTIGATION_UNAVAILABLE,
      isMock: false,
      engineVersion: options.engineVersion,
      start: () => ({ cancel() {} }),
    };
  }
  const createWorker = options.createWorker;
  let worker: WorkerPort | null = null;
  let nextId = 0;
  let current: { runId: string; onEvent: (event: InvestigationEvent) => void } | null = null;

  const finish = (event: InvestigationEvent) => {
    const run = current;
    current = null;
    run?.onEvent(event);
  };

  const teardown = () => {
    if (!worker) return;
    // Detach first so nothing the old worker already queued can reach a newer run.
    worker.onmessage = null;
    worker.onerror = null;
    worker.terminate();
    worker = null;
  };

  const connect = (): WorkerPort => {
    if (worker) return worker;
    const port = createWorker();
    port.onmessage = ({ data }) => {
      if (!current) return;
      const parsed = parseWorkerEvent(data);
      if (!parsed.ok) {
        // The worker is the only sender, so a bad envelope means the engine and UI disagree.
        teardown();
        finish({ kind: "failed", message: parsed.reason === "version" ? `Engine protocol mismatch (${parsed.detail}).` : `The engine sent a malformed message (${parsed.detail}).` });
        return;
      }
      const event = parsed.event;
      const id = event.kind === "failed" ? event.id : "runId" in event ? event.runId : null;
      if (id !== current.runId) return;
      switch (event.kind) {
        case "progress":
          current.onEvent({ kind: "progress", sequences: event.sequences, elapsedMs: event.elapsedMs });
          return;
        case "done":
          finish({ kind: "done", result: event.result, annotations: Object.fromEntries(event.annotations.map(({ findingId, ...rest }) => [findingId, rest])) });
          return;
        case "timeout":
          finish({ kind: "timeout", bound: event.bound, assumptions: event.assumptions });
          return;
        case "failed":
          finish({ kind: "failed", message: event.message });
          return;
        default:
          // Fix events go to the fix client's own worker, never to this one.
          return;
      }
    };
    port.onerror = () => {
      teardown();
      finish({ kind: "failed", message: WORKER_CRASHED });
    };
    worker = port;
    return port;
  };

  return {
    available: true,
    isMock: false,
    engineVersion: options.engineVersion,
    start(ir, spec, layout, budget, onEvent, runOptions = {}) {
      if (!layout) {
        // Reported as a failed run, so RunControls shows it with Retry; nothing reaches the worker.
        queueMicrotask(() => onEvent({ kind: "failed", message: LAYOUT_REQUIRED }));
        return { cancel() {} };
      }
      // The explorer runs synchronously inside the worker and cannot read a cancel
      // message until it finishes, so a superseded run is stopped by terminating it.
      if (current) {
        worker?.postMessage({ version: PROTOCOL_VERSION, kind: "cancel", runId: current.runId });
        teardown();
      }
      const runId = `run-${++nextId}`;
      current = { runId, onEvent };
      connect().postMessage({ version: PROTOCOL_VERSION, kind: "start", runId, ir, spec, layout, budget, ...(runOptions.environment === false ? { environment: false } : {}) });
      return {
        cancel() {
          if (current?.runId !== runId) return;
          current = null;
          worker?.postMessage({ version: PROTOCOL_VERSION, kind: "cancel", runId });
          teardown();
        },
      };
    },
  };
}

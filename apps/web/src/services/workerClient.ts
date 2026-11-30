import type { Layout } from "@hauntproof/engine";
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
  /** Layout passed with each start request. */
  layout: () => Layout;
}

export const WORKER_CRASHED = "The engine worker stopped unexpectedly.";

/**
 * Worker-backed InvestigationService. Each run gets a local run ID; events for
 * any other run are dropped, so nothing arrives after a cancel or a newer start.
 * Without a worker factory it reports itself unavailable and never starts.
 */
export function createWorkerInvestigationService(options: WorkerClientOptions): InvestigationService {
  if (!options.createWorker) {
    return {
      available: false,
      unavailableReason: INVESTIGATION_UNAVAILABLE,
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
    worker?.terminate();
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
          finish({ kind: "done", result: event.result });
          return;
        case "timeout":
          finish({ kind: "timeout", bound: event.bound, assumptions: event.assumptions });
          return;
        case "failed":
          finish({ kind: "failed", message: event.message });
          return;
        case "fix-result":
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
    start(ir, spec, budget, onEvent) {
      if (current) worker?.postMessage({ version: PROTOCOL_VERSION, kind: "cancel", runId: current.runId });
      const runId = `run-${++nextId}`;
      current = { runId, onEvent };
      connect().postMessage({ version: PROTOCOL_VERSION, kind: "start", runId, ir, spec, layout: options.layout(), budget });
      return {
        cancel() {
          if (current?.runId !== runId) return;
          current = null;
          worker?.postMessage({ version: PROTOCOL_VERSION, kind: "cancel", runId });
        },
      };
    },
  };
}

import { PROTOCOL_VERSION, parseWorkerEvent } from "../worker/protocol";
import { FIX_UNAVAILABLE } from "./fixStub";
import type { FixEvent, FixService } from "./types";
import { WORKER_CRASHED, type WorkerPort } from "./workerClient";
export interface FixWorkerClientOptions {
  /** Starts an engine worker for fix checks, or null when the browser has no Worker API. */
  createWorker: (() => WorkerPort) | null;
  /** Shown when `createWorker` is null. Defaults to FIX_UNAVAILABLE. */
  unavailableReason?: string;
}
/**
 * Worker-backed FixService. Fix checks get their own engine worker, so a fix check and
 * a séance never stop each other. The worker starts on the first check, not at load.
 *
 * Each check gets a local request ID; events for any other ID are dropped. The engine
 * runs synchronously inside the worker and cannot read a cancel message until it
 * finishes, so a cancelled or superseded check is stopped by terminating the worker.
 */
export function createWorkerFixService(options: FixWorkerClientOptions): FixService {
  if (!options.createWorker) {
    return { available: false, unavailableReason: options.unavailableReason ?? FIX_UNAVAILABLE, isMock: false, start: () => ({ cancel() {} }) };
  }
  const createWorker = options.createWorker;
  let worker: WorkerPort | null = null;
  let nextId = 0;
  let current: { requestId: string; onEvent: (event: FixEvent) => void } | null = null;
  const finish = (event: FixEvent) => {
    const request = current;
    current = null;
    request?.onEvent(event);
  };
  const teardown = () => {
    if (!worker) return;
    // Detach first so nothing the old worker already queued can reach a newer check.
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
      const id = event.kind === "failed" ? event.id : "requestId" in event ? event.requestId : null;
      if (id !== current.requestId) return;
      switch (event.kind) {
        case "fix-proposals":
          current.onEvent({ kind: "proposals", entries: event.entries });
          return;
        case "fix-progress":
          current.onEvent({ kind: "progress", templateName: event.templateName, progress: { sequences: event.sequences, seedIndex: event.seedIndex, totalRuns: event.totalRuns } });
          return;
        case "fix-report":
          current.onEvent({ kind: "report", templateName: event.templateName, report: event.report });
          return;
        case "fix-template-failed":
          current.onEvent({ kind: "template-failed", templateName: event.templateName, message: event.message });
          return;
        case "fix-done":
          finish({ kind: "done" });
          return;
        case "failed":
          finish({ kind: "failed", message: event.message });
          return;
        default:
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
    start(request, onEvent) {
      if (current) teardown();
      const requestId = `fix-${++nextId}`;
      current = { requestId, onEvent };
      connect().postMessage({ version: PROTOCOL_VERSION, kind: "fix", requestId, ...request });
      return {
        cancel() {
          if (current?.requestId !== requestId) return;
          current = null;
          teardown();
        },
      };
    },
  };
}

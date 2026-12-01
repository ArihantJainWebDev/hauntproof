import { ENGINE_VERSION } from "@hauntproof/engine";
import { createWorkerFixService } from "./fixWorkerClient";
import { parserService } from "./parser";
import { specCheckService } from "./specCheck";
import type { Services } from "./types";
import { createWorkerInvestigationService, type WorkerPort } from "./workerClient";

export const NO_WORKER = "This browser cannot start the engine's Web Worker, so a séance cannot run here.";
export const NO_FIX_WORKER = "This browser cannot start the engine's Web Worker, so fixes cannot be checked here.";

/**
 * Adapts a module engine worker to the client's WorkerPort. Vite only bundles a worker
 * whose `new Worker(new URL(...), options)` call has literal options, so each caller
 * constructs its own worker.
 */
function toPort(worker: Worker): WorkerPort {
  let onmessage: WorkerPort["onmessage"] = null;
  let onerror: WorkerPort["onerror"] = null;
  return {
    postMessage: (message) => worker.postMessage(message),
    terminate: () => worker.terminate(),
    get onmessage() {
      return onmessage;
    },
    set onmessage(handler) {
      onmessage = handler;
      worker.onmessage = handler ? (event) => handler({ data: event.data }) : null;
    },
    get onerror() {
      return onerror;
    },
    set onerror(handler) {
      onerror = handler;
      worker.onerror = handler ? (event) => handler(event) : null;
      // A message that cannot be deserialised is treated like a crash.
      worker.onmessageerror = handler ? (event) => handler(event) : null;
    },
  };
}

/**
 * The real investigation: the explorer runs in the engine Web Worker. The worker
 * starts on the first séance, not at load. Without the Worker API (for example
 * jsdom) the service reports itself unavailable instead of failing later.
 */
export const workerInvestigation = createWorkerInvestigationService({
  createWorker: typeof Worker === "undefined" ? null : () => toPort(new Worker(new URL("../worker/engine.worker.ts", import.meta.url), { type: "module", name: "hauntproof-engine" })),
  engineVersion: ENGINE_VERSION,
  unavailableReason: NO_WORKER,
});
/** Fix proposals and re-verification (M7) in a second instance of the same engine worker. */
export const workerFix = createWorkerFixService({
  createWorker: typeof Worker === "undefined" ? null : () => toPort(new Worker(new URL("../worker/engine.worker.ts", import.meta.url), { type: "module", name: "hauntproof-fix" })),
  unavailableReason: NO_FIX_WORKER,
});

export const productionServices: Services = {
  parser: parserService,
  specCheck: specCheckService,
  investigation: workerInvestigation,
  fix: workerFix,
};

/**
 * The one place that chooses service implementations. Production and the dev
 * server use the real engine worker. Test-mode builds (`vite --mode test`,
 * `pnpm dev:mock`, Vitest) load the labelled mocks through dynamic imports inside
 * a branch guarded by the literal `import.meta.env.MODE`, which Vite replaces at
 * build time, so the branch and the mock chunks are removed from the production
 * bundle (checked by test/buildOutput.test.ts).
 */
export async function selectServices(): Promise<Services> {
  if (import.meta.env.MODE === "test") {
    const [{ createMockInvestigationService }, { fixMock }] = await Promise.all([
      import("./mock/investigationMock"),
      import("./mock/fixMock"),
    ]);
    const investigation = createMockInvestigationService();
    return {
      parser: parserService,
      specCheck: specCheckService,
      investigation,
      fix: fixMock,
      mockControls: investigation.controls,
    };
  }
  return productionServices;
}

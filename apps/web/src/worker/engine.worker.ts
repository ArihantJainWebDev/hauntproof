/// <reference lib="webworker" />
/**
 * The engine Web Worker (haunted-twin-ui 1.2). The only file that binds the
 * protocol handler to the worker global. The explorer and the fix checks run here, off the main
 * thread; the clock is the worker's monotonic `performance.now()`.
 */
import { annotateCounterexample, collectKnownEntities, explore, parseHouseSpec, proposeFixes, reverifyFix } from "@hauntproof/engine";
import { createEngineHandler } from "./engineHandler";
import type { WorkerEvent, WorkerRequest } from "./protocol";

declare const self: DedicatedWorkerGlobalScope;

const handle = createEngineHandler(
  { explore, parseHouseSpec, collectKnownEntities, annotateCounterexample, proposeFixes, reverifyFix },
  (event: WorkerEvent) => self.postMessage(event),
  () => performance.now(),
);

self.onmessage = ({ data }: MessageEvent<WorkerRequest>) => handle(data);

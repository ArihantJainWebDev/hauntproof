import { describe, expect, it } from "vitest";
import { parseAutomations } from "@hauntproof/engine";
import { INVESTIGATION_UNAVAILABLE } from "../src/services/investigationStub";
import { mockAssumptions, mockLayout } from "../src/services/mock/fixtures";
import type { InvestigationEvent } from "../src/services/types";
import { LAYOUT_REQUIRED, WORKER_CRASHED, createWorkerInvestigationService, type WorkerPort } from "../src/services/workerClient";
import { parseWorkerEvent, type WorkerRequest } from "../src/worker/protocol";

const BUDGET = { numRuns: 300, maxCommands: 20, timeoutMs: 8000, seed: 42 };
const IR = parseAutomations("");
const bound = { sequences: 300, maxCommands: 20, seeds: [42], timedOut: false };
const result = { findings: [], bound, budget: BUDGET, assumptions: mockAssumptions, layout: mockLayout, coverage: IR.coverage, engineVersion: "e" };

class FakeWorker implements WorkerPort {
  sent: WorkerRequest[] = [];
  terminated = false;
  onmessage: WorkerPort["onmessage"] = null;
  onerror: WorkerPort["onerror"] = null;
  postMessage(message: WorkerRequest) {
    this.sent.push(structuredClone(message));
  }
  terminate() {
    this.terminated = true;
  }
  emit(data: unknown) {
    this.onmessage?.({ data });
  }
}

function setup() {
  const workers: FakeWorker[] = [];
  const service = createWorkerInvestigationService({
    createWorker: () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    },
    engineVersion: "engine-test",
  });
  const events: InvestigationEvent[] = [];
  return { service, workers, events, start: () => service.start(IR, "WHEN x", mockLayout, BUDGET, (e) => events.push(e)) };
}

describe("parseWorkerEvent", () => {
  it("accepts valid envelopes", () => {
    expect(parseWorkerEvent({ version: 2, kind: "progress", runId: "run-1", sequences: 3, elapsedMs: 9 }).ok).toBe(true);
    expect(parseWorkerEvent({ version: 2, kind: "done", runId: "run-1", result, annotations: [] }).ok).toBe(true);
    expect(parseWorkerEvent({ version: 2, kind: "failed", id: "run-1", scope: "investigation", message: "x" }).ok).toBe(true);
  });

  it.each([
    [null, "malformed"],
    [[], "malformed"],
    [{ version: 1, kind: "progress", runId: "r", sequences: 1, elapsedMs: 1 }, "version"],
    [{ version: 2, kind: "progress", runId: "", sequences: 1, elapsedMs: 1 }, "malformed"],
    [{ version: 2, kind: "progress", runId: "r", sequences: -1, elapsedMs: 1 }, "malformed"],
    [{ version: 2, kind: "done", runId: "r", result: { findings: "no" }, annotations: [] }, "malformed"],
    [{ version: 2, kind: "launch", runId: "r" }, "malformed"],
    [{ version: 2, kind: "failed", id: "r", scope: "other", message: "x" }, "malformed"],
  ])("rejects %j as %s", (raw, reason) => {
    const parsed = parseWorkerEvent(raw);
    expect(parsed.ok).toBe(false);
    expect(!parsed.ok && parsed.reason).toBe(reason);
  });
});

describe("worker investigation client", () => {
  it("is honestly unavailable without a worker factory", () => {
    const service = createWorkerInvestigationService({ createWorker: null, engineVersion: "none" });
    expect(service.available).toBe(false);
    expect(service.unavailableReason).toBe(INVESTIGATION_UNAVAILABLE);
    const events: InvestigationEvent[] = [];
    service.start(IR, "", mockLayout, BUDGET, (e) => events.push(e));
    expect(events).toEqual([]);
  });

  it("sends a serializable start request and forwards progress then done", () => {
    const { workers, events, start } = setup();
    start();
    const request = workers[0].sent[0];
    expect(request).toMatchObject({ version: 2, kind: "start", runId: "run-1", spec: "WHEN x", budget: BUDGET, layout: mockLayout });
    workers[0].emit({ version: 2, kind: "progress", runId: "run-1", sequences: 10, elapsedMs: 50 });
    workers[0].emit({ version: 2, kind: "done", runId: "run-1", result, annotations: [] });
    workers[0].emit({ version: 2, kind: "progress", runId: "run-1", sequences: 11, elapsedMs: 60 });
    expect(events.map((e) => e.kind)).toEqual(["progress", "done"]);
  });

  it("forwards timeout and failed", () => {
    const a = setup();
    a.start();
    a.workers[0].emit({ version: 2, kind: "timeout", runId: "run-1", bound: { ...bound, timedOut: true }, assumptions: mockAssumptions });
    expect(a.events).toEqual([{ kind: "timeout", bound: { ...bound, timedOut: true }, assumptions: mockAssumptions }]);
    const b = setup();
    b.start();
    b.workers[0].emit({ version: 2, kind: "failed", id: "run-1", scope: "investigation", message: "explorer error" });
    expect(b.events).toEqual([{ kind: "failed", message: "explorer error" }]);
  });

  it("cancel posts a cancel request and drops every later message", () => {
    const { workers, events, start } = setup();
    const handle = start();
    handle.cancel();
    expect(workers[0].sent.at(-1)).toEqual({ version: 2, kind: "cancel", runId: "run-1" });
    // The explorer is synchronous, so cancelling also terminates the worker.
    expect(workers[0].terminated).toBe(true);
    workers[0].emit({ version: 2, kind: "progress", runId: "run-1", sequences: 1, elapsedMs: 1 });
    workers[0].emit({ version: 2, kind: "done", runId: "run-1", result, annotations: [] });
    expect(events).toEqual([]);
  });

  it("a start without a layout fails with an actionable message and never reaches a worker", async () => {
    const { service, workers } = setup();
    const events: InvestigationEvent[] = [];
    service.start(IR, "", null, BUDGET, (e) => events.push(e));
    await Promise.resolve();
    expect(events).toEqual([{ kind: "failed", message: LAYOUT_REQUIRED }]);
    expect(workers).toHaveLength(0);
  });

  it("sends the layout it was given with the start request", () => {
    const { workers, start } = setup();
    start();
    expect(workers[0].sent[0]).toMatchObject({ kind: "start", layout: mockLayout, budget: BUDGET, spec: "WHEN x" });
  });

  it("drops stale messages from an earlier run", () => {
    const { service, workers } = setup();
    const first: InvestigationEvent[] = [];
    const second: InvestigationEvent[] = [];
    service.start(IR, "", mockLayout, BUDGET, (e) => first.push(e));
    service.start(IR, "", mockLayout, BUDGET, (e) => second.push(e));
    // The superseded run's worker is told to cancel and terminated; the new run gets a fresh worker.
    expect(workers[0].sent.map((m) => m.kind)).toEqual(["start", "cancel"]);
    expect(workers[0].terminated).toBe(true);
    expect(workers[1].sent.map((m) => m.kind)).toEqual(["start"]);
    workers[0].emit({ version: 2, kind: "done", runId: "run-1", result, annotations: [] });
    workers[1].emit({ version: 2, kind: "done", runId: "run-1", result, annotations: [] });
    workers[1].emit({ version: 2, kind: "progress", runId: "run-2", sequences: 2, elapsedMs: 2 });
    expect(first).toEqual([]);
    expect(second.map((e) => e.kind)).toEqual(["progress"]);
  });

  it("a worker crash fails the run and the next start uses a fresh worker", () => {
    const { workers, events, start } = setup();
    start();
    workers[0].onerror?.(new Event("error"));
    expect(events).toEqual([{ kind: "failed", message: WORKER_CRASHED }]);
    expect(workers[0].terminated).toBe(true);
    start();
    expect(workers).toHaveLength(2);
  });

  it("an unknown protocol version or malformed payload fails the run", () => {
    const a = setup();
    a.start();
    a.workers[0].emit({ version: 9, kind: "done", runId: "run-1", result, annotations: [] });
    expect(a.events[0]).toEqual({ kind: "failed", message: "Engine protocol mismatch (protocol version 9)." });
    const b = setup();
    b.start();
    b.workers[0].emit("garbage");
    expect(b.events[0]?.kind).toBe("failed");
  });
});

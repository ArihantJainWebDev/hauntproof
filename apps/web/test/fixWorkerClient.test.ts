import { describe, expect, it } from "vitest";
import { parseAutomations } from "@hauntproof/engine";
import type { FixProposal, FixReport } from "@hauntproof/engine";
import { FIX_UNAVAILABLE } from "../src/services/fixStub";
import { createWorkerFixService } from "../src/services/fixWorkerClient";
import { mockAssumptions, mockLayout, mockLuxLoopFinding } from "../src/services/mock/fixtures";
import type { FixEvent, FixRequest } from "../src/services/types";
import { WORKER_CRASHED, type WorkerPort } from "../src/services/workerClient";
import { PROTOCOL_VERSION, parseWorkerEvent, type WorkerRequest } from "../src/worker/protocol";
const BUDGET = { numRuns: 300, maxCommands: 20, timeoutMs: 8000, seed: 42 };
const IR = parseAutomations("");
const finding = mockLuxLoopFinding(42);
const request: FixRequest = { finding, findings: [finding], ir: IR, yaml: "", spec: "", layout: mockLayout, budget: BUDGET, assumptions: mockAssumptions };
const proposal: FixProposal = { templateName: "hysteresis", template: "hysteresis", applicable: true, target: { automationId: "a", triggerIndexes: [0] }, patchedYaml: "", patchedIr: IR, diff: "", rationale: "r", assumes: [] };
const report: FixReport = {
  fixResult: { findingId: finding.id, template: "hysteresis", patchedIr: IR, diff: "", rationale: "r", assumes: [], replayedOriginal: { kind: "no_violation_in_bound" }, outcome: { kind: "no_violation_in_bound" }, bound: { sequences: 1200, maxCommands: 20, seeds: [42], timedOut: false }, assumptions: mockAssumptions },
  templateName: "hysteresis", patchedYaml: "", freshOutcome: { kind: "no_violation_in_bound" }, replayDivergence: null, preExistingGhosts: [], newGhosts: [], verdictText: "v", reverifySeeds: [42, 1, 2, 3], originalSeed: 42, originalPath: "p",
};
const V = PROTOCOL_VERSION;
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
  const service = createWorkerFixService({
    createWorker: () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    },
  });
  const events: FixEvent[] = [];
  return { service, workers, events, start: () => service.start(request, (e) => events.push(e)) };
}
describe("parseWorkerEvent: fix events", () => {
  it("accepts valid fix envelopes", () => {
    expect(parseWorkerEvent({ version: V, kind: "fix-proposals", requestId: "f", entries: [proposal, { templateName: "restart_mode", applicable: false, reason: "no" }] }).ok).toBe(true);
    expect(parseWorkerEvent({ version: V, kind: "fix-progress", requestId: "f", templateName: "hysteresis", sequences: 1, seedIndex: 0, totalRuns: 1200 }).ok).toBe(true);
    expect(parseWorkerEvent({ version: V, kind: "fix-report", requestId: "f", templateName: "hysteresis", report }).ok).toBe(true);
    expect(parseWorkerEvent({ version: V, kind: "fix-template-failed", requestId: "f", templateName: "hysteresis", message: "m" }).ok).toBe(true);
    expect(parseWorkerEvent({ version: V, kind: "fix-done", requestId: "f" }).ok).toBe(true);
    expect(parseWorkerEvent({ version: V, kind: "failed", id: "f", scope: "fix", message: "m" }).ok).toBe(true);
  });
  it.each([
    [{ version: V, kind: "fix-proposals", requestId: "f", entries: [{ templateName: "exorcism", applicable: false, reason: "x" }] }],
    [{ version: V, kind: "fix-proposals", requestId: "f", entries: [{ ...proposal, diff: 3 }] }],
    [{ version: V, kind: "fix-progress", requestId: "f", templateName: "hysteresis", sequences: -1, seedIndex: 0, totalRuns: 1 }],
    [{ version: V, kind: "fix-report", requestId: "f", templateName: "restart_mode", report }],
    [{ version: V, kind: "fix-report", requestId: "f", templateName: "hysteresis", report: { ...report, verdictText: null } }],
    [{ version: V, kind: "fix-done", requestId: "" }],
    [{ version: V, kind: "failed", id: "f", scope: "reverify", message: "m" }],
  ])("rejects %j", (raw) => {
    expect(parseWorkerEvent(raw)).toMatchObject({ ok: false, reason: "malformed" });
  });
});
describe("worker fix client", () => {
  it("is unavailable without a worker factory, and says why", () => {
    const service = createWorkerFixService({ createWorker: null });
    expect(service.available).toBe(false);
    expect(service.unavailableReason).toBe(FIX_UNAVAILABLE);
  });
  it("starts the worker lazily and posts one fix request with the séance payload", () => {
    const { workers, start } = setup();
    expect(workers).toHaveLength(0);
    start();
    expect(workers[0].sent).toEqual([{ version: V, kind: "fix", requestId: "fix-1", ...request }]);
  });
  it("maps the event stream and ends on done", () => {
    const { workers, events, start } = setup();
    start();
    const w = workers[0];
    w.emit({ version: V, kind: "fix-proposals", requestId: "fix-1", entries: [proposal] });
    w.emit({ version: V, kind: "fix-progress", requestId: "fix-1", templateName: "hysteresis", sequences: 25, seedIndex: 0, totalRuns: 1200 });
    w.emit({ version: V, kind: "fix-report", requestId: "fix-1", templateName: "hysteresis", report });
    w.emit({ version: V, kind: "fix-done", requestId: "fix-1" });
    w.emit({ version: V, kind: "fix-done", requestId: "fix-1" });
    expect(events.map((e) => e.kind)).toEqual(["proposals", "progress", "report", "done"]);
    expect(events[1]).toEqual({ kind: "progress", templateName: "hysteresis", progress: { sequences: 25, seedIndex: 0, totalRuns: 1200 } });
    // The worker stays up for the next check.
    expect(w.terminated).toBe(false);
  });
  it("a new check terminates a running one; its late events are dropped", () => {
    const { service, workers, events, start } = setup();
    start();
    const second: FixEvent[] = [];
    service.start(request, (e) => second.push(e));
    expect(workers[0].terminated).toBe(true);
    workers[0].emit({ version: V, kind: "fix-done", requestId: "fix-1" });
    expect(events).toEqual([]);
    expect(workers[1].sent[0]).toMatchObject({ kind: "fix", requestId: "fix-2" });
    workers[1].emit({ version: V, kind: "fix-done", requestId: "fix-1" });
    expect(second).toEqual([]);
    workers[1].emit({ version: V, kind: "fix-done", requestId: "fix-2" });
    expect(second).toEqual([{ kind: "done" }]);
  });
  it("cancel terminates the worker and nothing more is delivered", () => {
    const { workers, events, start } = setup();
    const handle = start();
    handle.cancel();
    expect(workers[0].terminated).toBe(true);
    workers[0].emit({ version: V, kind: "fix-done", requestId: "fix-1" });
    expect(events).toEqual([]);
  });
  it("cancel after done leaves the worker running", () => {
    const { workers, start } = setup();
    const handle = start();
    workers[0].emit({ version: V, kind: "fix-done", requestId: "fix-1" });
    handle.cancel();
    expect(workers[0].terminated).toBe(false);
  });
  it("a crash or a malformed message fails the check", () => {
    const a = setup();
    a.start();
    a.workers[0].onerror?.(new Event("error"));
    expect(a.events).toEqual([{ kind: "failed", message: WORKER_CRASHED }]);
    const b = setup();
    b.start();
    b.workers[0].emit({ version: 2, kind: "fix-done", requestId: "fix-1" });
    expect(b.events).toEqual([{ kind: "failed", message: "Engine protocol mismatch (protocol version 2)." }]);
    expect(b.workers[0].terminated).toBe(true);
  });
  it("a failed event from the worker ends the check with its message", () => {
    const { workers, events, start } = setup();
    start();
    workers[0].emit({ version: V, kind: "failed", id: "fix-1", scope: "fix", message: "nope" });
    expect(events).toEqual([{ kind: "failed", message: "nope" }]);
  });
});

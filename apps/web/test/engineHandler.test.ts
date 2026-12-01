import { describe, expect, it, vi } from "vitest";
import { annotateCounterexample, collectKnownEntities, DEFAULT_ASSUMPTIONS, explore, parseAutomations, parseHouseSpec } from "@hauntproof/engine";
import type { ExploreInput, ExploreResult, ExploreStats, InvestigationResult } from "@hauntproof/engine";
import { parseLayout, sampleById } from "../src/samples";
import { mockAssumptions, mockLayout, mockLuxLoopFinding } from "../src/services/mock/fixtures";
import { createEngineHandler, FIXES_NOT_CONNECTED, SPEC_HAS_ERRORS, type EngineApi } from "../src/worker/engineHandler";
import { parseWorkerEvent, type WorkerEvent, type WorkerRequest } from "../src/worker/protocol";

const IR = parseAutomations("- id: a\n  triggers:\n    - platform: state\n      entity_id: binary_sensor.living_room_motion\n      to: \"on\"\n  actions:\n    - service: light.turn_on\n      target:\n        entity_id: light.living_room\n");
const BUDGET = { numRuns: 300, maxCommands: 20, timeoutMs: 8000, seed: 42 };
const SPEC = "THE HOUSE SHALL NOT light.living_room FLIP MORE THAN 10 TIMES IN 1 minute";

const STATS: ExploreStats = { segments: 0, runLimits: 0, shrinkCandidates: 0, minimalityReruns: 0, duplicateViolations: 0, runsSkippedAfterDeadline: 0 };

const result = (overrides: Partial<InvestigationResult> = {}): InvestigationResult => ({
  findings: [mockLuxLoopFinding(42)],
  bound: { sequences: 300, maxCommands: 20, seeds: [42], timedOut: false },
  budget: BUDGET,
  assumptions: mockAssumptions,
  layout: mockLayout,
  coverage: IR.coverage,
  engineVersion: "engine-test",
  ...overrides,
});

function setup(explore: (input: ExploreInput, handle: (r: WorkerRequest) => void) => ExploreResult) {
  const events: WorkerEvent[] = [];
  let now = 1000;
  const clock = () => (now += 7);
  let handle: (r: WorkerRequest) => void = () => {};
  const calls: ExploreInput[] = [];
  const engine: EngineApi = {
    parseHouseSpec,
    collectKnownEntities,
    annotateCounterexample,
    explore: (input) => {
      calls.push(input);
      return explore(input, handle);
    },
  };
  // Every event must survive structured cloning, as postMessage requires.
  handle = createEngineHandler(engine, (event) => events.push(structuredClone(event)), clock);
  const start = (runId = "run-1", spec = SPEC): WorkerRequest => ({ version: 2, kind: "start", runId, ir: IR, spec, layout: mockLayout, budget: BUDGET });
  return { events, calls, handle: (r: WorkerRequest) => handle(r), start };
}

describe("engine worker handler", () => {
  it("passes parsed monitors, layout, budget and a clock to explore, and the result through unchanged", () => {
    const done = result();
    const { events, calls, handle, start } = setup(({ options }) => {
      options?.onProgress?.({ sequences: 10, findings: 0, numRuns: 300 });
      return { ok: true, result: done, stats: STATS };
    });
    handle(start());
    expect(calls).toHaveLength(1);
    expect(calls[0].monitors.map((m) => m.kind)).toEqual(["Stability"]);
    expect(calls[0].layout).toEqual(mockLayout);
    expect(calls[0].options?.budget).toEqual(BUDGET);
    expect(typeof calls[0].options?.clock).toBe("function");
    expect(events[0]).toMatchObject({ kind: "progress", runId: "run-1", sequences: 10 });
    expect(events[1]).toMatchObject({ version: 2, kind: "done", runId: "run-1", result: done });
    // One annotation entry per finding, in finding order (each either an annotation or a reason).
    const doneEvent = events[1] as Extract<WorkerEvent, { kind: "done" }>;
    expect(doneEvent.annotations.map((a) => a.findingId)).toEqual(done.findings.map((f) => f.id));
    for (const event of events) expect(parseWorkerEvent(event).ok).toBe(true);
  });

  it("a spec with errors fails before exploring, without repeating the spec", () => {
    const explore = vi.fn();
    const { events, handle, start } = setup(explore);
    handle(start("run-1", "WHILE binary_sensor.secret_room IS on THE HOUSE SHALL NOT light.secret IS off FOR LONGER THAN 5 seconds"));
    expect(explore).not.toHaveBeenCalled();
    expect(events).toEqual([{ version: 2, kind: "failed", id: "run-1", scope: "investigation", message: SPEC_HAS_ERRORS }]);
  });

  it("an engine error becomes a plain failure with no user data", () => {
    const { events, handle, start } = setup(() => ({ ok: false, error: { code: "run_failed", detail: "light.living_room exploded", seed: 7, commands: [] } }));
    handle(start());
    expect(events).toEqual([{ version: 2, kind: "failed", id: "run-1", scope: "investigation", message: "An exploration run failed inside the engine (seed 7)." }]);
  });

  it("time limit with no findings is a timeout; with findings it is a result that keeps timedOut", () => {
    const empty = result({ findings: [], bound: { sequences: 120, maxCommands: 20, seeds: [42], timedOut: true } });
    const a = setup(() => ({ ok: true, result: empty, stats: STATS }));
    a.handle(a.start());
    expect(a.events).toEqual([{ version: 2, kind: "timeout", runId: "run-1", bound: empty.bound, assumptions: empty.assumptions }]);
    const partial = result({ bound: { sequences: 120, maxCommands: 20, seeds: [42], timedOut: true } });
    const b = setup(() => ({ ok: true, result: partial, stats: STATS }));
    b.handle(b.start());
    expect(b.events.at(-1)).toMatchObject({ kind: "done", result: { bound: { timedOut: true } } });
  });

  it("after a cancel, nothing more is posted for that run", () => {
    const { events, handle, start } = setup(({ options }, inner) => {
      options?.onProgress?.({ sequences: 1, findings: 0, numRuns: 300 });
      inner({ version: 2, kind: "cancel", runId: "run-1" });
      options?.onProgress?.({ sequences: 2, findings: 0, numRuns: 300 });
      return { ok: true, result: result(), stats: STATS };
    });
    handle(start());
    expect(events.map((e) => e.kind)).toEqual(["progress"]);
  });

  it("fix and reverify requests answer that fixes are not connected", () => {
    const { events, handle } = setup(() => ({ ok: true, result: result(), stats: STATS }));
    const finding = mockLuxLoopFinding(42);
    handle({ version: 2, kind: "fix", requestId: "fix-1", finding, template: "hysteresis", ir: IR, spec: SPEC, budget: BUDGET });
    expect(events).toEqual([{ version: 2, kind: "failed", id: "fix-1", scope: "fix", message: FIXES_NOT_CONNECTED }]);
  });

  it("ignores a request with another protocol version", () => {
    const explore = vi.fn();
    const { events, handle, start } = setup(explore);
    handle({ ...start(), version: 1 } as unknown as WorkerRequest);
    expect(explore).not.toHaveBeenCalled();
    expect(events).toEqual([]);
  });
});

describe("engine worker handler with the real explorer", () => {
  // The same handler the worker binds, with the real engine and a monotonic clock.
  const runSample = (id: string) => {
    const sample = sampleById(id);
    if (!sample) throw new Error(`sample ${id} missing`);
    const layout = parseLayout(sample.layout);
    if (!layout) throw new Error(`sample ${id} has no layout`);
    const events: WorkerEvent[] = [];
    const handle = createEngineHandler({ explore, parseHouseSpec, collectKnownEntities, annotateCounterexample }, (event) => events.push(structuredClone(event)), () => performance.now());
    handle({ version: 2, kind: "start", runId: "real-1", ir: parseAutomations(sample.yaml), spec: sample.spec, layout, budget: BUDGET });
    for (const event of events) expect(parseWorkerEvent(event).ok).toBe(true);
    return events;
  };

  it("Hollow House, seed 42: progress events, then both P0 ghosts with replayable seed and path", () => {
    const events = runSample("hollow-house");
    const last = events.at(-1);
    expect(events.slice(0, -1).every((event) => event.kind === "progress")).toBe(true);
    expect(events.filter((event) => event.kind === "progress").length).toBeGreaterThan(0);
    expect(last?.kind).toBe("done");
    if (last?.kind !== "done") return;
    const classes = last.result.findings.map((finding) => finding.ghostClass).sort();
    expect(classes).toContain("poltergeist");
    expect(classes).toContain("phantom");
    for (const finding of last.result.findings) {
      expect(finding.counterexample.trace.length).toBeGreaterThan(0);
      expect(typeof finding.counterexample.path).toBe("string");
    }
  });

  it("Hollow House: every finding arrives with its M6 annotation, one explanation per step, ending at its violation", () => {
    const last = runSample("hollow-house").at(-1);
    if (last?.kind !== "done") throw new Error("no done event");
    expect(last.annotations).toHaveLength(last.result.findings.length);
    for (const finding of last.result.findings) {
      const entry = last.annotations.find((a) => a.findingId === finding.id);
      if (!entry?.ok) throw new Error(`no annotation for ${finding.id}: ${entry && !entry.ok ? entry.reason : "missing"}`);
      expect(entry.annotation.steps).toHaveLength(finding.counterexample.trace.length);
      expect(entry.annotation.violation.stepIndex).toBe(finding.violation.stepIndex);
      expect(entry.annotation.steps[finding.violation.stepIndex].violation?.sentence).toBe(finding.violation.sentence);
    }
    const loop = last.result.findings.find((f) => f.ghostClass === "poltergeist")!;
    const flips = last.annotations.find((a) => a.findingId === loop.id);
    // The monitor's own count at the violation: 11 flips where 10 are allowed.
    expect(flips?.ok && flips.annotation.steps[loop.violation.stepIndex].flips).toMatchObject({ source: "stability", count: 11, limit: 10 });
  });

  it("room physics off (MWP-5b in the worker): the lux loop disappears, the single-mode phantom stays", () => {
    const sample = sampleById("hollow-house")!;
    const layout = parseLayout(sample.layout)!;
    const events: WorkerEvent[] = [];
    const handle = createEngineHandler({ explore, parseHouseSpec, collectKnownEntities, annotateCounterexample }, (event) => events.push(structuredClone(event)), () => performance.now());
    handle({ version: 2, kind: "start", runId: "off-1", ir: parseAutomations(sample.yaml), spec: sample.spec, layout, budget: BUDGET, environment: false });
    const last = events.at(-1);
    if (last?.kind !== "done") throw new Error("no done event");
    console.info(`room physics off (Hauntproof output, not an HA result): ${last.result.findings.map((f) => f.ghostClass).join(", ") || "no findings"}`);
    expect(last.result.assumptions.environmentEnabled).toBe(false);
    expect(last.result.findings.map((f) => f.ghostClass)).toEqual(["phantom"]);
  });

  it("passes environment: false as environmentEnabled false and leaves every other assumption at its default", () => {
    const { calls, handle, start } = setup(() => ({ ok: true, result: result(), stats: STATS }));
    handle(start());
    expect(calls[0].options?.assumptions).toBeUndefined();
    handle({ ...start("run-2"), environment: false } as WorkerRequest);
    expect(calls[1].options?.assumptions).toEqual({ ...DEFAULT_ASSUMPTIONS, environmentEnabled: false });
  });

  it("Quiet House, seed 42: no ghosts within the full budget", () => {
    const last = runSample("quiet-house").at(-1);
    expect(last?.kind).toBe("done");
    if (last?.kind !== "done") return;
    expect(last.result.findings).toEqual([]);
    expect(last.result.bound.sequences).toBe(BUDGET.numRuns);
  });
});

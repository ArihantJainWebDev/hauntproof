import { describe, expect, it, vi } from "vitest";
import { collectKnownEntities, parseAutomations, parseHouseSpec } from "@hauntproof/engine";
import type { InvestigationResult } from "@hauntproof/engine";
import { mockAssumptions, mockLayout, mockLuxLoopFinding } from "../src/services/mock/fixtures";
import { createEngineHandler, FIXES_NOT_CONNECTED, SPEC_HAS_ERRORS, type EngineApi, type ExploreInput, type ExploreResult } from "../src/worker/engineHandler";
import { parseWorkerEvent, type WorkerEvent, type WorkerRequest } from "../src/worker/protocol";

const IR = parseAutomations("- id: a\n  triggers:\n    - platform: state\n      entity_id: binary_sensor.living_room_motion\n      to: \"on\"\n  actions:\n    - service: light.turn_on\n      target:\n        entity_id: light.living_room\n");
const BUDGET = { numRuns: 300, maxCommands: 20, timeoutMs: 8000, seed: 42 };
const SPEC = "THE HOUSE SHALL NOT light.living_room FLIP MORE THAN 10 TIMES IN 1 minute";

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
    explore: (input) => {
      calls.push(input);
      return explore(input, handle);
    },
  };
  // Every event must survive structured cloning, as postMessage requires.
  handle = createEngineHandler(engine, (event) => events.push(structuredClone(event)), clock);
  const start = (runId = "run-1", spec = SPEC): WorkerRequest => ({ version: 1, kind: "start", runId, ir: IR, spec, layout: mockLayout, budget: BUDGET });
  return { events, calls, handle: (r: WorkerRequest) => handle(r), start };
}

describe("engine worker handler", () => {
  it("passes parsed monitors, layout, budget and a clock to explore, and the result through unchanged", () => {
    const done = result();
    const { events, calls, handle, start } = setup(({ options }) => {
      options?.onProgress?.({ sequences: 10, findings: 0, numRuns: 300 });
      return { ok: true, result: done };
    });
    handle(start());
    expect(calls).toHaveLength(1);
    expect(calls[0].monitors.map((m) => m.kind)).toEqual(["Stability"]);
    expect(calls[0].layout).toEqual(mockLayout);
    expect(calls[0].options?.budget).toEqual(BUDGET);
    expect(typeof calls[0].options?.clock).toBe("function");
    expect(events[0]).toMatchObject({ kind: "progress", runId: "run-1", sequences: 10 });
    expect(events[1]).toEqual({ version: 1, kind: "done", runId: "run-1", result: done });
    for (const event of events) expect(parseWorkerEvent(event).ok).toBe(true);
  });

  it("a spec with errors fails before exploring, without repeating the spec", () => {
    const explore = vi.fn();
    const { events, handle, start } = setup(explore);
    handle(start("run-1", "WHILE binary_sensor.secret_room IS on THE HOUSE SHALL NOT light.secret IS off FOR LONGER THAN 5 seconds"));
    expect(explore).not.toHaveBeenCalled();
    expect(events).toEqual([{ version: 1, kind: "failed", id: "run-1", scope: "investigation", message: SPEC_HAS_ERRORS }]);
  });

  it("an engine error becomes a plain failure with no user data", () => {
    const { events, handle, start } = setup(() => ({ ok: false, error: { code: "run_failed", detail: "light.living_room exploded", seed: 7, commands: [] } }));
    handle(start());
    expect(events).toEqual([{ version: 1, kind: "failed", id: "run-1", scope: "investigation", message: "An exploration run failed inside the engine (seed 7)." }]);
  });

  it("time limit with no findings is a timeout; with findings it is a result that keeps timedOut", () => {
    const empty = result({ findings: [], bound: { sequences: 120, maxCommands: 20, seeds: [42], timedOut: true } });
    const a = setup(() => ({ ok: true, result: empty }));
    a.handle(a.start());
    expect(a.events).toEqual([{ version: 1, kind: "timeout", runId: "run-1", bound: empty.bound, assumptions: empty.assumptions }]);
    const partial = result({ bound: { sequences: 120, maxCommands: 20, seeds: [42], timedOut: true } });
    const b = setup(() => ({ ok: true, result: partial }));
    b.handle(b.start());
    expect(b.events.at(-1)).toMatchObject({ kind: "done", result: { bound: { timedOut: true } } });
  });

  it("after a cancel, nothing more is posted for that run", () => {
    const { events, handle, start } = setup(({ options }, inner) => {
      options?.onProgress?.({ sequences: 1, findings: 0, numRuns: 300 });
      inner({ version: 1, kind: "cancel", runId: "run-1" });
      options?.onProgress?.({ sequences: 2, findings: 0, numRuns: 300 });
      return { ok: true, result: result() };
    });
    handle(start());
    expect(events.map((e) => e.kind)).toEqual(["progress"]);
  });

  it("fix and reverify requests answer that fixes are not connected", () => {
    const { events, handle } = setup(() => ({ ok: true, result: result() }));
    const finding = mockLuxLoopFinding(42);
    handle({ version: 1, kind: "fix", requestId: "fix-1", finding, template: "hysteresis", ir: IR, spec: SPEC, budget: BUDGET });
    expect(events).toEqual([{ version: 1, kind: "failed", id: "fix-1", scope: "fix", message: FIXES_NOT_CONNECTED }]);
  });

  it("ignores a request with another protocol version", () => {
    const explore = vi.fn();
    const { events, handle, start } = setup(explore);
    handle({ ...start(), version: 2 } as unknown as WorkerRequest);
    expect(explore).not.toHaveBeenCalled();
    expect(events).toEqual([]);
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { parseAutomations } from "@hauntproof/engine";
import { INVESTIGATION_UNAVAILABLE, investigationStub } from "../src/services/investigationStub";
import { NO_FIX_WORKER, NO_WORKER, productionServices, selectServices, workerFix, workerInvestigation } from "../src/services/select";
import { SPEC_CHECK_UNAVAILABLE, specCheckStub } from "../src/services/specCheckStub";
import { fixStub } from "../src/services/fixStub";
import { MOCK_SCENARIOS, createMockInvestigationService } from "../src/services/mock/investigationMock";
import { specCheckService } from "../src/services/specCheck";
import { parseLayout, samples } from "../src/samples";
import type { InvestigationEvent } from "../src/services/types";

const BUDGET = { numRuns: 300, maxCommands: 20, timeoutMs: 8000, seed: 42 };
const IR = parseAutomations("- id: a\n  triggers:\n    - platform: state\n      entity_id: light.a\n  actions:\n    - service: light.turn_on\n      target:\n        entity_id: light.b\n");

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("production stubs", () => {
  it("spec check stub returns exactly one info diagnostic", async () => {
    expect(await specCheckStub.check("WHILE x IS on, y SHALL be on.", { ir: IR, layout: null })).toEqual([{ severity: "info", message: SPEC_CHECK_UNAVAILABLE }]);
    expect(specCheckStub.isMock).toBe(false);
  });

  it("investigation stub is unavailable and never emits", () => {
    vi.useFakeTimers();
    const onEvent = vi.fn();
    investigationStub.start(IR, "", null, BUDGET, onEvent);
    vi.advanceTimersByTime(60_000);
    expect(onEvent).not.toHaveBeenCalled();
    expect(investigationStub.available).toBe(false);
    expect(investigationStub.unavailableReason).toBe(INVESTIGATION_UNAVAILABLE);
  });

  it("fix stub is unavailable", () => {
    expect(fixStub.available).toBe(false);
    expect(fixStub.isMock).toBe(false);
  });
});

describe("selectServices", () => {
  it("uses the mocks outside production, with the real house-spec check", async () => {
    const services = await selectServices();
    expect(services.specCheck).toBe(specCheckService);
    expect(services.investigation.isMock).toBe(true);
    expect(services.mockControls?.scenarios).toEqual(MOCK_SCENARIOS);
  });

  it("uses the engine workers for séances and fixes, and the real house-spec check, in production and development", async () => {
    for (const mode of ["production", "development"]) {
      vi.stubEnv("MODE", mode);
      expect(await selectServices()).toBe(productionServices);
    }
    vi.stubEnv("MODE", "production");
    const services = await selectServices();
    expect(services.investigation).toBe(workerInvestigation);
    expect(services.investigation.isMock).toBe(false);
    expect(services.fix).toBe(workerFix);
    expect(services.fix.isMock).toBe(false);
    expect(services.fix.available).toBe(false);
    expect(services.fix.unavailableReason).toBe(NO_FIX_WORKER);
    // jsdom has no Worker API, so the real service says why it cannot run instead of failing later.
    expect(services.investigation.available).toBe(false);
    expect(services.investigation.unavailableReason).toBe(NO_WORKER);
    expect(services.specCheck).toBe(specCheckService);
    expect(services.specCheck.isMock).toBe(false);
    expect(services.mockControls).toBeUndefined();
  });
});

describe("mock investigation", () => {
  const run = (scenario: (typeof MOCK_SCENARIOS)[number]) => {
    vi.useFakeTimers();
    const service = createMockInvestigationService(scenario);
    const events: InvestigationEvent[] = [];
    const handle = service.start(IR, "", null, BUDGET, (event) => events.push(event));
    return { events, handle };
  };

  it.each([
    ["findings", "done"],
    ["zero", "done"],
    ["timeout", "timeout"],
    ["failure", "failed"],
    ["slow", "done"],
  ] as const)("scenario %s ends with %s", (scenario, last) => {
    const { events } = run(scenario);
    vi.advanceTimersByTime(10_000);
    expect(events.at(-1)?.kind).toBe(last);
    expect(events.slice(0, -1).every((event) => event.kind === "progress")).toBe(true);
  });

  it("zero scenario returns no findings and the full bound", () => {
    const { events } = run("zero");
    vi.advanceTimersByTime(10_000);
    const done = events.at(-1);
    expect(done?.kind === "done" && done.result.findings).toEqual([]);
    expect(done?.kind === "done" && done.result.bound.sequences).toBe(300);
  });

  it("cancel stops every later event synchronously", () => {
    const { events, handle } = run("slow");
    vi.advanceTimersByTime(600);
    const seen = events.length;
    handle.cancel();
    vi.advanceTimersByTime(10_000);
    expect(events.length).toBe(seen);
  });
});

describe("house-spec check (EARS engine)", () => {
  const layout = { areas: [{ id: "hall", name: "Hall", lights: [], luxSensors: [], motionSensors: ["binary_sensor.hall_motion"], doors: [] }] };

  it("accepts sentences about entities in the IR or the layout", async () => {
    const diagnostics = await specCheckService.check("THE HOUSE SHALL NOT light.b FLIP MORE THAN 10 TIMES IN 1 minute\nWHILE binary_sensor.hall_motion IS on THE HOUSE SHALL NOT light.b IS off FOR LONGER THAN 5 seconds", { ir: IR, layout });
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  it("reports an unknown entity as an error on its line", async () => {
    const diagnostics = await specCheckService.check("THE HOUSE SHALL NOT light.b FLIP MORE THAN 10 TIMES IN 1 minute\nWHILE binary_sensor.hall_motion IS on THE HOUSE SHALL NOT light.b IS off FOR LONGER THAN 5 seconds", { ir: IR, layout: null });
    const errors = diagnostics.filter((d) => d.severity === "error");
    expect(errors).toHaveLength(1);
    expect(errors[0].range?.start.line).toBe(2);
    expect(errors[0].message).toContain("binary_sensor.hall_motion");
  });

  it("every bundled sample's house.ears passes the EARS check against its own automations and layout", async () => {
    expect(samples.length).toBeGreaterThan(0);
    for (const sample of samples) {
      const errors = (await specCheckService.check(sample.spec, { ir: parseAutomations(sample.yaml), layout: parseLayout(sample.layout) })).filter((d) => d.severity === "error");
      expect(errors, sample.id).toEqual([]);
    }
  });

  it("an empty spec has no diagnostics", async () => {
    expect(await specCheckService.check("  \n", { ir: IR, layout: null })).toEqual([]);
  });
});

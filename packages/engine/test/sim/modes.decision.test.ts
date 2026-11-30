import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createRunTable, decideFire, effectiveMode } from "../../src/sim/modes";
import type { CausalLink } from "../../src/types";
import type { EffectiveMode } from "../../src/sim/types";
import { fcConfig } from "../helpers/fc";

// Pure-layer tests for the mode decision and the run table (sim/modes.ts).
// R-14, R-15 and R-16 are register rows read from HA docs and HA source at commit
// e8ded26; S2 and S5 still have to check them against real HA. R-19 is an
// assumption (a P0 approximation), not Home Assistant behaviour.

const MODES: EffectiveMode[] = ["single", "restart"];

function link(overrides: Partial<CausalLink> = {}): CausalLink {
  return {
    automationId: "motion_light",
    triggerIndex: 0,
    triggerDescription: "state binary_sensor.motion to on",
    conditions: [],
    runOutcome: "started",
    ...overrides,
  };
}

describe("decideFire", () => {
  it("R-14: a failing condition under single is skipped_conditions_failed, never ignored_already_running", () => {
    expect(decideFire(false, true, "single")).toBe("skipped_conditions_failed");
    expect(decideFire(false, false, "single")).toBe("skipped_conditions_failed");
  });

  it("R-14: under restart a failing condition does not restart", () => {
    expect(decideFire(false, true, "restart")).toBe("skipped_conditions_failed");
    expect(decideFire(false, false, "restart")).toBe("skipped_conditions_failed");
  });

  it("R-14: under restart a failing condition leaves the live run in the table", () => {
    const runs = createRunTable();
    const live = runs.start(0, link(), 3);
    const outcome = decideFire(false, runs.live(0) !== undefined, "restart");
    expect(outcome).toBe("skipped_conditions_failed");
    // A skipped fire gives the caller no reason to touch the table.
    expect(runs.live(0)).toBe(live);
    expect(live?.status).toBe("running");
  });

  it("R-15: single with a live run and passing conditions is ignored_already_running", () => {
    expect(decideFire(true, true, "single")).toBe("ignored_already_running");
  });

  it("R-16: restart with a live run and passing conditions is restarted", () => {
    expect(decideFire(true, true, "restart")).toBe("restarted");
  });

  it("passing conditions and no live run start a run under either mode", () => {
    for (const mode of MODES) {
      expect(decideFire(true, false, mode)).toBe("started");
    }
  });
});

describe("effectiveMode", () => {
  it("R-19: queued and parallel are simulated as single", () => {
    expect(effectiveMode({ mode: "queued" })).toBe("single");
    expect(effectiveMode({ mode: "parallel" })).toBe("single");
    expect(decideFire(true, true, effectiveMode({ mode: "queued" }))).toBe("ignored_already_running");
    expect(decideFire(true, true, effectiveMode({ mode: "parallel" }))).toBe("ignored_already_running");
  });

  it("single and restart are kept as they are", () => {
    expect(effectiveMode({ mode: "single" })).toBe("single");
    expect(effectiveMode({ mode: "restart" })).toBe("restart");
  });
});

describe("RunTable", () => {
  it("start creates a running run at action 0 with sequential ids from 1", () => {
    const runs = createRunTable();
    const l = link();
    const a = runs.start(0, l, 4);
    const b = runs.start(1, link({ automationId: "other" }), 5);
    expect(a).toEqual({ runId: 1, automationIndex: 0, actionIndex: 0, status: "running", link: l, automationStep: 4 });
    expect(b?.runId).toBe(2);
    expect(runs.live(0)).toBe(a);
    expect(runs.byId(2)).toBe(b);
  });

  it("the run table never holds two runs for one automation: start on a live automation returns undefined and changes nothing", () => {
    const runs = createRunTable();
    const first = runs.start(0, link(), 1);
    const second = runs.start(0, link({ triggerIndex: 1 }), 2);
    expect(second).toBeUndefined();
    expect(runs.live(0)).toBe(first);
    expect(runs.byId(1)).toBe(first);
    // The refused start did not use up a run id.
    expect(runs.byId(2)).toBeUndefined();
    expect(runs.start(1, link({ automationId: "other" }), 3)?.runId).toBe(2);
  });

  it("R-16: after remove, a new run starts for the same automation with a new id", () => {
    const runs = createRunTable();
    const old = runs.start(0, link(), 1);
    expect(runs.remove(0)).toBe(old);
    expect(runs.live(0)).toBeUndefined();
    expect(runs.byId(1)).toBeUndefined();
    const next = runs.start(0, link({ runOutcome: "restarted" }), 6);
    expect(next?.runId).toBe(2);
    expect(runs.live(0)).toBe(next);
  });

  it("remove on an automation with no live run returns undefined", () => {
    const runs = createRunTable();
    expect(runs.remove(0)).toBeUndefined();
  });

  it("the run table never holds two runs for one automation under any sequence of start and remove", () => {
    type Op = { kind: "start" | "remove"; automationIndex: number };
    const op: fc.Arbitrary<Op> = fc.record({
      kind: fc.constantFrom("start" as const, "remove" as const),
      automationIndex: fc.integer({ min: 0, max: 3 }),
    });

    fc.assert(
      fc.property(fc.array(op, { maxLength: 40 }), (ops) => {
        const runs = createRunTable();
        // Reference model: live run id per automation.
        const model = new Map<number, number>();
        let nextId = 1;
        for (const o of ops) {
          if (o.kind === "start") {
            const run = runs.start(o.automationIndex, link(), 0);
            if (model.has(o.automationIndex)) {
              expect(run).toBeUndefined();
            } else {
              expect(run?.runId).toBe(nextId);
              model.set(o.automationIndex, nextId++);
            }
          } else {
            const run = runs.remove(o.automationIndex);
            expect(run?.runId).toBe(model.get(o.automationIndex));
            model.delete(o.automationIndex);
          }
          // At most one live run per automation, and byId agrees with live.
          const liveIds = new Set<number>();
          for (let i = 0; i <= 3; i++) {
            const live = runs.live(i);
            expect(live?.runId).toBe(model.get(i));
            if (live !== undefined) {
              expect(live.automationIndex).toBe(i);
              expect(runs.byId(live.runId)).toBe(live);
              expect(liveIds.has(live.runId)).toBe(false);
              liveIds.add(live.runId);
            }
          }
        }
      }),
      fcConfig,
    );
  });
});

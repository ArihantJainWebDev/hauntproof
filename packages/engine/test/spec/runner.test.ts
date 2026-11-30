import { describe, expect, it } from "vitest";
import { createMonitorRunner, runMonitors } from "../../src/spec/runner";
import type { CausalLink, Monitor, TraceStep } from "../../src/types";

/**
 * Unit tests for the Monitor_Runner (Req 16.4, 16.7, 17.4–17.7, 18.1).
 * All TraceSteps are built by hand.
 */

const LIVING = "light.living";
const HALL = "light.hall";

const cause: CausalLink = {
  automationId: "auto_flap",
  triggerIndex: 0,
  triggerDescription: "state of binary_sensor.motion to on",
  conditions: [],
  runOutcome: "started",
};

/** A `state` step setting `entityId` from `old` to `next`, optionally with a `cause`. */
function stateStep(
  index: number,
  time: number,
  entityId: string,
  old: string | null,
  next: string,
  withCause = false,
): TraceStep {
  const step: TraceStep = {
    index,
    time,
    channel: "state",
    event: { kind: "StateChanged", entityId, old, new: next },
    effect: { entityId, old, new: next },
  };
  if (withCause) step.cause = cause;
  return step;
}

/** An Automation_Flip of `entityId` (alternating off/on by index parity). */
function autoFlip(index: number, time: number, entityId: string = LIVING): TraceStep {
  const old = index % 2 === 0 ? "off" : "on";
  return stateStep(index, time, entityId, old, old === "off" ? "on" : "off", true);
}

/** An unrelated step with no effect. */
function timerStep(index: number, time: number): TraceStep {
  return { index, time, channel: "timer", event: { kind: "TimerFired", id: `t${index}` } };
}

/**
 * Invariant over the Initial_States below (guard on, door locked). It becomes a
 * Counted_Bad_Interval only once an automation step with `cause` unlocks the
 * door (`unlock`); a door unlocked by the Initial_States never counts (Req 14.2, 14.10).
 */
function invariant(toleranceMs: number, sentence = "WHILE sensor.guard IS on, lock.door SHALL NOT be unlocked"): Monitor {
  return {
    kind: "Invariant",
    guard: [{ kind: "is", entityId: "sensor.guard", state: "on", negated: false }],
    forbidden: { entityId: "lock.door", state: "unlocked" },
    toleranceMs,
    sentence,
  };
}

/** Response: when switch.t becomes on, light.r SHALL be on within `withinMs`. */
function response(withinMs: number): Monitor {
  return {
    kind: "Response",
    trigger: [{ kind: "is", entityId: "switch.t", state: "on", negated: false }],
    required: { entityId: "light.r", state: "on" },
    withinMs,
    sentence: `WHEN switch.t IS on, light.r SHALL be on within ${withinMs} ms`,
  };
}

function stability(entityId: string, maxFlips: number): Monitor {
  return {
    kind: "Stability",
    entityId,
    maxFlips,
    windowMs: 60_000,
    sentence: `${entityId} SHALL NOT flip more than ${maxFlips} times in 60 seconds`,
  };
}

const INITIAL: Record<string, string> = {
  "sensor.guard": "on",
  "lock.door": "locked",
  "switch.t": "off",
  "light.r": "off",
};

/** An automation step (with `cause`) that unlocks the door, opening a Counted_Bad_Interval. */
function unlock(index: number, time: number): TraceStep {
  return stateStep(index, time, "lock.door", "locked", "unlocked", true);
}

/** Five Automation_Flips of `entityId` at 0, 1000, …, 4000 (oscillation fires at the fifth, index from + 4). */
function flap(from = 0, entityId: string = LIVING): TraceStep[] {
  return [0, 1000, 2000, 3000, 4000].map((t, i) =>
    stateStep(from + i, t, entityId, i % 2 === 0 ? "off" : "on", i % 2 === 0 ? "on" : "off", true),
  );
}

describe("createMonitorRunner ordering errors (Req 17.7)", () => {
  it("rejects a first step whose index is not 0", () => {
    const r = createMonitorRunner([], {});
    const res = r.feed([timerStep(1, 0)], 0);
    expect(res.kind).toBe("error");
    if (res.kind === "error") expect(res.message).toMatch(/index 1.*expected 0/);
  });

  it("rejects an index gap", () => {
    const r = createMonitorRunner([], {});
    expect(r.feed([timerStep(0, 0)], 0).kind).toBe("ok");
    const res = r.feed([timerStep(2, 10)], 10);
    expect(res.kind).toBe("error");
    if (res.kind === "error") expect(res.message).toMatch(/index 2.*expected 1/);
  });

  it("rejects a step whose time goes back", () => {
    const r = createMonitorRunner([], {});
    const res = r.feed([timerStep(0, 1000), timerStep(1, 500)], 1000);
    expect(res.kind).toBe("error");
    if (res.kind === "error") expect(res.message).toMatch(/earlier than the previous step/);
  });

  it("rejects a step whose time is below the current Observation_Time", () => {
    const r = createMonitorRunner([], {});
    expect(r.feed([timerStep(0, 0)], 5000).kind).toBe("ok");
    const res = r.feed([timerStep(1, 3000)], 6000);
    expect(res.kind).toBe("error");
    if (res.kind === "error") expect(res.message).toMatch(/earlier than the current Observation_Time 5000/);
  });

  it("rejects an Observation_Time that goes back", () => {
    const r = createMonitorRunner([], {});
    expect(r.feed([], 5000).kind).toBe("ok");
    const res = r.feed([], 4000);
    expect(res.kind).toBe("error");
    if (res.kind === "error") expect(res.message).toMatch(/Observation_Time 4000.*previous Observation_Time 5000/);
  });

  it("rejects an Observation_Time below the last step's time", () => {
    const r = createMonitorRunner([], {});
    const res = r.feed([timerStep(0, 3000)], 2000);
    expect(res.kind).toBe("error");
    if (res.kind === "error") expect(res.message).toMatch(/Observation_Time 2000.*last TraceStep's time 3000/);
  });

  it("does not throw, keeps earlier Violations and applies nothing of a rejected feed", () => {
    const monitors = [invariant(100)];
    const r = createMonitorRunner(monitors, INITIAL);
    const ok = r.feed([unlock(0, 50)], 200);
    expect(ok.kind).toBe("ok");
    const before = r.current();
    expect(before.violations).toHaveLength(1);

    // Valid first step, invalid second: nothing of this feed may be applied.
    let res: ReturnType<typeof r.feed> | undefined;
    expect(() => {
      res = r.feed([timerStep(1, 300), timerStep(3, 400)], 400);
    }).not.toThrow();
    expect(res?.kind).toBe("error");
    expect(res?.result).toEqual(before);
    expect(r.current()).toEqual(before);

    // Index 1 is still the expected next index.
    expect(r.feed([timerStep(1, 300)], 300).kind).toBe("ok");
  });

  it("does not mutate the caller's initialStates", () => {
    const initial = { "switch.t": "off", "light.r": "off" };
    const copy = { ...initial };
    const r = createMonitorRunner([response(1000)], initial);
    r.feed(
      [stateStep(0, 0, "switch.t", "off", "on"), stateStep(1, 10, "light.r", "off", "on"), stateStep(2, 20, "new.entity", null, "x")],
      20,
    );
    expect(initial).toEqual(copy);
    runMonitors([response(1000)], [stateStep(0, 0, "switch.t", "off", "on")], initial);
    expect(initial).toEqual(copy);
  });
});

describe("Violation ordering and first (Req 17.5, 17.6)", () => {
  it("returns no Violations and first undefined when nothing is violated", () => {
    const res = runMonitors([response(1000), invariant(0)], [timerStep(0, 0)], INITIAL, undefined, 10_000);
    expect(res).toEqual({ violations: [], first: undefined });
  });

  it("sorts by time regardless of Monitor list order", () => {
    const resp = response(1000);
    const inv = invariant(200);
    const trace = [unlock(0, 0), stateStep(1, 0, "switch.t", "off", "on"), timerStep(2, 500)];
    const res = runMonitors([resp, inv], trace, INITIAL, undefined, 2000);
    expect(res.violations.map((v) => [v.monitor, v.time, v.stepIndex])).toEqual([
      [inv, 200, 1],
      [resp, 1000, 2],
    ]);
    expect(res.first).toBe(res.violations[0]);
  });

  it("sorts by step index at equal time, before monitor order", () => {
    const inv = invariant(4000);
    // Oscillation fires at index 5 (t 4000); the Invariant's last step at or before 4000 is index 6.
    const trace = [unlock(0, 0), ...flap(1), timerStep(6, 4000)];
    const res = runMonitors([inv], trace, INITIAL, undefined, 5000);
    expect(res.violations.map((v) => [typeof v.monitor === "string" ? v.monitor : v.monitor.kind, v.time, v.stepIndex])).toEqual([
      ["oscillation", 4000, 5],
      ["Invariant", 4000, 6],
    ]);
  });

  it("puts spec Monitors in list order, then oscillation, at equal time and step index", () => {
    const a = invariant(4000, "A");
    const b = invariant(4000, "B");
    const res = runMonitors([b, a], [unlock(0, 0), ...flap(1)], INITIAL, undefined, 5000);
    expect(res.violations.map((v) => v.sentence)).toEqual([
      "B",
      "A",
      expect.stringContaining(LIVING),
    ]);
    expect(res.violations.every((v) => v.time === 4000 && v.stepIndex === 5)).toBe(true);
    expect(res.first?.sentence).toBe("B");
  });

  it("sorts oscillation Violations of different entities by step index, not entity ID", () => {
    // light.living fires first (index 8), light.hall second (index 9), though "light.hall" < "light.living".
    const steps: TraceStep[] = [];
    for (let i = 0; i < 5; i++) {
      steps.push(autoFlip(2 * i, i * 1000, LIVING));
      steps.push(autoFlip(2 * i + 1, i * 1000 + 500, HALL));
    }
    const res = runMonitors([], steps, {});
    expect(res.violations.map((v) => v.stepIndex)).toEqual([8, 9]);
    expect(res.violations[0].sentence).toContain(LIVING);
    expect(res.violations[1].sentence).toContain(HALL);
  });
});

describe("runMonitors default Observation_Time (Req 17.4)", () => {
  it("uses the last step's time when none is given", () => {
    // Window opened at t 0 with Deadline 1000; the last step is at 1000, so not yet exceeded.
    const trace = [stateStep(0, 0, "switch.t", "off", "on"), timerStep(1, 1000)];
    expect(runMonitors([response(1000)], trace, INITIAL).violations).toEqual([]);
    // An Observation_Time just past the Deadline reports it.
    const res = runMonitors([response(1000)], trace, INITIAL, undefined, 1001);
    expect(res.violations.map((v) => [v.time, v.stepIndex])).toEqual([[1000, 1]]);
    // A default below the last step's time would be an ordering error and lose this Violation.
    const inv = invariant(500);
    expect(runMonitors([inv], [unlock(0, 0), timerStep(1, 1000)], INITIAL).violations).toHaveLength(1);
  });

  it("uses 0 for an empty Trace", () => {
    // With no TraceStep no Monitor can be violated (an Invariant needs an Entry_Step
    // with `cause`), so the default must equal an explicit Observation_Time of 0 and
    // must not be an ordering error that throws or loses state.
    const monitors = [invariant(0), response(0), stability(LIVING, 1)];
    const res = runMonitors(monitors, [], INITIAL);
    expect(res).toEqual({ violations: [], first: undefined });
    expect(res).toEqual(runMonitors(monitors, [], INITIAL, undefined, 0));
  });
});

describe("oscillation option and Stability skip (Req 16.4, 16.7)", () => {
  it("enables the oscillation monitor by default", () => {
    const res = runMonitors([], flap(), {});
    expect(res.violations).toHaveLength(1);
    expect(res.first?.monitor).toBe("oscillation");
    expect(res.first?.stepIndex).toBe(4);
  });

  it("oscillation: false disables it", () => {
    expect(runMonitors([], flap(), {}, { oscillation: false }).violations).toEqual([]);
    const r = createMonitorRunner([], {}, { oscillation: false });
    expect(r.feed(flap(), 4000).result.violations).toEqual([]);
  });

  it("skips an entity with a non-violated Stability Monitor and still watches others", () => {
    const steps: TraceStep[] = [];
    for (let i = 0; i < 5; i++) {
      steps.push(autoFlip(2 * i, i * 1000, LIVING));
      steps.push(autoFlip(2 * i + 1, i * 1000 + 500, HALL));
    }
    const res = runMonitors([stability(LIVING, 10)], steps, {});
    expect(res.violations).toHaveLength(1);
    expect(res.violations[0].monitor).toBe("oscillation");
    expect(res.violations[0].sentence).toContain(HALL);
  });

  it("reports only the Stability Violation when the Stability Monitor is violated", () => {
    const stab = stability(LIVING, 2);
    const res = runMonitors([stab], flap(), {});
    expect(res.violations).toHaveLength(1);
    expect(res.violations[0].monitor).toEqual(stab);
    expect(res.violations[0].stepIndex).toBe(2);
  });
});

describe("Violation.monitor and sentence (Req 18.1)", () => {
  it("come from the violated Monitor for every spec kind", () => {
    const stab = stability(LIVING, 2);
    const inv = invariant(100);
    const resp = response(500);
    const trace = [unlock(0, 0), ...flap(1), stateStep(6, 4000, "switch.t", "off", "on")];
    const res = runMonitors([stab, inv, resp], trace, INITIAL, undefined, 10_000);
    expect(res.violations).toHaveLength(3);
    for (const m of [stab, inv, resp]) {
      const v = res.violations.find((x) => typeof x.monitor !== "string" && x.monitor.kind === m.kind);
      expect(v?.monitor).toEqual(m);
      expect(v?.sentence).toBe(m.sentence);
    }
  });
});

describe("online feed equals runMonitors (Req 17.3)", () => {
  it("chunked feeds give the same result as one batch run", () => {
    const monitors = [invariant(2500), response(1500), stability(HALL, 10)];
    const trace: TraceStep[] = [
      unlock(0, 0),
      ...flap(1, LIVING),
      stateStep(6, 4500, "switch.t", "off", "on"),
      stateStep(7, 5000, HALL, "off", "on", true),
      stateStep(8, 5200, "lock.door", "unlocked", "locked"),
      timerStep(9, 7000),
    ];
    const batch = runMonitors(monitors, trace, INITIAL, undefined, 9000);
    expect(batch.violations.length).toBeGreaterThan(0);
    expect(batch.violations.some((v) => typeof v.monitor !== "string" && v.monitor.kind === "Invariant")).toBe(true);

    const r = createMonitorRunner(monitors, INITIAL);
    const chunks = [trace.slice(0, 2), trace.slice(2, 2), trace.slice(2, 6), trace.slice(6)];
    for (const chunk of chunks) {
      const last = chunk[chunk.length - 1];
      expect(r.feed(chunk, last !== undefined ? last.time : 1000).kind).toBe("ok");
    }
    expect(r.feed([], 9000).result).toEqual(batch);
    expect(r.current()).toEqual(batch);
  });
});

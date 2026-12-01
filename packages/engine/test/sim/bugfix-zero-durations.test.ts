import { describe, expect, it } from "vitest";
import {
  createSimulator,
  type Action,
  type Automation,
  type EnvCommand,
  type IR,
  type Layout,
  type Simulator,
  type TraceStep,
} from "@hauntproof/engine";
import { stepAction, type ActionContext } from "../../src/sim/actions";
import { effectiveWaitMs } from "../../src/sim/duration";
import { matchNumericTrigger } from "../../src/sim/triggers/numericTrigger";
import { matchStateTrigger } from "../../src/sim/triggers/stateTrigger";
import type { NumericStateTrigger, StateTrigger } from "../../src/types";
import { erase } from "./helpers/erase";
import { simSeedMessage } from "./helpers/seed";
import { createStubPort, type ScriptedReport } from "./helpers/stubPort";
import {
  FAN,
  LIGHT,
  PROBE,
  ZERO_CASE_SEED,
  restartIr,
  restartReports,
  zeroCaseLayout,
} from "./helpers/zeroDurationCases";

/**
 * Regression (bugfix spec `.kiro/specs/zero-durations`, found by the semantics-auditor and checked
 * against Home Assistant source at commit e8ded26): the simulator treated a zero duration as a
 * real 0 ms wait.
 *
 * - `delay: 0`: HA's `_async_step_delay` (helpers/script.py lines 1446-1457) returns at once for an
 *   empty delay, so the run continues inline. The simulator queued a TimerFired at the current
 *   instant and yielded, so a same-instant `mode: restart` re-trigger dropped the rest of the run.
 * - `for: 0`: HA's state.py (lines 231-233, `if not time_delta: call_action(); return`) and
 *   numeric_state.py (lines 229-255, armed check first, then `if time_delta: ... else:
 *   call_action()`) fire exactly as without `for:`. The simulator started a 0 ms wait, which a
 *   same-instant change away cancelled.
 *
 * Expected behaviour (design Property 1): a zero duration behaves as absent, so the trace for an
 * IR equals the trace for `erase(ir)`.
 *
 * Same-instant order is fixed by scripted stub-port reports: two reports at the same time are
 * two same-instant writes in list order. The stub writes `String(value)`, so `sensor.probe`
 * takes numeric-string states. The stub schedules its script on its first hook call, so each
 * case first applies a `Presence` command at t = 0 that touches no trigger entity.
 * The cascade order inside one instant follows A-ORD, A-ORD-2 and A-ORD-3, which are
 * Hauntproof assumptions, not HA facts.
 */

const SEED = ZERO_CASE_SEED;
const LUX = "sensor.living_lux";
const MARKER = "input_boolean.marker";

const layout: Layout = zeroCaseLayout;

function ir(...automations: Automation[]): IR {
  return { automations, coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] };
}

function service(name: string, ...entityIds: string[]): Action {
  return { kind: "service", service: name, entityIds };
}

/** A simulator whose `entityId` follows `reports` through the stub port, after a Presence command at t = 0. */
function withReports(
  input: IR,
  entityId: string,
  initial: string,
  reports: ReadonlyArray<Omit<ScriptedReport, "entityId">>,
): Simulator {
  const stub = createStubPort({ layout, reports: reports.map((r) => ({ ...r, entityId })) });
  const made = createSimulator(input, {
    seed: SEED,
    layout,
    initialStates: { [entityId]: initial },
    environment: stub.port,
  });
  expect(made.ok ? "ok" : JSON.stringify(made.error), simSeedMessage(SEED, "createSimulator")).toBe("ok");
  if (!made.ok) throw new Error("unreachable: asserted above");
  applyAll(made.sim, [{ kind: "Presence", person: "alice", home: true }]);
  return made.sim;
}

function applyAll(sim: Simulator, commands: readonly EnvCommand[]): void {
  for (const cmd of commands) {
    const res = sim.apply(cmd);
    expect(res.ok ? res.outcome.kind : JSON.stringify(res.error), simSeedMessage(SEED, JSON.stringify(cmd))).toBe(
      "quiescent",
    );
  }
}

/** Advances to an absolute virtual time. */
function advanceTo(sim: Simulator, time: number): void {
  applyAll(sim, [{ kind: "Advance", deltaMs: time - sim.now }]);
  expect(sim.now).toBe(time);
}

/** One line per trace step, for failure messages. */
function describeTrace(trace: readonly TraceStep[]): string {
  return trace
    .map((s) => {
      const effect = s.effect ? ` ${s.effect.entityId} ${s.effect.old}->${s.effect.new}` : "";
      const cause = s.cause
        ? ` [${s.cause.automationId} ${s.cause.runOutcome} "${s.cause.triggerDescription}" causedBy=${s.cause.causedByStep}]`
        : "";
      return `#${s.index} t=${s.time} ${s.channel}${effect}${cause}`;
    })
    .join("\n");
}

const automationSteps = (trace: readonly TraceStep[]) => trace.filter((s) => s.channel === "automation");
const timerSteps = (trace: readonly TraceStep[]) => trace.filter((s) => s.channel === "timer");

/** The `state` steps that wrote `entityId`. */
const stateSteps = (trace: readonly TraceStep[], entityId: string) =>
  trace.filter((s) => s.channel === "state" && s.effect?.entityId === entityId);

/** The `state` step that wrote `value` to `entityId`. */
function writeOf(trace: readonly TraceStep[], entityId: string, value: string): TraceStep | undefined {
  return stateSteps(trace, entityId).find((s) => s.effect?.new === value);
}

describe("bugfix zero-durations (a): delay 0 continues inline under a same-instant restart (R-18)", () => {
  // r: mode restart, state trigger on sensor.probe with neither from nor to.
  // Actions: light on, delay 0, fan on, delay 10 s, light off. Shared with the integration test
  // (helpers/zeroDurationCases.ts).
  const reports = [...restartReports];

  it("(a) run 1 writes the fan inline before the same-instant re-trigger; run 2 turns the light off at 11 s", () => {
    const sim = withReports(restartIr, PROBE, "0", reports);
    advanceTo(sim, 1_000);
    const trace = sim.trace;
    const msg = (context: string) => simSeedMessage(SEED, `${context}\n${describeTrace(trace)}`);

    const autos = automationSteps(trace);
    expect(autos.length, msg("two automation steps at t = 1 s")).toBe(2);
    const [first, second] = autos as [TraceStep, TraceStep];

    const fanWrite = writeOf(trace, FAN, "on");
    expect(fanWrite, msg("the fan is written")).toBeDefined();
    expect(fanWrite!.cause?.causedByStep, msg("the fan write is caused by the first automation step")).toBe(
      first.index,
    );
    expect(second.cause?.runOutcome, msg("the second automation step restarts r")).toBe("restarted");
    expect(
      timerSteps(trace).filter((s) => s.time === 1_000).map((s) => s.index),
      msg("no timer step at t = 1 s"),
    ).toEqual([]);
    expect(
      sim.snapshot().pendingTimers.map((t) => ({ kind: t.kind, at: t.at, owner: t.owner })),
      msg("exactly one pending delay timer, at 11 s"),
    ).toEqual([{ kind: "delay", at: 11_000, owner: "r" }]);

    advanceTo(sim, 11_000);
    const lightOff = writeOf(sim.trace, LIGHT, "off");
    expect(lightOff, simSeedMessage(SEED, `the light turns off\n${describeTrace(sim.trace)}`)).toBeDefined();
    expect(lightOff!.time).toBe(11_000);
    expect(
      lightOff!.cause?.causedByStep,
      simSeedMessage(SEED, `the light-off write is caused by the second automation step\n${describeTrace(sim.trace)}`),
    ).toBe(second.index);

    const twin = withReports(erase(restartIr), PROBE, "0", reports);
    advanceTo(twin, 1_000);
    advanceTo(twin, 11_000);
    expect(JSON.stringify(sim.trace), simSeedMessage(SEED, "trace equals the trace for erase(ir)")).toBe(
      JSON.stringify(twin.trace),
    );
  });
});

describe("bugfix zero-durations (b): state trigger for: 0 fires on the matching change (R-42)", () => {
  const stateIr = (forMs?: number): IR =>
    ir({
      id: "probe_marker",
      mode: "single",
      triggers: [{ kind: "state", entityIds: [PROBE], to: ["1"], ...(forMs !== undefined ? { for: forMs } : {}) }],
      conditions: [],
      actions: [service("input_boolean.turn_on", MARKER)],
    });
  const reports = [
    { at: 1_000, value: 1 },
    { at: 1_000, value: 2 },
  ];

  it("(b) for: 0 fires at t = 1 s on 4 -> 1 although 1 -> 2 follows at the same instant", () => {
    const sim = withReports(stateIr(0), PROBE, "4", reports);
    advanceTo(sim, 1_000);
    const trace = sim.trace;
    const msg = (context: string) => simSeedMessage(SEED, `${context}\n${describeTrace(trace)}`);

    const twin = withReports(stateIr(undefined), PROBE, "4", reports);
    advanceTo(twin, 1_000);

    const autos = automationSteps(trace);
    expect(
      autos.map((s) => [s.time, s.cause?.runOutcome]),
      msg("one automation step at t = 1 s, started"),
    ).toEqual([[1_000, "started"]]);
    const fire = autos[0]!;
    const write1 = writeOf(trace, PROBE, "1");
    expect(write1, msg("the probe is written to 1")).toBeDefined();
    expect(fire.cause?.causedByStep, msg("the firing is caused by the state step that wrote 1")).toBe(write1!.index);
    expect(fire.cause?.triggerDescription, msg("the description equals the no-for: twin's")).toBe(
      automationSteps(twin.trace)[0]?.cause?.triggerDescription,
    );
    expect(fire.cause?.triggerDescription).toBe("state sensor.probe 4 -> 1");
    expect(timerSteps(trace).map((s) => s.index), msg("no timer step")).toEqual([]);
    expect(sim.snapshot().pendingTimers, msg("no pending timer")).toEqual([]);
    expect(JSON.stringify(trace), simSeedMessage(SEED, "trace equals the trace with for removed")).toBe(
      JSON.stringify(twin.trace),
    );
  });
});

describe("bugfix zero-durations (c): numeric_state for: 0 fires on the matching change, armed-flag rule kept (R-42, R-08, PB-7)", () => {
  const numericIr = (forMs?: number): IR =>
    ir({
      id: "lux_marker",
      mode: "single",
      triggers: [
        { kind: "numeric_state", entityIds: [LUX], above: 300, ...(forMs !== undefined ? { for: forMs } : {}) },
      ],
      conditions: [],
      actions: [service("input_boolean.toggle", MARKER)],
    });

  it("(c) for: 0 fires at 1 s (600) and 2 s (650); 700 at 3 s does not fire (disarmed)", () => {
    const reports = [
      { at: 1_000, value: 600 },
      { at: 1_000, value: 5 },
      { at: 2_000, value: 650 },
      { at: 3_000, value: 700 },
    ];
    const sim = withReports(numericIr(0), LUX, "unknown", reports);
    advanceTo(sim, 4_000);
    const trace = sim.trace;
    const msg = (context: string) => simSeedMessage(SEED, `${context}\n${describeTrace(trace)}`);

    const autos = automationSteps(trace);
    expect(
      autos.map((s) => s.time),
      msg("fire times [1000, 2000]"),
    ).toEqual([1_000, 2_000]);
    const w600 = writeOf(trace, LUX, "600");
    const w650 = writeOf(trace, LUX, "650");
    expect(
      autos.map((s) => s.cause?.causedByStep),
      msg("the firings are caused by the state steps of 600 and 650"),
    ).toEqual([w600?.index, w650?.index]);
    expect(writeOf(trace, LUX, "700"), msg("700 is written (and does not fire)")).toBeDefined();
    expect(timerSteps(trace).map((s) => s.index), msg("no timer step")).toEqual([]);

    const twin = withReports(numericIr(undefined), LUX, "unknown", reports);
    advanceTo(twin, 4_000);
    expect(JSON.stringify(trace), simSeedMessage(SEED, "trace equals the no-for twin's")).toBe(
      JSON.stringify(twin.trace),
    );
  });

  it("(c, disarmed) for: 0 from an in-range initial value (not armed, R-09): 600 does not fire", () => {
    const sim = withReports(numericIr(0), LUX, "400", [{ at: 1_000, value: 600 }]);
    advanceTo(sim, 2_000);
    const msg = (context: string) => simSeedMessage(SEED, `${context}\n${describeTrace(sim.trace)}`);
    expect(writeOf(sim.trace, LUX, "600"), msg("600 is written")).toBeDefined();
    expect(automationSteps(sim.trace), msg("no firing")).toEqual([]);
    expect(timerSteps(sim.trace), msg("no timer step")).toEqual([]);
    expect(sim.snapshot().pendingTimers, msg("no pending timer")).toEqual([]);
  });
});

describe("bugfix zero-durations: pure-function examples (R-18, R-42, R-08, R-09)", () => {
  const ctx = (now: number): ActionContext => ({ now, automationId: "a", getState: () => undefined });

  it("effectiveWaitMs: undefined and 0 mean no wait; 1 and 60 000 pass through", () => {
    expect(effectiveWaitMs(undefined)).toBeUndefined();
    expect(effectiveWaitMs(0)).toBeUndefined();
    expect(effectiveWaitMs(1)).toBe(1);
    expect(effectiveWaitMs(60_000)).toBe(60_000);
  });

  it("stepAction: delay 0 continues; delay 5 000 at now = 2 000 yields until 7 000", () => {
    expect(stepAction({ kind: "delay", duration: 0 }, ctx(2_000))).toEqual({ kind: "continue" });
    expect(stepAction({ kind: "delay", duration: 5_000 }, ctx(2_000))).toEqual({ kind: "delay", until: 7_000 });
  });

  it("matchStateTrigger with for: 0 fires with the no-for: description", () => {
    const withoutFor: StateTrigger = { kind: "state", entityIds: [PROBE], to: ["1"] };
    const withZero: StateTrigger = { ...withoutFor, for: 0 };
    const c = { entityId: PROBE, old: "4", new: "1" };
    expect(matchStateTrigger(withZero, c)).toEqual({ kind: "fire", description: "state sensor.probe 4 -> 1" });
    expect(matchStateTrigger(withZero, c)).toEqual(matchStateTrigger(withoutFor, c));
  });

  describe("matchNumericTrigger with for: 0 (above 300)", () => {
    const t: NumericStateTrigger = { kind: "numeric_state", entityIds: [LUX], above: 300, for: 0 };
    const at = (value: string) => ({ entityId: LUX, old: null, new: value });

    it("armed and in range: disarm and fire", () => {
      expect(matchNumericTrigger(t, at("600"), true)).toEqual({
        armed: false,
        action: { kind: "fire", description: "numeric_state sensor.living_lux above 300 (value 600)" },
      });
    });

    it("disarmed and in range: stays disarmed, nothing fires", () => {
      expect(matchNumericTrigger(t, at("600"), false)).toEqual({ armed: false, action: { kind: "none" } });
    });

    it("no_match: arms, nothing fires", () => {
      expect(matchNumericTrigger(t, at("5"), false)).toEqual({ armed: true, action: { kind: "none" } });
      expect(matchNumericTrigger(t, at("5"), true)).toEqual({ armed: true, action: { kind: "none" } });
    });

    it('"abc" (error): the flag is kept, nothing fires', () => {
      expect(matchNumericTrigger(t, at("abc"), true)).toEqual({ armed: true, action: { kind: "none" } });
      expect(matchNumericTrigger(t, at("abc"), false)).toEqual({ armed: false, action: { kind: "none" } });
    });
  });
});

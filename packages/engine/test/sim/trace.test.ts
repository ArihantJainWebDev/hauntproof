import fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { createSimulator } from "../../src/sim/simulator";
import type { ApplyResult, SimSnapshot, Simulator } from "../../src/sim/types";
import type { AutomationMode, CausalLink, EnvCommand, IR, Layout, TraceStep } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { houseWithCommandsArb } from "./helpers/commands";
import { simSeedArb, simSeedMessage } from "./helpers/seed";
import { createStubPort } from "./helpers/stubPort";

// Task 10.5, Property 16 (shape). Validates Requirements 11.3 and 11.4, and checks
// 11.1, 11.5 and 11.7 alongside.
//
// How a state step's writer is found from the trace alone (design, task 7.2-7.6):
// `commitWrite` is the only producer of `state` steps, and its callers emit their own
// step first and then write inline: `onEnvCommand` (env step), the SensorReport branch
// of `dispatch` (sensor step), `handleFire` -> `advanceRun` (automation step) and
// `onTimerFired` -> `advanceRun` for a delay (timer step). Dequeuing a StateChanged
// emits no step. So the nearest earlier non-`state` step is the writer: env or sensor
// means an environment write (no cause, Requirement 11.5); automation or timer means a
// run write (cause pointing at the run's automation step, Requirement 11.4).
//
// "No step for starting or cancelling a timer" (Requirement 11.7): the frozen
// TraceChannel has five channels and none is "timer started" or "timer cancelled".
// A `timer` step is emitted only in `onTimerFired`, after `timers.take(id)` consumed
// the timer. The checks below follow from that:
// - every `timer` step carries `TimerFired` and its id appears in at most one step;
// - the id of a `timer` step is no longer pending after the command that produced it;
// - an id that was pending before that command fires exactly at its scheduled `at`;
// - an id that is pending after a command (so it has been started) has no `timer` step;
// - each successful command adds exactly one `env` step, at the start of its range.
// Together with "every automation step has a cause" and "every state step is a write",
// every step is accounted to an event that is not a timer start or cancel.

const RUN_OUTCOMES: ReadonlySet<CausalLink["runOutcome"]> = new Set<CausalLink["runOutcome"]>([
  "started",
  "restarted",
  "ignored_already_running",
  "skipped_conditions_failed",
]);

/** Channels whose step can cause an automation step (StateChanged, wait expiry, FireOpaque). */
const AUTOMATION_CAUSE_CHANNELS: ReadonlySet<TraceStep["channel"]> = new Set<TraceStep["channel"]>([
  "state",
  "timer",
  "env",
]);

/** Counts of what the property saw, logged after the suite so a vacuous run is visible. */
const observed = { runs: 0, automationSteps: 0, runWrites: 0, envWrites: 0, timerSteps: 0, sensorSteps: 0 };

afterAll(() => {
  console.info(`trace shape observed: ${JSON.stringify(observed)}`);
});

/** Problems with the shape of a whole trace. An empty list means Property 16 holds. */
function shapeProblems(trace: readonly TraceStep[], ir: IR): string[] {
  const problems: string[] = [];
  const automationIds = new Set(ir.automations.map((a) => a.id));
  const timerIds = new Set<string>();
  let writer: TraceStep | undefined;

  for (let i = 0; i < trace.length; i += 1) {
    const s = trace[i]!;
    const at = `step ${i} (${s.channel} at t=${s.time})`;
    if (s.index !== i) problems.push(`${at}: index is ${s.index}`);

    switch (s.channel) {
      case "automation": {
        observed.automationSteps += 1;
        const c = s.cause;
        if (c === undefined) {
          problems.push(`${at}: automation step has no cause`);
          break;
        }
        if (!RUN_OUTCOMES.has(c.runOutcome)) problems.push(`${at}: runOutcome ${String(c.runOutcome)}`);
        if (!automationIds.has(c.automationId)) problems.push(`${at}: unknown automation ${c.automationId}`);
        const k = c.causedByStep;
        if (k === undefined || !(k >= 0 && k < i)) {
          problems.push(`${at}: causedByStep ${String(k)} is not an earlier step`);
          break;
        }
        const source = trace[k]!;
        if (!AUTOMATION_CAUSE_CHANNELS.has(source.channel)) {
          problems.push(`${at}: caused by a ${source.channel} step`);
        }
        if (source.channel === "timer") {
          // A timer that fires a trigger is a `for:` wait expiry, not a timer start.
          const trigger = ir.automations.find((a) => a.id === c.automationId)?.triggers[c.triggerIndex];
          if (trigger === undefined || trigger.kind === "opaque" || trigger.for === undefined) {
            problems.push(`${at}: caused by timer step ${k} but trigger ${c.triggerIndex} has no for:`);
          }
        }
        break;
      }
      case "state": {
        if (s.effect === undefined) problems.push(`${at}: state step has no effect`);
        if (writer === undefined) {
          problems.push(`${at}: state step with no earlier writer step`);
          break;
        }
        if (writer.channel === "env" || writer.channel === "sensor") {
          observed.envWrites += 1;
          if (s.cause !== undefined) problems.push(`${at}: environment write (after ${writer.channel} step ${writer.index}) has a cause`);
          break;
        }
        observed.runWrites += 1;
        const c = s.cause;
        if (c === undefined) {
          problems.push(`${at}: run write (after ${writer.channel} step ${writer.index}) has no cause`);
          break;
        }
        const k = c.causedByStep;
        if (k === undefined || !(k >= 0 && k <= i)) {
          problems.push(`${at}: causedByStep ${String(k)} is not an earlier or equal step`);
          break;
        }
        const target = trace[k]!;
        if (target.channel !== "automation") {
          problems.push(`${at}: causedByStep ${k} is a ${target.channel} step`);
          break;
        }
        const outcome = target.cause?.runOutcome;
        if (outcome !== "started" && outcome !== "restarted") {
          problems.push(`${at}: causedByStep ${k} has runOutcome ${String(outcome)}, so no run exists`);
        }
        if (target.cause?.automationId !== c.automationId) {
          problems.push(`${at}: written by ${c.automationId} but step ${k} is ${String(target.cause?.automationId)}`);
        }
        if (writer.channel === "automation" && k !== writer.index) {
          problems.push(`${at}: inline write after automation step ${writer.index} points to ${k}`);
        }
        break;
      }
      case "timer": {
        observed.timerSteps += 1;
        if (s.event.kind !== "TimerFired") {
          problems.push(`${at}: timer step carries ${s.event.kind}`);
          break;
        }
        if (timerIds.has(s.event.id)) problems.push(`${at}: timer ${s.event.id} has a second step`);
        timerIds.add(s.event.id);
        break;
      }
      case "env":
        if (s.event.kind !== "EnvCommand") problems.push(`${at}: env step carries ${s.event.kind}`);
        break;
      case "sensor":
        observed.sensorSteps += 1;
        if (s.event.kind !== "SensorReport") problems.push(`${at}: sensor step carries ${s.event.kind}`);
        break;
    }
    if (s.channel !== "state") writer = s;
  }
  return problems;
}

/**
 * Applies one command and checks the timer and env-step rules around it, using the
 * pending timers of `snapshot()` before and after the command.
 */
function applyObserved(sim: Simulator, command: EnvCommand): { res: ApplyResult; problems: string[] } {
  const before = new Map(sim.snapshot().pendingTimers.map((t) => [t.id, t.at] as const));
  const firstStep = sim.trace.length;
  const res = sim.apply(command);
  const after = new Set(sim.snapshot().pendingTimers.map((t) => t.id));
  const added = sim.trace.slice(firstStep);
  const problems: string[] = [];
  const label = `command ${JSON.stringify(command)}`;

  if (res.ok && res.outcome.kind === "quiescent") {
    const envSteps = added.filter((s) => s.channel === "env");
    if (envSteps.length !== 1 || added[0]?.channel !== "env") {
      problems.push(`${label}: ${envSteps.length} env steps, first step channel ${String(added[0]?.channel)}`);
    }
  }
  for (const s of added) {
    if (s.channel !== "timer" || s.event.kind !== "TimerFired") continue;
    const id = s.event.id;
    if (after.has(id)) problems.push(`${label}: timer ${id} has a step at t=${s.time} but is still pending`);
    const scheduled = before.get(id);
    if (scheduled !== undefined && s.time !== scheduled) {
      problems.push(`${label}: timer ${id} scheduled at ${scheduled} has its step at t=${s.time}`);
    }
  }
  for (const id of after) {
    if (sim.trace.some((s) => s.event.kind === "TimerFired" && s.event.id === id)) {
      problems.push(`${label}: pending timer ${id} already has a timer step`);
    }
  }
  return { res, problems };
}

// ---------------------------------------------------------------------------
// S2 by example
// ---------------------------------------------------------------------------

const MOTION = "binary_sensor.hall_motion";
const LIGHT = "light.hall";

const S2_LAYOUT: Layout = {
  areas: [
    {
      id: "hall",
      name: "Hall",
      lights: [{ entityId: LIGHT, contributionLux: 350 }],
      luxSensors: [],
      motionSensors: [MOTION],
      doors: [],
    },
  ],
};

/** S2: motion to on; light on, delay 10 s, light off. */
function s2Ir(mode: AutomationMode): IR {
  return {
    automations: [
      {
        id: "s2_motion_light",
        alias: "S2 motion light",
        mode,
        triggers: [{ kind: "state", entityIds: [MOTION], to: ["on"] }],
        conditions: [],
        actions: [
          { kind: "service", service: "light.turn_on", entityIds: [LIGHT] },
          { kind: "delay", duration: 10_000 },
          { kind: "service", service: "light.turn_off", entityIds: [LIGHT] },
        ],
      },
    ],
    coverage: { supported: 4, total: 4, unsupported: [] },
    diagnostics: [],
  };
}

/** Motion on t0, off t3, on t7, then run to t17 (fixtures/semantics S2). */
const S2_COMMANDS: EnvCommand[] = [
  { kind: "Motion", area: "hall", on: true },
  { kind: "Advance", deltaMs: 3_000 },
  { kind: "Motion", area: "hall", on: false },
  { kind: "Advance", deltaMs: 4_000 },
  { kind: "Motion", area: "hall", on: true },
  { kind: "Advance", deltaMs: 10_000 },
];

interface S2Run {
  sim: Simulator;
  problems: string[];
  /** Pending timers after each command. */
  pending: Array<SimSnapshot["pendingTimers"]>;
}

function runS2(mode: AutomationMode, seed: number): S2Run {
  const ir = s2Ir(mode);
  const made = createSimulator(ir, { seed, layout: S2_LAYOUT });
  expect(made.ok, simSeedMessage(seed, "createSimulator")).toBe(true);
  if (!made.ok) throw new Error("unreachable: asserted above");
  const sim = made.sim;
  const problems: string[] = [];
  const pending: S2Run["pending"] = [];
  for (const cmd of S2_COMMANDS) {
    const { res, problems: p } = applyObserved(sim, cmd);
    expect(res.ok, simSeedMessage(seed, `apply ${JSON.stringify(cmd)}`)).toBe(true);
    problems.push(...p);
    pending.push(sim.snapshot().pendingTimers);
  }
  problems.push(...shapeProblems(sim.trace, ir));
  return { sim, problems, pending };
}

/** A compact view of a step for exact comparison. */
function project(s: TraceStep): Record<string, unknown> {
  return {
    i: s.index,
    t: s.time,
    ch: s.channel,
    ...(s.effect !== undefined ? { effect: `${s.effect.entityId} ${String(s.effect.old)}->${s.effect.new}` } : {}),
    ...(s.cause !== undefined ? { outcome: s.cause.runOutcome, by: s.cause.causedByStep } : {}),
    ...(s.event.kind === "TimerFired" ? { timer: s.event.id } : {}),
  };
}

const S2_PREFIX = [
  { i: 0, t: 0, ch: "env" },
  { i: 1, t: 0, ch: "state", effect: `${MOTION} off->on` },
  { i: 2, t: 0, ch: "automation", outcome: "started", by: 1 },
  { i: 3, t: 0, ch: "state", effect: `${LIGHT} off->on`, outcome: "started", by: 2 },
  { i: 4, t: 0, ch: "env" },
  { i: 5, t: 3_000, ch: "env" },
  { i: 6, t: 3_000, ch: "state", effect: `${MOTION} on->off` },
  { i: 7, t: 3_000, ch: "env" },
  { i: 8, t: 7_000, ch: "env" },
  { i: 9, t: 7_000, ch: "state", effect: `${MOTION} off->on` },
];

describe("trace shape on S2 (Property 16, task 10.5)", () => {
  it("single: run writes point to the started automation step, environment writes have no cause, one timer step at expiry", () => {
    const seed = 1;
    const { sim, problems, pending } = runS2("single", seed);
    expect(problems, simSeedMessage(seed)).toEqual([]);
    expect(sim.trace.map(project), simSeedMessage(seed)).toEqual([
      ...S2_PREFIX,
      { i: 10, t: 7_000, ch: "automation", outcome: "ignored_already_running", by: 9 },
      { i: 11, t: 7_000, ch: "env" },
      { i: 12, t: 10_000, ch: "timer", timer: "t1" },
      { i: 13, t: 10_000, ch: "state", effect: `${LIGHT} on->off`, outcome: "started", by: 2 },
    ]);
    // Starting t1 at t0 added no step; it stayed pending until it fired.
    expect(pending[0], simSeedMessage(seed)).toEqual([{ id: "t1", at: 10_000, kind: "delay", owner: "s2_motion_light" }]);
    expect(pending[4]?.map((t) => t.id), simSeedMessage(seed)).toEqual(["t1"]);
    expect(pending[5], simSeedMessage(seed)).toEqual([]);
  });

  it("restart: the cancelled delay timer has no step, the new run's writes point to the restarted step", () => {
    const seed = 1;
    const { sim, problems, pending } = runS2("restart", seed);
    expect(problems, simSeedMessage(seed)).toEqual([]);
    expect(sim.trace.map(project), simSeedMessage(seed)).toEqual([
      ...S2_PREFIX,
      // light.turn_on on a light that is already on writes nothing (R-03).
      { i: 10, t: 7_000, ch: "automation", outcome: "restarted", by: 9 },
      { i: 11, t: 7_000, ch: "env" },
      { i: 12, t: 17_000, ch: "timer", timer: "t2" },
      { i: 13, t: 17_000, ch: "state", effect: `${LIGHT} on->off`, outcome: "restarted", by: 10 },
    ]);
    expect(pending[0]?.map((t) => t.id), simSeedMessage(seed)).toEqual(["t1"]);
    // The restart at t7 cancelled t1 and started t2, adding no step for either.
    expect(pending[4], simSeedMessage(seed)).toEqual([{ id: "t2", at: 17_000, kind: "delay", owner: "s2_motion_light" }]);
    expect(sim.trace.some((s) => s.event.kind === "TimerFired" && s.event.id === "t1"), simSeedMessage(seed)).toBe(false);
    expect(pending[5], simSeedMessage(seed)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Property 16 on generated houses
// ---------------------------------------------------------------------------

describe("Property 16: trace shape on generated houses", () => {
  /** **Validates: Requirements 11.3, 11.4** */
  it("automation steps carry one of four outcomes, run writes point to an earlier run start, environment writes have no cause, timer steps are expiries only", () => {
    fc.assert(
      fc.property(houseWithCommandsArb(), simSeedArb, fc.boolean(), ({ house, commands }, seed, withPort) => {
        observed.runs += 1;
        const port = withPort ? createStubPort({ layout: house.layout }).port : undefined;
        const made = createSimulator(house.ir, {
          seed,
          layout: house.layout,
          initialStates: house.initialStates,
          ...(port !== undefined ? { environment: port } : {}),
        });
        expect(made.ok, simSeedMessage(seed, "createSimulator")).toBe(true);
        if (!made.ok) return;
        const sim = made.sim;
        const problems: string[] = [];
        for (const cmd of commands) {
          const { res, problems: p } = applyObserved(sim, cmd);
          problems.push(...p);
          if (!res.ok || res.outcome.kind === "runaway") break;
        }
        problems.push(...shapeProblems(sim.trace, house.ir));
        expect(problems, simSeedMessage(seed, `withPort=${withPort}`)).toEqual([]);
      }),
      fcConfig,
    );
  });
});

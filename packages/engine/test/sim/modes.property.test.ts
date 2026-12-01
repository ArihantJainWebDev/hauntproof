import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createSimulator } from "../../src/sim/simulator";
import type { EnvironmentPort, SimSnapshot, Simulator } from "../../src/sim/types";
import type { Automation, CausalLink, Condition, CoverageItem, EnvCommand, IR, Layout, TimeMs, TraceStep } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { commandsArb, houseWithCommandsArb } from "./helpers/commands";
import { houseArb, statesFor, type GeneratedHouse } from "./helpers/houseGen";
import { simSeedArb, simSeedMessage } from "./helpers/seed";
import { createStubPort } from "./helpers/stubPort";

// Mode properties at the simulator level.
// Source: .kiro/specs/temporal-simulator/design.md, "Property 3", "Property 4" and
// "Property 14", and tasks.md, tasks 11.3, 11.4 and 11.5.
//
// Register status, per design.md (none of the Inferred or Assumption rows is an HA fact):
// R-15 is Verified from HA docs; R-19 (`queued` and `parallel` simulated as `single`) is
// an Assumption, so those automations are checked here as effective-single; R-35 is
// Inferred. The run model below also relies on assumption A-ORD-2 (a run executes
// inline up to its first non-zero `delay`) and assumption A-ORD (b) (FIFO at one
// instant, so timers due at one instant fire in scheduling order) and on R-18 (verified
// from HA source: a `delay` of 0 neither waits nor yields; the run continues inline).

// ===========================================================================
// Shared helpers (tasks 11.3, 11.4 and 11.5 reuse these)
// ===========================================================================

/** `single`, plus `queued` and `parallel`, which are simulated as `single` (assumption R-19). */
function isEffectiveSingle(automation: Pick<Automation, "mode">): boolean {
  return automation.mode !== "restart";
}

/** Creates a simulator for a generated house, asserting creation succeeds. */
function makeSim(house: Pick<GeneratedHouse, "ir" | "layout" | "initialStates">, seed: number, environment?: EnvironmentPort): Simulator | undefined {
  const made = createSimulator(house.ir, {
    seed,
    layout: house.layout,
    initialStates: house.initialStates,
    ...(environment !== undefined ? { environment } : {}),
  });
  expect(made.ok ? "ok" : JSON.stringify(made.error), simSeedMessage(seed, "createSimulator")).toBe("ok");
  return made.ok ? made.sim : undefined;
}

/** A fresh stub port for a generated house: one scripted report per lux sensor. */
function stubPortFor(house: GeneratedHouse): EnvironmentPort {
  return createStubPort({
    layout: house.layout,
    reports: house.pools.luxSensors.map((entityId, i) => ({ at: 3_000 + i * 1_000, entityId, value: 400 })),
  }).port;
}

/** One live run in the reference model. */
interface ModelRun {
  automationIndex: number;
  /** Index of the `automation` step that started this run (`started` or `restarted`). */
  startStep: number;
  /** Next action to execute, counted like the simulator's `Run.actionIndex`. */
  actionIndex: number;
  /**
   * The run's pending `delay` timer: due time, and the trace index of the step whose
   * dispatch scheduled it (used to order timers due at one instant).
   */
  pendingDelay?: { at: TimeMs; order: number };
}

/** Called for every `automation` step, with the model's live run just before the step. */
type AutomationStepObserver = (
  step: TraceStep & { cause: CausalLink },
  automationIndex: number,
  liveBefore: ModelRun | undefined,
) => void;

/**
 * Reference model of live runs, rebuilt from the trace and the IR only. It does not read
 * any simulator internals; `checkAgainstSnapshot` compares it with `snapshot()` at every
 * command boundary, so a model that drifted from the simulator is reported, not trusted.
 *
 * How the trace determines run liveness:
 * - A run starts at an `automation` step with `started` or `restarted`. A `restarted`
 *   step first stops the automation's live run (and its delay timer). `ignored_already_running`
 *   and `skipped_conditions_failed` change nothing.
 * - Under A-ORD-2 a run executes its actions inline right after the step that started or
 *   resumed it, before any other event is dispatched. The model walks the IR actions the
 *   same way: it skips non-`delay` actions and zero `delay` actions (R-18, verified from
 *   HA source: a zero `delay` neither waits nor yields) and stops at the first `delay`
 *   greater than 0, recording the timer as due at `step.time + duration`. With no such
 *   `delay` left the
 *   run finishes during that same dispatch, so it is not live at any later step.
 * - A `timer` step is a `for:` wait expiry exactly when the next step is an `automation`
 *   step with `causedByStep` equal to it (the wait's `handleFire` emits that step at once;
 *   no other path gives an automation step a timer step as its cause). Every other
 *   `timer` step is a `delay` timer firing, and it resumes one run.
 * - Which run: timers fire at their due time, and timers due at the same instant fire in
 *   the order they were scheduled (queue key `(time, seq)`, A-ORD (b)). A delay is
 *   scheduled during the dispatch of the step that started or resumed its run, and those
 *   dispatches happen in trace order, so scheduling order is the order of those steps'
 *   indexes. The model resumes the run whose pending delay is due at `step.time` with the
 *   smallest such index.
 */
interface RunModel {
  /** Processes the trace from where it stopped last time. Returns a model error, if any. */
  feed(trace: readonly TraceStep[], observe?: AutomationStepObserver): string | undefined;
  /** Live runs in ascending automation index order. */
  live(): ModelRun[];
}

function createRunModel(ir: IR): RunModel {
  const indexById = new Map<string, number>();
  ir.automations.forEach((a, i) => indexById.set(a.id, i));
  const live: Array<ModelRun | undefined> = ir.automations.map(() => undefined);
  let next = 0;

  /**
   * Executes actions inline from `run.actionIndex` up to the first `delay` greater than 0
   * (A-ORD-2). A zero `delay` is passed over like any other action (R-18, verified from
   * HA source). The `> 0` check is written here, independent of the simulator's code.
   */
  function runInline(run: ModelRun, now: TimeMs, order: number): void {
    const actions = ir.automations[run.automationIndex]!.actions;
    while (run.actionIndex < actions.length) {
      const action = actions[run.actionIndex]!;
      run.actionIndex += 1;
      if (action.kind === "delay" && action.duration > 0) {
        run.pendingDelay = { at: now + action.duration, order };
        return;
      }
    }
    live[run.automationIndex] = undefined; // finished
  }

  function onAutomationStep(step: TraceStep & { cause: CausalLink }, observe?: AutomationStepObserver): string | undefined {
    const ai = indexById.get(step.cause.automationId);
    if (ai === undefined) return `step ${step.index}: automation id ${step.cause.automationId} is not in the IR`;
    const before = live[ai];
    observe?.(step, ai, before);
    switch (step.cause.runOutcome) {
      case "skipped_conditions_failed":
      case "ignored_already_running":
        return undefined;
      case "started":
        if (before !== undefined) {
          return `PB-5: step ${step.index} started ${step.cause.automationId} while its run from step ${before.startStep} was live`;
        }
        break;
      case "restarted":
        live[ai] = undefined; // the old run is stopped and its delay timer removed (R-16)
        break;
    }
    const run: ModelRun = { automationIndex: ai, startStep: step.index, actionIndex: 0 };
    live[ai] = run;
    runInline(run, step.time, step.index);
    return undefined;
  }

  function onDelayTimer(step: TraceStep): string | undefined {
    let chosen: ModelRun | undefined;
    for (const run of live) {
      const d = run?.pendingDelay;
      if (run === undefined || d === undefined || d.at !== step.time) continue;
      if (chosen === undefined || d.order < chosen.pendingDelay!.order) chosen = run;
    }
    if (chosen === undefined) return `model: delay timer step ${step.index} at ${step.time} matches no pending delay`;
    delete chosen.pendingDelay;
    runInline(chosen, step.time, step.index);
    return undefined;
  }

  return {
    feed(trace, observe) {
      for (; next < trace.length; next += 1) {
        const step = trace[next]!;
        if (step.channel === "automation") {
          if (step.cause === undefined) return `step ${step.index}: automation step without cause`;
          const error = onAutomationStep({ ...step, cause: step.cause }, observe);
          if (error !== undefined) return error;
        } else if (step.channel === "timer") {
          const after = trace[next + 1];
          const isWaitExpiry = after?.channel === "automation" && after.cause?.causedByStep === step.index;
          if (!isWaitExpiry) {
            const error = onDelayTimer(step);
            if (error !== undefined) return error;
          }
        }
      }
      next = trace.length;
      return undefined;
    },
    live() {
      return live.filter((r): r is ModelRun => r !== undefined);
    },
  };
}

/**
 * Checks `snapshot().activeRuns` at a command boundary: at most one run per automation
 * (PB-5), and the same live runs as the model, each waiting on a pending `delay` timer
 * with the model's due time (between commands a live run is always waiting, A-ORD-2).
 */
function checkAgainstSnapshot(ir: IR, model: RunModel, snap: SimSnapshot, seed: number, context: string): void {
  const ids = snap.activeRuns.map((r) => r.automationId);
  expect(new Set(ids).size, simSeedMessage(seed, `PB-5: two active runs for one automation ${context}: ${JSON.stringify(ids)}`)).toBe(
    ids.length,
  );
  const modelRuns = model.live();
  const modelIds = modelRuns.map((r) => ir.automations[r.automationIndex]!.id);
  expect(ids, simSeedMessage(seed, `activeRuns differ from the run model ${context}`)).toEqual(modelIds);
  modelRuns.forEach((m, i) => {
    const active = snap.activeRuns[i]!;
    const where = `${context}, automation ${active.automationId}`;
    expect(active.actionIndex, simSeedMessage(seed, `actionIndex ${where}`)).toBe(m.actionIndex);
    const timer = snap.pendingTimers.find((t) => t.id === active.waitingOnTimer);
    expect(
      timer === undefined ? "no pending timer" : `${timer.kind} at ${timer.at} owned by ${timer.owner}`,
      simSeedMessage(seed, `delay timer ${where}`),
    ).toBe(`delay at ${m.pendingDelay?.at ?? "none"} owned by ${active.automationId}`);
  });
}

/** Counts of `automation` step outcomes seen by a check, for non-vacuity assertions. */
type OutcomeCounts = Record<CausalLink["runOutcome"], number>;

/**
 * Called at every command boundary after the model check: `before` is the snapshot
 * taken before the first command (`commandIndex` -1), then once after each `apply`.
 */
type BoundaryHook = (sim: Simulator, snap: SimSnapshot, commandIndex: number) => void;

/**
 * Applies `commands` in order. After every `apply` (so for every command prefix) it feeds
 * the new trace steps to the run model with `observe`, then compares the model with
 * `snapshot()`, then calls `atBoundary` if given. Stops after a runaway, as `simulate`
 * does. Generated commands are valid, so `apply` must not fail.
 */
function runWithModel(
  house: Pick<GeneratedHouse, "ir" | "layout" | "initialStates">,
  commands: readonly EnvCommand[],
  seed: number,
  observe: AutomationStepObserver,
  environment?: EnvironmentPort,
  atBoundary?: BoundaryHook,
): void {
  const sim = makeSim(house, seed, environment);
  if (sim === undefined) return;
  const model = createRunModel(house.ir);
  const first = sim.snapshot();
  checkAgainstSnapshot(house.ir, model, first, seed, "before the first command");
  atBoundary?.(sim, first, -1);
  for (let i = 0; i < commands.length; i += 1) {
    const cmd = commands[i]!;
    const res = sim.apply(cmd);
    const context = `after command ${i} ${JSON.stringify(cmd)}`;
    expect(res.ok ? "ok" : JSON.stringify(res.error), simSeedMessage(seed, `apply ${context}`)).toBe("ok");
    const modelError = model.feed(sim.trace, observe);
    expect(modelError, simSeedMessage(seed, context)).toBeUndefined();
    const snap = sim.snapshot();
    checkAgainstSnapshot(house.ir, model, snap, seed, context);
    atBoundary?.(sim, snap, i);
    if (!res.ok || res.outcome.kind === "runaway") break;
  }
}

// ===========================================================================
// Property 3: `single` mode (PB-5)
// ===========================================================================

/**
 * Observer for Property 3: for an effective-single automation, `started` only with no
 * live run and `ignored_already_running` only with one.
 */
function singleModeObserver(ir: IR, seed: number, counts?: OutcomeCounts): AutomationStepObserver {
  return (step, ai, liveBefore) => {
    if (counts !== undefined) counts[step.cause.runOutcome] += 1;
    const automation = ir.automations[ai]!;
    if (!isEffectiveSingle(automation)) return;
    const where = `step ${step.index} at ${step.time}, ${automation.id} (mode ${automation.mode})`;
    if (step.cause.runOutcome === "started") {
      expect(
        liveBefore === undefined ? "no live run" : `live run from step ${liveBefore.startStep}`,
        simSeedMessage(seed, `PB-5: started ${where}`),
      ).toBe("no live run");
    }
    if (step.cause.runOutcome === "ignored_already_running") {
      expect(liveBefore !== undefined, simSeedMessage(seed, `R-15: ignored_already_running with no live run, ${where}`)).toBe(true);
    }
  };
}

function zeroCounts(): OutcomeCounts {
  return { started: 0, ignored_already_running: 0, restarted: 0, skipped_conditions_failed: 0 };
}

describe("Property 3: single mode (PB-5)", () => {
  /** **Validates: Requirements 9.2, 9.6** */
  it("at most one active run per automation; single (and R-19 queued/parallel) starts only with no live run and ignores only with one (no environment port)", () => {
    fc.assert(
      fc.property(houseWithCommandsArb(), simSeedArb, ({ house, commands }, seed) => {
        runWithModel(house, commands, seed, singleModeObserver(house.ir, seed));
      }),
      fcConfig,
    );
  });

  /** **Validates: Requirements 9.2, 9.6** */
  it("at most one active run per automation; single (and R-19 queued/parallel) starts only with no live run and ignores only with one (stub environment port)", () => {
    fc.assert(
      fc.property(houseWithCommandsArb(), simSeedArb, ({ house, commands }, seed) => {
        // A fresh stub per simulator: the stub keeps per-run state.
        runWithModel(house, commands, seed, singleModeObserver(house.ir, seed), stubPortFor(house));
      }),
      fcConfig,
    );
  });

  // Non-vacuity: the checker above sees both outcomes on the S2 shape (motion on t0,
  // off t3, on t7, delay 10 s), and a re-trigger after the run finished starts again.
  const MOTION = "binary_sensor.hall_motion";
  const LIGHT = "light.hall";
  const layout: Layout = {
    areas: [
      { id: "hall", name: "Hall", lights: [{ entityId: LIGHT, contributionLux: 350 }], luxSensors: [], motionSensors: [MOTION], doors: [] },
    ],
  };
  const s2Commands: EnvCommand[] = [
    { kind: "Motion", area: "hall", on: true },
    { kind: "Advance", deltaMs: 3_000 },
    { kind: "Motion", area: "hall", on: false },
    { kind: "Advance", deltaMs: 4_000 },
    { kind: "Motion", area: "hall", on: true },
    { kind: "Advance", deltaMs: 20_000 },
    { kind: "Motion", area: "hall", on: false },
    { kind: "Motion", area: "hall", on: true },
  ];

  for (const mode of ["single", "queued", "parallel"] as const) {
    it(`R-15, R-19: the S2 shape under ${mode} gives started, ignored_already_running, then started after the run ended`, () => {
      const seed = 11;
      const ir: IR = {
        automations: [
          {
            id: "hall_motion_light",
            mode,
            ...(mode !== "single" ? { modeApproximated: true } : {}),
            triggers: [{ kind: "state", entityIds: [MOTION], to: ["on"] }],
            conditions: [],
            actions: [
              { kind: "service", service: "light.turn_on", entityIds: [LIGHT] },
              { kind: "delay", duration: 10_000 },
              { kind: "service", service: "light.turn_off", entityIds: [LIGHT] },
            ],
          },
        ],
        coverage: { supported: 3, total: 3, unsupported: [] },
        diagnostics: [],
      };
      const counts = zeroCounts();
      runWithModel({ ir, layout, initialStates: {} }, s2Commands, seed, singleModeObserver(ir, seed, counts));
      expect(counts, simSeedMessage(seed, "outcome counts")).toEqual({
        started: 2,
        ignored_already_running: 1,
        restarted: 0,
        skipped_conditions_failed: 0,
      });
    });
  }
});

// ===========================================================================
// Property 4: `restart` cancels the old run (PB-6)
// ===========================================================================
//
// R-16 is Verified from HA docs; R-17 (a stopped run executes no further action) is
// Inferred. Both are checked here as simulator behaviour, not as HA facts.
//
// How "the old run's delay timer is absent right after the restart" is checked:
// a restart happens inside one `apply`, so the earliest point where `snapshot()` can be
// read is the boundary after that command. At that boundary:
// - Known timer id. If the old run was already live at the previous boundary, that
//   snapshot gives its `runId` and its `waitingOnTimer` id. If no `timer` step with that
//   id appears between the previous boundary and the restart step, that timer is still
//   the old run's pending delay at the restart. Then the id must be absent from
//   `pendingTimers`, and no later `timer` step may carry it (it never fires). The
//   `runId` must be absent from `activeRuns`.
// - Id-independent check. A run that started and was restarted within one command
//   (or that rescheduled its delay before the restart) has a timer id no snapshot ever
//   showed. For those, every pending `delay` timer at the boundary must be the
//   `waitingOnTimer` of an active run: a delay timer left behind by a stopped run has
//   no active run and is reported. A left-behind timer that fires before the boundary
//   is a `delay` timer step the run model cannot attribute to a live run with a
//   pending delay at that time, so `runWithModel` reports it, or the model's actionIndex
//   and due time drift from `snapshot()` at the boundary.
// PB-6 itself: every `state` step whose `cause.causedByStep` is the old run's
// automation step has time <= t (design.md) and an index before the restart step
// (Requirement 9.4, no further action from the stopped run).

/** Counts for the non-vacuity assertions and the report printed after each property. */
interface RestartStats {
  /** Houses (property runs) with at least one restart. */
  housesWithRestart: number;
  /** `restarted` steps checked. */
  restarts: number;
  /** Restarts whose old timer id was known from a snapshot, so the id checks applied. */
  knownTimerIds: number;
  /** Command boundaries after a command with a restart, where the timer checks ran. */
  boundariesChecked: number;
}

function zeroRestartStats(): RestartStats {
  return { housesWithRestart: 0, restarts: 0, knownTimerIds: 0, boundariesChecked: 0 };
}

interface RestartRecord {
  restartStep: number;
  time: TimeMs;
  automationId: string;
  /** The old run's `automation` step (`started` or `restarted`). */
  oldStartStep: number;
  oldRunId?: number;
  oldTimerId?: string;
}

/** Builds the observer and boundary hook for one simulator run of Property 4. */
function restartChecker(seed: number, stats: RestartStats): { observe: AutomationStepObserver; atBoundary: BoundaryHook } {
  const byOldStart = new Map<number, RestartRecord>();
  const stoppedTimerIds = new Map<string, RestartRecord>();
  let pending: RestartRecord[] = [];
  let sawRestart = false;
  let prevLen = 0;
  let prevRuns = new Map<string, { runId: number; timerId?: string }>();

  const observe: AutomationStepObserver = (step, _ai, liveBefore) => {
    if (step.cause.runOutcome !== "restarted") return;
    const where = `restarted step ${step.index} at ${step.time}, ${step.cause.automationId}`;
    expect(liveBefore !== undefined, simSeedMessage(seed, `R-16: ${where} with no live run`)).toBe(true);
    if (liveBefore === undefined) return;
    const rec: RestartRecord = {
      restartStep: step.index,
      time: step.time,
      automationId: step.cause.automationId,
      oldStartStep: liveBefore.startStep,
    };
    byOldStart.set(rec.oldStartStep, rec);
    pending.push(rec);
    stats.restarts += 1;
    if (!sawRestart) stats.housesWithRestart += 1;
    sawRestart = true;
  };

  const atBoundary: BoundaryHook = (sim, snap, commandIndex) => {
    const trace = sim.trace;
    const context = `after command ${commandIndex}`;

    // Resolve the old run's run id and timer id where a snapshot showed them.
    for (const rec of pending) {
      const atPrev = rec.oldStartStep < prevLen ? prevRuns.get(rec.automationId) : undefined;
      if (atPrev === undefined) continue;
      rec.oldRunId = atPrev.runId;
      const tid = atPrev.timerId;
      if (tid === undefined) continue;
      const firedBefore = trace
        .slice(prevLen, rec.restartStep)
        .some((s) => s.channel === "timer" && s.event.kind === "TimerFired" && s.event.id === tid);
      if (firedBefore) continue;
      rec.oldTimerId = tid;
      stoppedTimerIds.set(tid, rec);
      stats.knownTimerIds += 1;
    }

    // The old run's delay timer is absent right after the restart.
    if (pending.length > 0) {
      stats.boundariesChecked += 1;
      for (const rec of pending) {
        const where = `${context}: restart of ${rec.automationId} at step ${rec.restartStep} (old run from step ${rec.oldStartStep})`;
        if (rec.oldTimerId !== undefined) {
          const id = rec.oldTimerId;
          expect(
            snap.pendingTimers.filter((t) => t.id === id),
            simSeedMessage(seed, `PB-6 / R-16: old delay timer ${id} still pending ${where}`),
          ).toEqual([]);
        }
        if (rec.oldRunId !== undefined) {
          const runId = rec.oldRunId;
          expect(
            snap.activeRuns.filter((r) => r.runId === runId),
            simSeedMessage(seed, `PB-6 / R-16: old run ${runId} still active ${where}`),
          ).toEqual([]);
        }
      }
      const waitedOn = new Set(snap.activeRuns.map((r) => r.waitingOnTimer));
      const orphans = snap.pendingTimers.filter((t) => t.kind === "delay" && !waitedOn.has(t.id));
      expect(orphans, simSeedMessage(seed, `PB-6 / R-16: delay timers with no active run ${context}`)).toEqual([]);
    }

    // PB-6: no action from a stopped run after its restart, and its timer never fires.
    for (let i = prevLen; i < trace.length; i += 1) {
      const step = trace[i]!;
      if (step.channel === "state" && step.cause?.causedByStep !== undefined) {
        const rec = byOldStart.get(step.cause.causedByStep);
        if (rec !== undefined) {
          const where = `${context}: state step ${step.index} at ${step.time} caused by old run step ${rec.oldStartStep}, restarted at step ${rec.restartStep} at ${rec.time}`;
          expect(step.time <= rec.time, simSeedMessage(seed, `PB-6: time > t, ${where}`)).toBe(true);
          expect(step.index < rec.restartStep, simSeedMessage(seed, `PB-6 / R-17: after the restart step, ${where}`)).toBe(true);
        }
      }
      if (step.channel === "timer" && step.event.kind === "TimerFired") {
        const rec = stoppedTimerIds.get(step.event.id);
        expect(
          rec === undefined ? "not a stopped run's timer" : `old delay timer of ${rec.automationId}, restarted at step ${rec.restartStep}`,
          simSeedMessage(seed, `PB-6 / R-16: timer step ${step.index} at ${step.time} (${step.event.id}) ${context}`),
        ).toBe("not a stopped run's timer");
      }
    }

    pending = [];
    prevLen = trace.length;
    prevRuns = new Map(
      snap.activeRuns.map((r) => [
        r.automationId,
        r.waitingOnTimer !== undefined ? { runId: r.runId, timerId: r.waitingOnTimer } : { runId: r.runId },
      ]),
    );
  };

  return { observe, atBoundary };
}

/** 2 min: longer than the 1 s, 5 s and 30 s `Advance` steps, so a run usually outlives a few commands. */
const BIAS_DELAY_MS = 120_000;

/**
 * Biases a generated house towards restarts: every automation gets `mode: restart` and no
 * conditions (a failing condition never restarts, R-14; that case is Property 14), an
 * extra `state` trigger with neither `from` nor `to` on the first motion sensor, so every
 * motion change re-triggers it, and a 2 min `delay` before its last action, so its run
 * stays live long enough to be re-triggered and still has an action left to (not) execute. The generated actions,
 * including other `delay` values such as 0 (R-18, verified from HA source: no wait, no
 * yield), stay in place. Entity pools and
 * opaque triggers are unchanged, so the generated commands stay valid.
 */
function forceRestart(house: GeneratedHouse): GeneratedHouse {
  let added = 0;
  let removed = 0;
  const motion = house.pools.motionSensors[0]!; // every generated area has a motion sensor
  const automations = house.ir.automations.map((a): Automation => {
    const actions = [...a.actions.slice(0, -1), { kind: "delay" as const, duration: BIAS_DELAY_MS }, a.actions[a.actions.length - 1]!];
    added += 1;
    removed += a.conditions.length;
    // R-06: neither `from` nor `to` matches every change of the motion sensor.
    const triggers = [...a.triggers, { kind: "state" as const, entityIds: [motion] }];
    added += 1;
    const next: Automation = { ...a, mode: "restart", triggers, conditions: [], actions };
    delete next.modeApproximated;
    return next;
  });
  // Coverage is not read by the simulator; it is kept consistent with the changed IR.
  // Opaque conditions are dropped too, so their coverage items go with them.
  const unsupported = house.ir.coverage.unsupported.filter((u) => u.reason !== "opaque condition");
  const total = house.ir.coverage.total + added - removed;
  const coverage = { supported: Math.max(0, total - unsupported.length), total, unsupported };
  return { ...house, ir: { ...house.ir, automations, coverage } };
}

/** 20 commands, the explorer's default `maxCommands` (03 §3.4), to give re-triggers room. */
const restartHouseWithCommandsArb = houseWithCommandsArb({}, { maxLength: 20 }).map(({ house, commands }) => ({
  house: forceRestart(house),
  commands,
}));

function reportStats(label: string, stats: RestartStats): void {
  console.info(
    `Property 4 (${label}): ${stats.restarts} restarts checked in ${stats.housesWithRestart} houses; ` +
      `${stats.knownTimerIds} with a known old timer id; ${stats.boundariesChecked} boundaries checked`,
  );
}

describe("Property 4: restart cancels the old run (PB-6)", () => {
  for (const withPort of [false, true]) {
    const label = withPort ? "stub environment port" : "no environment port";
    /** **Validates: Requirements 9.3, 9.4** */
    it(`after a restart at t the old run writes nothing later and its delay timer is gone (${label})`, () => {
      const stats = zeroRestartStats();
      fc.assert(
        fc.property(restartHouseWithCommandsArb, simSeedArb, ({ house, commands }, seed) => {
          const { observe, atBoundary } = restartChecker(seed, stats);
          // A fresh stub per simulator: the stub keeps per-run state.
          runWithModel(house, commands, seed, observe, withPort ? stubPortFor(house) : undefined, atBoundary);
        }),
        fcConfig,
      );
      // The stats are logged only. How many restarts a random run produces depends on
      // fast-check's seed, so no minimum is asserted here. The checker's restart path with
      // a known old timer id is covered deterministically by the fixed S2 test below
      // ("R-16, R-17: the S2 shape under restart ...", restarts 1, knownTimerIds 1).
      reportStats(label, stats);
    });
  }

  // Non-vacuity of the checker on the S2 shape under restart: motion on t0, off t3,
  // on t7 restarts the run, whose 10 s delay timer from t0 is known from the boundary.
  it("R-16, R-17: the S2 shape under restart gives one restart whose old timer id is checked", () => {
    const seed = 11;
    const MOTION = "binary_sensor.hall_motion";
    const LIGHT = "light.hall";
    const layout: Layout = {
      areas: [
        { id: "hall", name: "Hall", lights: [{ entityId: LIGHT, contributionLux: 350 }], luxSensors: [], motionSensors: [MOTION], doors: [] },
      ],
    };
    const ir: IR = {
      automations: [
        {
          id: "hall_motion_light",
          mode: "restart",
          triggers: [{ kind: "state", entityIds: [MOTION], to: ["on"] }],
          conditions: [],
          actions: [
            { kind: "service", service: "light.turn_on", entityIds: [LIGHT] },
            { kind: "delay", duration: 10_000 },
            { kind: "service", service: "light.turn_off", entityIds: [LIGHT] },
          ],
        },
      ],
      coverage: { supported: 3, total: 3, unsupported: [] },
      diagnostics: [],
    };
    const commands: EnvCommand[] = [
      { kind: "Motion", area: "hall", on: true },
      { kind: "Advance", deltaMs: 3_000 },
      { kind: "Motion", area: "hall", on: false },
      { kind: "Advance", deltaMs: 4_000 },
      { kind: "Motion", area: "hall", on: true },
      { kind: "Advance", deltaMs: 20_000 },
    ];
    const stats = zeroRestartStats();
    const { observe, atBoundary } = restartChecker(seed, stats);
    runWithModel({ ir, layout, initialStates: {} }, commands, seed, observe, undefined, atBoundary);
    expect(stats, simSeedMessage(seed, "restart stats")).toEqual({
      housesWithRestart: 1,
      restarts: 1,
      knownTimerIds: 1,
      boundariesChecked: 1,
    });
  });
});

// ===========================================================================
// Property 14: condition before mode (R-14)
// ===========================================================================
//
// R-14 is Verified (HA source): conditions are checked before the mode, so under
// `restart` a failing condition is `skipped_conditions_failed` and leaves the live run
// and its pending `delay` timer in place (S5 expectation). Checked here as simulator
// behaviour; S5 against real HA is a separate harness result.
//
// Outcome check, at every `automation` step of a `restart` automation: the house is
// biased so condition 0 is a `state` leaf, which is evaluated and recorded first. If its
// recorded result failed, the outcome must be `skipped_conditions_failed` (never
// `restarted` or `ignored_already_running`). When it is the only condition, the outcome is
// fully determined: failed gives `skipped_conditions_failed`, passed gives `restarted`
// with a live run and `started` without one.
//
// How "the delay timer is left in place" is checked, for a skip while a run is live:
// - Known timer id. If the run was live at the previous boundary, that snapshot gives its
//   `runId`, `actionIndex` and `waitingOnTimer`. If no `timer` step with that id appears
//   between the previous boundary and the skip, that timer was the pending delay at the
//   skip. From then on, at every boundary until the timer fires or a `restarted` step of
//   the automation appears: the same timer id is pending as a `delay` at the same due
//   time and owner, and the automation's active run is the same `runId` at the same
//   `actionIndex`, waiting on that id.
// - When that timer fires (in the trace after the skip), the old run continues: the
//   simulator resumes only a live run waiting on that id (anything else is
//   `internal_invariant`, which fails `apply`), and at that boundary the run is either
//   gone (finished, or restarted later) or still active with a larger `actionIndex`.
// - Unknown timer id (the run started, or rescheduled its delay, within the same
//   command). The run model in `runWithModel` keeps the run live with its pending delay
//   after a skip, and `checkAgainstSnapshot` compares it with `snapshot()`; a run or
//   delay timer removed by the skip makes them differ.

/** The condition placed first on every automation, plus whether its generated conditions follow it. */
interface ConditionBias {
  entityId: string;
  state: string[];
  keepGenerated: boolean;
}

/**
 * Condition 0 for one automation: mostly `state <first motion sensor> is on`, which fails
 * at every motion-off re-trigger from `forceRestart`'s extra trigger while the run started
 * by motion on is still in its 2 min delay; otherwise one state of any state entity
 * (doors, lights, switches, locks, persons), which commands and actions toggle.
 */
function conditionBiasArb(house: GeneratedHouse): fc.Arbitrary<ConditionBias> {
  const motion = house.pools.motionSensors[0]!;
  const onMotion = fc.constant<{ entityId: string; state: string[] }>({ entityId: motion, state: ["on"] });
  const anyEntity = fc
    .constantFrom(...house.pools.stateEntities)
    .chain((entityId) => fc.constantFrom(...statesFor(entityId)).map((s) => ({ entityId, state: [s] })));
  return fc
    .record({
      leaf: fc.oneof({ arbitrary: onMotion, weight: 3 }, { arbitrary: anyEntity, weight: 2 }),
      keepGenerated: fc.boolean(),
    })
    .map(({ leaf, keepGenerated }) => ({ ...leaf, keepGenerated }));
}

function countOpaqueConditions(conditions: readonly Condition[]): number {
  let n = 0;
  for (const c of conditions) {
    if (c.kind === "opaque") n += 1;
    else if (c.kind === "and" || c.kind === "or" || c.kind === "not") n += countOpaqueConditions(c.conditions);
  }
  return n;
}

/**
 * `forceRestart` (all `restart`, an extra motion trigger, a 2 min delay before the last
 * action), then condition 0 from `biases[i]`, followed by the generated conditions when
 * `keepGenerated` is set. Entity pools and opaque triggers are unchanged, so the generated
 * commands stay valid.
 */
function forceRestartWithCondition(house: GeneratedHouse, biases: readonly ConditionBias[]): GeneratedHouse {
  const restarted = forceRestart(house);
  let added = 0;
  const opaqueItems: CoverageItem[] = [];
  const automations = restarted.ir.automations.map((a, i): Automation => {
    const bias = biases[i]!;
    const kept = bias.keepGenerated ? house.ir.automations[i]!.conditions : [];
    const conditions: Condition[] = [{ kind: "state", entityId: bias.entityId, state: bias.state }, ...kept];
    added += conditions.length;
    for (let k = 0; k < countOpaqueConditions(kept); k += 1) opaqueItems.push({ automationId: a.id, reason: "opaque condition" });
    return { ...a, conditions };
  });
  // Coverage is not read by the simulator; it is kept consistent with the changed IR.
  const unsupported = [...restarted.ir.coverage.unsupported, ...opaqueItems];
  const total = restarted.ir.coverage.total + added;
  const coverage = { supported: Math.max(0, total - unsupported.length), total, unsupported };
  return { ...restarted, ir: { ...restarted.ir, automations, coverage } };
}

/**
 * Up to 20 commands, as for Property 4, biased towards motion changes in the first area
 * (whose motion sensor carries the extra trigger and the usual condition 0) and towards
 * `Advance` steps shorter than the 2 min bias delay, so a run is often still in its delay
 * at a motion-off re-trigger. Every command is valid against the house: the first area
 * exists, and 1 s, 5 s and 30 s are in the explorer's `Advance` set.
 */
function conditionCommandsArb(house: GeneratedHouse): fc.Arbitrary<EnvCommand[]> {
  const area = house.pools.areaIds[0]!; // layout order, so its motion sensor is pools.motionSensors[0]
  const motion = fc.boolean().map((on): EnvCommand => ({ kind: "Motion", area, on }));
  const shortAdvance = fc.constantFrom(1_000, 5_000, 30_000).map((deltaMs): EnvCommand => ({ kind: "Advance", deltaMs }));
  return fc.array(
    fc.oneof(
      { arbitrary: commandsArb(house, { minLength: 1, maxLength: 1 }).map((c) => c[0]!), weight: 2 },
      { arbitrary: motion, weight: 1 },
      { arbitrary: shortAdvance, weight: 1 },
    ),
    { maxLength: 20 },
  );
}

const conditionRestartHouseWithCommandsArb = houseArb().chain((house) =>
  fc
    .tuple(
      fc.array(conditionBiasArb(house), { minLength: house.ir.automations.length, maxLength: house.ir.automations.length }),
      conditionCommandsArb(house),
    )
    .map(([biases, commands]) => ({ house: forceRestartWithCondition(house, biases), commands })),
);

/** Counts for the non-vacuity assertions and the report printed after each property. */
interface SkipStats {
  /** `automation` steps of `restart` automations whose outcome was checked. */
  outcomeChecks: number;
  /** Houses (property runs) with at least one failing-condition re-trigger with a live run. */
  housesWithSkip: number;
  /** `skipped_conditions_failed` steps of a `restart` automation with a live run. */
  skipsWithLiveRun: number;
  /** Of those, skips whose pending delay timer id was known from the previous snapshot. */
  knownTimerIds: number;
  /** Known-id skips whose timer was still in place at the next boundary. */
  inPlaceAtNextBoundary: number;
  /** Boundaries where a watched timer was checked in place (all boundaries until it ends). */
  inPlaceBoundaryChecks: number;
  /** Watched timers that later fired, with the old run continuing. */
  firedAndResumed: number;
  /** Watched timers whose run was later restarted by a passing re-trigger (Property 4's case). */
  endedByRestart: number;
  /** Watched timers still pending after the last command. */
  pendingAtEnd: number;
}

function zeroSkipStats(): SkipStats {
  return {
    outcomeChecks: 0,
    housesWithSkip: 0,
    skipsWithLiveRun: 0,
    knownTimerIds: 0,
    inPlaceAtNextBoundary: 0,
    inPlaceBoundaryChecks: 0,
    firedAndResumed: 0,
    endedByRestart: 0,
    pendingAtEnd: 0,
  };
}

/** A pending delay timer left in place by a skip, followed across boundaries until it ends. */
interface TimerWatch {
  automationId: string;
  runId: number;
  timerId: string;
  at: TimeMs;
  actionIndex: number;
  /** The skip that started the watch. */
  skipStep: number;
  /** Next trace index to scan for this timer firing or a restart of the automation. */
  scanFrom: number;
  /** Known-id skips not yet counted in `inPlaceAtNextBoundary`. */
  newSkips: number;
}

/** Builds the observer, boundary hook and end-of-run hook for one simulator run of Property 14. */
function conditionBeforeModeChecker(
  ir: IR,
  seed: number,
  stats: SkipStats,
): { observe: AutomationStepObserver; atBoundary: BoundaryHook; finish: () => void } {
  let pending: Array<{ skipStep: number; time: TimeMs; automationId: string; oldStartStep: number }> = [];
  const watched = new Map<string, TimerWatch>();
  let sawSkip = false;
  let prevLen = 0;
  let prevRuns = new Map<string, SimSnapshot["activeRuns"][number]>();
  let prevTimers = new Map<string, SimSnapshot["pendingTimers"][number]>();

  const observe: AutomationStepObserver = (step, ai, liveBefore) => {
    const automation = ir.automations[ai]!;
    if (automation.mode !== "restart") return;
    const outcome = step.cause.runOutcome;
    const where = `step ${step.index} at ${step.time}, ${automation.id} (${liveBefore === undefined ? "no live run" : `live run from step ${liveBefore.startStep}`})`;
    const first = step.cause.conditions[0];
    expect(first !== undefined, simSeedMessage(seed, `no result recorded for condition 0, ${where}`)).toBe(true);
    if (first === undefined) return;
    stats.outcomeChecks += 1;
    expect(outcome, simSeedMessage(seed, `R-14 / 9.1: restart gave ignored_already_running, ${where}`)).not.toBe("ignored_already_running");
    if (!first.passed) {
      expect(outcome, simSeedMessage(seed, `R-14 / 9.5: condition 0 failed (${first.description}), ${where}`)).toBe(
        "skipped_conditions_failed",
      );
    }
    if (automation.conditions.length === 1) {
      const expected = !first.passed ? "skipped_conditions_failed" : liveBefore !== undefined ? "restarted" : "started";
      expect(outcome, simSeedMessage(seed, `R-14: only condition ${first.description} passed=${first.passed}, ${where}`)).toBe(expected);
    }
    if (outcome !== "skipped_conditions_failed" || liveBefore === undefined) return;
    pending.push({ skipStep: step.index, time: step.time, automationId: automation.id, oldStartStep: liveBefore.startStep });
    stats.skipsWithLiveRun += 1;
    if (!sawSkip) stats.housesWithSkip += 1;
    sawSkip = true;
  };

  const atBoundary: BoundaryHook = (sim, snap, commandIndex) => {
    const trace = sim.trace;
    const context = `after command ${commandIndex}`;

    // Resolve the live run's delay timer id where the previous snapshot showed it.
    for (const rec of pending) {
      const atPrev = rec.oldStartStep < prevLen ? prevRuns.get(rec.automationId) : undefined;
      const tid = atPrev?.waitingOnTimer;
      if (atPrev === undefined || tid === undefined) continue;
      const firedBefore = trace
        .slice(prevLen, rec.skipStep)
        .some((s) => s.channel === "timer" && s.event.kind === "TimerFired" && s.event.id === tid);
      if (firedBefore) continue; // the run rescheduled its delay; the timer id is unknown
      stats.knownTimerIds += 1;
      const existing = watched.get(tid);
      if (existing !== undefined) {
        existing.newSkips += 1; // an earlier skip of the same run already watches this timer
        continue;
      }
      const timer = prevTimers.get(tid);
      expect(timer !== undefined, simSeedMessage(seed, `${context}: timer ${tid} of run ${atPrev.runId} missing from the previous snapshot`)).toBe(
        true,
      );
      if (timer === undefined) continue;
      watched.set(tid, {
        automationId: rec.automationId,
        runId: atPrev.runId,
        timerId: tid,
        at: timer.at,
        actionIndex: atPrev.actionIndex,
        skipStep: rec.skipStep,
        scanFrom: rec.skipStep + 1,
        newSkips: 1,
      });
    }

    for (const [tid, w] of watched) {
      const where = `${context}: delay timer ${tid} of ${w.automationId} run ${w.runId}, left by the skip at step ${w.skipStep}`;
      let end: "fired" | "restarted" | undefined;
      for (let i = w.scanFrom; i < trace.length && end === undefined; i += 1) {
        const s = trace[i]!;
        if (s.channel === "timer" && s.event.kind === "TimerFired" && s.event.id === tid) end = "fired";
        else if (s.channel === "automation" && s.cause?.automationId === w.automationId && s.cause.runOutcome === "restarted") end = "restarted";
      }
      if (end === "restarted") {
        stats.endedByRestart += 1;
        watched.delete(tid);
        continue;
      }
      if (end === "fired") {
        const run = snap.activeRuns.find((r) => r.runId === w.runId);
        expect(
          run === undefined || run.actionIndex > w.actionIndex,
          simSeedMessage(seed, `R-14 / 9.5: old run did not continue after its timer fired, ${where} (actionIndex ${run?.actionIndex} vs ${w.actionIndex})`),
        ).toBe(true);
        stats.firedAndResumed += 1;
        watched.delete(tid);
        continue;
      }
      const timer = snap.pendingTimers.find((t) => t.id === tid);
      expect(
        timer === undefined ? "absent" : `${timer.kind} at ${timer.at} owned by ${timer.owner}`,
        simSeedMessage(seed, `R-14 / 9.5: delay timer not left in place, ${where}`),
      ).toBe(`delay at ${w.at} owned by ${w.automationId}`);
      const run = snap.activeRuns.find((r) => r.automationId === w.automationId);
      expect(
        run === undefined ? "no active run" : `run ${run.runId} at action ${run.actionIndex} waiting on ${run.waitingOnTimer ?? "nothing"}`,
        simSeedMessage(seed, `R-14 / 9.5: live run not left in place, ${where}`),
      ).toBe(`run ${w.runId} at action ${w.actionIndex} waiting on ${tid}`);
      stats.inPlaceBoundaryChecks += 1;
      stats.inPlaceAtNextBoundary += w.newSkips;
      w.newSkips = 0;
      w.scanFrom = trace.length;
    }

    pending = [];
    prevLen = trace.length;
    prevRuns = new Map(snap.activeRuns.map((r) => [r.automationId, r]));
    prevTimers = new Map(snap.pendingTimers.map((t) => [t.id, t]));
  };

  const finish = (): void => {
    stats.pendingAtEnd += watched.size;
  };

  return { observe, atBoundary, finish };
}

function reportSkipStats(label: string, stats: SkipStats): void {
  console.info(
    `Property 14 (${label}): ${stats.outcomeChecks} restart outcomes checked; ` +
      `${stats.skipsWithLiveRun} failing-condition re-triggers with a live run in ${stats.housesWithSkip} houses; ` +
      `${stats.knownTimerIds} with a known timer id, ${stats.inPlaceAtNextBoundary} in place at the next boundary ` +
      `(${stats.inPlaceBoundaryChecks} in-place boundary checks); watched timers: ${stats.firedAndResumed} fired and resumed, ` +
      `${stats.endedByRestart} ended by a later restart, ${stats.pendingAtEnd} still pending at the end`,
  );
}

describe("Property 14: condition before mode (R-14)", () => {
  for (const withPort of [false, true]) {
    const label = withPort ? "stub environment port" : "no environment port";
    /** **Validates: Requirements 9.1, 9.5** */
    it(`a restart automation whose condition fails at re-trigger records skipped_conditions_failed and leaves the delay timer in place (${label})`, () => {
      const stats = zeroSkipStats();
      fc.assert(
        fc.property(conditionRestartHouseWithCommandsArb, simSeedArb, ({ house, commands }, seed) => {
          const { observe, atBoundary, finish } = conditionBeforeModeChecker(house.ir, seed, stats);
          // A fresh stub per simulator: the stub keeps per-run state.
          runWithModel(house, commands, seed, observe, withPort ? stubPortFor(house) : undefined, atBoundary);
          finish();
        }),
        fcConfig,
      );
      // The stats are logged only. How many skips, in-place checks and fired-and-resumed
      // timers a random run produces depends on fast-check's seed, so no minimum is
      // asserted here. Each of these checker paths is covered deterministically by the
      // fixed S5 test below ("R-14: the S5 shape ..."): one skip with a live run, a known
      // timer id checked in place, and that delay timer firing with the old run resuming.
      reportSkipStats(label, stats);
    });
  }

  // Non-vacuity of the checker on the S5 shape: motion on t0 starts the run (10 s delay),
  // motion off t3 re-triggers it with `state motion is on` failing, and the delay timer
  // from t0 stays in place and fires at t10, when the old run turns the light off.
  it("R-14: the S5 shape gives one skip with a live run whose timer stays in place and later fires", () => {
    const seed = 11;
    const MOTION = "binary_sensor.hall_motion";
    const LIGHT = "light.hall";
    const layout: Layout = {
      areas: [
        { id: "hall", name: "Hall", lights: [{ entityId: LIGHT, contributionLux: 350 }], luxSensors: [], motionSensors: [MOTION], doors: [] },
      ],
    };
    const ir: IR = {
      automations: [
        {
          id: "hall_motion_light",
          mode: "restart",
          triggers: [{ kind: "state", entityIds: [MOTION] }],
          conditions: [{ kind: "state", entityId: MOTION, state: ["on"] }],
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
    const commands: EnvCommand[] = [
      { kind: "Motion", area: "hall", on: true },
      { kind: "Advance", deltaMs: 3_000 },
      { kind: "Motion", area: "hall", on: false },
      { kind: "Advance", deltaMs: 4_000 },
      { kind: "Advance", deltaMs: 20_000 },
    ];
    const stats = zeroSkipStats();
    const { observe, atBoundary, finish } = conditionBeforeModeChecker(ir, seed, stats);
    let trace: readonly TraceStep[] = [];
    // Snapshot at every boundary: index 0 is before the first command, index i + 1 after command i.
    const snaps: SimSnapshot[] = [];
    runWithModel({ ir, layout, initialStates: {} }, commands, seed, observe, undefined, (sim, snap, i) => {
      atBoundary(sim, snap, i);
      trace = sim.trace;
      snaps.push(snap);
    });
    finish();
    expect(stats, simSeedMessage(seed, "skip stats")).toEqual({
      outcomeChecks: 2,
      housesWithSkip: 1,
      skipsWithLiveRun: 1,
      knownTimerIds: 1,
      inPlaceAtNextBoundary: 1,
      inPlaceBoundaryChecks: 2,
      firedAndResumed: 1,
      endedByRestart: 0,
      pendingAtEnd: 0,
    });
    // The old run (started at the first automation step) turns the light off at t10.
    const start = trace.find((s) => s.channel === "automation")!;
    const off = trace.filter((s) => s.channel === "state" && s.cause?.causedByStep === start.index && s.time === 10_000);
    expect(off.length, simSeedMessage(seed, "light off at t10 from the original run")).toBe(1);

    // Fired-and-resumed path, asserted directly (this fixed test is the deterministic
    // coverage for it; the generated Property 14 runs only log how often they hit it).
    // After command 0 (motion on at t0) the run waits on its 10 s delay timer.
    const afterStart = snaps[1]!;
    expect(afterStart.activeRuns, simSeedMessage(seed, "one live run after motion on")).toHaveLength(1);
    const run = afterStart.activeRuns[0]!;
    const timerId = run.waitingOnTimer;
    expect(timerId, simSeedMessage(seed, "the live run waits on a delay timer")).toBeDefined();
    expect(afterStart.pendingTimers, simSeedMessage(seed, "the delay timer is pending for t10")).toEqual([
      { id: timerId, at: 10_000, kind: "delay", owner: "hall_motion_light" },
    ]);
    // Command 2 (motion off at t3) is skipped on the failing condition; after it and after
    // command 3 (t7) the same run still waits on the same timer at the same action.
    const skips = trace.filter((s) => s.channel === "automation" && s.cause?.runOutcome === "skipped_conditions_failed");
    expect(skips.map((s) => s.time), simSeedMessage(seed, "one skip at t3")).toEqual([3_000]);
    for (const k of [3, 4]) {
      expect(snaps[k]!.activeRuns, simSeedMessage(seed, `run left in place at boundary ${k}`)).toEqual([run]);
      expect(snaps[k]!.pendingTimers, simSeedMessage(seed, `timer left in place at boundary ${k}`)).toEqual(
        afterStart.pendingTimers,
      );
    }
    // The watched delay timer fires exactly once, at t10, and the old run resumes: its
    // next action (light off, caused by the original automation step) follows at once.
    const fired = trace.filter((s) => s.channel === "timer" && s.event.kind === "TimerFired" && s.event.id === timerId);
    expect(fired.map((s) => s.time), simSeedMessage(seed, `timer ${String(timerId)} fires once at t10`)).toEqual([10_000]);
    const resumed = trace[fired[0]!.index + 1];
    expect(
      resumed === undefined
        ? "no step"
        : `${resumed.channel} ${resumed.effect?.entityId ?? ""} ${resumed.effect?.old ?? ""}->${resumed.effect?.new ?? ""} by ${String(resumed.cause?.causedByStep)}`,
      simSeedMessage(seed, "the step after the timer is the old run's light off"),
    ).toBe(`state ${LIGHT} on->off by ${start.index}`);
    // The old run finished: no live run and no pending timer at the end.
    const last = snaps[snaps.length - 1]!;
    expect(last.activeRuns, simSeedMessage(seed, "the old run finished")).toEqual([]);
    expect(last.pendingTimers, simSeedMessage(seed, "no timer left")).toEqual([]);
  });
});

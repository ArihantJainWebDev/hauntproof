/**
 * The temporal simulator (M2): `createSimulator` and the event loop.
 * Source: .kiro/specs/temporal-simulator/design.md, "Component: Simulator (public API)",
 * "Data Models" and "Algorithmic Pseudocode".
 *
 * This file currently holds task 7.1 (input validation, bounds, the state store,
 * the `numeric_state` armed table, the trigger entity index and the simulator fields),
 * task 7.2 (`emit` and `commitWrite`), task 7.3 (`moveClock`, `drainInstant`,
 * `advanceTo`) and task 7.4 (`apply`, command validation, `finish`, `dispatch`,
 * `onEnvCommand` and the environment context), task 7.5 (`onStateChanged`, the
 * R-36 step order) and task 7.6 (`onTimerFired`, `handleFire`, `advanceRun` and the
 * runaway involvement list), and task 7.7 (the read-only accessors and `snapshot`).
 *
 * Where assumptions are isolated (none of them is a Home Assistant fact):
 * - A-ORD (a), immediate state application: `commitWrite` (task 7.2).
 * - A-ORD (b) and A-ORD-3: the injected `OrderingPolicy` (sim/ordering.ts). This file
 *   never compares `seq` values or reorders trigger matches itself.
 * - A-ORD-2, inline execution up to the first non-zero `delay` (a zero `delay`
 *   continues inline, R-18): `advanceRun` (task 7.6).
 * - R-16 and R-17, restart stops the live run and its delay timer: `handleFire`.
 * - R-36, the step order inside one StateChanged, and R-35, one `handleFire` call per
 *   matching trigger: `onStateChanged` (task 7.5).
 *
 * R-32 (a Home Assistant behaviour that is not modelled): there is no reload or
 * restart event, so `for:` waits and `delay` timers are never lost that way.
 *
 * Pure: no DOM, no network, no clock, no randomness, no exception handling, no sorting.
 */

import type { CausalLink, EnvCommand, IR, SimEvent, TimeMs, TraceStep } from "../types";
import { stepAction } from "./actions";
import { resolveCommand } from "./commandResolver";
import { evaluateConditions } from "./conditions";
import { classifyNumeric } from "./numeric";
import { AOrdFifo, sortEntityIds } from "./ordering";
import { createEventQueue } from "./queue";
import { createRunTable, decideFire, effectiveMode } from "./modes";
import { createStateStore, readState, setEntityState } from "./store";
import { createTimerRegistry } from "./timers";
import { matchNumericTrigger } from "./triggers/numericTrigger";
import { matchStateTrigger } from "./triggers/stateTrigger";
import { waitHolds } from "./triggers/waitHold";
import {
  DEFAULT_CASCADE_BOUND,
  DEFAULT_HORIZON_MS,
  type ApplyResult,
  type EnvContext,
  type QueueEvent,
  type QueueToken,
  type ReportHandle,
  type Run,
  type RunawayOutcome,
  type SimError,
  type SimSnapshot,
  type SimWarning,
  type Simulator,
  type SimulatorOptions,
  type TimerRecord,
  type TriggerAction,
  type WaitIndexKey,
  type WaitRecord,
} from "./types";

/** One trigger that listens to an entity, by IR position. */
export interface TriggerRef {
  automationIndex: number;
  triggerIndex: number;
}

/** Why the simulator stopped accepting commands. `undefined` while it runs. */
type HaltReason = "runaway" | "internal_invariant";

// ---------------------------------------------------------------------------
// IR validation (Requirements 1.2 and 1.10)
// ---------------------------------------------------------------------------

/** First automation id that appears twice, in IR order, or `undefined`. */
function findDuplicateId(ir: IR): string | undefined {
  const seen = new Set<string>();
  for (const automation of ir.automations) {
    if (seen.has(automation.id)) return automation.id;
    seen.add(automation.id);
  }
  return undefined;
}

/** A duration is valid when it is finite and not negative. Zero is valid (R-18). */
function isValidDuration(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

/**
 * First invalid `for:` or `delay` duration in IR order: automation index ascending;
 * within an automation, triggers by index, then actions by index. A negative or
 * non-finite duration would schedule a timer before `now` or at no comparable time,
 * which would break non-decreasing time (PB-4).
 */
function findInvalidDuration(ir: IR): SimError | undefined {
  for (const automation of ir.automations) {
    for (let i = 0; i < automation.triggers.length; i += 1) {
      const t = automation.triggers[i]!;
      if (t.kind === "opaque" || t.for === undefined) continue;
      if (!isValidDuration(t.for)) {
        return { code: "invalid_duration", automationId: automation.id, path: `triggers.${i}.for`, value: t.for };
      }
    }
    for (let j = 0; j < automation.actions.length; j += 1) {
      const a = automation.actions[j]!;
      if (a.kind !== "delay") continue;
      if (!isValidDuration(a.duration)) {
        return { code: "invalid_duration", automationId: automation.id, path: `actions.${j}.delay`, value: a.duration };
      }
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Static tables built once per simulator
// ---------------------------------------------------------------------------

/**
 * Entity id to the `state` and `numeric_state` triggers that list it, in IR order
 * (automation index, then trigger index). Opaque triggers are not indexed: they fire
 * only through `FireOpaque` (R-23). A trigger that lists one entity twice is indexed
 * once, so one `StateChanged` matches it at most once.
 */
function buildTriggerIndex(ir: IR): Map<string, TriggerRef[]> {
  const index = new Map<string, TriggerRef[]>();
  for (let ai = 0; ai < ir.automations.length; ai += 1) {
    const triggers = ir.automations[ai]!.triggers;
    for (let ti = 0; ti < triggers.length; ti += 1) {
      const t = triggers[ti]!;
      if (t.kind === "opaque") continue;
      for (const entityId of t.entityIds) {
        const refs = index.get(entityId);
        if (refs === undefined) {
          index.set(entityId, [{ automationIndex: ai, triggerIndex: ti }]);
          continue;
        }
        const last = refs[refs.length - 1]!;
        if (last.automationIndex === ai && last.triggerIndex === ti) continue;
        refs.push({ automationIndex: ai, triggerIndex: ti });
      }
    }
  }
  return index;
}

// ---------------------------------------------------------------------------
// createSimulator
// ---------------------------------------------------------------------------

/**
 * Builds a simulator for `ir`. Validates the IR before building any state:
 * duplicate automation ids first, then every `for:` and `delay` duration.
 * Never throws; expected failures are returned as `SimError` values.
 */
export function createSimulator(
  ir: IR,
  options: SimulatorOptions,
): { ok: true; sim: Simulator } | { ok: false; error: SimError } {
  const duplicate = findDuplicateId(ir);
  if (duplicate !== undefined) {
    return { ok: false, error: { code: "duplicate_automation_id", automationId: duplicate } };
  }
  const invalidDuration = findInvalidDuration(ir);
  if (invalidDuration !== undefined) return { ok: false, error: invalidDuration };

  // Bounds are Hauntproof limits with no Home Assistant counterpart (R-30, R-31).
  const bounds = {
    cascadeBound: options.bounds?.cascadeBound ?? DEFAULT_CASCADE_BOUND,
    horizonMs: options.bounds?.horizonMs ?? DEFAULT_HORIZON_MS,
  };
  // AOrdFifo carries assumptions A-ORD (b) and A-ORD-3.
  const ordering = options.ordering ?? AOrdFifo;
  const { seed, layout, environment } = options;

  // State store at t = 0 (R-26 defaults, initialStates overrides). Emits nothing.
  const store = createStateStore(ir, layout, options.initialStates);

  // numeric_state armed table (R-08, R-09), in IR order, as if each trigger attached
  // at t = 0: a key is armed only when its initial state classifies as "no_match".
  // Every trigger entity is in the store, so the initial state is never absent.
  const armed = new Set<WaitIndexKey>();
  for (let ai = 0; ai < ir.automations.length; ai += 1) {
    const triggers = ir.automations[ai]!.triggers;
    for (let ti = 0; ti < triggers.length; ti += 1) {
      const t = triggers[ti]!;
      if (t.kind !== "numeric_state") continue;
      for (const entityId of t.entityIds) {
        const initial = readState(store, entityId) ?? null;
        if (classifyNumeric(initial, t.above, t.below) === "no_match") {
          armed.add(`${ai}:${ti}:${entityId}`);
        }
      }
    }
  }

  const triggerIndex = buildTriggerIndex(ir);

  /** Automation id to IR index, for `FireOpaque`. Ids are unique (checked above). */
  const automationIndexById = new Map<string, number>();
  for (let ai = 0; ai < ir.automations.length; ai += 1) {
    automationIndexById.set(ir.automations[ai]!.id, ai);
  }

  // ---- Simulator fields ----------------------------------------------------
  /** Virtual clock in ms. Never decreases (PB-4). */
  let now: TimeMs = 0;
  /** Monotone counter shared by every queue entry; the key comes from `ordering.keyFor`. */
  let seq = 0;
  const nextSeq = (): number => {
    seq += 1;
    return seq;
  };
  /** Events processed at the current instant, across apply calls (R-30). */
  let instantCount = 0;
  /** Per-apply counters for QuiescentOutcome. */
  let eventsThisApply = 0;
  let maxThisApply = 0;
  /** Automation ids that started a run at the current instant, in first-start order. */
  const startedThisInstant: string[] = [];
  let halted: HaltReason | undefined;
  /** Opaque-condition occurrence counters, per key "<automationId>#<conditionPath>" (R-24). */
  const occurrences = new Map<string, number>();
  const nextOccurrence = (key: string): number => {
    const n = occurrences.get(key) ?? 0;
    occurrences.set(key, n + 1);
    return n;
  };
  /** Append-only trace and warnings. */
  const trace: TraceStep[] = [];
  const warnings: SimWarning[] = [];

  const queue = createEventQueue();
  const timers = createTimerRegistry({ queue, ordering, nextSeq });
  /** Live runs only, at most one per automation (PB-5). */
  const runs = createRunTable();

  // ---- Trace emission (task 7.2) -------------------------------------------

  /**
   * Appends one TraceStep at the current instant and returns its index. `index` is
   * the step's position in the trace and `time` is `now`, so indexes are dense and
   * times are non-decreasing while `now` is (PB-4). The trace is append-only: no
   * code in this closure modifies or removes a step once it is pushed. Callers pass
   * objects they do not mutate afterwards (for example a fresh copy of a run's link).
   */
  function emit(step: Omit<TraceStep, "index" | "time">): number {
    const index = trace.length;
    const appended: TraceStep = { index, time: now, channel: step.channel, event: step.event };
    if (step.effect !== undefined) appended.effect = step.effect;
    if (step.lux !== undefined) appended.lux = step.lux;
    if (step.cause !== undefined) appended.cause = step.cause;
    trace.push(appended);
    return index;
  }

  // ---- Write commit (task 7.2) ---------------------------------------------

  /**
   * The only place where entity states change after initialisation.
   *
   * - R-03: a write of the current value is not a change. It adds no trace step and
   *   queues no StateChanged, and the function returns `false`.
   * - R-29 (assumption): a write to an entity the store has never seen creates it with
   *   `old: null` and records a `write_unknown_entity` warning, instead of dropping it.
   * - A-ORD (a) (assumption, not an HA fact): the new state is applied to the store
   *   at once, so later actions of the same run and later events read it immediately.
   *   Changing to deferred application is a change to this function only.
   * - One `state` step records the effect. It carries `cause` only when a run wrote the
   *   state (the caller passes the run's link with `causedByStep` set to the run's
   *   automation step). Writes by the environment (commands, sensor reports) pass no
   *   cause, so the step has none.
   * - A-ORD (b) (assumption, not an HA fact): one StateChanged is queued at `now` with
   *   the key from the ordering policy, which is FIFO at one instant under AOrdFifo.
   *   This function never builds a queue key itself.
   */
  function commitWrite(entityId: string, next: string, cause?: CausalLink): boolean {
    const current = readState(store, entityId);
    if (current === next) return false; // R-03
    if (current === undefined) {
      // R-29
      warnings.push({
        code: "write_unknown_entity",
        ...(cause !== undefined ? { automationId: cause.automationId } : {}),
        detail: `write to entity ${entityId} not seen before: created with old state null (assumption R-29)`,
        time: now,
      });
    }
    const old = setEntityState(store, entityId, next, now); // A-ORD (a); null when absent (R-29)
    const step = emit({
      channel: "state",
      event: { kind: "StateChanged", entityId, old, new: next },
      effect: { entityId, old, new: next },
      ...(cause !== undefined ? { cause } : {}),
    });
    queue.push(ordering.keyFor(now, nextSeq()), {
      kind: "StateChanged",
      entityId,
      old,
      new: next,
      originStep: step,
    }); // A-ORD (b)
    return true;
  }

  // ---- Environment context (task 7.4) --------------------------------------

  /** Queue tokens of sensor reports that are scheduled and not yet processed or cancelled. */
  const pendingReports = new Map<ReportHandle, QueueToken>();
  let nextReportHandle: ReportHandle = 1;

  /**
   * The context handed to the EnvironmentPort. The port is called only from inside
   * `dispatch` (on a dequeued StateChanged or EnvCommand), so `now` is the instant
   * being drained.
   */
  const envCtx: EnvContext = {
    get now() {
      return now;
    },
    getState(entityId) {
      return readState(store, entityId);
    },
    /**
     * Queues a SensorReport at `at`, clamped to `now` when earlier, so a report never
     * moves the clock backwards (PB-4). A `NaN` time also falls back to `now`, because
     * `NaN >= now` is false. The key comes from the ordering policy with the shared
     * `seq` counter, like every other queue entry (A-ORD (b), an assumption).
     */
    scheduleSensorReport(at, entityId, value) {
      const when = at >= now ? at : now;
      const handle = nextReportHandle;
      nextReportHandle += 1;
      const token = queue.push(ordering.keyFor(when, nextSeq()), { kind: "SensorReport", entityId, value, handle });
      pendingReports.set(handle, token);
      return handle;
    },
    /** Removes the report's queue entry. Unknown, processed or already cancelled handles are ignored. */
    cancelSensorReport(handle) {
      const token = pendingReports.get(handle);
      if (token === undefined) return;
      queue.cancel(token);
      pendingReports.delete(handle);
    },
  };

  // ---- Dispatch (task 7.4) -------------------------------------------------

  /**
   * Handles one dequeued event and returns an error value for an engine defect
   * (`internal_invariant`), which `drainInstant` turns into a halt.
   */
  function dispatch(ev: QueueEvent): SimError | undefined {
    switch (ev.kind) {
      case "EnvCommand":
        return onEnvCommand(ev.command);
      case "SensorReport": {
        pendingReports.delete(ev.handle);
        emit({ channel: "sensor", event: { kind: "SensorReport", entityId: ev.entityId, value: ev.value } });
        // An environment write: the state step carries no cause (Requirement 11.5).
        commitWrite(ev.entityId, String(ev.value));
        return undefined;
      }
      case "StateChanged":
        return onStateChanged(ev);
      case "TimerFired":
        return onTimerFired(ev.id);
    }
  }

  /**
   * A queued (non-Advance) command, dequeued at `now`:
   * 1. one `env` step for the command;
   * 2. the environment port's command hook (for example SetAmbient), which may
   *    schedule sensor reports through `envCtx`;
   * 3. the command's entity writes from `resolveCommand` (assumption R-27), committed
   *    in order with no cause, each queueing its own StateChanged (A-ORD (b));
   * 4. for `FireOpaque`, the firing path of the named opaque trigger, with the env
   *    step as `causedByStep` (R-23, a design decision).
   * `apply` validated the command before queueing it, so a resolver error or a missing
   * opaque trigger here is an engine defect, returned as `internal_invariant`.
   */
  function onEnvCommand(command: EnvCommand): SimError | undefined {
    const event: SimEvent = { kind: "EnvCommand", command };
    const envStep = emit({ channel: "env", event });
    environment?.onEnvCommand?.(command, envCtx);
    const resolved = resolveCommand(command, layout, (id) => readState(store, id));
    if (!resolved.ok) {
      return {
        code: "internal_invariant",
        detail: `command ${command.kind} passed validation but the resolver rejected it (${resolved.error.code})`,
      };
    }
    for (const w of resolved.writes) commitWrite(w.entityId, w.state);
    if (command.kind !== "FireOpaque") return undefined;
    const ai = automationIndexById.get(command.automationId);
    const trigger = ai === undefined ? undefined : ir.automations[ai]!.triggers[command.triggerIndex];
    if (ai === undefined || trigger === undefined || trigger.kind !== "opaque") {
      return { code: "internal_invariant", detail: "FireOpaque passed validation but names no opaque trigger" };
    }
    const description = `opaque trigger fired by FireOpaque (${trigger.reason})`;
    return handleFire(ai, command.triggerIndex, description, event, envStep);
  }

  // ---- State change handling (task 7.5) ------------------------------------

  /** One trigger that fired on a StateChanged, waiting for step (4). */
  interface FireMatch extends TriggerRef {
    description: string;
  }

  /**
   * One dequeued StateChanged, in the fixed step order of R-36. R-36 is a Hauntproof
   * assumption, not Home Assistant behaviour: HA has no single ordered dispatch to copy.
   *
   * 1. The environment port's state-change hook, before any trigger is matched
   *    (Requirement 14.1). It may schedule sensor reports through `envCtx`; it cannot
   *    write state, so the steps below see the same store.
   * 2. Every pending wait on this entity, across all automations and triggers, checks
   *    its own hold predicate against the new state and is cancelled if it fails
   *    (R-04, R-11, R-34). The id list is a copy because cancelling edits the index.
   *    Waits on other entities are never reached (R-07).
   * 3. Trigger matching through the entity index, in IR order. Opaque triggers are not
   *    in the index, so they never match a state change (R-23). A `numeric_state`
   *    trigger stores the armed flag `matchNumericTrigger` returns (R-08, R-09); this is
   *    the only place the armed table changes after initialisation. A matching `for:`
   *    transition starts a new wait and cancels nothing (R-04, R-11). Because step 2
   *    ran first, a wait started here is not checked against the event that started it;
   *    its hold always holds for that state, so the outcome would be the same either way.
   * 4. `handleFire` once per matching trigger, in the order `ordering.orderMatches`
   *    returns (assumption A-ORD-3 under the default policy). Two triggers of one
   *    automation that match the same event give two calls (R-35, inferred). This
   *    function never reorders matches itself.
   *
   * The matchers read the event's `old` and `new` values, not the store: under
   * assumption A-ORD (a) the store may already hold a later write from this instant.
   * An error from `handleFire` is returned at once so `drainInstant` halts; matches
   * after it are not fired.
   */
  function onStateChanged(ev: Extract<QueueEvent, { kind: "StateChanged" }>): SimError | undefined {
    const change = { entityId: ev.entityId, old: ev.old, new: ev.new };

    // (1) Environment port (R-36 step 1).
    environment?.onStateChanged?.({ ...change }, envCtx);

    // (2) Cancel failing waits on this entity (R-36 step 2).
    for (const id of timers.waitsOnEntity(ev.entityId)) {
      const wait = timers.getWait(id);
      if (wait === undefined) {
        // Nothing in this loop cancels a wait other than `id`, so an indexed id with no
        // record is an engine defect.
        return { code: "internal_invariant", detail: `wait ${id} is indexed on ${ev.entityId} but has no record` };
      }
      if (!waitHolds(wait.hold, ev.new)) timers.cancelWait(id);
    }

    // (3) Trigger matching, armed flags and new waits (R-36 step 3).
    const matches: FireMatch[] = [];
    for (const ref of triggerIndex.get(ev.entityId) ?? []) {
      const { automationIndex: ai, triggerIndex: ti } = ref;
      const trigger = ir.automations[ai]!.triggers[ti]!;
      let action: TriggerAction;
      if (trigger.kind === "state") {
        action = matchStateTrigger(trigger, change);
      } else if (trigger.kind === "numeric_state") {
        const key: WaitIndexKey = `${ai}:${ti}:${ev.entityId}`;
        const step = matchNumericTrigger(trigger, change, armed.has(key)); // reads change.new only (R-08)
        if (step.armed) armed.add(key);
        else armed.delete(key);
        action = step.action;
      } else {
        continue; // opaque: never indexed, fires only through FireOpaque (R-23)
      }
      switch (action.kind) {
        case "none":
          break;
        case "start_wait":
          timers.startWait(
            {
              automationIndex: ai,
              triggerIndex: ti,
              entityId: ev.entityId,
              startedAt: now,
              originStep: ev.originStep,
              hold: action.hold,
            },
            now + action.forMs,
          );
          break;
        case "fire":
          matches.push({ automationIndex: ai, triggerIndex: ti, description: action.description });
          break;
      }
    }

    // (4) Runs in the ordering policy's order, one call per matching trigger (R-36 step 4, R-35).
    const event: SimEvent = { kind: "StateChanged", entityId: ev.entityId, old: ev.old, new: ev.new };
    for (const m of ordering.orderMatches(matches)) {
      const error = handleFire(m.automationIndex, m.triggerIndex, m.description, event, ev.originStep);
      if (error !== undefined) return error;
    }
    return undefined;
  }

  // ---- Timers, firing and runs (task 7.6) ----------------------------------

  /** Trace description of a `for:` wait that reached its expiry. */
  function describeWaitExpiry(wait: WaitRecord): string {
    const trigger = ir.automations[wait.automationIndex]!.triggers[wait.triggerIndex]!;
    return `${trigger.kind} ${wait.entityId} held for ${now - wait.startedAt} ms (for: wait expired)`;
  }

  /**
   * A dequeued TimerFired: a `for:` wait expiry or a `delay` timer.
   *
   * - `timers.take(id)` consumes the timer (a wait also leaves its indexes). Cancelled
   *   timers are removed from the queue, so an id the registry does not know is an
   *   engine defect, returned as `internal_invariant` (Requirement 13.6).
   * - One `timer` step is emitted for the expiry.
   * - A wait fires its trigger through `handleFire`, with the timer step as
   *   `causedByStep`. Conditions are evaluated now, at expiry, not when the wait
   *   started (R-13, read from HA source and not yet checked against real HA).
   * - A delay resumes its run through `advanceRun`. A restart cancels the old run's
   *   delay timer before the run is stopped (R-16), so a delay timer whose run is not
   *   live, is not `waiting`, or is waiting on a different `delayTimerId` (an orphaned
   *   delay timer) does not occur from valid inputs. It is an engine defect, returned
   *   as `internal_invariant` with a detail naming the failed condition; `drainInstant`
   *   halts and nothing is resumed (Requirement 13.6). The timer step already emitted
   *   stays in the append-only trace.
   */
  function onTimerFired(id: string): SimError | undefined {
    const rec = timers.take(id);
    if (rec === undefined) return { code: "internal_invariant", detail: `timer ${id} not registered` };
    const event: SimEvent = { kind: "TimerFired", id };
    const step = emit({ channel: "timer", event });
    if (rec.kind === "wait") {
      return handleFire(rec.automationIndex, rec.triggerIndex, describeWaitExpiry(rec), { ...event }, step);
    }
    const run = runs.byId(rec.runId);
    // Orphaned delay timer (Requirement 13.6): report which of the three conditions failed.
    if (run === undefined) {
      return { code: "internal_invariant", detail: `delay timer ${id}: run ${rec.runId} is not live` };
    }
    if (run.status !== "waiting") {
      return {
        code: "internal_invariant",
        detail: `delay timer ${id}: run ${rec.runId} is ${run.status}, not waiting`,
      };
    }
    if (run.delayTimerId !== id) {
      return {
        code: "internal_invariant",
        detail: `delay timer ${id}: run ${rec.runId} is waiting on delay timer ${run.delayTimerId ?? "none"}`,
      };
    }
    delete run.delayTimerId; // consumed by take
    advanceRun(run);
    return undefined;
  }

  /**
   * One trigger firing: conditions once, then the mode, then exactly one `automation`
   * step carrying one `runOutcome` and `causedByStep` (Requirement 11.3).
   *
   * - R-12: conditions are evaluated exactly once, here, and never again in the run.
   *   For a `for:` trigger this call happens at expiry (R-13).
   * - R-14: conditions come before the mode (`decideFire`). A failing condition is
   *   `skipped_conditions_failed` under every mode and leaves a live run and its
   *   pending delay timer in place.
   * - R-15: `single` with a live run is `ignored_already_running` and changes nothing.
   *   `queued` and `parallel` are simulated as `single` (assumption R-19).
   * - R-16: `restart` with a live run cancels the old run's delay timer (removing its
   *   queue entry), marks the run `stopped` and removes it from the run table before
   *   the new run starts. R-17 (inferred): a stopped run is unreachable afterwards,
   *   so it executes no further action (PB-6). A live run is always `waiting` here,
   *   because under assumption A-ORD-2 a run is `running` only inside `advanceRun`,
   *   which only queues events and never re-enters this function.
   * - A started or restarted run records its automation id in `startedThisInstant`,
   *   once per instant, in first-start order (for RunawayOutcome.involvedAutomationIds),
   *   then executes inline through `advanceRun` (A-ORD-2).
   * - If the run table refuses to start the run, the automation still has a live run.
   *   Every path above removes the old run first, so that is an engine defect (PB-5),
   *   returned as `internal_invariant`; `drainInstant` halts. The automation step
   *   already emitted stays in the append-only trace.
   */
  function handleFire(
    automationIndex: number,
    triggerIndex: number,
    description: string,
    event: SimEvent,
    causedByStep: number,
  ): SimError | undefined {
    const automation = ir.automations[automationIndex]!;
    const conditions = evaluateConditions(automation, {
      getState: (entityId) => readState(store, entityId),
      seed,
      automationId: automation.id,
      nextOccurrence,
    });
    const existing = runs.live(automationIndex);
    const outcome = decideFire(conditions.passed, existing !== undefined, effectiveMode(automation));
    const link: CausalLink = {
      automationId: automation.id,
      triggerIndex,
      triggerDescription: description,
      conditions: conditions.results,
      runOutcome: outcome,
      causedByStep,
    };

    if (outcome === "skipped_conditions_failed" || outcome === "ignored_already_running") {
      emit({ channel: "automation", event, cause: link });
      return undefined;
    }

    if (outcome === "restarted" && existing !== undefined) {
      timers.cancelDelay(existing.runId); // R-16: the queue entry goes too, so it never moves the clock
      existing.status = "stopped"; // R-17
      runs.remove(automationIndex);
    }

    const automationStep = emit({ channel: "automation", event, cause: link });
    const run = runs.start(automationIndex, link, automationStep);
    if (run === undefined) {
      return { code: "internal_invariant", detail: `automation ${automation.id} already has a live run` };
    }
    if (!startedThisInstant.includes(automation.id)) startedThisInstant.push(automation.id);
    advanceRun(run);
    return undefined;
  }

  /**
   * Executes a run's actions inline from `run.actionIndex` up to its first non-zero
   * `delay`, or to the end. This is assumption A-ORD-2 (also R-21), not an HA fact: HA runs
   * actions as asynchronous tasks. No other queued event is processed in between,
   * because `commitWrite` only queues the StateChanged events it produces.
   *
   * - Service actions (R-28, inferred): one write per entity in `entityIds` order,
   *   each committed with a fresh copy of the run's link whose `causedByStep` is the
   *   run's automation step (Requirement 11.4). A no-change write adds nothing (R-03).
   *   An unsupported service records a warning and writes nothing (Requirement 8.6).
   * - Opaque actions (R-25, a design decision): no-op plus a warning; the run continues.
   * - `delay` greater than 0: schedules the run's delay timer at `now + duration` and
   *   yields with status `waiting`. A zero `delay` neither waits nor yields; the run
   *   continues inline (R-18, verified from HA source).
   * - When no action is left the run is `finished` and removed from the run table.
   *
   * `run.actionIndex` increases once per action, so executed actions never run again.
   */
  function advanceRun(run: Run): void {
    run.status = "running";
    const automation = ir.automations[run.automationIndex]!;
    const actions = automation.actions;
    while (run.actionIndex < actions.length) {
      const action = actions[run.actionIndex]!;
      run.actionIndex += 1;
      const step = stepAction(action, {
        now,
        automationId: automation.id,
        getState: (entityId) => readState(store, entityId),
      });
      switch (step.kind) {
        case "writes":
          for (const w of step.writes) {
            commitWrite(w.entityId, w.state, { ...run.link, causedByStep: run.automationStep });
          }
          break;
        case "warning":
          warnings.push(step.warning);
          break;
        case "continue":
          // Zero delay (R-18): no timer, no yield, no `waiting` status; the loop
          // goes on to the next action.
          break;
        case "delay":
          run.delayTimerId = timers.startDelay(run.runId, step.until);
          run.status = "waiting";
          return; // yields (A-ORD-2)
      }
    }
    run.status = "finished";
    runs.remove(run.automationIndex);
  }

  // ---- Clock and per-instant drain (task 7.3) ------------------------------

  /** Result of draining one instant. A fault carries the error that halted the simulator. */
  type DrainResult = { kind: "drained" } | RunawayOutcome | { kind: "fault"; error: SimError };

  /**
   * Moves the clock forward. Only a later instant resets the per-instant state:
   * `instantCount` and `startedThisInstant` carry across `apply` calls at the same
   * instant and are cleared only when `now` increases (bound R-30). A call with
   * `to <= now` changes nothing, so `now` never decreases (PB-4).
   */
  function moveClock(to: TimeMs): void {
    if (to > now) {
      now = to;
      instantCount = 0; // R-30
      startedThisInstant.length = 0;
    }
  }

  /**
   * Processes every live event queued at `now`, in the order the queue returns them
   * (the ordering policy's key; FIFO under assumption A-ORD (b)).
   *
   * Cascade bound R-30 (a Hauntproof limit, not an HA behaviour): before dequeuing,
   * if `cascadeBound` events have already been processed at this instant, counting
   * earlier `apply` calls, the next event is refused and left in the queue. The
   * simulator halts with reason "runaway" and returns a RunawayOutcome.
   *
   * A dispatch error (an engine defect such as an unknown timer id or a second live
   * run) halts with reason "internal_invariant" and is returned as a fault value.
   * Steps already emitted stay in the append-only trace.
   */
  function drainInstant(): DrainResult {
    while (queue.peekTime() === now) {
      if (instantCount >= bounds.cascadeBound) {
        // The event that would be number cascadeBound + 1 at this instant (R-30).
        halted = "runaway";
        return {
          kind: "runaway",
          time: now,
          eventsProcessed: instantCount,
          lastStepIndex: trace.length - 1,
          involvedAutomationIds: [...startedThisInstant], // first-start order; a copy, not the live array
        };
      }
      const item = queue.popLive();
      if (item === undefined) {
        // peekTime() just reported a live entry, so this is an engine defect.
        halted = "internal_invariant";
        return { kind: "fault", error: { code: "internal_invariant", detail: "queue reported a live event but popped none" } };
      }
      instantCount += 1; // not reset here: carries across apply calls (R-30)
      eventsThisApply += 1;
      maxThisApply = Math.max(maxThisApply, instantCount);
      const error = dispatch(item.event);
      if (error !== undefined) {
        halted = "internal_invariant";
        return { kind: "fault", error };
      }
    }
    return { kind: "drained" };
  }

  /**
   * Event-jump clock: moves from one live queued event time to the next, up to
   * `limit = min(target, horizonMs)`, draining each instant, then moves to `limit`.
   * Cost depends on the number of events, not on `for:` or `delay` lengths.
   *
   * - Horizon R-31 (a Hauntproof limit): no event after `horizonMs` is processed and
   *   `now` never passes it. `horizonReached` is true when `target` was beyond it.
   *   It is not a finding.
   * - `target === now` (`Advance(0)`, or `to_next_timer` with no live timer) drains
   *   nothing new and does not move the clock, so the per-instant count is kept (R-30).
   * - `now` never decreases (PB-4): `moveClock` ignores earlier or equal times.
   */
  function advanceTo(
    target: TimeMs,
  ): { kind: "advanced"; horizonReached: boolean } | Exclude<DrainResult, { kind: "drained" }> {
    const limit = Math.min(target, bounds.horizonMs);
    for (;;) {
      const next = queue.peekTime();
      if (next === undefined || next > limit) break;
      moveClock(next);
      const r = drainInstant();
      if (r.kind !== "drained") return r;
    }
    moveClock(limit);
    return { kind: "advanced", horizonReached: target > bounds.horizonMs };
  }

  // ---- Command validation, apply and finish (task 7.4) ---------------------

  /**
   * Checks a command before anything is emitted or queued, so a rejected command
   * leaves the trace, the queue and the state unchanged (Requirement 13.5).
   * - `Motion` and `SetAmbient`: the area must be in the layout, looked up by `Area.id`;
   *   no layout counts as unknown. `resolveCommand` yields no writes for `SetAmbient`
   *   and does not look at its area, so this check is the only one for it.
   * - `FireOpaque`: the automation must exist and the trigger at `triggerIndex` must be
   *   opaque (an index with no trigger is also `not_an_opaque_trigger`).
   * - `Advance`: a number must be `>= 0`. `NaN` fails that test and is rejected as
   *   `negative_advance` too, because it would give the clock no comparable target.
   */
  function validate(command: EnvCommand): SimError | undefined {
    switch (command.kind) {
      case "Motion":
      case "SetAmbient": {
        const known = layout?.areas.some((a) => a.id === command.area) ?? false;
        return known ? undefined : { code: "unknown_area", area: command.area };
      }
      case "FireOpaque": {
        const ai = automationIndexById.get(command.automationId);
        if (ai === undefined) return { code: "unknown_automation", automationId: command.automationId };
        const trigger = ir.automations[ai]!.triggers[command.triggerIndex];
        if (trigger === undefined || trigger.kind !== "opaque") {
          return { code: "not_an_opaque_trigger", automationId: command.automationId, triggerIndex: command.triggerIndex };
        }
        return undefined;
      }
      case "Advance":
        if (command.deltaMs !== "to_next_timer" && !(command.deltaMs >= 0)) {
          return { code: "negative_advance", deltaMs: command.deltaMs };
        }
        return undefined;
      case "Presence":
      case "Door":
      case "ManualToggle":
        return undefined;
    }
  }

  /** What one command's processing ended with, before it becomes an ApplyResult. */
  type StepResult = DrainResult | { kind: "advanced"; horizonReached: boolean };

  /**
   * Builds the ApplyResult. A runaway is a successful apply with a RunawayOutcome; a
   * fault (an engine defect, already halted in `drainInstant`) is a failure value, and
   * the steps emitted before it stay in the trace. Otherwise the outcome is quiescent,
   * with the half-open step range `[firstStep, trace.length)`, the events this command
   * processed, the largest cumulative per-instant count it reached (R-30) and whether
   * the horizon clamped the clock (R-31).
   */
  function finish(firstStep: number, r: StepResult): ApplyResult {
    switch (r.kind) {
      case "runaway":
        return { ok: true, outcome: r };
      case "fault":
        return { ok: false, error: r.error };
      case "drained":
      case "advanced":
        return {
          ok: true,
          outcome: {
            kind: "quiescent",
            firstStep,
            endStep: trace.length,
            eventsProcessed: eventsThisApply,
            maxSameInstantEvents: maxThisApply,
            horizonReached: r.kind === "advanced" ? r.horizonReached : false,
          },
        };
    }
  }

  /**
   * Applies one command, then runs to quiescence.
   * - After a halt every command is refused with `halted` (Requirement 10.5).
   * - The command is validated before anything is emitted (Requirement 13.5).
   * - The per-command counters reset here; `instantCount` does not, because the
   *   cascade bound counts per instant across apply calls (R-30).
   * - `Advance` emits its `env` step at the current instant, then moves the clock by
   *   event jumps to `now + deltaMs`, or to the next live queue entry for
   *   `to_next_timer` (no live entry leaves the clock where it is, so the count is kept).
   *   It is not queued, so the environment port's command hook does not see it.
   * - Every other command is queued as an EnvCommand at `now` (A-ORD (b), an assumption)
   *   and the instant is drained.
   * The command is copied, so a caller mutating its object later cannot change the trace.
   */
  function apply(input: EnvCommand): ApplyResult {
    if (halted !== undefined) return { ok: false, error: { code: "halted", reason: halted } };
    const command: EnvCommand = { ...input };
    const error = validate(command);
    if (error !== undefined) return { ok: false, error };
    const firstStep = trace.length;
    eventsThisApply = 0;
    maxThisApply = 0;
    if (command.kind === "Advance") {
      emit({ channel: "env", event: { kind: "EnvCommand", command } });
      const target = command.deltaMs === "to_next_timer" ? (queue.peekTime() ?? now) : now + command.deltaMs;
      return finish(firstStep, advanceTo(target));
    }
    queue.push(ordering.keyFor(now, nextSeq()), { kind: "EnvCommand", command });
    return finish(firstStep, drainInstant());
  }

  // ---- Read-only accessors and snapshot (task 7.7) -------------------------

  /**
   * Owner of a pending timer, as an automation id. A wait belongs to the automation
   * of its trigger. A delay belongs to the automation of its run, which is always
   * live: a restart cancels the delay before removing the run (R-16), and a run
   * finishes only after its last delay fired. If that ever failed, the run id is
   * shown instead of throwing.
   */
  function timerOwner(rec: TimerRecord): string {
    if (rec.kind === "wait") return ir.automations[rec.automationIndex]!.id;
    const run = runs.byId(rec.runId);
    return run === undefined ? `run:${rec.runId}` : ir.automations[run.automationIndex]!.id;
  }

  /**
   * A fresh, plain copy of the simulator's state. Nothing in it is shared with the
   * simulator, so a caller can change it freely.
   * - `states`: every entity in the store, in sorted id order (via sim/ordering.ts),
   *   including entities created later by R-29. Built with `Object.fromEntries`, so an
   *   id such as `__proto__` becomes an ordinary own key.
   * - `activeRuns`: live runs in ascending automation index order, at most one per
   *   automation (PB-5), from `runs.list`. `waitingOnTimer` is present only while the
   *   run waits on a delay timer.
   * - `pendingTimers`: the timer registry's pending timers in start order.
   */
  function snapshot(): SimSnapshot {
    const states = Object.fromEntries(
      sortEntityIds([...store.keys()]).map((id) => [id, store.get(id)!.state] as const),
    );
    const activeRuns: SimSnapshot["activeRuns"] = runs.list(ir.automations.length).map((run) => ({
      automationId: ir.automations[run.automationIndex]!.id,
      runId: run.runId,
      actionIndex: run.actionIndex,
      ...(run.delayTimerId !== undefined ? { waitingOnTimer: run.delayTimerId } : {}),
    }));
    const pendingTimers: SimSnapshot["pendingTimers"] = timers.list().map((t) => ({
      id: t.id,
      at: t.at,
      kind: t.rec.kind,
      owner: timerOwner(t.rec),
    }));
    return { now, halted: halted !== undefined, states, activeRuns, pendingTimers };
  }

  /**
   * `trace` and `warnings` are the simulator's own append-only arrays, exposed through
   * `readonly` types rather than copied on each access, so reading `sim.trace[i]` in a
   * loop stays O(1). Callers must not mutate them; `snapshot()` is the copying view.
   */
  const sim: Simulator = {
    apply,
    get now() {
      return now;
    },
    get trace() {
      return trace;
    },
    get warnings() {
      return warnings;
    },
    getState(entityId) {
      return readState(store, entityId);
    },
    snapshot,
  };
  return { ok: true, sim };
}

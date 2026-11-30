/**
 * Simulator-only types for the temporal simulator (M2).
 * Source: .kiro/specs/temporal-simulator/design.md, "Components and Interfaces".
 *
 * The frozen shared types in ../types are imported and never redefined here.
 * `IR` is imported for reference by the simulator modules' signatures
 * (`createSimulator(ir: IR, options: SimulatorOptions)`), which live in sim/simulator.ts.
 * This module holds types plus two constants. No DOM, no network, no clock, no randomness.
 */

import type {
  Assumptions,
  Automation,
  CausalLink,
  EnvCommand,
  IR,
  Layout,
  SimEvent,
  TimeMs,
  TraceStep,
} from "../types";

// ---------------------------------------------------------------------------
// Bounds (Hauntproof limits with no Home Assistant counterpart)
// ---------------------------------------------------------------------------

/** Cascade bound: events processed at one virtual instant, counted across apply calls (R-30). */
export const DEFAULT_CASCADE_BOUND = 1_000;

/** Horizon: 24 simulated hours from t = 0 (R-31). */
export const DEFAULT_HORIZON_MS = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface SimulatorOptions {
  /** Seed for opaque-condition choices. Logged by callers on failure. */
  seed: number;
  /** Only these two Assumptions fields are read by M2. Defaults above. */
  bounds?: Partial<Pick<Assumptions, "cascadeBound" | "horizonMs">>;
  /** Used by the default command resolver (Motion area -> sensors). */
  layout?: Layout;
  /** Overrides the domain defaults (assumption R-26). */
  initialStates?: Record<string, string>;
  /** M3 plugs in here. Absent means no sensor modelling. */
  environment?: EnvironmentPort;
  /** Defaults to AOrdFifo (assumptions A-ORD (b) and A-ORD-3). */
  ordering?: OrderingPolicy;
}

export interface Simulator {
  /** Apply one command, then run to quiescence. Never throws for expected failures. */
  apply(command: EnvCommand): ApplyResult;
  readonly now: TimeMs;
  /** The full trace so far. Append-only. */
  readonly trace: readonly TraceStep[];
  readonly warnings: readonly SimWarning[];
  /** Read-only view of current entity states. */
  getState(entityId: string): string | undefined;
  snapshot(): SimSnapshot;
}

// ---------------------------------------------------------------------------
// Results and errors
// ---------------------------------------------------------------------------

export type ApplyResult =
  | { ok: true; outcome: QuiescentOutcome | RunawayOutcome }
  | { ok: false; error: SimError };

export interface QuiescentOutcome {
  kind: "quiescent";
  /** Half-open range of TraceStep indexes added by this command. */
  firstStep: number;
  endStep: number;
  /** Events processed by this command. */
  eventsProcessed: number;
  /**
   * Largest cumulative per-instant count reached during this command. The count
   * for an instant includes events processed at that instant by earlier apply calls (R-30).
   */
  maxSameInstantEvents: number;
  /** True when time was clamped at the horizon (R-31). Not a finding. */
  horizonReached: boolean;
}

export interface RunawayOutcome {
  kind: "runaway";
  time: TimeMs;
  /** Events processed at this instant, across all apply calls, before the 1,001st was refused. */
  eventsProcessed: number;
  /** Index of the last TraceStep before the halt. Use as Violation.stepIndex. */
  lastStepIndex: number;
  /** Automations that started a run in this instant, in order of first start. */
  involvedAutomationIds: string[];
}

/** Expected failures, returned as values. The simulator never throws or catches. */
export type SimError =
  | { code: "duplicate_automation_id"; automationId: string }
  /**
   * createSimulator only: a trigger `for:` or `delay` duration that is negative or not
   * finite. `path` is "triggers.<i>.for" or "actions.<j>.delay". Zero is valid (R-18).
   */
  | { code: "invalid_duration"; automationId: string; path: string; value: number }
  | { code: "unknown_area"; area: string }
  | { code: "unknown_automation"; automationId: string }
  | { code: "not_an_opaque_trigger"; automationId: string; triggerIndex: number }
  | { code: "negative_advance"; deltaMs: number }
  | { code: "halted"; reason: "runaway" | "internal_invariant" }
  | { code: "internal_invariant"; detail: string };

export interface SimWarning {
  code: "unsupported_service" | "opaque_action_skipped" | "write_unknown_entity";
  automationId?: string;
  detail: string;
  time: TimeMs;
}

export interface SimulationResult {
  trace: TraceStep[];
  warnings: SimWarning[];
  /** The last ApplyResult. A failed command leaves the earlier trace intact. */
  last: ApplyResult | undefined;
  finalState: Record<string, string>;
}

export interface SimSnapshot {
  now: TimeMs;
  halted: boolean;
  states: Record<string, string>;
  /** At most one per automation (PB-5). */
  activeRuns: Array<{ automationId: string; runId: number; actionIndex: number; waitingOnTimer?: string }>;
  pendingTimers: Array<{ id: string; at: TimeMs; kind: "wait" | "delay"; owner: string }>;
}

// ---------------------------------------------------------------------------
// EnvironmentPort (M3 hook). M2 supplies no implementation.
// ---------------------------------------------------------------------------

export type ReportHandle = number;

export interface EnvContext {
  readonly now: TimeMs;
  getState(entityId: string): string | undefined;
  /**
   * Enqueue a SensorReport at `at` (must be >= now; an earlier value is
   * clamped to now). The report writes `String(value)` to the entity when processed.
   * Returns a handle that can be cancelled (for restart-style reporters).
   */
  scheduleSensorReport(at: TimeMs, entityId: string, value: number): ReportHandle;
  cancelSensorReport(handle: ReportHandle): void;
}

/** Must be deterministic and must not throw, so PB-3 holds with a port attached. */
export interface EnvironmentPort {
  /** Called when a StateChanged event is dequeued, before triggers are matched (assumption R-36). */
  onStateChanged?(change: { entityId: string; old: string | null; new: string }, ctx: EnvContext): void;
  /** Called when an EnvCommand is dequeued (for example SetAmbient). */
  onEnvCommand?(command: EnvCommand, ctx: EnvContext): void;
}

// ---------------------------------------------------------------------------
// OrderingPolicy
// ---------------------------------------------------------------------------

/**
 * The two ordering decisions, both assumptions (HA documents no cascade ordering):
 * - `keyFor`: queue key for a new event, assumption A-ORD (b) (FIFO at one instant).
 * - `orderMatches`: order of runs started by one event, assumption A-ORD-3 (IR order).
 * Assumption A-ORD-2 (inline execution up to the first delay) is not part of the
 * policy; it lives in `advanceRun` in sim/simulator.ts.
 */
export interface OrderingPolicy {
  readonly id: "A-ORD-fifo" | string;
  /** Queue key for a new event produced at virtual time `now`. `seq` is a monotone counter. */
  keyFor(now: TimeMs, seq: number): readonly [time: TimeMs, order: number];
  /** Order of runs started by one event. Input is in IR order. */
  orderMatches<T extends { automationIndex: number; triggerIndex: number }>(matches: readonly T[]): T[];
}

// ---------------------------------------------------------------------------
// Event queue
// ---------------------------------------------------------------------------

/** Handle for a queue entry, used to cancel it (tombstone). */
export type QueueToken = number;

/**
 * Queued events. Each variant is the frozen SimEvent variant plus simulator-only fields,
 * so the trace `event` field can be derived from a queue event without a new shape.
 */
export type QueueEvent =
  | (Extract<SimEvent, { kind: "StateChanged" }> & { originStep: number })
  | Extract<SimEvent, { kind: "TimerFired" }>
  | (Extract<SimEvent, { kind: "SensorReport" }> & { handle: ReportHandle })
  | Extract<SimEvent, { kind: "EnvCommand" }>;

// ---------------------------------------------------------------------------
// Timers and waits
// ---------------------------------------------------------------------------

/** Hold predicate of one pending wait (sim/triggers/waitHold.ts). */
export type WaitHold =
  /** state: `to` set, or neither set. Holds while current === heldValue (the new state). R-04, R-05, R-06. */
  | { holdKind: "stays"; heldValue: string }
  /** state: only `from` set. Holds while current !== heldValue (the state it left). R-34. */
  | { holdKind: "not_returned"; heldValue: string }
  /** numeric_state only. Holds while classifyNumeric(current) is "match"; "no_match" and "error" cancel. R-11. */
  | { holdKind: "in_range"; above?: number; below?: number };

export interface WaitRecord {
  kind: "wait";
  automationIndex: number;
  triggerIndex: number;
  entityId: string;
  startedAt: TimeMs;
  originStep: number;
  hold: WaitHold;
  token: QueueToken;
}

export type TimerRecord = WaitRecord | { kind: "delay"; runId: number; token: QueueToken };

/** Index key for waits of one trigger on one entity: automationIndex:triggerIndex:entityId. */
export type WaitIndexKey = `${number}:${number}:${string}`;

// ---------------------------------------------------------------------------
// Trigger matching
// ---------------------------------------------------------------------------

export interface TransitionContext {
  entityId: string;
  old: string | null;
  new: string;
}

export type TriggerAction =
  | { kind: "none" }
  | { kind: "fire"; description: string }
  /** Adds a wait; cancels nothing (waits cancel themselves through their hold, R-04). */
  | { kind: "start_wait"; forMs: TimeMs; hold: WaitHold };

/** Result of one numeric_state evaluation: the new armed flag and what to do (R-08, R-09, R-11). */
export interface NumericStep {
  armed: boolean;
  action: TriggerAction;
}

/** Classification of a state string against numeric thresholds (R-10, R-40). */
export type NumericClass = "match" | "no_match" | "error";

// ---------------------------------------------------------------------------
// Command resolution
// ---------------------------------------------------------------------------

/** One entity write produced from an EnvCommand (assumption R-27). */
export interface WriteIntent {
  entityId: string;
  state: string;
}

// ---------------------------------------------------------------------------
// Internal shapes
// ---------------------------------------------------------------------------

/** One entry of the state map. Attributes are not modelled in M2 (R-02). */
export interface EntityState {
  state: string;
  attributes: Record<string, never>;
  lastChanged: TimeMs;
}

/**
 * One execution of an automation's actions. A run is "running" only while one
 * event is being dispatched (assumption A-ORD-2); between events a live run is "waiting".
 */
export interface Run {
  /** Per-simulator counter. */
  runId: number;
  /** Index into IR.automations. */
  automationIndex: number;
  /** Next action to execute in Automation.actions. */
  actionIndex: number;
  status: "running" | "waiting" | "finished" | "stopped";
  delayTimerId?: string;
  /** Link used on state steps written by this run. */
  link: CausalLink;
  /** Index of the automation TraceStep for this run. */
  automationStep: number;
}

/** The modes the simulator executes. `queued` and `parallel` map to `single` (assumption R-19). */
export type EffectiveMode = Extract<Automation["mode"], "single" | "restart">;

/**
 * Shared engine types (M0, frozen at the end of M0 after review by both owners).
 * Source: docs/planning/03_FINAL_TECHNICAL_ARCHITECTURE.md.
 * Types only: no runtime code, no DOM, no network.
 */

// ---------------------------------------------------------------------------
// Common
// ---------------------------------------------------------------------------

/** Virtual clock time in milliseconds (03 §3.2). */
export type TimeMs = number;

/** 1-based line and column from the YAML LineCounter (03 §3.1). */
export interface SourcePos {
  line: number;
  col: number;
}

export interface SourceRange {
  start: SourcePos;
  end: SourcePos;
}

/** The parser never throws to the UI; it returns diagnostics (03 §3.1). */
export interface Diagnostic {
  severity: "error" | "warning" | "info";
  message: string;
  /** Closest existing entity or nearest supported pattern (MWP-3b, REQ-H1). */
  suggestion?: string;
  range?: SourceRange;
  /** Schema errors carry a path (Zod). */
  path?: Array<string | number>;
}

// ---------------------------------------------------------------------------
// IR (03 §3.1)
// ---------------------------------------------------------------------------

/** Custom tags (!secret, !include, !include_dir_*, !input, !env_var) resolve to a stub. */
export interface Stub {
  kind: "stub";
  tag: string;
  range?: SourceRange;
}

/**
 * Unsupported construct. Triggers/conditions: non-deterministic choice
 * (over-approximation). Actions: no-op plus a warning.
 *
 * All nondeterminism comes from the seeded command stream (03 §3.2):
 * - an opaque trigger fires only via a `FireOpaque` EnvCommand;
 * - an opaque condition is resolved by a seeded true/false, and the result is
 *   recorded in CausalLink.conditions.
 */
export interface Opaque {
  kind: "opaque";
  reason: string;
  range?: SourceRange;
}

export type Duration = TimeMs;

export interface StateTrigger {
  kind: "state";
  entityIds: string[];
  from?: string[];
  to?: string[];
  for?: Duration;
  range?: SourceRange;
}

export interface NumericStateTrigger {
  kind: "numeric_state";
  entityIds: string[];
  above?: number;
  below?: number;
  for?: Duration;
  range?: SourceRange;
}

export type Trigger = StateTrigger | NumericStateTrigger | Opaque;

export interface StateCondition {
  kind: "state";
  entityId: string;
  state: string[];
  range?: SourceRange;
}

export interface NumericStateCondition {
  kind: "numeric_state";
  entityId: string;
  above?: number;
  below?: number;
  range?: SourceRange;
}

export type Condition =
  | StateCondition
  | NumericStateCondition
  | { kind: "and"; conditions: Condition[]; range?: SourceRange }
  | { kind: "or"; conditions: Condition[]; range?: SourceRange }
  | { kind: "not"; conditions: Condition[]; range?: SourceRange }
  | Opaque;

/**
 * Supported P0 service actions: light.*, switch.*, input_boolean.*, lock.lock/unlock.
 *
 * Brightness: in P0 every light that is on counts at full brightness
 * (brightnessFraction = 1 in the lux formula, 03 §3.3). No brightness data is parsed.
 */
export interface ServiceAction {
  kind: "service";
  /** e.g. "light.turn_on" */
  service: string;
  entityIds: string[];
  range?: SourceRange;
}

/** Fixed delay only in P0. */
export interface DelayAction {
  kind: "delay";
  duration: Duration;
  range?: SourceRange;
}

export type Action = ServiceAction | DelayAction | Opaque;

/** queued/parallel are parsed and flagged "approximated as single". */
export type AutomationMode = "single" | "restart" | "queued" | "parallel";

export interface Automation {
  /** Stable identifier (HA `id` if present, otherwise derived from position). */
  id: string;
  alias?: string;
  mode: AutomationMode;
  /** True when mode was queued/parallel and is simulated as single. */
  modeApproximated?: boolean;
  triggers: Trigger[];
  conditions: Condition[];
  actions: Action[];
  range?: SourceRange;
}

/** One entry in the coverage panel: an unsupported construct, with reason and line. */
export interface CoverageItem {
  automationId: string;
  reason: string;
  range?: SourceRange;
}

export interface Coverage {
  /** Supported vs total constructs, for the "Coverage 23/25" chip. */
  supported: number;
  total: number;
  unsupported: CoverageItem[];
}

export interface IR {
  automations: Automation[];
  coverage: Coverage;
  diagnostics: Diagnostic[];
}

// ---------------------------------------------------------------------------
// Environment and commands (03 §3.3, §3.4)
// ---------------------------------------------------------------------------

export type AmbientLevel = "dark" | "dusk" | "day";

/**
 * Commands issued by the explorer (03 §3.4). Automations are not commanded,
 * with one exception: `FireOpaque` fires an opaque trigger, so the
 * non-deterministic choice stays inside the seeded command stream (03 §3.2).
 */
export type EnvCommand =
  | { kind: "Motion"; area: string; on: boolean }
  | { kind: "Presence"; person: string; home: boolean }
  | { kind: "Door"; entityId: string; open: boolean }
  | { kind: "SetAmbient"; area: string; level: AmbientLevel }
  | { kind: "ManualToggle"; light: string }
  | { kind: "FireOpaque"; automationId: string; triggerIndex: number }
  | { kind: "Advance"; deltaMs: TimeMs | "to_next_timer" };

/**
 * layout.json: rooms ↔ entities (03 §1). Light contribution is configurable here
 * (03 §3.3; default 350 lx for a "living-room ceiling light").
 */
export interface Area {
  id: string;
  name: string;
  /**
   * When layout.json omits contributionLux for a light, the layout loader fills
   * it from Assumptions.defaultLightContributionLux.
   */
  lights: Array<{ entityId: string; contributionLux: number }>;
  luxSensors: string[];
  motionSensors: string[];
  doors: string[];
}

export interface Layout {
  areas: Area[];
}

/** Explicit, visible modelling assumptions (Assumptions drawer, exported reports). */
export interface Assumptions {
  /** Default 2000 ms. */
  reportIntervalMs: TimeMs;
  /** Default 5 lx. */
  deadbandLux: number;
  /** Used when layout.json omits a light's contribution. Default 350 lx (03 §3.3). */
  defaultLightContributionLux: number;
  /** Ambient lux per level (defaults: dark 5, dusk 80, day 600). */
  ambientLux: Record<AmbientLevel, number>;
  /** Cascade-ordering assumption A-ORD: FIFO at the current instant. */
  ordering: "A-ORD-fifo";
  cascadeBound: number;
  horizonMs: TimeMs;
  environmentEnabled: boolean;
}

// ---------------------------------------------------------------------------
// TraceStep (03 §3.2, 05 §3 causal chain)
// ---------------------------------------------------------------------------

export type TraceChannel = "env" | "sensor" | "automation" | "state" | "timer";

export type SimEvent =
  | { kind: "StateChanged"; entityId: string; old: string | null; new: string }
  | { kind: "TimerFired"; id: string }
  | { kind: "SensorReport"; entityId: string; value: number }
  | { kind: "EnvCommand"; command: EnvCommand };

/** Why an automation fired: the trigger that matched and the condition results. */
export interface CausalLink {
  automationId: string;
  /** Index into Automation.triggers. */
  triggerIndex: number;
  /** Human-readable, e.g. "numeric_state crossed above 300". */
  triggerDescription: string;
  conditions: Array<{ description: string; passed: boolean }>;
  /** Mode outcome, e.g. "started", "ignored: already running (single)", "restarted". */
  runOutcome: "started" | "ignored_already_running" | "restarted" | "skipped_conditions_failed";
  /** Index of the TraceStep whose effect caused this one. */
  causedByStep?: number;
}

export interface TraceStep {
  index: number;
  /** Virtual time; non-decreasing across a trace (PB-4). */
  time: TimeMs;
  channel: TraceChannel;
  event: SimEvent;
  /** Resulting state change, if any. */
  effect?: { entityId: string; old: string | null; new: string };
  /** Room lux change from the environment model, if any. */
  lux?: { area: string; old: number; new: number };
  /** Present when an automation fired. */
  cause?: CausalLink;
}

// ---------------------------------------------------------------------------
// House spec monitors (03 §3.5)
// ---------------------------------------------------------------------------

/** `<entity> IS [NOT] <state>` (02 §6). */
export interface SpecIsAtom {
  kind: "is";
  entityId: string;
  state: string;
  negated: boolean;
}

/** `<sensor> ABOVE|BELOW <number>` (02 §6). */
export interface SpecNumericAtom {
  kind: "numeric";
  entityId: string;
  op: "above" | "below";
  value: number;
}

export type SpecAtom = SpecIsAtom | SpecNumericAtom;

/** Atoms combined with AND only (02 §6). */
export type SpecCondition = SpecAtom[];

/**
 * Each variant carries the source range of its sentence, for error underlines
 * and for highlighting the violated sentence.
 */
export type Monitor =
  | {
      kind: "Stability";
      entityId: string;
      maxFlips: number;
      windowMs: TimeMs;
      sentence: string;
      range?: SourceRange;
    }
  | {
      kind: "Invariant";
      guard: SpecCondition;
      forbidden: { entityId: string; state: string };
      toleranceMs: TimeMs;
      sentence: string;
      range?: SourceRange;
    }
  | {
      kind: "Response";
      trigger: SpecCondition;
      required: { entityId: string; state: string };
      withinMs: TimeMs;
      sentence: string;
      range?: SourceRange;
    };

export interface HouseSpec {
  monitors: Monitor[];
  diagnostics: Diagnostic[];
}

// ---------------------------------------------------------------------------
// Finding / Counterexample (03 §3.4, 02 §6)
// ---------------------------------------------------------------------------

/**
 * Ghost classes (05 §2.4). Mapping by violation source:
 * - Stability monitor (and the built-in oscillation monitor) → poltergeist
 * - Invariant monitor → phantom (includes the motion-light premature-off ghost)
 * - Response monitor → unmet_response
 * - cascade bound exceeded (RunawayLoop) → runaway
 */
export type GhostClass = "poltergeist" | "phantom" | "runaway" | "unmet_response";

export interface Violation {
  /** The violated EARS sentence, or the built-in oscillation monitor / RunawayLoop. */
  sentence: string;
  monitor: Monitor | "oscillation" | "runaway_loop";
  /** Index of the first violating TraceStep. */
  stepIndex: number;
  time: TimeMs;
}

/** Output of the explorer: {seed, path, commands[], trace[], violation} (03 §3.4). */
export interface Counterexample {
  seed: number;
  /** fast-check replay path. */
  path: string;
  commands: EnvCommand[];
  trace: TraceStep[];
  violation: Violation;
  /** Set only when the local-minimality check ran and passed. */
  locallyMinimal?: boolean;
  assumptions: Assumptions;
}

export interface Finding {
  id: string;
  ghostClass: GhostClass;
  title: string;
  violation: Violation;
  involvedAutomationIds: string[];
  counterexample: Counterexample;
}

// ---------------------------------------------------------------------------
// FixResult (03 §3.6)
// ---------------------------------------------------------------------------

export type FixTemplateId = "restart_mode" | "hysteresis" | "for_stabilisation";

/** Explored bound, always reported with a verdict (never "safe"). */
export interface ExploredBound {
  /** N sequences explored. */
  sequences: number;
  /** K: maximum commands per sequence. */
  maxCommands: number;
  seeds: number[];
  timedOut: boolean;
}

export type ReverifyOutcome =
  | { kind: "no_violation_in_bound" }
  | { kind: "ghost_persists"; counterexample: Counterexample }
  | { kind: "new_ghost_introduced"; finding: Finding };

export interface FixResult {
  findingId: string;
  template: FixTemplateId;
  /** YAML diff with source line numbers, and the patched IR. */
  patchedIr: IR;
  diff: string;
  /** "Why this might work" and "What it assumes" (05 §3 screen 3). */
  rationale: string;
  assumes: string[];
  /** Replay of the stored counterexample on the patched IR. */
  replayedOriginal: ReverifyOutcome;
  /** Fresh seeds with the same budget. */
  outcome: ReverifyOutcome;
  bound: ExploredBound;
  assumptions: Assumptions;
}

// ---------------------------------------------------------------------------
// Investigation (03 §3.4; 05 export: engine version and seed in the report)
// ---------------------------------------------------------------------------

/** Defaults (03 §3.4): numRuns 300, maxCommands 20, timeout 8 s. Seed 42 for MWP-6. */
export interface Budget {
  numRuns: number;
  maxCommands: number;
  timeoutMs: TimeMs;
  seed: number;
}

/**
 * Result of one séance. `findings` may be empty (Quiet House, MWP-6); the
 * result is then reported as a bound, never as "safe".
 */
export interface InvestigationResult {
  findings: Finding[];
  bound: ExploredBound;
  budget: Budget;
  assumptions: Assumptions;
  /** Kept so exported reports include per-light contributions (03 §3.3). */
  layout: Layout;
  coverage: Coverage;
  engineVersion: string;
}
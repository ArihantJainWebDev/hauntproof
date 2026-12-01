/**
 * Causal annotation types (M6). Source: .kiro/specs/causal-annotation/design.md,
 * "Types". Types only, plus the version constant.
 *
 * Every value is plain data (strings, finite numbers, booleans, null, arrays, plain
 * objects), so an annotation survives JSON and structured cloning (Requirement 2.4).
 */

import type { EnvError } from "../env";
import type { SimError } from "../sim";
import type { AutomationMode, CausalLink, Counterexample, EnvCommand, IR, Layout, TimeMs, TraceChannel } from "../types";

export const ANNOTATION_VERSION = 1 as const;

export interface AnnotateInput {
  ir: IR;
  layout: Layout;
  counterexample: Counterexample;
  /** The `initialStates` option the explorer was given, if any (the worker passes none). */
  initialStates?: Record<string, string>;
}

export type AnnotateError =
  | { code: "invalid_trace"; message: string }
  | { code: "environment_rejected"; error: EnvError }
  | { code: "simulator_rejected"; error: SimError }
  /** The inputs do not reproduce the stored trace (A-03). */
  | { code: "trace_mismatch"; firstDifferentIndex: number; storedLength: number; replayedLength: number };

export type AnnotateResult = { ok: true; annotation: TraceAnnotation } | { ok: false; error: AnnotateError };

export interface TraceAnnotation {
  version: typeof ANNOTATION_VERSION;
  initialStates: Record<string, string>;
  /** steps[i] describes trace[i]. */
  steps: StepAnnotation[];
  violation: ViolationExplanation;
  /** Present only for a Response violation. */
  unmetResponse?: UnmetResponseExplanation;
  /** Approximations and fallbacks, in the order they arose. */
  notes: string[];
}

export interface StepAnnotation {
  index: number;
  time: TimeMs;
  channel: TraceChannel;
  /** One plain-English line, no markup, 1-based step references. */
  line: string;
  what: StepWhat;
  automation?: AutomationAnnotation;
  effect?: EffectAnnotation;
  /** One entry per area whose modelled lux this step can change; [] otherwise. */
  lux: LuxChangeAnnotation[];
  /** Modelled lux of every layout area (first occurrence of each id) after this step. */
  roomLux: Record<string, number | null>;
  report?: ReportAnnotation;
  edge?: EdgeAnnotation;
  flips?: FlipAnnotation;
  violation?: { sentence: string; why: string };
}

export type StepWhat =
  | { kind: "env_command"; command: EnvCommand }
  | { kind: "sensor_report"; entityId: string; value: number }
  | { kind: "timer"; timerId: string; timer: TimerAnnotation }
  | { kind: "state_change" }
  | { kind: "automation" };

export type TimerAnnotation =
  | { kind: "wait_expiry"; automationId: string; automationStep: number }
  | { kind: "delay_end"; automationId: string; runStartStep: number; resumedStep: number }
  | { kind: "unclassified" };

export interface AutomationAnnotation {
  automationId: string;
  alias: string | null;
  mode: AutomationMode;
  modeApproximated: boolean;
  triggerIndex: number;
  triggerKind: "state" | "numeric_state" | "opaque";
  /** Entity the trigger text names; null only for an opaque trigger. */
  triggerEntityId: string | null;
  triggerText: string;
  recordedTriggerDescription: string;
  conditions: ConditionAnnotation[];
  /** False when the stored results could not be paired with the IR (fallback, Req 4.8). */
  conditionsExact: boolean;
  outcome: CausalLink["runOutcome"];
  outcomeText: string;
  causedByStep: number | null;
  /** Run_Writes whose causedByStep is this step, in trace order. */
  writes: number[];
}

export interface ConditionAnnotation {
  /** Simulator condition path: "0", "1", "2.0", ... */
  path: string;
  text: string;
  evaluated: boolean;
  passed: boolean | null;
  observed: string | null;
  recordedDescription: string | null;
}

export type EffectCause =
  | { kind: "automation"; automationId: string; automationStep: number }
  | { kind: "environment"; step: number }
  | { kind: "none" };

export interface EffectAnnotation {
  entityId: string;
  old: string | null;
  new: string;
  cause: EffectCause;
}

export interface LuxChangeAnnotation {
  areaId: string;
  before: number | null;
  after: number | null;
}

export interface ReportAnnotation {
  sensorId: string;
  areaId: string | null;
  value: number;
  modelledLux: number | null;
  matches: boolean;
  /** False for a zero report interval (Req 7.5). */
  exact: boolean;
  reflectsSteps: number[];
  delayMs: number | null;
}

export interface EdgeAnnotation {
  automationId: string;
  fromEntityId: string | null;
  toEntityId: string;
}

export interface FlipAnnotation {
  source: "stability" | "oscillation" | "loop_check";
  entityId: string;
  count: number;
  /** Flips allowed: maxFlips, OSCILLATION_MAX_FLIPS, or LOOP_CHECK_MIN_FLIPS - 1. */
  limit: number;
  windowMs: number | null;
  /** Loop check only: distinct runs among the counted flips. */
  runs?: number;
}

export interface ViolationExplanation {
  source: "stability" | "oscillation" | "loop_check" | "invariant" | "response" | "runaway";
  sentence: string;
  stepIndex: number;
  time: TimeMs;
  entityId: string | null;
  anchorStep: number | null;
  why: string;
}

export interface ResponderAnnotation {
  automationId: string;
  alias: string | null;
  verdict: "never_triggered" | "condition_failed" | "ran";
  step: number | null;
  text: string;
}

export interface UnmetResponseExplanation {
  openedAtStep: number | null;
  openedAt: TimeMs;
  deadline: TimeMs;
  required: { entityId: string; state: string };
  stateAtDeadline: string | null;
  responders: ResponderAnnotation[];
  text: string;
}

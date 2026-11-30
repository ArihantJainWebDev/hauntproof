import type { MonitorOptions, MonitorResult } from "../../../src/spec/runner";
import type { Monitor, SpecAtom, SpecCondition, TraceStep, Violation } from "../../../src/types";

/**
 * Reference_Monitor (Req 19.1, PB-12): a brute-force recomputation of the
 * monitor semantics of Requirements 12 to 16, written from the requirement text.
 *
 * No incremental state: the full State_Timeline is rebuilt up front, and every
 * TraceStep and every Deadline is checked by plain nested loops. It imports only
 * types from the engine, never evaluator or runner logic.
 */

/** Oscillation_Constants (Req 16.2, 16.3), restated here on purpose. */
const REF_OSC_MAX_FLIPS = 4;
const REF_OSC_WINDOW_MS = 60_000;

const FINITE_NUMBER_RE = /^[+-]?([0-9]+(\.[0-9]*)?|\.[0-9]+)([eE][+-]?[0-9]+)?$/;

/** Finite_Number_State (Req 12.10). */
function refIsFiniteNumberState(state: string): boolean {
  return FINITE_NUMBER_RE.test(state) && Number.isFinite(Number(state));
}

/** Atom truth on one state map (Req 12.4–12.7). */
function refAtom(atom: SpecAtom, states: Record<string, string>): boolean {
  const has = Object.prototype.hasOwnProperty.call(states, atom.entityId);
  const state = has ? states[atom.entityId] : undefined;
  if (atom.kind === "is") {
    if (state === undefined) return atom.negated;
    return atom.negated ? state !== atom.state : state === atom.state;
  }
  if (state === undefined || !refIsFiniteNumberState(state)) return false;
  const v = Number(state);
  return atom.op === "above" ? v > atom.value : v < atom.value;
}

/** SpecCondition = conjunction of its Atoms (Req 12.9). */
export function refCondition(cond: SpecCondition, states: Record<string, string>): boolean {
  for (const atom of cond) if (!refAtom(atom, states)) return false;
  return true;
}

/** `entityId` is in `state` (absent never matches). */
function refInState(states: Record<string, string>, entityId: string, state: string): boolean {
  return Object.prototype.hasOwnProperty.call(states, entityId) && states[entityId] === state;
}

/** Flip of `entityId` (Glossary): effect present, old not null, new differs from old. */
function refIsFlipOf(step: TraceStep, entityId: string): boolean {
  const e = step.effect;
  return e !== undefined && e.entityId === entityId && e.old !== null && e.new !== e.old;
}

/** Automation_Flip of `entityId`: a Flip whose TraceStep has a `cause`. */
function refIsAutomationFlipOf(step: TraceStep, entityId: string): boolean {
  return refIsFlipOf(step, entityId) && step.cause !== undefined;
}

/** Stimulus_Step: channel `env` with an EnvCommand that is not `Advance`. */
function refIsStimulus(step: TraceStep): boolean {
  return (
    step.channel === "env" &&
    step.event.kind === "EnvCommand" &&
    step.event.command.kind !== "Advance"
  );
}

/**
 * Full State_Timeline (Req 12.2): entry 0 is Initial_States (time 0); entry i + 1
 * is the state map after trace[i] (time trace[i].time).
 */
export function refTimeline(
  trace: TraceStep[],
  initialStates: Record<string, string>,
): Array<{ time: number; states: Record<string, string> }> {
  const out: Array<{ time: number; states: Record<string, string> }> = [];
  let current: Record<string, string> = { ...initialStates };
  out.push({ time: 0, states: current });
  for (const step of trace) {
    const next = { ...current };
    if (step.effect !== undefined) next[step.effect.entityId] = step.effect.new;
    out.push({ time: step.time, states: next });
    current = next;
  }
  return out;
}

/** Index of the last TraceStep with time ≤ `deadline`, or −1 (Req 14.4, 15.5). */
function refLastStepAtOrBefore(trace: TraceStep[], deadline: number): number {
  let idx = -1;
  for (let i = 0; i < trace.length; i++) if (trace[i]!.time <= deadline) idx = i;
  return idx;
}

/** Stability (Req 13): smallest k whose Automation_Flip pushes the window count above maxFlips. */
function refStability(
  m: Extract<Monitor, { kind: "Stability" }>,
  trace: TraceStep[],
): Violation | undefined {
  for (let k = 0; k < trace.length; k++) {
    const sk = trace[k]!;
    if (!refIsAutomationFlipOf(sk, m.entityId)) continue;
    const t = sk.time;
    let count = 0;
    for (let j = 0; j <= k; j++) {
      const sj = trace[j]!;
      if (refIsAutomationFlipOf(sj, m.entityId) && sj.time > t - m.windowMs && sj.time <= t) {
        count++;
      }
    }
    if (count > m.maxFlips) return { sentence: m.sentence, monitor: m, stepIndex: k, time: t };
  }
  return undefined;
}

/**
 * Entry_Step of a Bad_Interval whose first Trace_Position is timeline position
 * `p` (Glossary; Req 14.9). Position 0 is the Initial_States, so an interval
 * starting there has no Entry_Step. Otherwise the Start_Step is trace[p − 1];
 * scan backwards from it for the largest-index TraceStep j after which
 * `forbidden.entityId` is in `forbidden.state` (timeline[j + 1]) and before which
 * it was not (timeline[j]). Returns the step index, or −1 when there is none.
 */
function refEntryStep(
  m: Extract<Monitor, { kind: "Invariant" }>,
  timeline: Array<{ time: number; states: Record<string, string> }>,
  p: number,
): number {
  const { entityId, state } = m.forbidden;
  for (let j = p - 1; j >= 0; j--) {
    const after = refInState(timeline[j + 1]!.states, entityId, state);
    const before = refInState(timeline[j]!.states, entityId, state);
    if (after && !before) return j;
  }
  return -1;
}

/**
 * Invariant (Req 14): earliest-Deadline Counted_Bad_Interval that is bad past
 * s + toleranceMs. A Bad_Interval counts only when its Entry_Step exists and has
 * a `cause` (Req 14.9–14.12).
 */
function refInvariant(
  m: Extract<Monitor, { kind: "Invariant" }>,
  trace: TraceStep[],
  timeline: Array<{ time: number; states: Record<string, string> }>,
  observationTime: number,
): Violation | undefined {
  const bad = (p: number): boolean =>
    refCondition(m.guard, timeline[p]!.states) &&
    refInState(timeline[p]!.states, m.forbidden.entityId, m.forbidden.state);
  for (let p = 0; p < timeline.length; p++) {
    // A bad interval starts at p when p is bad and p − 1 is not (or p is the initial position).
    if (!bad(p) || (p > 0 && bad(p - 1))) continue;
    // Counted_Bad_Interval check (Req 14.9, 14.10): Entry_Step must exist and have a cause.
    const entry = refEntryStep(m, timeline, p);
    if (entry < 0 || trace[entry]!.cause === undefined) continue;
    const s = timeline[p]!.time;
    const deadline = s + m.toleranceMs;
    // Interval end: time of the first later position that is not bad, else Observation_Time.
    let endTime = observationTime;
    for (let q = p + 1; q < timeline.length; q++) {
      if (!bad(q)) {
        endTime = timeline[q]!.time;
        break;
      }
    }
    if (endTime > deadline) {
      return {
        sentence: m.sentence,
        monitor: m,
        stepIndex: refLastStepAtOrBefore(trace, deadline),
        time: deadline,
      };
    }
  }
  return undefined;
}

/** Response (Req 15): earliest-Deadline unsatisfied window whose Deadline has passed. */
function refResponse(
  m: Extract<Monitor, { kind: "Response" }>,
  trace: TraceStep[],
  timeline: Array<{ time: number; states: Record<string, string> }>,
  observationTime: number,
): Violation | undefined {
  let best: Violation | undefined;
  for (let i = 0; i < trace.length; i++) {
    // Rising edge after step i; the initial truth (position 0) opens nothing.
    const before = refCondition(m.trigger, timeline[i]!.states);
    const after = refCondition(m.trigger, timeline[i + 1]!.states);
    if (before || !after) continue;
    const deadline = trace[i]!.time + m.withinMs;
    let satisfied = false;
    for (let j = i; j < trace.length; j++) {
      if (trace[j]!.time > deadline) break;
      if (refInState(timeline[j + 1]!.states, m.required.entityId, m.required.state)) {
        satisfied = true;
        break;
      }
    }
    if (satisfied) continue;
    let passed = deadline < observationTime;
    for (let j = i + 1; j < trace.length; j++) if (trace[j]!.time > deadline) passed = true;
    if (!passed) continue;
    if (best === undefined || deadline < best.time) {
      best = {
        sentence: m.sentence,
        monitor: m,
        stepIndex: refLastStepAtOrBefore(trace, deadline),
        time: deadline,
      };
    }
  }
  return best;
}

/**
 * Oscillation (Req 16.2), existential reading: at an Automation_Flip k (time t) a
 * violation exists if more than 4 Automation_Flips of the entity have time in
 * (t − 60 000, t], index ≤ k, and index greater than the last Stimulus_Step before k.
 */
function refOscillation(entityId: string, trace: TraceStep[]): Violation | undefined {
  for (let k = 0; k < trace.length; k++) {
    const sk = trace[k]!;
    if (!refIsAutomationFlipOf(sk, entityId)) continue;
    const t = sk.time;
    let lastStimulus = -1;
    for (let j = 0; j < k; j++) if (refIsStimulus(trace[j]!)) lastStimulus = j;
    let count = 0;
    for (let j = lastStimulus + 1; j <= k; j++) {
      const sj = trace[j]!;
      if (refIsAutomationFlipOf(sj, entityId) && sj.time > t - REF_OSC_WINDOW_MS && sj.time <= t) {
        count++;
      }
    }
    if (count > REF_OSC_MAX_FLIPS) {
      return {
        sentence:
          `Built-in oscillation monitor: ${entityId} flipped more than ${REF_OSC_MAX_FLIPS} ` +
          `times in ${REF_OSC_WINDOW_MS / 1000} seconds with no outside event`,
        monitor: "oscillation",
        stepIndex: k,
        time: t,
      };
    }
  }
  return undefined;
}

/**
 * Brute-force counterpart of `runMonitors` (Req 19.1). Same argument order;
 * `observationTime` defaults to the last step's time, or 0 (Req 17.4);
 * oscillation is on unless `options.oscillation === false` (Req 16.4).
 */
export function referenceMonitors(
  monitors: Monitor[],
  trace: TraceStep[],
  initialStates: Record<string, string>,
  options: MonitorOptions = {},
  observationTime?: number,
): MonitorResult {
  const obs = observationTime ?? (trace.length > 0 ? trace[trace.length - 1]!.time : 0);
  const timeline = refTimeline(trace, initialStates);

  // Each found violation carries its monitor-order key (Req 17.5).
  const found: Array<{ v: Violation; order: number; entity: string }> = [];
  monitors.forEach((m, order) => {
    let v: Violation | undefined;
    if (m.kind === "Stability") v = refStability(m, trace);
    else if (m.kind === "Invariant") v = refInvariant(m, trace, timeline, obs);
    else v = refResponse(m, trace, timeline, obs);
    if (v !== undefined) found.push({ v, order, entity: "" });
  });

  if (options.oscillation !== false) {
    const stabilityEntities = new Set<string>();
    for (const m of monitors) if (m.kind === "Stability") stabilityEntities.add(m.entityId);
    const watched = new Set<string>();
    for (const step of trace) {
      const e = step.effect;
      if (e !== undefined && refIsAutomationFlipOf(step, e.entityId)) watched.add(e.entityId);
    }
    for (const entityId of watched) {
      if (stabilityEntities.has(entityId)) continue; // Req 16.7
      const v = refOscillation(entityId, trace);
      if (v !== undefined) found.push({ v, order: monitors.length, entity: entityId });
    }
  }

  found.sort((a, b) => {
    if (a.v.time !== b.v.time) return a.v.time - b.v.time;
    if (a.v.stepIndex !== b.v.stepIndex) return a.v.stepIndex - b.v.stepIndex;
    if (a.order !== b.order) return a.order - b.order;
    return a.entity < b.entity ? -1 : a.entity > b.entity ? 1 : 0;
  });
  const violations = found.map((f) => f.v);
  return { violations, first: violations[0] };
}

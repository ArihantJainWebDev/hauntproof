// Normalisation (Sim_Side, pure). Requirement 11.1, 11.2, 11.4, 11.5, 11.8.
//
// Turns the Raw_Capture of an HA Run and the Hauntproof_Trace into
// Entity_Sequences of Normalised_Values, and extracts the S1 light Flips of
// each side. Every function here is a pure, total function of its inputs: no
// file, network, clock or randomness access, and malformed input yields empty
// results rather than an exception. ISO times are read with `Date.parse`.

import type { TraceStep } from "@hauntproof/engine";
import type { EntitySequences, SeqEntry } from "./comparator";
import { TOLERANCE_MS } from "./comparator";
import type { ScenarioDefinition } from "./scenario.mjs";

/** One captured `state_changed` message (shape written by scripts/lib/capture.mjs). */
export interface RawCaptureEntry {
  event: unknown;
  haEventIso: string;
  localReceiptIso: string;
}

/** The Raw_Capture file `raw-capture.json`. */
export interface RawCapture {
  subscribedAtIso: string;
  t0HaIso: string | null;
  entries: RawCaptureEntry[];
}

/** The part of a Hauntproof_Trace normalisation reads. */
export interface TraceLike {
  trace: readonly TraceStep[];
}

// A plain decimal literal, optionally signed, with an optional exponent.
// Rejects "", whitespace, "0x10", "Infinity" and "NaN", which `Number` would
// otherwise turn into numbers.
const DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

/**
 * Normalised_Value (Requirement 11.5): an `input_number` value that parses as
 * a finite number becomes that number, so `"360.0"` and `"360"` compare
 * equal; every other value, including `unknown` and `unavailable`, stays the
 * string unchanged.
 */
export function normaliseValue(entityId: string, raw: string): number | string {
  if (typeof raw !== "string") return String(raw);
  if (typeof entityId !== "string" || !entityId.startsWith("input_number.")) return raw;
  if (!DECIMAL.test(raw)) return raw;
  const n = Number(raw);
  return Number.isFinite(n) ? n : raw;
}

/** Compared_Window end for a Run: window end minus the Tolerance. */
export function comparedWindowMs(windowEndMs: number): number {
  return windowEndMs - TOLERANCE_MS;
}

/**
 * Kept for matching: 0 <= offsetMs <= windowEndMs, that is the Compared_Window
 * plus the 1 s margin past its end. The Comparator applies the margin rule and
 * drops what does not count (Requirement 11.1).
 */
function inMatchingRange(offsetMs: number, windowEndMs: number): boolean {
  return Number.isFinite(offsetMs) && offsetMs >= 0 && offsetMs <= windowEndMs;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function declaredEntities(def: ScenarioDefinition): string[] {
  const helpers = def?.json?.helpers;
  if (!Array.isArray(helpers)) return [];
  return [...new Set(helpers.map((h) => h.entityId))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function entityByRole(def: ScenarioDefinition, role: "light" | "ambient"): string | undefined {
  const helpers = def?.json?.helpers;
  if (!Array.isArray(helpers)) return undefined;
  return helpers.find((h) => h.role === role)?.entityId;
}

function lightEntity(def: ScenarioDefinition): string | undefined {
  return entityByRole(def, "light");
}

/** The Scenario's `ambient` Helper, if it declares one. */
function ambientEntity(def: ScenarioDefinition): string | undefined {
  return entityByRole(def, "ambient");
}

/** An empty sequence for every declared Helper, keys in sorted order. */
function emptySequences(entities: string[]): EntitySequences {
  const out: EntitySequences = {};
  for (const id of entities) out[id] = [];
  return out;
}

/** Sorts each sequence by offset, keeping capture order for equal offsets. */
function sortSequences(seqs: EntitySequences): EntitySequences {
  for (const id of Object.keys(seqs)) {
    const seq = seqs[id] as SeqEntry[];
    seqs[id] = seq
      .map((e, i) => ({ e, i }))
      .sort((a, b) => a.e.offsetMs - b.e.offsetMs || a.i - b.i)
      .map(({ e }) => e);
  }
  return seqs;
}

/** A `state_changed` event decoded from one Raw_Capture entry. */
interface StateChange {
  entityId: string;
  oldState: string | null;
  newState: string;
  contextId: string | null;
  parentId: string | null;
  offsetMs: number;
}

/**
 * Reads one Raw_Capture entry. Accepts the full socket event message
 * (`{ type: "event", event: {...} }`) or the inner event object.
 */
function decodeEntry(entry: unknown, t0Ms: number): StateChange | null {
  if (!isRecord(entry)) return null;
  let ev: unknown = entry.event;
  if (isRecord(ev) && ev.type === "event" && isRecord(ev.event)) ev = ev.event;
  if (!isRecord(ev)) return null;
  if (ev.event_type !== undefined && ev.event_type !== "state_changed") return null;
  const data = ev.data;
  if (!isRecord(data)) return null;
  const newState = data.new_state;
  if (!isRecord(newState) || typeof newState.state !== "string") return null;
  const entityId = typeof data.entity_id === "string" ? data.entity_id : newState.entity_id;
  if (typeof entityId !== "string") return null;
  const oldState = isRecord(data.old_state) && typeof data.old_state.state === "string" ? data.old_state.state : null;

  const ctx = isRecord(ev.context) ? ev.context : isRecord(newState.context) ? newState.context : null;
  const contextId = ctx !== null && typeof ctx.id === "string" ? ctx.id : null;
  const parentId = ctx !== null && typeof ctx.parent_id === "string" ? ctx.parent_id : null;

  if (typeof entry.haEventIso !== "string") return null;
  const eventMs = Date.parse(entry.haEventIso);
  if (!Number.isFinite(eventMs)) return null;

  // No correction for Driver jitter (Requirement 11.2).
  return { entityId, oldState, newState: newState.state, contextId, parentId, offsetMs: eventMs - t0Ms };
}

/** Decoded state changes of a Raw_Capture, or [] when T0 is unknown. */
function stateChanges(raw: RawCapture): StateChange[] {
  if (!isRecord(raw) || typeof raw.t0HaIso !== "string") return [];
  const t0Ms = Date.parse(raw.t0HaIso);
  if (!Number.isFinite(t0Ms) || !Array.isArray(raw.entries)) return [];
  const out: StateChange[] = [];
  for (const entry of raw.entries) {
    const c = decodeEntry(entry, t0Ms);
    if (c !== null) out.push(c);
  }
  return out;
}

/** A state change in the Normalised_Value sense (attribute-only events are not). */
function changesValue(entityId: string, oldState: string | null, newState: string): boolean {
  return oldState === null || normaliseValue(entityId, oldState) !== normaliseValue(entityId, newState);
}

/**
 * HA Entity_Sequences from a Raw_Capture (Requirements 11.1, 11.2, 11.4).
 *
 * One sequence per declared Helper (empty when it never changed). Each
 * `state_changed` of a declared Helper gives `{ offsetMs: haEventTime − T0,
 * value: normaliseValue(new_state.state) }`; only entries with
 * `0 ≤ offsetMs ≤ windowEndMs` are kept (the Compared_Window ends at
 * `windowEndMs − 1000`; the last second is the margin the Comparator needs
 * for its margin rule and drops itself). Changes of the Scenario's
 * `ambient` Helper (S1: `input_number.living_ambient`), if it has one, are kept only when their context ID is one of `driverContextIds`
 * (the contexts HA returned for the Driver's service calls), since nothing
 * else on the HA side is a stimulus. `windowEndMs` comes from `ha.json`.
 */
export function haSequences(
  raw: RawCapture,
  def: ScenarioDefinition,
  driverContextIds: readonly string[],
  windowEndMs: number,
): EntitySequences {
  const entities = declaredEntities(def);
  const out = emptySequences(entities);
  const driver = new Set(Array.isArray(driverContextIds) ? driverContextIds : []);
  const ambient = ambientEntity(def);
  for (const c of stateChanges(raw)) {
    const seq = out[c.entityId];
    if (seq === undefined || !Object.prototype.hasOwnProperty.call(out, c.entityId)) continue;
    if (!inMatchingRange(c.offsetMs, windowEndMs)) continue;
    if (!changesValue(c.entityId, c.oldState, c.newState)) continue;
    if (ambient !== undefined && c.entityId === ambient && (c.contextId === null || !driver.has(c.contextId))) continue;
    seq.push({ offsetMs: c.offsetMs, value: normaliseValue(c.entityId, c.newState) });
  }
  return sortSequences(out);
}

/**
 * Hauntproof Entity_Sequences from the `state`-channel steps of a
 * Hauntproof_Trace (Requirement 11.1): `offsetMs = step.time`,
 * `value = normaliseValue(effect.new)`, same range `0 ≤ offsetMs ≤ windowEndMs`
 * as the HA side.
 */
export function hpSequences(trace: TraceLike, def: ScenarioDefinition, windowEndMs: number): EntitySequences {
  const entities = declaredEntities(def);
  const out = emptySequences(entities);
  const steps = isRecord(trace) && Array.isArray(trace.trace) ? trace.trace : [];
  for (const step of steps) {
    if (!isRecord(step) || step.channel !== "state") continue;
    const effect = step.effect;
    if (!isRecord(effect) || typeof effect.entityId !== "string" || typeof effect.new !== "string") continue;
    if (!Object.prototype.hasOwnProperty.call(out, effect.entityId)) continue;
    if (typeof step.time !== "number" || !inMatchingRange(step.time, windowEndMs)) continue;
    const old = typeof effect.old === "string" ? effect.old : null;
    if (!changesValue(effect.entityId, old, effect.new)) continue;
    (out[effect.entityId] as SeqEntry[]).push({
      offsetMs: step.time,
      value: normaliseValue(effect.entityId, effect.new),
    });
  }
  return sortSequences(out);
}

/**
 * HA Flips (Requirement 11.8): offsets of `state_changed` events of the
 * Scenario's `light` Helper whose `context.parent_id` is non-null (caused by
 * an automation run), with `0 ≤ offsetMs ≤ windowEndMs`, in ascending order.
 */
export function haFlips(raw: RawCapture, def: ScenarioDefinition, windowEndMs: number): number[] {
  const light = lightEntity(def);
  if (light === undefined) return [];
  const out: number[] = [];
  for (const c of stateChanges(raw)) {
    if (c.entityId !== light || c.parentId === null) continue;
    if (c.oldState === null || c.oldState === c.newState) continue;
    if (!inMatchingRange(c.offsetMs, windowEndMs)) continue;
    out.push(c.offsetMs);
  }
  return out.sort((a, b) => a - b);
}

/**
 * Hauntproof Flips (Requirement 11.8): offsets of trace steps on the
 * Scenario's `light` Helper that carry a `cause`, with a non-null
 * `effect.old` and `effect.new !== effect.old`, with `0 ≤ step.time ≤ windowEndMs`.
 */
export function hpFlips(trace: TraceLike, def: ScenarioDefinition, windowEndMs: number): number[] {
  const light = lightEntity(def);
  if (light === undefined) return [];
  const steps = isRecord(trace) && Array.isArray(trace.trace) ? trace.trace : [];
  const out: number[] = [];
  for (const step of steps) {
    if (!isRecord(step) || step.cause === undefined || step.cause === null) continue;
    const effect = step.effect;
    if (!isRecord(effect) || effect.entityId !== light) continue;
    if (effect.old === null || effect.old === undefined || effect.new === effect.old) continue;
    if (typeof step.time !== "number" || !inMatchingRange(step.time, windowEndMs)) continue;
    out.push(step.time);
  }
  return out.sort((a, b) => a - b);
}

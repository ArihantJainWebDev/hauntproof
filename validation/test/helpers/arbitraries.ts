// Shared fast-check arbitraries for the ha-agreement property tests (task 4.5).
// Requirements: 11.12, 11.13, 11.14, 11.15, 11.16.
//
// Every entity ID comes from the four P0 Scenario_Definitions, loaded with
// `loadScenario`; nothing here types an entity ID or a window of its own.
// All randomness comes from fast-check, so a failing run replays with FC_SEED.
//
// Offsets are generated so that the Tolerance properties can shift them
// without leaving the Compared_Window or changing order:
//   - every offset lies in [OFFSET_MARGIN_MS, comparedWindowMs − OFFSET_MARGIN_MS];
//   - consecutive offsets of one sequence are at least MIN_GAP_MS apart.
// With OFFSET_MARGIN_MS = 1500 and MIN_GAP_MS = 2500, shifting a whole side by
// |d| ≤ 1000, or a single entry by |d| ≤ MAX_SINGLE_SHIFT_MS (1200), keeps
// every entry inside [0, comparedWindowMs] and keeps each sequence strictly
// increasing. Every arbitrary returns the `comparedWindowMs` it used.

import { DEFAULT_ASSUMPTIONS, type AmbientLevel } from "@hauntproof/engine";
import fc from "fast-check";
import type { EntitySequences, SeqEntry } from "../../src/comparator";
import { TOLERANCE_MS } from "../../src/comparator";
import type { RawCapture, RawCaptureEntry } from "../../src/normalise";
import { GZIP_THRESHOLD_BYTES } from "../../src/runRecord.mjs";
import { listP0, loadScenario } from "../../src/scenario.mjs";
import type { HelperDef, PhysicalParameters, Role, ScenarioDefinition, Stimulus } from "../../src/scenario.mjs";

/** Distance of every generated offset from both ends of the Compared_Window. */
export const OFFSET_MARGIN_MS = 1500;
/** Smallest gap between consecutive offsets of one generated sequence. */
export const MIN_GAP_MS = 2500;
/** Largest extra gap added on top of MIN_GAP_MS. */
export const MAX_EXTRA_GAP_MS = 2000;
/** Largest single-entry shift that keeps order and the window (> TOLERANCE_MS). */
export const MAX_SINGLE_SHIFT_MS = 1200;
/** Smallest generated Compared_Window. */
export const MIN_WINDOW_MS = 2 * OFFSET_MARGIN_MS;
/** Upper bound on entries per generated sequence. */
export const MAX_SEQUENCE_LENGTH = 8;

// ---------------------------------------------------------------------------
// The four P0 Scenario_Definitions
// ---------------------------------------------------------------------------

function loadP0(): ScenarioDefinition[] {
  const ids = listP0();
  if (!ids.ok) throw new Error(`listP0 failed: ${ids.error}`);
  return ids.ids.map((id) => {
    const r = loadScenario(id);
    if (!r.ok) throw new Error(`loadScenario(${id}) failed: ${r.error}`);
    return r.def;
  });
}

/** The four P0 definitions, in `index.json` order. */
export const P0_DEFS: readonly ScenarioDefinition[] = loadP0();

function defById(id: string): ScenarioDefinition {
  const def = P0_DEFS.find((d) => d.json.id === id);
  if (def === undefined) throw new Error(`unknown P0 scenario "${id}"`);
  return def;
}

/** Sorted, unique entity IDs a definition declares. */
export function entitiesOf(def: ScenarioDefinition): string[] {
  return [...new Set(def.json.helpers.map((h) => h.entityId))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** The Compared_Window of a definition's Run: `schedule.endMs − Tolerance`. */
export function scenarioComparedWindowMs(def: ScenarioDefinition): number {
  return def.json.schedule.endMs - TOLERANCE_MS;
}

function defArb(scenarioId?: string): fc.Arbitrary<ScenarioDefinition> {
  return scenarioId === undefined ? fc.constantFrom(...P0_DEFS) : fc.constant(defById(scenarioId));
}

// ---------------------------------------------------------------------------
// Offsets and values
// ---------------------------------------------------------------------------

/** Builds strictly increasing offsets inside the margins of `windowMs` from extra gaps. */
function offsetsFrom(extras: readonly number[], windowMs: number): number[] {
  const hi = windowMs - OFFSET_MARGIN_MS;
  const out: number[] = [];
  for (const extra of extras) {
    const prev = out[out.length - 1];
    const next = prev === undefined ? OFFSET_MARGIN_MS + extra : prev + MIN_GAP_MS + extra;
    if (next > hi) break;
    out.push(next);
  }
  return out;
}

function maxLengthFor(windowMs: number): number {
  const span = windowMs - 2 * OFFSET_MARGIN_MS;
  return Math.max(0, Math.min(MAX_SEQUENCE_LENGTH, Math.floor(span / MIN_GAP_MS) + 1));
}

function helperOf(def: ScenarioDefinition, entityId: string): HelperDef | undefined {
  return def.json.helpers.find((h) => h.entityId === entityId);
}

/** A Normalised_Value for the entity: numbers (within bounds) or strings for `input_number`, strings otherwise. */
function valueArb(helper: HelperDef | undefined): fc.Arbitrary<number | string> {
  const unavailable = fc.constantFrom("unknown", "unavailable");
  if (helper?.domain === "input_number") {
    const num = fc.integer({ min: helper.min ?? 0, max: helper.max ?? 1000 });
    return fc.oneof({ weight: 5, arbitrary: num }, { weight: 1, arbitrary: unavailable });
  }
  return fc.oneof({ weight: 5, arbitrary: fc.constantFrom("on", "off") }, { weight: 1, arbitrary: unavailable });
}

function sequenceArb(helper: HelperDef | undefined, windowMs: number): fc.Arbitrary<SeqEntry[]> {
  const maxLength = maxLengthFor(windowMs);
  return fc
    .array(fc.record({ extra: fc.integer({ min: 0, max: MAX_EXTRA_GAP_MS }), value: valueArb(helper) }), {
      maxLength,
    })
    .map((items) => {
      const offsets = offsetsFrom(
        items.map((i) => i.extra),
        windowMs,
      );
      return offsets.map((offsetMs, i) => ({ offsetMs, value: (items[i] as { value: number | string }).value }));
    });
}

function sequencesArb(def: ScenarioDefinition, windowMs: number): fc.Arbitrary<EntitySequences> {
  const shape: Record<string, fc.Arbitrary<SeqEntry[]>> = {};
  for (const id of entitiesOf(def)) shape[id] = sequenceArb(helperOf(def, id), windowMs);
  return fc.record(shape);
}

/** A Compared_Window between MIN_WINDOW_MS and the definition's own Compared_Window. */
function windowArb(def: ScenarioDefinition): fc.Arbitrary<number> {
  const max = scenarioComparedWindowMs(def);
  return fc.oneof(
    { weight: 1, arbitrary: fc.constant(max) },
    { weight: 2, arbitrary: fc.integer({ min: MIN_WINDOW_MS, max }) },
  );
}

function copySequences(seqs: EntitySequences, jitter?: (entityId: string, position: number) => number): EntitySequences {
  const out: EntitySequences = {};
  for (const [id, seq] of Object.entries(seqs)) {
    out[id] = seq.map((e, i) => ({ offsetMs: e.offsetMs + (jitter === undefined ? 0 : jitter(id, i)), value: e.value }));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Entity_Sequences
// ---------------------------------------------------------------------------

export interface ScenarioSelector {
  /** Restrict to one P0 Scenario; any of the four when absent. */
  scenarioId?: string;
}

/** One generated Entity_Sequence set with the context `compare` needs. */
export interface SequencesSample {
  scenarioId: string;
  /** Every Helper the Scenario declares (pass as `CompareOptions.entities`). */
  entities: string[];
  isS1: boolean;
  /** Compared_Window used to place the offsets (pass as `CompareOptions.comparedWindowMs`). */
  comparedWindowMs: number;
  seqs: EntitySequences;
}

/**
 * Entity_Sequences keyed by every Helper of one P0 definition. Each sequence is
 * strictly increasing in `offsetMs`, gaps ≥ MIN_GAP_MS, offsets inside
 * [OFFSET_MARGIN_MS, comparedWindowMs − OFFSET_MARGIN_MS]; values are numbers or
 * strings for `input_number` Helpers and strings for `input_boolean` Helpers.
 */
export function entitySequencesArb(opts: ScenarioSelector = {}): fc.Arbitrary<SequencesSample> {
  return defArb(opts.scenarioId).chain((def) =>
    windowArb(def).chain((comparedWindowMs) =>
      sequencesArb(def, comparedWindowMs).map((seqs) => ({
        scenarioId: def.json.id,
        entities: entitiesOf(def),
        isS1: def.json.id === "s1",
        comparedWindowMs,
        seqs,
      })),
    ),
  );
}

/** Two Entity_Sequence sets for the same Scenario and window. */
export interface PairSample {
  scenarioId: string;
  entities: string[];
  isS1: boolean;
  comparedWindowMs: number;
  ha: EntitySequences;
  hp: EntitySequences;
}

export interface MatchingPairOptions extends ScenarioSelector {
  /**
   * Largest per-entry offset difference between `hp` and `ha` (default 0: `hp`
   * is an exact copy). Must be at most TOLERANCE_MS so the pair matches.
   */
  maxJitterMs?: number;
}

function jitteredPairArb(opts: ScenarioSelector, maxJitterMs: number): fc.Arbitrary<PairSample> {
  return entitySequencesArb(opts).chain((s) => {
    const jitterShape: Record<string, fc.Arbitrary<number[]>> = {};
    for (const id of s.entities) {
      const n = (s.seqs[id] ?? []).length;
      jitterShape[id] = fc.array(fc.integer({ min: -maxJitterMs, max: maxJitterMs }), { minLength: n, maxLength: n });
    }
    return fc.record(jitterShape).map((jitters) => ({
      scenarioId: s.scenarioId,
      entities: s.entities,
      isS1: s.isS1,
      comparedWindowMs: s.comparedWindowMs,
      ha: s.seqs,
      hp: copySequences(s.seqs, (id, i) => (jitters[id] as number[])[i] as number),
    }));
  });
}

/**
 * A matching pair: `hp` has the same entities, lengths and values as `ha`, with
 * each offset within `maxJitterMs` (default 0) of the HA offset, so
 * `compare(ha, hp)` agrees. `hp` is a fresh copy, never the same object.
 */
export function matchingPairArb(opts: MatchingPairOptions = {}): fc.Arbitrary<PairSample> {
  const maxJitterMs = opts.maxJitterMs ?? 0;
  if (!Number.isInteger(maxJitterMs) || maxJitterMs < 0 || maxJitterMs > TOLERANCE_MS) {
    throw new Error(`maxJitterMs must be an integer in [0, ${TOLERANCE_MS}], got ${maxJitterMs}`);
  }
  return jitteredPairArb(opts, maxJitterMs);
}

/**
 * Any pair for the same Scenario and window: independent sequence sets, or one
 * set and a copy jittered by up to MAX_SINGLE_SHIFT_MS (so some positions are
 * `timing` differences and the rest match). Used where both agreeing and
 * disagreeing pairs are wanted (symmetry).
 */
export function sequencePairArb(opts: ScenarioSelector = {}): fc.Arbitrary<PairSample> {
  const independent = defArb(opts.scenarioId).chain((def) =>
    windowArb(def).chain((comparedWindowMs) =>
      fc.tuple(sequencesArb(def, comparedWindowMs), sequencesArb(def, comparedWindowMs)).map(([ha, hp]) => ({
        scenarioId: def.json.id,
        entities: entitiesOf(def),
        isS1: def.json.id === "s1",
        comparedWindowMs,
        ha,
        hp,
      })),
    ),
  );
  return fc.oneof(independent, jitteredPairArb(opts, MAX_SINGLE_SHIFT_MS));
}

// ---------------------------------------------------------------------------
// S1 Flip lists
// ---------------------------------------------------------------------------

/** Matching S1 Flip lists (`hp` a copy of `ha`) with the window they were placed in. */
export interface FlipSample {
  comparedWindowMs: number;
  ha: number[];
  hp: number[];
}

export interface FlipListOptions {
  /** Compared_Window to place the Flips in; S1's own (`endMs − 1000`) when absent. */
  comparedWindowMs?: number;
}

/**
 * Matching S1 Flip offset lists: strictly increasing, gaps ≥ MIN_GAP_MS,
 * inside the margins of the window. `hp` equals `ha` element for element.
 */
export function flipListArb(opts: FlipListOptions = {}): fc.Arbitrary<FlipSample> {
  const comparedWindowMs = opts.comparedWindowMs ?? scenarioComparedWindowMs(defById("s1"));
  return fc
    .array(fc.integer({ min: 0, max: MAX_EXTRA_GAP_MS }), { maxLength: maxLengthFor(comparedWindowMs) })
    .map((extras) => {
      const ha = offsetsFrom(extras, comparedWindowMs);
      return { comparedWindowMs, ha, hp: [...ha] };
    });
}

// ---------------------------------------------------------------------------
// Raw_Capture
// ---------------------------------------------------------------------------

/** A generated Raw_Capture with everything `haSequences` / `haFlips` need. */
export interface RawCaptureSample {
  scenarioId: string;
  def: ScenarioDefinition;
  capture: RawCapture;
  /** Context IDs of the entries marked as Driver calls. */
  driverContextIds: string[];
  /** Observation_Window end as `ha.json` would record it (`schedule.endMs`). */
  windowEndMs: number;
}

export interface RawCaptureOptions extends ScenarioSelector {
  /** Pad attributes so the serialised capture exceeds GZIP_THRESHOLD_BYTES. */
  large?: boolean;
}

const ULID_CHARS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ".split("");
const contextIdArb = fc.string({ unit: fc.constantFrom(...ULID_CHARS), minLength: 26, maxLength: 26 });

/** Raw `state` string as HA sends it, including numeric strings like `"360.0"`. */
function rawStateArb(helper: HelperDef): fc.Arbitrary<string> {
  const unavailable = fc.constantFrom("unknown", "unavailable");
  if (helper.domain === "input_number") {
    const n = fc.integer({ min: helper.min ?? 0, max: helper.max ?? 1000 });
    const numeric = fc.oneof(
      n.map((v) => `${v}.0`),
      n.map((v) => `${v}`),
      fc.constantFrom("360.0", "360", "10.0", "10"),
    );
    return fc.oneof({ weight: 6, arbitrary: numeric }, { weight: 1, arbitrary: unavailable });
  }
  return fc.oneof({ weight: 6, arbitrary: fc.constantFrom("on", "off") }, { weight: 1, arbitrary: unavailable });
}

/** HA formats event times as `2024-01-01T00:00:00.123456+00:00`; accept both that and `…Z`. */
function isoArb(ms: number): fc.Arbitrary<string> {
  const z = new Date(ms).toISOString();
  return fc.oneof(
    fc.constant(z),
    fc.integer({ min: 0, max: 999 }).map((us) => `${z.slice(0, -1)}${String(us).padStart(3, "0")}+00:00`),
  );
}

interface EntryDraft {
  helper: HelperDef;
  offsetMs: number;
  state: string;
  contextId: string;
  parentId: string | null;
  isDriver: boolean;
  haIso: string;
  receiptDelayMs: number;
}

// Event times between 2024-01-01 and 2030-01-01 UTC.
const T0_MIN_MS = Date.UTC(2024, 0, 1);
const T0_MAX_MS = Date.UTC(2030, 0, 1);

/**
 * A Raw_Capture of `state_changed` events on one definition's Helpers. Times
 * are ISO strings around T0 (some before T0, some in the 1 s margin and some
 * after the window end, so the range filter is exercised); each entry has a context with an `id`
 * and a `parent_id` that is null (Driver-like) or a context ID
 * (automation-caused); `input_number` states include numeric strings such as
 * `"360.0"`. `old_state` is the previous state of the same entity (the
 * Helper's `initial` for its first event). With `large`, each entry carries a
 * padding attribute so the serialised capture is above GZIP_THRESHOLD_BYTES.
 */
export function rawCaptureArb(opts: RawCaptureOptions = {}): fc.Arbitrary<RawCaptureSample> {
  return defArb(opts.scenarioId).chain((def) => {
    const endMs = def.json.schedule.endMs;
    const draftArb = fc
      .record({
        helper: fc.constantFrom(...def.json.helpers),
        offsetMs: fc.integer({ min: -2000, max: endMs + 2000 }),
        contextId: contextIdArb,
        parent: fc.option(contextIdArb, { nil: null }),
        isDriver: fc.boolean(),
        receiptDelayMs: fc.integer({ min: 0, max: 50 }),
      })
      .chain((d) =>
        rawStateArb(d.helper).map((state) => ({ ...d, state })),
      );
    return fc
      .record({
        t0Ms: fc.integer({ min: T0_MIN_MS, max: T0_MAX_MS }),
        subscribeLeadMs: fc.integer({ min: 0, max: 5000 }),
        drafts: fc.array(draftArb, { minLength: opts.large === true ? 1 : 0, maxLength: 40 }),
      })
      .chain(({ t0Ms, subscribeLeadMs, drafts }) => {
        const sorted = [...drafts].sort((a, b) => a.offsetMs - b.offsetMs);
        return fc
          .tuple(
            isoArb(t0Ms),
            isoArb(t0Ms - subscribeLeadMs),
            ...sorted.map((d) => isoArb(t0Ms + d.offsetMs)),
          )
          .map(([t0Iso, subscribedIso, ...eventIsos]) => {
            const full: EntryDraft[] = sorted.map((d, i) => ({
              helper: d.helper,
              offsetMs: d.offsetMs,
              state: d.state,
              contextId: d.contextId,
              parentId: d.isDriver ? null : d.parent,
              isDriver: d.isDriver,
              haIso: eventIsos[i] as string,
              receiptDelayMs: d.receiptDelayMs,
            }));
            return buildSample(def, t0Ms, t0Iso, subscribedIso, full, opts.large === true);
          });
      });
  });
}

function buildSample(
  def: ScenarioDefinition,
  t0Ms: number,
  t0Iso: string,
  subscribedIso: string,
  drafts: EntryDraft[],
  large: boolean,
): RawCaptureSample {
  const padLength = large && drafts.length > 0 ? Math.ceil(GZIP_THRESHOLD_BYTES / drafts.length) + 1 : 0;
  const last = new Map<string, string>();
  for (const h of def.json.helpers) last.set(h.entityId, h.initial);
  let msgId = 1;
  const entries: RawCaptureEntry[] = drafts.map((d) => {
    const entityId = d.helper.entityId;
    const context = { id: d.contextId, parent_id: d.parentId, user_id: null };
    const attributes: Record<string, unknown> = { friendly_name: entityId };
    if (padLength > 0) attributes.hp_pad = "x".repeat(padLength);
    const oldState = last.get(entityId) ?? null;
    last.set(entityId, d.state);
    const event = {
      id: msgId++,
      type: "event",
      event: {
        event_type: "state_changed",
        data: {
          entity_id: entityId,
          old_state:
            oldState === null
              ? null
              : { entity_id: entityId, state: oldState, attributes: { friendly_name: entityId }, context },
          new_state: { entity_id: entityId, state: d.state, attributes, last_changed: d.haIso, context },
        },
        origin: "LOCAL",
        time_fired: d.haIso,
        context,
      },
    };
    return {
      event,
      haEventIso: d.haIso,
      localReceiptIso: new Date(t0Ms + d.offsetMs + d.receiptDelayMs).toISOString(),
    };
  });
  return {
    scenarioId: def.json.id,
    def,
    capture: { subscribedAtIso: subscribedIso, t0HaIso: t0Iso, entries },
    driverContextIds: [...new Set(drafts.filter((d) => d.isDriver).map((d) => d.contextId))],
    windowEndMs: def.json.schedule.endMs,
  };
}

// ---------------------------------------------------------------------------
// Scenario_Definition variants (tasks 3.5 and 6.3)
// ---------------------------------------------------------------------------

/** Upper bound of a Stimulus_Schedule end (the validator's limit). */
const VARIANT_MAX_END_MS = 30 * 1000;
const VARIANT_MAX_STIMULI = 8;
const VARIANT_MAX_GAP_MS = 3000;
const AMBIENT_LEVELS = Object.keys(DEFAULT_ASSUMPTIONS.ambientLux) as AmbientLevel[];

/** The first Helper of a definition with the given role. */
export function helperByRole(helpers: readonly HelperDef[], role: Role): HelperDef | undefined {
  return helpers.find((h) => h.role === role);
}

/** Integer `initial` within the Helper's [min, max] bounds (step 1 for every P0 input_number). */
function numberInitialArb(h: HelperDef): fc.Arbitrary<string> {
  const min = Math.ceil(h.min ?? 0);
  const max = Math.floor(h.max ?? min);
  return fc.integer({ min, max }).map(String);
}

/** Lux Physical_Parameters: ambient within the ambient Helper's bounds, any known Ambient_Level. */
function luxParamsArb(base: ScenarioDefinition): fc.Arbitrary<PhysicalParameters> {
  const ambient = helperByRole(base.json.helpers, "ambient");
  if (ambient === undefined) throw new Error(`${base.json.id}: lux Scenario without ambient Helper`);
  return fc.record({
    ambientLux: fc.integer({ min: Math.ceil(ambient.min ?? 0), max: Math.floor(ambient.max ?? 0) }),
    ambientLevel: fc.constantFrom(...AMBIENT_LEVELS),
    lightContributionLux: fc.integer({ min: 0, max: 1000 }),
    // Mix of whole seconds and arbitrary ms so both HA delay forms are exercised.
    reportIntervalMs: fc.oneof(fc.integer({ min: 1, max: 10 }).map((s) => s * 1000), fc.integer({ min: 1, max: 10_000 })),
    deadbandLux: fc.constant(base.json.params.deadbandLux ?? 0),
  });
}

/** Stimulus_Schedule on the base Scenario's stimulus Helpers: first at 0, strictly increasing, end ≤ 30 s. */
function scheduleArb(base: ScenarioDefinition): fc.Arbitrary<ScenarioDefinition["json"]["schedule"]> {
  const targets = [...new Set(base.json.schedule.stimuli.map((s) => s.entityId))];
  const stepArb = fc.record({
    gap: fc.integer({ min: 1, max: VARIANT_MAX_GAP_MS }),
    action: fc.constantFrom<Stimulus["action"]>("input_boolean.turn_on", "input_boolean.turn_off"),
    entityId: fc.constantFrom(...targets),
  });
  return fc
    .array(stepArb, { minLength: 1, maxLength: VARIANT_MAX_STIMULI })
    .chain((steps) => {
      let at = 0;
      const stimuli: Stimulus[] = steps.map((s, i) => {
        if (i > 0) at += s.gap;
        return { atMs: at, action: s.action, entityId: s.entityId };
      });
      const last = at;
      return fc.integer({ min: last + 1, max: VARIANT_MAX_END_MS }).map((endMs) => ({ stimuli, endMs }));
    });
}

/** A generated variant of one base definition, built as a typed object (no file load). */
function variantArb(base: ScenarioDefinition): fc.Arbitrary<ScenarioDefinition> {
  const { usesLux } = base.json;
  const paramsArb: fc.Arbitrary<PhysicalParameters> = usesLux ? luxParamsArb(base) : fc.constant(base.json.params);
  return fc
    .record({
      params: paramsArb,
      schedule: scheduleArb(base),
      initials: fc.tuple(
        ...base.json.helpers.map((h) =>
          h.domain === "input_boolean" ? fc.constantFrom("on", "off") : numberInitialArb(h),
        ),
      ),
    })
    .map(({ params, schedule, initials }) => {
      const helpers: HelperDef[] = base.json.helpers.map((h, i) => {
        // The ambient Helper's initial IS the ambient lux of the definition (one value, two readers).
        const initial =
          usesLux && h.role === "ambient" && params.ambientLux !== undefined ? String(params.ambientLux) : initials[i]!;
        return { ...h, initial };
      });
      return { ...base, json: { ...base.json, helpers, params, schedule } };
    });
}

/** One of the four P0 definitions as loaded, or a generated valid variant of it. */
export const scenarioVariantArb: fc.Arbitrary<ScenarioDefinition> = fc
  .constantFrom(...P0_DEFS)
  .chain((base) => fc.oneof(fc.constant(base), variantArb(base)));

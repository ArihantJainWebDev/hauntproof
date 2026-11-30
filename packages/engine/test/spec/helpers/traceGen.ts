import fc from "fast-check";
import type { CausalLink, EnvCommand, Monitor, SpecAtom, SpecCondition, TraceStep } from "../../../src/types";

/**
 * Trace, Monitor, Initial_State and Observation_Time generators for the monitor
 * property tests (task 14.2; PB-12, Properties 8–12; Req 19.3).
 *
 * Everything lives on a coarse time grid: step deltas are multiples of 500 ms and
 * Monitor durations are whole seconds from a small set, so steps land exactly on
 * Deadlines and Flips land exactly on window edges (including the 60 s
 * Oscillation window). Thresholds come from a small set that also appears as
 * state values, so threshold-equal comparisons are common.
 */

// ---------------------------------------------------------------------------
// Entity set and state vocabularies
// ---------------------------------------------------------------------------

export const LIGHT_A = "light.a";
export const LIGHT_B = "light.b";
export const MOTION = "binary_sensor.m";
export const LUX = "sensor.lux";
export const LOCK = "lock.f";

export const entities: readonly string[] = [LIGHT_A, LIGHT_B, MOTION, LUX, LOCK];

/** Entities that automations flap in generated bursts. */
export const flappable: readonly string[] = [LIGHT_A, LIGHT_B, LOCK];

/** Non-numeric states every entity can take (Req 12.7, 19.3). */
export const NON_NUMERIC_STATES: readonly string[] = [
  "unknown",
  "unavailable",
  "nan",
  "inf",
  "-inf",
  "Infinity",
  "infinity",
  "1e999",
  " 5 ",
  "1_000",
  "0x10",
  "abc",
];

/** Thresholds used by numeric Atoms; all have at most 15 Significant_Digits. */
export const THRESHOLDS: readonly number[] = [0, 5, -2.5, 10.5, 300, 0.5, 1000];

/** Numeric state texts; includes threshold-equal spellings and near neighbours. */
export const NUMERIC_STATES: readonly string[] = [
  "0",
  "-0",
  "5",
  "5.0",
  "4.9",
  "5.1",
  "-2.5",
  "10.5",
  "300",
  "300.0",
  "299.999",
  "300.001",
  ".5",
  "1e3",
  "1000",
  "999",
  "+5",
];

export const STATES_BY_ENTITY: Readonly<Record<string, readonly string[]>> = {
  [LIGHT_A]: ["on", "off"],
  [LIGHT_B]: ["on", "off"],
  [MOTION]: ["on", "off"],
  [LOCK]: ["locked", "unlocked"],
  [LUX]: NUMERIC_STATES,
};

/** Main (non-numeric-error) states of an entity. */
function mainStates(entityId: string): readonly string[] {
  return STATES_BY_ENTITY[entityId] ?? ["on", "off"];
}

/** A state for `entityId`, biased toward its main vocabulary. */
export function stateArb(entityId: string): fc.Arbitrary<string> {
  return fc.oneof(
    { weight: 6, arbitrary: fc.constantFrom(...mainStates(entityId)) },
    { weight: 2, arbitrary: fc.constantFrom("unknown", "unavailable") },
    { weight: 1, arbitrary: fc.constantFrom(...NON_NUMERIC_STATES) },
  );
}

// ---------------------------------------------------------------------------
// Time grid
// ---------------------------------------------------------------------------

/** Monitor durations (whole seconds, aligned with the 500 ms step grid). */
export const DURATIONS_MS: readonly number[] = [1000, 2000, 5000, 10_000, 60_000];

/** Step deltas: same-instant steps are frequent; every delta is on the 500 ms grid. */
export const deltaArb: fc.Arbitrary<number> = fc.oneof(
  { weight: 5, arbitrary: fc.constant(0) },
  { weight: 4, arbitrary: fc.constantFrom(500, 1000, 1500, 2000) },
  { weight: 2, arbitrary: fc.constantFrom(...DURATIONS_MS) },
  { weight: 1, arbitrary: fc.integer({ min: 1, max: 40 }).map((n) => n * 500) },
);

// ---------------------------------------------------------------------------
// Causal links
// ---------------------------------------------------------------------------

export const causeArb: fc.Arbitrary<CausalLink> = fc.record(
  {
    automationId: fc.constantFrom("auto_1", "auto_2", "flapper"),
    triggerIndex: fc.nat({ max: 2 }),
    triggerDescription: fc.constantFrom("state changed to on", "numeric_state crossed above 300"),
    conditions: fc.array(
      fc.record({ description: fc.constantFrom("sun below horizon", "lux below 50"), passed: fc.boolean() }),
      { maxLength: 2 },
    ),
    runOutcome: fc.constantFrom("started", "restarted", "ignored_already_running", "skipped_conditions_failed"),
    causedByStep: fc.nat({ max: 20 }),
  },
  { requiredKeys: ["automationId", "triggerIndex", "triggerDescription", "conditions", "runOutcome"] },
) as fc.Arbitrary<CausalLink>;

// ---------------------------------------------------------------------------
// Step drafts (assembled into TraceSteps with indices, times and consistent `old`)
// ---------------------------------------------------------------------------

/** A step without index/time/old; `assemble` fills those in. */
type Draft =
  | { tag: "effect"; delta: number; channel: "state" | "env" | "sensor"; entityId: string; next: string; cause?: CausalLink; command?: EnvCommand; forceNullOld: boolean; repeatOld: boolean }
  | { tag: "stimulus"; delta: number; command: EnvCommand }
  | { tag: "advance"; delta: number; deltaMs: number }
  | { tag: "timer"; delta: number; cause?: CausalLink }
  | { tag: "automation"; delta: number; cause: CausalLink }
  | { tag: "sensor"; delta: number; value: number };

const stimulusCommandArb: fc.Arbitrary<EnvCommand> = fc.oneof(
  fc.record({ kind: fc.constant("Motion" as const), area: fc.constant("hall"), on: fc.boolean() }),
  fc.record({ kind: fc.constant("Door" as const), entityId: fc.constant("binary_sensor.door"), open: fc.boolean() }),
  fc.record({ kind: fc.constant("Presence" as const), person: fc.constant("person.x"), home: fc.boolean() }),
  fc.record({ kind: fc.constant("SetAmbient" as const), area: fc.constant("hall"), level: fc.constantFrom("dark" as const, "dusk" as const, "day" as const) }),
  fc.record({ kind: fc.constant("ManualToggle" as const), light: fc.constantFrom(LIGHT_A, LIGHT_B) }),
);

/** A state-change step on any entity, with or without `cause`. */
const effectDraftArb: fc.Arbitrary<Draft> = fc
  .constantFrom(...entities)
  .chain((entityId) =>
    fc.record({
      tag: fc.constant("effect" as const),
      delta: deltaArb,
      channel: fc.constantFrom("state" as const, "state" as const, "env" as const, "sensor" as const),
      entityId: fc.constant(entityId),
      next: stateArb(entityId),
      cause: fc.option(causeArb, { nil: undefined, freq: 2 }),
      // About 1 in 10: `old` forced to null; about 1 in 10: `new === old` (no Flip).
      forceNullOld: fc.integer({ min: 0, max: 9 }).map((n) => n === 0),
      repeatOld: fc.integer({ min: 0, max: 9 }).map((n) => n === 0),
    }),
  )
  .map((d) => d as Draft);

/** A Stimulus_Step: an env command other than Advance, sometimes with an effect (Motion on binary_sensor.m). */
const stimulusDraftArb: fc.Arbitrary<Draft> = fc.oneof(
  fc.record({ tag: fc.constant("stimulus" as const), delta: deltaArb, command: stimulusCommandArb }),
  fc.record({
    tag: fc.constant("effect" as const),
    delta: deltaArb,
    channel: fc.constant("env" as const),
    entityId: fc.constant(MOTION),
    next: fc.constantFrom("on", "off"),
    command: fc.boolean().map((on): EnvCommand => ({ kind: "Motion", area: "hall", on })),
    forceNullOld: fc.constant(false),
    repeatOld: fc.constant(false),
  }) as fc.Arbitrary<Draft>,
);

const otherDraftArb: fc.Arbitrary<Draft> = fc.oneof(
  fc.record({ tag: fc.constant("advance" as const), delta: deltaArb, deltaMs: fc.constantFrom(500, 1000, 5000, 60_000) }),
  fc.record({ tag: fc.constant("timer" as const), delta: deltaArb, cause: fc.option(causeArb, { nil: undefined }) }),
  fc.record({ tag: fc.constant("automation" as const), delta: deltaArb, cause: causeArb }),
  fc.record({ tag: fc.constant("sensor" as const), delta: deltaArb, value: fc.constantFrom(...THRESHOLDS) }),
) as fc.Arbitrary<Draft>;

/**
 * A flapping burst: Automation_Flips (with `cause`) alternating one entity between
 * two states, spaced on the grid so that some bursts land exactly on window edges.
 */
const flapBurstArb: fc.Arbitrary<Draft[]> = fc
  .record({
    entityId: fc.constantFrom(...flappable),
    count: fc.integer({ min: 2, max: 8 }),
    spacing: fc.constantFrom(0, 500, 1000, 2000, 5000, 10_000, 15_000, 20_000),
    firstDelta: deltaArb,
    withCause: fc.integer({ min: 0, max: 5 }).map((n) => n !== 0),
    stimulusInside: fc.integer({ min: 0, max: 3 }).map((n) => n === 0),
    cause: causeArb,
  })
  .chain((b) =>
    (b.stimulusInside ? stimulusCommandArb.map((c) => c as EnvCommand | undefined) : fc.constant(undefined)).map(
      (stim) => {
        const [s0, s1] = mainStates(b.entityId);
        const out: Draft[] = [];
        for (let i = 0; i < b.count; i++) {
          if (stim !== undefined && i === Math.floor(b.count / 2)) {
            out.push({ tag: "stimulus", delta: 0, command: stim });
          }
          out.push({
            tag: "effect",
            delta: i === 0 ? b.firstDelta : b.spacing,
            channel: "state",
            entityId: b.entityId,
            next: i % 2 === 0 ? (s0 as string) : (s1 as string),
            ...(b.withCause ? { cause: b.cause } : {}),
            forceNullOld: false,
            repeatOld: false,
          });
        }
        return out;
      },
    ),
  );

const segmentArb: fc.Arbitrary<Draft[]> = fc.oneof(
  { weight: 6, arbitrary: effectDraftArb.map((d) => [d]) },
  { weight: 2, arbitrary: stimulusDraftArb.map((d) => [d]) },
  { weight: 2, arbitrary: otherDraftArb.map((d) => [d]) },
  { weight: 2, arbitrary: flapBurstArb },
);

function assemble(segments: Draft[][], initialStates: Readonly<Record<string, string>>): TraceStep[] {
  const states = new Map<string, string>(Object.entries(initialStates));
  const out: TraceStep[] = [];
  let time = 0;
  for (const d of segments.flat()) {
    time += d.delta;
    const index = out.length;
    switch (d.tag) {
      case "effect": {
        const prev = states.get(d.entityId) ?? null;
        const next = d.repeatOld && prev !== null ? prev : d.next;
        const old = d.forceNullOld ? null : prev;
        states.set(d.entityId, next);
        const effect = { entityId: d.entityId, old, new: next };
        const event =
          d.command !== undefined
            ? { kind: "EnvCommand" as const, command: d.command }
            : { kind: "StateChanged" as const, entityId: d.entityId, old, new: next };
        out.push({ index, time, channel: d.channel, event, effect, ...(d.cause !== undefined ? { cause: d.cause } : {}) });
        break;
      }
      case "stimulus":
        out.push({ index, time, channel: "env", event: { kind: "EnvCommand", command: d.command } });
        break;
      case "advance":
        out.push({ index, time, channel: "env", event: { kind: "EnvCommand", command: { kind: "Advance", deltaMs: d.deltaMs } } });
        break;
      case "timer":
        out.push({ index, time, channel: "timer", event: { kind: "TimerFired", id: "t1" }, ...(d.cause !== undefined ? { cause: d.cause } : {}) });
        break;
      case "automation":
        out.push({ index, time, channel: "automation", event: { kind: "TimerFired", id: "run" }, cause: d.cause });
        break;
      case "sensor":
        out.push({ index, time, channel: "sensor", event: { kind: "SensorReport", entityId: LUX, value: d.value } });
        break;
    }
  }
  return out;
}

/**
 * Traces with contiguous indices from 0 and non-decreasing times. `effect.old`
 * follows the reconstructed state (starting from `initialStates`), except that it
 * is sometimes forced to `null` and sometimes `new === old` (a non-Flip effect).
 */
export function traceArb(
  initialStates: Readonly<Record<string, string>> = {},
  opts: { maxSegments?: number } = {},
): fc.Arbitrary<TraceStep[]> {
  return fc
    .array(segmentArb, { maxLength: opts.maxSegments ?? 14 })
    .map((segments) => assemble(segments, initialStates));
}

// ---------------------------------------------------------------------------
// Initial states
// ---------------------------------------------------------------------------

/** Initial_States for the entity set; each entity is missing about a quarter of the time. */
export const initialStatesArb: fc.Arbitrary<Record<string, string>> = fc
  .tuple(...entities.map((e) => fc.option(stateArb(e), { nil: undefined, freq: 4 })))
  .map((values) => {
    const out: Record<string, string> = {};
    values.forEach((v, i) => {
      if (v !== undefined) out[entities[i] as string] = v;
    });
    return out;
  });

// ---------------------------------------------------------------------------
// Monitors
// ---------------------------------------------------------------------------

function printAtom(a: SpecAtom): string {
  if (a.kind === "is") return `${a.entityId} IS ${a.negated ? "NOT " : ""}${a.state}`;
  return `${a.entityId} ${a.op.toUpperCase()} ${a.value}`;
}

function printCondition(c: SpecCondition): string {
  return c.map(printAtom).join(" AND ");
}

const isAtomArb: fc.Arbitrary<SpecAtom> = fc
  .constantFrom(...entities)
  .chain((entityId) =>
    fc.record({
      kind: fc.constant("is" as const),
      entityId: fc.constant(entityId),
      state: fc.oneof(
        { weight: 5, arbitrary: fc.constantFrom(...mainStates(entityId)) },
        { weight: 1, arbitrary: fc.constantFrom("unknown", "unavailable") },
      ),
      negated: fc.boolean(),
    }),
  );

const numericAtomArb: fc.Arbitrary<SpecAtom> = fc.record({
  kind: fc.constant("numeric" as const),
  entityId: fc.constant(LUX),
  op: fc.constantFrom("above" as const, "below" as const),
  value: fc.constantFrom(...THRESHOLDS),
});

export const atomArb: fc.Arbitrary<SpecAtom> = fc.oneof(
  { weight: 3, arbitrary: isAtomArb },
  { weight: 2, arbitrary: numericAtomArb },
);

export const conditionArb: fc.Arbitrary<SpecCondition> = fc.array(atomArb, { minLength: 1, maxLength: 3 });

const targetArb: fc.Arbitrary<{ entityId: string; state: string }> = fc
  .constantFrom(...entities)
  .chain((entityId) =>
    fc.record({ entityId: fc.constant(entityId), state: fc.constantFrom(...mainStates(entityId), "unavailable") }),
  );

export const durationMsArb: fc.Arbitrary<number> = fc.constantFrom(...DURATIONS_MS);

export const stabilityArb: fc.Arbitrary<Monitor> = fc
  .record({
    entityId: fc.oneof({ weight: 4, arbitrary: fc.constantFrom(...flappable) }, { weight: 1, arbitrary: fc.constantFrom(...entities) }),
    maxFlips: fc.nat({ max: 4 }),
    windowMs: durationMsArb,
  })
  .map((r) => ({
    kind: "Stability" as const,
    ...r,
    sentence: `${r.entityId} SHALL NOT CHANGE MORE THAN ${r.maxFlips} TIMES WITHIN ${r.windowMs / 1000} SECONDS.`,
  }));

export const invariantArb: fc.Arbitrary<Monitor> = fc
  .record({ guard: conditionArb, forbidden: targetArb, toleranceMs: durationMsArb })
  .map((r) => ({
    kind: "Invariant" as const,
    ...r,
    sentence: `WHILE ${printCondition(r.guard)} ${r.forbidden.entityId} SHALL NOT BE ${r.forbidden.state} FOR MORE THAN ${r.toleranceMs / 1000} SECONDS.`,
  }));

export const responseArb: fc.Arbitrary<Monitor> = fc
  .record({ trigger: conditionArb, required: targetArb, withinMs: durationMsArb })
  .map((r) => ({
    kind: "Response" as const,
    ...r,
    sentence: `WHEN ${printCondition(r.trigger)} ${r.required.entityId} SHALL BE ${r.required.state} WITHIN ${r.withinMs / 1000} SECONDS.`,
  }));

export const monitorArb: fc.Arbitrary<Monitor> = fc.oneof(stabilityArb, invariantArb, responseArb);

/** Monitor lists of all three kinds (possibly empty, so the Oscillation_Monitor runs alone). */
export const monitorsArb: fc.Arbitrary<Monitor[]> = fc.array(monitorArb, { maxLength: 5 });

// ---------------------------------------------------------------------------
// Observation times
// ---------------------------------------------------------------------------

/** Observation_Times ≥ the last step's time (0 for an empty Trace), often exactly on or past a Deadline. */
export function observationTimeArb(trace: readonly TraceStep[]): fc.Arbitrary<number> {
  const last = trace.length === 0 ? 0 : (trace[trace.length - 1] as TraceStep).time;
  return fc.oneof(
    { weight: 3, arbitrary: fc.constant(last) },
    { weight: 4, arbitrary: fc.constantFrom(500, 1000, 2000, 5000, 10_000, 60_000).map((d) => last + d) },
    { weight: 2, arbitrary: fc.integer({ min: 1, max: 200 }).map((n) => last + n * 500) },
    { weight: 1, arbitrary: fc.constantFrom(1_000_000, 86_400_000).map((d) => last + d) },
  );
}

// ---------------------------------------------------------------------------
// Whole cases
// ---------------------------------------------------------------------------

export interface MonitorCase {
  monitors: Monitor[];
  trace: TraceStep[];
  initialStates: Record<string, string>;
  observationTime: number;
}

export const caseArb: fc.Arbitrary<MonitorCase> = fc
  .tuple(monitorsArb, initialStatesArb)
  .chain(([monitors, initialStates]) =>
    traceArb(initialStates).chain((trace) =>
      observationTimeArb(trace).map((observationTime) => ({ monitors, trace, initialStates, observationTime })),
    ),
  );

// ---------------------------------------------------------------------------
// Chunk splits
// ---------------------------------------------------------------------------

export interface ChunkSplit {
  chunks: TraceStep[][];
  /** One Observation_Time per chunk; the last equals the final Observation_Time. */
  nows: number[];
}

/** Picks a value in [lo, hi], biased toward both ends. */
function pick(lo: number, hi: number, f: number): number {
  if (hi <= lo) return lo;
  return Math.min(hi, lo + Math.floor(f * (hi - lo + 1)));
}

/**
 * Splits `trace` into contiguous chunks (whole trace, single-step chunks, or random
 * cuts that may produce empty chunks) with per-chunk Observation_Times. Each now is
 * ≥ the previous now and the last step time so far, ≤ the next chunk's first step
 * time, and the last now equals `observationTime` (default: last step time, or 0).
 */
export function chunkSplitArb(trace: readonly TraceStep[], observationTime?: number): fc.Arbitrary<ChunkSplit> {
  const n = trace.length;
  const lastTime = n === 0 ? 0 : (trace[n - 1] as TraceStep).time;
  const finalNow = observationTime ?? lastTime;

  const cutsArb: fc.Arbitrary<number[]> = fc.oneof(
    fc.constant<number[]>([]),
    fc.constant(Array.from({ length: Math.max(0, n - 1) }, (_, i) => i + 1)),
    fc.array(fc.integer({ min: 0, max: n }), { maxLength: n + 3 }).map((cs) => [...cs].sort((a, b) => a - b)),
  );

  return cutsArb.chain((cuts) => {
    const bounds = [0, ...cuts, n];
    const k = bounds.length - 1;
    const fracArb = fc.oneof(fc.constant(0), fc.constant(1), fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }));
    return fc.array(fracArb, { minLength: k, maxLength: k }).map((fracs) => {
      const chunks: TraceStep[][] = [];
      const nows: number[] = [];
      let prevNow = 0;
      for (let i = 0; i < k; i++) {
        const start = bounds[i] as number;
        const end = bounds[i + 1] as number;
        const chunk = trace.slice(start, end);
        const timeSoFar = end === 0 ? 0 : (trace[end - 1] as TraceStep).time;
        const lo = Math.max(prevNow, timeSoFar);
        const now = i === k - 1 ? finalNow : pick(lo, end < n ? (trace[end] as TraceStep).time : finalNow, fracs[i] as number);
        chunks.push(chunk);
        nows.push(now);
        prevNow = now;
      }
      return { chunks, nows };
    });
  });
}

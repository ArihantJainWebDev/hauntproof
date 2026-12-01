// Comparator (Sim_Side, pure). Requirement 11.
//
// Compares the HA and Hauntproof Entity_Sequences of a Run position by
// position and returns the Diff and the agreement result. It is a pure, total
// function of its inputs: it reads no file, network, clock or randomness, and
// it never throws (Requirement 11.11).

/** One Normalised_Value with its offset from T0. */
export interface SeqEntry {
  offsetMs: number;
  value: number | string;
}

/** Entity_Sequences of one side, keyed by entity ID. */
export type EntitySequences = Record<string, SeqEntry[]>;

export type DiffKind = "missing" | "extra" | "value_mismatch" | "timing";

/**
 * One Diff entry. `missing`: HA has an entry at this position, Hauntproof has
 * none. `extra`: Hauntproof has an entry, HA has none. `value_mismatch`: both
 * have an entry with different values. `timing`: equal values, offsets more
 * than the Tolerance apart.
 */
export interface DiffEntry {
  entityId: string;
  position: number;
  ha?: SeqEntry;
  hp?: SeqEntry;
  kind: DiffKind;
}

/** S1 Flips of `input_boolean.living_light` per side (Requirement 11.8). */
export interface FlipReport {
  ha: { count: number; offsets: number[] };
  hp: { count: number; offsets: number[] };
}

export interface Comparison {
  agree: boolean;
  diff: DiffEntry[];
  /** S1 only. */
  flips?: FlipReport;
}

/** Flip offsets per side, as produced by `haFlips` and `hpFlips`. */
export interface FlipInput {
  ha: number[];
  hp: number[];
}

export interface CompareOptions {
  toleranceMs: 1000;
  /**
   * Compared_Window end. Entries with 0 <= offsetMs <= comparedWindowMs +
   * toleranceMs take part in matching; after matching, a pair with both
   * entries past comparedWindowMs, or an unpaired entry past it, is dropped.
   */
  comparedWindowMs: number;
  /** Every Helper the Scenario declares. */
  entities: string[];
  isS1: boolean;
  /** S1 Flip offsets; treated as empty on both sides when absent. */
  flips?: FlipInput;
}

export const TOLERANCE_MS = 1000 as const;

/** Inside the matching range [0, windowMs + toleranceMs]. */
function inRange(offsetMs: number, windowMs: number, toleranceMs: number): boolean {
  return offsetMs >= 0 && offsetMs <= windowMs + toleranceMs;
}

/** Inside the Compared_Window (entries are already known to be >= 0). */
function inWindow(offsetMs: number, windowMs: number): boolean {
  return offsetMs <= windowMs;
}

function withinTolerance(a: number, b: number, toleranceMs: number): boolean {
  // Written as a positive check so that a NaN difference counts as outside.
  return Math.abs(a - b) <= toleranceMs;
}

function sameValue(a: number | string, b: number | string): boolean {
  return a === b || Object.is(a, b);
}

function inMatchingRange(seq: SeqEntry[] | undefined, windowMs: number, toleranceMs: number): SeqEntry[] {
  if (!Array.isArray(seq)) return [];
  return seq.filter(
    (e) => e !== null && typeof e === "object" && inRange(e.offsetMs, windowMs, toleranceMs),
  );
}

/**
 * The margin rule applied at one position after positional pairing: a pair
 * whose entries are both past the Compared_Window, or an unpaired entry past
 * it, is dropped. A pair with at least one entry inside the window counts.
 */
function counts(a: number | undefined, b: number | undefined, windowMs: number): boolean {
  if (a !== undefined && b !== undefined) return inWindow(a, windowMs) || inWindow(b, windowMs);
  if (a !== undefined) return inWindow(a, windowMs);
  if (b !== undefined) return inWindow(b, windowMs);
  return false;
}

function compareEntity(
  entityId: string,
  ha: SeqEntry[],
  hp: SeqEntry[],
  toleranceMs: number,
  windowMs: number,
): DiffEntry[] {
  const out: DiffEntry[] = [];
  const n = Math.max(ha.length, hp.length);
  for (let position = 0; position < n; position++) {
    const h = position < ha.length ? ha[position] : undefined;
    const p = position < hp.length ? hp[position] : undefined;
    if (!counts(h?.offsetMs, p?.offsetMs, windowMs)) continue;
    if (h !== undefined && p === undefined) {
      out.push({ entityId, position, ha: h, kind: "missing" });
    } else if (h === undefined && p !== undefined) {
      out.push({ entityId, position, hp: p, kind: "extra" });
    } else if (h !== undefined && p !== undefined) {
      if (!sameValue(h.value, p.value)) {
        out.push({ entityId, position, ha: h, hp: p, kind: "value_mismatch" });
      } else if (!withinTolerance(h.offsetMs, p.offsetMs, toleranceMs)) {
        out.push({ entityId, position, ha: h, hp: p, kind: "timing" });
      }
    }
  }
  return out;
}

function offsetsInMatchingRange(offsets: number[] | undefined, windowMs: number, toleranceMs: number): number[] {
  if (!Array.isArray(offsets)) return [];
  return offsets.filter((o) => typeof o === "number" && inRange(o, windowMs, toleranceMs));
}

/**
 * Pairs the Flip offsets position by position, applies the margin rule, and
 * returns the Flips that count on each side and whether they agree: no
 * counted Flip unpaired and every counted pair within the Tolerance.
 */
function checkFlips(
  ha: number[],
  hp: number[],
  toleranceMs: number,
  windowMs: number,
): { ha: number[]; hp: number[]; agree: boolean } {
  const keptHa: number[] = [];
  const keptHp: number[] = [];
  let agree = true;
  const n = Math.max(ha.length, hp.length);
  for (let i = 0; i < n; i++) {
    const a = i < ha.length ? ha[i] : undefined;
    const b = i < hp.length ? hp[i] : undefined;
    if (!counts(a, b, windowMs)) continue;
    if (a !== undefined) keptHa.push(a);
    if (b !== undefined) keptHp.push(b);
    if (a === undefined || b === undefined || !withinTolerance(a, b, toleranceMs)) agree = false;
  }
  return { ha: keptHa, hp: keptHp, agree };
}

/**
 * Compares the Entity_Sequences of both sides for the given entities.
 *
 * Per entity, the sequences match when they have equal length, equal values at
 * each position and offsets at most `toleranceMs` apart at each position. The
 * Tolerance applies to each offset from T0, not to intervals between entries
 * (Requirement 11.3). For S1 the Flip counts must be equal and each
 * same-position pair of Flip offsets within the Tolerance. The Diff is sorted
 * by entity ID, then position.
 *
 * Margin rule (Requirement 11.1): each side keeps the entries with
 * 0 <= offsetMs <= comparedWindowMs + toleranceMs, in input order, and the
 * two lists are paired by position. A position is then dropped when both
 * entries are past comparedWindowMs, or when its only entry is past it; every
 * other position counts as above. With sorted input the entries past the
 * window form a tail on each side, so the dropped positions are a suffix and
 * a margin-only tail on one side never turns into `missing`/`extra`. Diff
 * positions are indices into the kept lists. Flips use the same rule.
 */
export function compare(ha: EntitySequences, hp: EntitySequences, opts: CompareOptions): Comparison {
  const toleranceMs = opts.toleranceMs;
  const windowMs = opts.comparedWindowMs;
  const haSeqs: EntitySequences = ha ?? {};
  const hpSeqs: EntitySequences = hp ?? {};

  const entities = [...new Set(Array.isArray(opts.entities) ? opts.entities : [])].sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0,
  );

  const diff: DiffEntry[] = [];
  for (const entityId of entities) {
    const haSeq = Object.prototype.hasOwnProperty.call(haSeqs, entityId) ? haSeqs[entityId] : undefined;
    const hpSeq = Object.prototype.hasOwnProperty.call(hpSeqs, entityId) ? hpSeqs[entityId] : undefined;
    diff.push(
      ...compareEntity(
        entityId,
        inMatchingRange(haSeq, windowMs, toleranceMs),
        inMatchingRange(hpSeq, windowMs, toleranceMs),
        toleranceMs,
        windowMs,
      ),
    );
  }

  if (!opts.isS1) {
    return { agree: diff.length === 0, diff };
  }

  const checked = checkFlips(
    offsetsInMatchingRange(opts.flips?.ha, windowMs, toleranceMs),
    offsetsInMatchingRange(opts.flips?.hp, windowMs, toleranceMs),
    toleranceMs,
    windowMs,
  );
  const flips: FlipReport = {
    ha: { count: checked.ha.length, offsets: checked.ha },
    hp: { count: checked.hp.length, offsets: checked.hp },
  };
  const agree = diff.length === 0 && checked.agree;
  return { agree, diff, flips };
}

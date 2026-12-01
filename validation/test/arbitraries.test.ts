// Sanity checks for the shared arbitraries (task 4.5). These check the shape of
// the generated values, not a correctness property of the harness.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { EntitySequences } from "../src/comparator";
import { compare, TOLERANCE_MS } from "../src/comparator";
import { haSequences } from "../src/normalise";
import { stableStringify, GZIP_THRESHOLD_BYTES } from "../src/runRecord.mjs";
import {
  entitiesOf,
  entitySequencesArb,
  flipListArb,
  matchingPairArb,
  MIN_GAP_MS,
  OFFSET_MARGIN_MS,
  P0_DEFS,
  rawCaptureArb,
  scenarioComparedWindowMs,
  sequencePairArb,
} from "./helpers/arbitraries";
import { fcConfig, logSeed } from "./helpers/fc";

logSeed("arbitraries.test");

function expectWellPlaced(offsets: number[], windowMs: number): void {
  offsets.forEach((o, i) => {
    expect(o).toBeGreaterThanOrEqual(OFFSET_MARGIN_MS);
    expect(o).toBeLessThanOrEqual(windowMs - OFFSET_MARGIN_MS);
    if (i > 0) expect(o - (offsets[i - 1] as number)).toBeGreaterThanOrEqual(MIN_GAP_MS);
  });
}

function expectSequences(seqs: EntitySequences, entities: string[], windowMs: number): void {
  expect(Object.keys(seqs).sort()).toEqual(entities);
  for (const [id, seq] of Object.entries(seqs)) {
    expectWellPlaced(
      seq.map((e) => e.offsetMs),
      windowMs,
    );
    for (const e of seq) {
      if (id.startsWith("input_boolean.")) expect(typeof e.value).toBe("string");
    }
  }
}

describe("shared arbitraries", () => {
  it("loads the four P0 definitions", () => {
    expect(P0_DEFS.map((d) => d.json.id)).toEqual(["s1", "s2-single", "s2-restart", "s3"]);
  });

  it("entitySequencesArb: declared entities, increasing offsets inside the window", () => {
    fc.assert(
      fc.property(entitySequencesArb(), (s) => {
        const def = P0_DEFS.find((d) => d.json.id === s.scenarioId);
        expect(def).toBeDefined();
        expect(s.entities).toEqual(entitiesOf(def!));
        expect(s.comparedWindowMs).toBeLessThanOrEqual(scenarioComparedWindowMs(def!));
        expect(s.isS1).toBe(s.scenarioId === "s1");
        expectSequences(s.seqs, s.entities, s.comparedWindowMs);
      }),
      fcConfig,
    );
  });

  it("matchingPairArb: compare agrees, also with jitter up to the Tolerance", () => {
    fc.assert(
      fc.property(matchingPairArb({ maxJitterMs: TOLERANCE_MS }), (p) => {
        expect(p.hp).not.toBe(p.ha);
        const r = compare(p.ha, p.hp, {
          toleranceMs: TOLERANCE_MS,
          comparedWindowMs: p.comparedWindowMs,
          entities: p.entities,
          isS1: false,
        });
        expect(r.diff).toEqual([]);
      }),
      fcConfig,
    );
  });

  it("sequencePairArb: both sides use the same entities and window", () => {
    fc.assert(
      fc.property(sequencePairArb(), (p) => {
        expect(Object.keys(p.ha).sort()).toEqual(p.entities);
        expect(Object.keys(p.hp).sort()).toEqual(p.entities);
      }),
      fcConfig,
    );
  });

  it("flipListArb: equal lists, increasing, inside S1's window", () => {
    fc.assert(
      fc.property(flipListArb(), (f) => {
        expect(f.comparedWindowMs).toBe(scenarioComparedWindowMs(P0_DEFS[0]!));
        expect(f.hp).toEqual(f.ha);
        expect(f.hp).not.toBe(f.ha);
        expectWellPlaced(f.ha, f.comparedWindowMs);
      }),
      fcConfig,
    );
  });

  it("rawCaptureArb: state_changed events on declared Helpers with parseable ISO times", () => {
    fc.assert(
      fc.property(rawCaptureArb(), (c) => {
        const declared = new Set(c.def.json.helpers.map((h) => h.entityId));
        expect(c.windowEndMs).toBe(c.def.json.schedule.endMs);
        expect(Number.isFinite(Date.parse(c.capture.t0HaIso as string))).toBe(true);
        for (const e of c.capture.entries) {
          const ev = (e.event as { event: { event_type: string; data: { entity_id: string } } }).event;
          expect(ev.event_type).toBe("state_changed");
          expect(declared.has(ev.data.entity_id)).toBe(true);
          expect(Number.isFinite(Date.parse(e.haEventIso))).toBe(true);
        }
        const seqs = haSequences(c.capture, c.def, c.driverContextIds, c.windowEndMs);
        expect(Object.keys(seqs).sort()).toEqual(entitiesOf(c.def));
      }),
      fcConfig,
    );
  });

  it("rawCaptureArb({ large: true }) serialises above the gzip threshold", () => {
    fc.assert(
      fc.property(rawCaptureArb({ large: true }), (c) => {
        expect(stableStringify(c.capture).length).toBeGreaterThan(GZIP_THRESHOLD_BYTES);
      }),
      { ...fcConfig, numRuns: 5 },
    );
  });
});

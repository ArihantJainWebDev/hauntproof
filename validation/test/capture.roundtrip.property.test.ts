// Property test for the Raw_Capture write/read round trip (task 5.7).
// Feature: ha-agreement, Property 5: Capture round-trip
// **Validates: Requirements 11.16**
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { haSequences } from "../src/normalise";
import { readRunFile, writeRunFile } from "../src/runRecord.mjs";
import type { RawCapture } from "../src/runRecord.mjs";
import { rawCaptureArb } from "./helpers/arbitraries";
import type { RawCaptureSample } from "./helpers/arbitraries";
import { fcConfig, logSeed } from "./helpers/fc";

const NAME = "Feature: ha-agreement, Property 5: Capture round-trip";

interface TaggedSample {
  large: boolean;
  sample: RawCaptureSample;
}

// Mostly small captures (plain JSON); about one in ten above the 1 MB gzip threshold.
const sampleArb: fc.Arbitrary<TaggedSample> = fc.oneof(
  { weight: 9, arbitrary: rawCaptureArb().map((sample) => ({ large: false, sample })) },
  { weight: 1, arbitrary: rawCaptureArb({ large: true }).map((sample) => ({ large: true, sample })) },
);

describe("Raw_Capture: write/read round trip", () => {
  it(NAME, { timeout: 300_000 }, () => {
    logSeed(NAME);
    fc.assert(
      fc.property(sampleArb, ({ large, sample }) => {
        const dir = mkdtempSync(join(tmpdir(), "hp-capture-rt-"));
        try {
          const w = writeRunFile(dir, "raw-capture.json", sample.capture);
          expect(w.ok).toBe(true);
          if (large) expect(w.ok && w.gzipped).toBe(true);
          const r = readRunFile(dir, "raw-capture.json");
          expect(r.ok).toBe(true);
          if (!r.ok) return;
          expect(r.gzipped).toBe(w.ok && w.gzipped);
          const readBack = r.value as RawCapture;
          const expected = haSequences(sample.capture, sample.def, sample.driverContextIds, sample.windowEndMs);
          const actual = haSequences(readBack, sample.def, sample.driverContextIds, sample.windowEndMs);
          expect(actual).toEqual(expected);
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      }),
      fcConfig,
    );
  });
});

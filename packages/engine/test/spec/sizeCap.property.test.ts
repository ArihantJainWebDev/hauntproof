import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { MAX_SPEC_BYTES, parseHouseSpec } from "../../src/spec/parseHouseSpec";
import { fcConfig } from "../helpers/fc";
import { DEFAULT_KNOWN } from "./helpers/specGen";

// Feature: house-spec-and-monitors, Property 6: Size cap boundary
// **Validates: Requirements 1.9**

const byteLength = (s: string): number => new TextEncoder().encode(s).length;

/**
 * Builds a Comment line of exactly `targetBytes` UTF-8 bytes: "#", then as many
 * copies of `filler` as `fillerShare` of the room allows, then ASCII padding.
 */
function buildText(filler: string, targetBytes: number, fillerShare: number): string {
  if (targetBytes <= 0) return "";
  const unit = byteLength(filler);
  const room = targetBytes - 1;
  const count = Math.floor((room * fillerShare) / unit);
  return "#" + filler.repeat(count) + "a".repeat(room - count * unit);
}

// ASCII (1 byte), é (2 bytes), € (3 bytes), 😀 (4 bytes).
const FILLERS = ["a", "\u00e9", "\u20ac", "\u{1F600}"];
const fillerArb = fc.constantFrom(...FILLERS);
const shareArb = fc.double({ min: 0, max: 1, noNaN: true });

const seed = Date.now() ^ (Math.random() * 0x7fffffff);
// eslint-disable-next-line no-console
console.log(`[Property 6: Size cap boundary] fast-check seed = ${seed}`);
const config = { ...fcConfig, seed };

const isSizeCapDiagnostic = (message: string): boolean =>
  message.includes("too large") || message.includes(String(MAX_SPEC_BYTES));

describe("Feature: house-spec-and-monitors, Property 6: Size cap boundary", () => {
  it("at most MAX_SPEC_BYTES bytes never yields the size-cap Diagnostic", () => {
    fc.assert(
      fc.property(fillerArb, fc.integer({ min: 0, max: 64 }), shareArb, (filler, below, share) => {
        const size = MAX_SPEC_BYTES - below;
        const text = buildText(filler, size, share);
        expect(byteLength(text)).toBe(size);
        const spec = parseHouseSpec(text, DEFAULT_KNOWN);
        expect(spec.diagnostics.some((d) => isSizeCapDiagnostic(d.message))).toBe(false);
      }),
      config,
    );
  });

  it("more than MAX_SPEC_BYTES bytes yields zero monitors and one error naming limit and size", () => {
    fc.assert(
      fc.property(fillerArb, fc.integer({ min: 1, max: 64 }), shareArb, (filler, over, share) => {
        const size = MAX_SPEC_BYTES + over;
        const text = buildText(filler, size, share);
        expect(byteLength(text)).toBe(size);
        const spec = parseHouseSpec(text, DEFAULT_KNOWN);
        expect(spec.monitors).toHaveLength(0);
        expect(spec.diagnostics).toHaveLength(1);
        const d = spec.diagnostics[0]!;
        expect(d.severity).toBe("error");
        expect(d.message).toContain(String(MAX_SPEC_BYTES));
        expect(d.message).toContain(String(size));
      }),
      config,
    );
  });

  describe("exact boundary with multi-byte fillers", () => {
    for (const filler of FILLERS) {
      it(`MAX_SPEC_BYTES and MAX_SPEC_BYTES + 1 bytes of ${JSON.stringify(filler)}`, () => {
        const atCap = buildText(filler, MAX_SPEC_BYTES, 1);
        expect(byteLength(atCap)).toBe(MAX_SPEC_BYTES);
        const ok = parseHouseSpec(atCap, DEFAULT_KNOWN);
        expect(ok.diagnostics.some((d) => isSizeCapDiagnostic(d.message))).toBe(false);

        const overCap = buildText(filler, MAX_SPEC_BYTES + 1, 1);
        expect(byteLength(overCap)).toBe(MAX_SPEC_BYTES + 1);
        const bad = parseHouseSpec(overCap, DEFAULT_KNOWN);
        expect(bad.monitors).toHaveLength(0);
        expect(bad.diagnostics).toHaveLength(1);
        expect(bad.diagnostics[0]!.severity).toBe("error");
        expect(bad.diagnostics[0]!.message).toContain(String(MAX_SPEC_BYTES));
        expect(bad.diagnostics[0]!.message).toContain(String(MAX_SPEC_BYTES + 1));
      });
    }
  });
});

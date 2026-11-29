import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseAutomations } from "../../src/parse";
import { SIZE_CAP_BYTES } from "../../src/parse/sizeCap";
import { loadYaml } from "../../src/parse/yamlDocument";
import { fcConfig } from "../helpers/fc";

// Spy on the YAML layer: the real implementation still runs, calls are recorded.
vi.mock("../../src/parse/yamlDocument", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/parse/yamlDocument")>();
  return { ...actual, loadYaml: vi.fn(actual.loadYaml) };
});

const byteLength = (s: string): number => new TextEncoder().encode(s).length;

/**
 * Builds a YAML comment line of exactly `targetBytes` UTF-8 bytes: "#", then `fillerCount`
 * copies of a multi-byte (or ASCII) character, then ASCII padding for the remainder.
 */
function buildText(filler: string, targetBytes: number, fillerShare: number): string {
  if (targetBytes <= 0) return "";
  const unit = byteLength(filler);
  const room = targetBytes - 1;
  const count = Math.floor((room * fillerShare) / unit);
  return "#" + filler.repeat(count) + "a".repeat(room - count * unit);
}

const fillerArb = fc.constantFrom("a", "é", "€", "😀");

describe("Property 5: size cap boundary", () => {
  beforeEach(() => {
    vi.mocked(loadYaml).mockClear();
  });

  /** **Validates: Requirements 2.1, 2.2, 2.5** */
  it("at or below the cap: no size-cap diagnostic and the YAML layer is called", () => {
    fc.assert(
      fc.property(fillerArb, fc.integer({ min: 0, max: 64 }), fc.double({ min: 0, max: 1, noNaN: true }), (filler, below, share) => {
        vi.mocked(loadYaml).mockClear();
        const text = buildText(filler, SIZE_CAP_BYTES - below, share);
        expect(byteLength(text)).toBe(SIZE_CAP_BYTES - below);
        const ir = parseAutomations(text);
        expect(ir.diagnostics.some((d) => d.message.includes("too large"))).toBe(false);
        expect(ir.diagnostics.some((d) => d.severity === "error")).toBe(false);
        expect(loadYaml).toHaveBeenCalledTimes(1);
      }),
      fcConfig,
    );
  });

  /** **Validates: Requirements 2.1, 2.2, 2.5** */
  it("above the cap: zero automations, error with cap and byte size, YAML layer not called", () => {
    fc.assert(
      fc.property(fillerArb, fc.integer({ min: 1, max: 64 }), fc.double({ min: 0, max: 1, noNaN: true }), (filler, over, share) => {
        vi.mocked(loadYaml).mockClear();
        const size = SIZE_CAP_BYTES + over;
        const text = buildText(filler, size, share);
        expect(byteLength(text)).toBe(size);
        const ir = parseAutomations(text);
        expect(ir.automations).toHaveLength(0);
        const errors = ir.diagnostics.filter((d) => d.severity === "error");
        expect(errors).toHaveLength(1);
        expect(errors[0]!.message).toContain(String(SIZE_CAP_BYTES));
        expect(errors[0]!.message).toContain(String(size));
        expect(loadYaml).not.toHaveBeenCalled();
      }),
      fcConfig,
    );
  });

  describe("exact boundary with multi-byte characters", () => {
    for (const filler of ["é", "€", "😀"]) {
      it(`cap and cap+1 bytes of ${filler} (${byteLength(filler)} bytes each)`, () => {
        const atCap = buildText(filler, SIZE_CAP_BYTES, 1);
        expect(byteLength(atCap)).toBe(SIZE_CAP_BYTES);
        vi.mocked(loadYaml).mockClear();
        const ok = parseAutomations(atCap);
        expect(ok.diagnostics.some((d) => d.severity === "error")).toBe(false);
        expect(loadYaml).toHaveBeenCalledTimes(1);

        const over = buildText(filler, SIZE_CAP_BYTES + 1, 1);
        expect(byteLength(over)).toBe(SIZE_CAP_BYTES + 1);
        vi.mocked(loadYaml).mockClear();
        const bad = parseAutomations(over);
        expect(bad.automations).toHaveLength(0);
        expect(bad.diagnostics[0]!.severity).toBe("error");
        expect(bad.diagnostics[0]!.message).toContain(String(SIZE_CAP_BYTES + 1));
        expect(loadYaml).not.toHaveBeenCalled();
      });
    }
  });
});

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseHouseSpec } from "../../src/spec/parseHouseSpec";
import { printMonitor } from "../../src/spec/print";
import { fcConfig } from "../helpers/fc";
import { DEFAULT_KNOWN, sentenceArb, stripMeta, type GenSentence } from "./helpers/specGen";

// Feature: house-spec-and-monitors, Property 2: Surface-form parse → print → parse stability
// **Validates: Requirements 11.5, 11.7, 2.2, 2.3, 2.5, 7.2**

describe("Feature: house-spec-and-monitors, Property 2: Surface-form parse → print → parse stability", () => {
  it("parsing a surface-form Sentence, printing each Monitor and parsing again gives equal Monitors", () => {
    const seed = Date.now() ^ (Math.random() * 0x100000000);
    console.log(`[Property 2] fast-check seed: ${seed}`);
    fc.assert(
      fc.property(sentenceArb(DEFAULT_KNOWN), ({ line, body }: GenSentence) => {
        // First parse: guards against a vacuous pass.
        const first = parseHouseSpec(line, DEFAULT_KNOWN);
        expect(first.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
        expect(first.monitors).toHaveLength(1);
        expect(stripMeta(first.monitors[0]!)).toEqual(body);

        // Print each Monitor and parse again.
        const printed = first.monitors.map((m) => printMonitor(m)).join("\n");
        const second = parseHouseSpec(printed, DEFAULT_KNOWN);
        expect(second.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
        expect(second.monitors.map(stripMeta)).toEqual(first.monitors.map(stripMeta));
      }),
      { ...fcConfig, seed },
    );
  });
});

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseHouseSpec } from "../../src/spec/parseHouseSpec";
import { printMonitor } from "../../src/spec/print";
import type { Monitor } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { DEFAULT_KNOWN, monitorArb, stripMeta } from "./helpers/specGen";

// Feature: house-spec-and-monitors, Property 1: Monitor → print → parse round trip
// **Validates: Requirements 11.1, 11.2, 11.3, 11.4, 11.7**

describe("Feature: house-spec-and-monitors, Property 1: Monitor → print → parse round trip", () => {
  it("parseHouseSpec(printMonitor(m)) yields exactly one Monitor equal to m, with no errors", () => {
    const seed = Date.now() ^ (Math.random() * 0x100000000);
    console.log(`[Property 1] fast-check seed: ${seed}`);
    fc.assert(
      fc.property(monitorArb(DEFAULT_KNOWN), (m: Monitor) => {
        const text = printMonitor(m);
        const spec = parseHouseSpec(text, DEFAULT_KNOWN);
        expect(spec.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
        expect(spec.monitors).toHaveLength(1);
        expect(stripMeta(spec.monitors[0]!)).toEqual(stripMeta(m));
      }),
      { ...fcConfig, seed },
    );
  });
});

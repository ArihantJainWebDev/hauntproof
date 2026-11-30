import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseHouseSpec } from "../../src/spec/parseHouseSpec";
import { printMonitor } from "../../src/spec/print";
import type { Monitor } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { DEFAULT_KNOWN, monitorArb } from "./helpers/specGen";

// Feature: house-spec-and-monitors, Property 3: Print idempotence
// **Validates: Requirements 11.6, 11.7**

describe("Feature: house-spec-and-monitors, Property 3: Print idempotence", () => {
  it("printMonitor(parse(printMonitor(m))) equals printMonitor(m)", () => {
    const seed = Date.now() ^ (Math.random() * 0x100000000);
    console.log(`[Property 3] fast-check seed: ${seed}`);
    fc.assert(
      fc.property(monitorArb(DEFAULT_KNOWN), (m: Monitor) => {
        const first = printMonitor(m);
        const spec = parseHouseSpec(first, DEFAULT_KNOWN);
        // Guard against a vacuous pass: the printed text must parse cleanly to one Monitor.
        expect(spec.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
        expect(spec.monitors).toHaveLength(1);
        const second = printMonitor(spec.monitors[0]!);
        expect(second).toBe(first);
      }),
      { ...fcConfig, seed },
    );
  });
});

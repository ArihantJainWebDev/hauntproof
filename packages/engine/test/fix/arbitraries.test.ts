import fc from "fast-check";
import { parseDocument } from "yaml";
import { describe, expect, it } from "vitest";
import { validateEnvironmentInputs } from "../../src/env/validate";
import { parseAutomations } from "../../src/parse";
import { flipOf, isAutomationFlip } from "../../src/spec/timeline";
import { fcConfig } from "../helpers/fc";
import {
  causeKey,
  causesOf,
  expectedAutomation,
  fixScenarioArb,
  houseArb,
  logCounts,
  stripRanges,
  tally,
  withSyntax,
} from "./arbitraries";

// Sanity checks for the shared generators in arbitraries.ts (task 1.2). They check that
// what the generators produce has the shape the later fix properties rely on. Generator
// case counts are logged for information only and never asserted (Requirement 16.7).

describe("fix generators: automation documents", () => {
  it("every generated document parses without error diagnostics to the intended automations", () => {
    const counts: Record<string, number> = {};
    fc.assert(
      fc.property(houseArb(), (house) => {
        const ir = parseAutomations(house.yaml);
        expect(ir.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
        expect(stripRanges(ir.automations)).toEqual(house.doc.automations.map(expectedAutomation));
        for (const c of house.doc.comments) expect(house.yaml).toContain(c);

        tally(counts, `shape:${house.doc.shape}`);
        tally(counts, house.doc.comments.length > 0 ? "with-comments" : "no-comments");
        for (const a of house.doc.automations) {
          tally(counts, `syntax:${a.syntax}`);
          tally(counts, `role:${a.role}`);
        }
        for (const h of house.hysteresisCases) tally(counts, `hysteresis-above:${h.thresholds.aboveSide}`);
        tally(counts, parseDocument(house.yaml).toString() === house.yaml ? "yaml-roundtrip-exact" : "yaml-roundtrip-differs");
      }),
      fcConfig,
    );
    logCounts("documents", counts);
  });

  it("legacy and modern renderings of the same document parse to the same automations", () => {
    fc.assert(
      fc.property(houseArb(), (house) => {
        const legacy = parseAutomations(withSyntax(house.doc, "legacy").text);
        const modern = parseAutomations(withSyntax(house.doc, "modern").text);
        expect(stripRanges(legacy.automations)).toEqual(stripRanges(modern.automations));
        expect(stripRanges(legacy.diagnostics)).toEqual(stripRanges(modern.diagnostics));
      }),
      fcConfig,
    );
  });

  it("generated layouts and assumptions are accepted by the environment model, and thresholds sit on their recorded side", () => {
    fc.assert(
      fc.property(houseArb(), (house) => {
        expect(validateEnvironmentInputs(house.layout, house.assumptions)).toBeUndefined();
        for (const h of house.hysteresisCases) {
          const v = h.hysteresis.value;
          const side = (n: number) => (n < v ? "below" : n === v ? "equal" : "above");
          expect(side(h.thresholds.above)).toBe(h.thresholds.aboveSide);
          if (h.thresholds.below !== undefined) expect(side(h.thresholds.below)).toBe(h.thresholds.belowSide);
        }
      }),
      fcConfig,
    );
  });
});

describe("fix generators: counterexample traces", () => {
  it("traces are well formed and the recorded flip counts match isAutomationFlip", () => {
    const counts: Record<string, number> = {};
    fc.assert(
      fc.property(fixScenarioArb(), (s) => {
        const { trace, commands, flipCounts, flipIndexes } = s.genTrace;
        trace.forEach((step, i) => expect(step.index).toBe(i));
        for (let i = 1; i < trace.length; i += 1) expect(trace[i]!.time).toBeGreaterThanOrEqual(trace[i - 1]!.time);

        const recount: Record<string, number> = {};
        const indexes: number[] = [];
        for (const step of trace) {
          if (isAutomationFlip(step) && flipOf(step, s.entityId)) {
            tally(recount, causeKey(step.cause!.automationId, step.cause!.triggerIndex));
            indexes.push(step.index);
          }
        }
        expect(recount).toEqual(flipCounts);
        expect(indexes).toEqual(flipIndexes);

        const envCommands = trace.flatMap((st) => (st.event.kind === "EnvCommand" ? [st.event.command] : []));
        expect(envCommands).toEqual(commands);

        // Every cause names a real trigger of the document.
        const known = new Set(causesOf(s.doc.automations).map((c) => causeKey(c.automationId, c.triggerIndex)));
        for (const key of Object.keys(flipCounts)) expect(known.has(key)).toBe(true);
        expect(s.findings).toContain(s.finding);
        for (const id of s.finding.involvedAutomationIds) {
          expect(s.doc.automations.some((a) => a.id === id)).toBe(true);
        }

        tally(counts, `ghost:${s.finding.ghostClass}`);
        for (const n of Object.values(flipCounts)) tally(counts, n >= 2 ? "cause-flips>=2" : "cause-flips=1");
      }),
      fcConfig,
    );
    logCounts("traces", counts);
  });
});

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createSimulator } from "../../src/sim/simulator";
import type { TimeMs, TraceStep } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { cascadePairArb, type CascadePairCase } from "./helpers/cascadeGen";
import { simSeedArb, simSeedMessage } from "./helpers/seed";

// Property 6: cascade bound (PB-8, bound R-30). The bound is a Hauntproof limit with no
// Home Assistant counterpart.
// Source: .kiro/specs/temporal-simulator/design.md, "Property 6", R-30, R-41 and
// "Event loop for one instant (cascade bound)"; tasks.md, task 13.1.
//
// How "events per instant" is counted: from the trace, grouped by step time across all
// apply calls (R-30 counts per instant, not per command). Every dequeued event adds
// exactly one non-`automation` step at the instant it is processed: EnvCommand -> its
// `env` step, SensorReport -> its `sensor` step, TimerFired -> its `timer` step, and
// StateChanged -> the `state` step emitted when the write was committed at the same
// instant (A-ORD (b), an assumption). `automation` steps and the `env` step of an
// `Advance` (which is not queued) are not events. At a runaway instant the trace also
// holds `state` steps of refused StateChanged events, so that instant is checked through
// `RunawayOutcome.eventsProcessed` instead. When no runaway occurred, the trace-derived
// total is cross-checked against the sum of `eventsProcessed`, so the count is the real one.

function isEventStep(step: TraceStep): boolean {
  if (step.channel === "automation") return false;
  if (step.event.kind === "EnvCommand" && step.event.command.kind === "Advance") return false;
  return true;
}

function eventsPerInstant(trace: readonly TraceStep[]): Map<TimeMs, number> {
  const counts = new Map<TimeMs, number>();
  for (const step of trace) {
    if (isEventStep(step)) counts.set(step.time, (counts.get(step.time) ?? 0) + 1);
  }
  return counts;
}

function checkCascadeBound(c: CascadePairCase, seed: number): void {
  const bound = c.cascadeBound;
  const made = createSimulator(c.ir, { seed, bounds: { cascadeBound: bound } });
  expect(made.ok ? "ok" : JSON.stringify(made.error), simSeedMessage(seed, "createSimulator")).toBe("ok");
  if (!made.ok) return;
  const sim = made.sim;

  let runawayTime: TimeMs | undefined;
  let processedTotal = 0;
  for (let i = 0; i < c.commands.length; i += 1) {
    const cmd = c.commands[i]!;
    const res = sim.apply(cmd);
    const where = `command ${i} ${JSON.stringify(cmd)}, cascadeBound ${bound}`;
    expect(res.ok ? "ok" : JSON.stringify(res.error), simSeedMessage(seed, where)).toBe("ok");
    if (!res.ok) return;
    const outcome = res.outcome;
    if (outcome.kind === "runaway") {
      // R-30: the event that would be number bound + 1 is refused, so exactly `bound`
      // events were processed at the runaway instant.
      expect(outcome.eventsProcessed, simSeedMessage(seed, `runaway eventsProcessed at ${where}`)).toBe(bound);
      runawayTime = outcome.time;
      expect(sim.apply(cmd), simSeedMessage(seed, `apply after runaway at ${where}`)).toEqual({
        ok: false,
        error: { code: "halted", reason: "runaway" },
      });
      break;
    }
    expect(
      outcome.maxSameInstantEvents <= bound,
      simSeedMessage(seed, `maxSameInstantEvents ${outcome.maxSameInstantEvents} > ${bound} at ${where}`),
    ).toBe(true);
    processedTotal += outcome.eventsProcessed;
  }

  const counts = eventsPerInstant(sim.trace);
  for (const [time, count] of counts) {
    if (time === runawayTime) continue;
    expect(
      count <= bound,
      simSeedMessage(seed, `${count} events at t=${time} exceed cascadeBound ${bound} with no runaway there`),
    ).toBe(true);
  }
  if (runawayTime === undefined) {
    let traceTotal = 0;
    for (const n of counts.values()) traceTotal += n;
    expect(traceTotal, simSeedMessage(seed, "trace-derived event total vs sum of eventsProcessed")).toBe(
      processedTotal,
    );
  }
}

describe("Property 6: cascade bound (PB-8, R-30)", () => {
  /** **Validates: Requirements 10.1, 10.2, 10.4** */
  it("events per instant never exceed cascadeBound unless a runaway was returned, and maxSameInstantEvents <= cascadeBound", () => {
    fc.assert(
      fc.property(cascadePairArb(), simSeedArb, (c, seed) => {
        checkCascadeBound(c, seed);
      }),
      fcConfig,
    );
  });
});

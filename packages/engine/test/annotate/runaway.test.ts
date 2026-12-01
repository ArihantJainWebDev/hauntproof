/**
 * Runaway explanation (task 5.6). Requirement 9.7; D-10.
 * The trace is Hauntproof output, not an HA result.
 */
import { describe, expect, it } from "vitest";
import { annotateCounterexample } from "../../src/annotate";
import { startedAt } from "../../src/annotate/violation";
import { createEnvironmentModel, DEFAULT_ASSUMPTIONS } from "../../src/env";
import { createSimulator } from "../../src/sim";
import type { EnvCommand, Violation } from "../../src/types";
import { pingPongIr, pingPongLayout } from "../explore/helpers/houses";
import { inputFor } from "./helpers/build";

describe("runaway explanation (Req 9.7)", () => {
  it("names the cascade bound, the instant and the automations started there", () => {
    const ir = pingPongIr();
    const layout = pingPongLayout();
    const commands: EnvCommand[] = [{ kind: "ManualToggle", light: "light.p" }];
    // The violation as the explorer builds it from the simulator's runaway outcome.
    const model = createEnvironmentModel(layout, DEFAULT_ASSUMPTIONS);
    if (!model.ok) throw new Error("model");
    const sim = createSimulator(ir, { seed: 42, layout, environment: model.model, bounds: { cascadeBound: 1000, horizonMs: DEFAULT_ASSUMPTIONS.horizonMs } });
    if (!sim.ok) throw new Error("sim");
    const out = sim.sim.apply(commands[0]!);
    if (!out.ok || out.outcome.kind !== "runaway") throw new Error("expected a runaway");
    const runaway = out.outcome;
    const violation: Violation = {
      sentence: `Runaway loop: ${runaway.involvedAutomationIds.join(", ")} exceeded the cascade bound of 1000 events at one instant`,
      monitor: "runaway_loop",
      stepIndex: runaway.lastStepIndex,
      time: runaway.time,
    };
    const input = inputFor({ ir, layout, commands, violation: () => violation });
    const r = annotateCounterexample(input);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    expect(startedAt(input.counterexample.trace, runaway.time)).toEqual(runaway.involvedAutomationIds);
    expect(r.annotation.violation).toMatchObject({ source: "runaway", entityId: null, anchorStep: runaway.lastStepIndex });
    expect(r.annotation.violation.why).toBe(`more than 1000 events at t = 0 s, from ${runaway.involvedAutomationIds.join(", ")}`);
    expect(r.annotation.steps[runaway.lastStepIndex]!.flips).toBeUndefined();
  });
});

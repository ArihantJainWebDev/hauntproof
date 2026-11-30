/**
 * The explorer on the M3 lux-loop house (task 7.3).
 * Properties 1, 2 and 5 (lux part). Requirements 5.4, 6.2, 7.2, 8.7, 14.1 to 14.5, 14.14.
 *
 * Hauntproof output, not an HA result.
 */
import { describe, expect, it } from "vitest";
import { createEnvironmentModel, DEFAULT_ASSUMPTIONS } from "../../src/env";
import { describeCommand } from "../../src/explore/commands";
import { explore } from "../../src/explore/explore";
import { replay } from "../../src/explore/replay";
import { executeRun } from "../../src/explore/run";
import { parseAutomations } from "../../src/parse";
import { simulate } from "../../src/sim";
import type { Finding, InvestigationResult } from "../../src/types";
import { LIGHT, LUX_LOOP_YAML, luxLoopIr, luxLoopLayout } from "./helpers/houses";

function run(ir = luxLoopIr(), environmentEnabled = true): InvestigationResult {
  const out = explore({
    ir,
    monitors: [],
    layout: luxLoopLayout(),
    options: { assumptions: { ...DEFAULT_ASSUMPTIONS, environmentEnabled } },
  });
  if (!out.ok) throw new Error(`explore failed: ${JSON.stringify(out.error)}`);
  return out.result;
}

function luxFinding(result: InvestigationResult): Finding {
  const f = result.findings.find((x) => x.ghostClass === "poltergeist" && x.id.endsWith(`@${LIGHT}`));
  if (f === undefined) throw new Error(`no poltergeist finding for ${LIGHT}: ${result.findings.map((x) => x.id).join(", ")}`);
  return f;
}

describe("Feature: explorer, Property 1: lux loop found on the M3 house (Req 14.1 to 14.4, MWP-7)", () => {
  const result = run();
  const finding = luxFinding(result);
  const cex = finding.counterexample;

  it("finds a poltergeist for light.living, and only that", () => {
    console.info(
      `Property 1 (Hauntproof output, not an HA result): findings ${JSON.stringify(result.findings.map((f) => ({ id: f.id, sentence: f.violation.sentence })))}; ` +
        `bound ${JSON.stringify(result.bound)}`,
    );
    expect(result.findings.map((f) => f.id)).toEqual([finding.id]);
    expect(finding.title).toBe(`Poltergeist on ${LIGHT}`);
  });

  it("has a short counterexample (MWP-7a: at most 6 commands)", () => {
    console.info(`Property 1 shrunk counterexample (${cex.commands.length} commands): ${cex.commands.map(describeCommand).join(", ")}`);
    expect(cex.commands.length).toBeLessThanOrEqual(6);
  });

  it("is locally minimal, confirmed independently (MWP-7c)", () => {
    expect(cex.locallyMinimal).toBe(true);
    const key = cex.path.split("|")[3]!;
    const env = { ir: luxLoopIr(), layout: luxLoopLayout(), monitors: [], assumptions: DEFAULT_ASSUMPTIONS };
    for (let i = 0; i < cex.commands.length; i += 1) {
      const ctx = executeRun(env, cex.seed, { kind: "target", key: decodeURIComponent(key) }, cex.commands.filter((_, j) => j !== i));
      expect(ctx.outcome.kind).not.toBe("violation");
    }
  });

  it("replays from its seed and path in a fresh call (MWP-7b)", () => {
    const r = replay({ ir: luxLoopIr(), monitors: [], layout: luxLoopLayout(), seed: cex.seed, path: cex.path });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.commands).toEqual(cex.commands);
    expect(r.trace).toEqual(cex.trace);
    expect(r.violation).toEqual(cex.violation);
  });

  it("reproduces its trace with simulate and the stored seed (Req 5.4)", () => {
    const model = createEnvironmentModel(luxLoopLayout(), DEFAULT_ASSUMPTIONS);
    if (!model.ok) throw new Error("env");
    const sim = simulate(luxLoopIr(), cex.commands, { seed: cex.seed, layout: luxLoopLayout(), environment: model.model });
    expect(sim.trace).toEqual(cex.trace);
    expect(cex.trace[cex.violation.stepIndex]!.time).toBe(cex.violation.time);
  });

  it("names both lux-loop automations (Req 8.7, 14.14)", () => {
    expect(finding.involvedAutomationIds).toEqual(["dark_motion_light_on", "bright_light_off"]);
  });

  it("explores exactly the budget without a clock (Req 9.1)", () => {
    expect(result.bound).toEqual({ sequences: 300, maxCommands: 20, seeds: result.bound.seeds, timedOut: false });
    expect(result.bound.seeds[0]).toBe(42);
    expect(result.budget).toEqual({ numRuns: 300, maxCommands: 20, timeoutMs: 8_000, seed: 42 });
  });
});

describe("Feature: explorer, Property 2: explorer-level counterfactual (Req 14.5, MWP-5b)", () => {
  it("finds no ghost with the environment model disabled, after the full budget", () => {
    const result = run(luxLoopIr(), false);
    console.info(`Property 2 (Hauntproof output, not an HA result): ${result.findings.length} findings, bound ${JSON.stringify(result.bound)}`);
    expect(result.findings).toEqual([]);
    expect(result.bound.sequences).toBe(300);
    expect(result.bound.timedOut).toBe(false);
  });
});

describe("Feature: explorer, Property 5: the causal chain leaves out unrelated automations (Req 8.7, 14.14)", () => {
  it("does not name an automation that only wrote another entity during the counterexample", () => {
    const yaml = `${LUX_LOOP_YAML}
- id: fan_on_motion
  mode: single
  triggers:
    - trigger: state
      entity_id: binary_sensor.living_motion
      to: "on"
  actions:
    - action: switch.turn_on
      target:
        entity_id: switch.fan
`;
    const ir = parseAutomations(yaml);
    expect(ir.automations.map((a) => a.id)).toEqual(["dark_motion_light_on", "bright_light_off", "fan_on_motion"]);
    const result = run(ir);
    const finding = luxFinding(result);
    const fanWrote = finding.counterexample.trace.some((s) => s.effect?.entityId === "switch.fan" && s.cause?.automationId === "fan_on_motion");
    console.info(`Property 5: fan automation wrote switch.fan in the counterexample: ${fanWrote}; involved ${JSON.stringify(finding.involvedAutomationIds)}`);
    expect(fanWrote).toBe(true);
    expect(finding.involvedAutomationIds).toEqual(["dark_motion_light_on", "bright_light_off"]);
  });
});

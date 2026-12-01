/// <reference types="node" />
/**
 * Zero-durations bugfix, integration (task 5.5 of `.kiro/specs/zero-durations`; bugfix
 * requirements 2.1, 2.2, 2.3 and 3.8).
 *
 * Hauntproof output, not an HA result. The expected behaviour comes from Home Assistant source at
 * commit e8ded26 (helpers/script.py `_async_step_delay`, triggers/state.py and
 * triggers/numeric_state.py): a zero `delay` continues inline and a `for: 0` trigger behaves as
 * the same trigger without `for:` (register rows R-18 and R-42). No real HA run is involved.
 *
 * 1. YAML to trace: case (a) of task 1 written as YAML, with `delay: 0` and `delay: "00:00:00"`,
 *    goes through `parseAutomations` (which keeps the zero delay in the IR, 3.8) and the
 *    simulator. The trace equals the trace of the hand-built task 1 IR.
 * 2. Lux loop with `for: 0`: the Hollow House automations with `for: "00:00:00"` added in memory
 *    to both lux `numeric_state` triggers, explored with seed 42 and the default budget, give a
 *    lux-loop finding whose counterexample `commands` and `trace` equal those of the unmodified
 *    Hollow House. Only those fields are compared: the added lines shift source line numbers.
 *    No fixture file is written.
 */
import { describe, expect, it } from "vitest";
import { parseAutomations, type Finding, type IR } from "@hauntproof/engine";
import { explore } from "../../src/explore/explore";
import { describeCommand } from "../../src/explore/commands";
import {
  HOLLOW_BUDGET,
  LUX_LOOP_EXPECTED_ID,
  exploreHollowHouse,
  logFinding,
  requireFindingFor,
} from "../fix/hollowHouse.helpers";
import { erase } from "./helpers/erase";
import { simSeedMessage } from "./helpers/seed";
import { FAN, LIGHT, ZERO_CASE_SEED, restartIr, runRestartCase } from "./helpers/zeroDurationCases";

/** Remove every `range` property, recursively (source positions differ between renderings). */
function stripRanges(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripRanges);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (k !== "range") out[k] = stripRanges(v);
    }
    return out;
  }
  return value;
}

function errorDiagnostics(ir: IR): string[] {
  return ir.diagnostics.filter((d) => d.severity === "error").map((d) => d.message);
}

/** Case (a) of task 1 as YAML. `zeroDelay` is the literal written after `delay:`. */
function restartYaml(zeroDelay: string): string {
  return `- id: r
  mode: restart
  triggers:
    - trigger: state
      entity_id: sensor.probe
  actions:
    - action: light.turn_on
      target:
        entity_id: ${LIGHT}
    - delay: ${zeroDelay}
    - action: switch.turn_on
      target:
        entity_id: ${FAN}
    - delay: "00:00:10"
    - action: light.turn_off
      target:
        entity_id: ${LIGHT}
`;
}

describe("bugfix zero-durations, integration: YAML delay 0 under a same-instant restart (R-18, Hauntproof output, not an HA result)", () => {
  const handBuiltTrace = runRestartCase(restartIr);

  it.each([
    ["delay: 0", "0"],
    ['delay: "00:00:00"', '"00:00:00"'],
  ])("%s parses to a zero delay and gives the trace of the hand-built task 1 IR", (_label, literal) => {
    console.info(simSeedMessage(ZERO_CASE_SEED, `YAML case (a) with delay ${literal}`));
    const parsed = parseAutomations(restartYaml(literal));
    expect(errorDiagnostics(parsed), "error diagnostics").toEqual([]);
    expect(parsed.coverage.unsupported, "unsupported constructs").toEqual([]);
    expect(stripRanges(parsed.automations), "parsed IR equals the hand-built task 1 IR").toEqual(
      restartIr.automations,
    );

    const trace = runRestartCase(parsed);
    expect(
      trace.filter((s) => s.channel === "automation").map((s) => s.cause?.runOutcome),
      simSeedMessage(ZERO_CASE_SEED, "the trace is not empty: started, then restarted"),
    ).toEqual(["started", "restarted"]);
    expect(JSON.stringify(trace), simSeedMessage(ZERO_CASE_SEED, "trace equals the hand-built IR's trace")).toBe(
      JSON.stringify(handBuiltTrace),
    );
  });
});

/** The two lux `numeric_state` trigger blocks of the Hollow House YAML (not the lux condition). */
const LUX_TRIGGER_BLOCKS = [
  "    - trigger: numeric_state\n      entity_id: sensor.living_room_lux\n      below: 50\n",
  "    - trigger: numeric_state\n      entity_id: sensor.living_room_lux\n      above: 300\n",
] as const;

/** Adds `for: "00:00:00"` to both lux triggers. Each block must occur exactly once. */
function withZeroForOnLuxTriggers(yaml: string): string {
  let out = yaml;
  for (const block of LUX_TRIGGER_BLOCKS) {
    const occurrences = out.split(block).length - 1;
    if (occurrences !== 1) throw new Error(`expected one lux trigger block, found ${occurrences}: ${JSON.stringify(block)}`);
    out = out.replace(block, `${block}      for: "00:00:00"\n`);
  }
  return out;
}

function luxTriggerFors(ir: IR): Array<number | undefined> {
  return ir.automations.flatMap((a) =>
    a.triggers
      .filter((t) => t.kind === "numeric_state" && t.entityIds.includes("sensor.living_room_lux"))
      .map((t) => (t.kind === "numeric_state" ? t.for : undefined)),
  );
}

describe("bugfix zero-durations, integration: Hollow House lux loop with for: 0 on both lux triggers (R-42, Hauntproof output, not an HA result)", () => {
  const original = exploreHollowHouse();
  const zeroYaml = withZeroForOnLuxTriggers(original.house.yaml);
  const zeroIr = parseAutomations(zeroYaml);

  it("the in-memory copy differs only by for: 0 on the two lux triggers", () => {
    expect(errorDiagnostics(zeroIr), "error diagnostics").toEqual([]);
    expect(luxTriggerFors(original.house.ir), "original lux triggers have no for:").toEqual([undefined, undefined]);
    expect(luxTriggerFors(zeroIr), "copy: both lux triggers parse to for: 0").toEqual([0, 0]);
    expect(stripRanges(erase(zeroIr).automations), "erase(copy) equals the original IR").toEqual(
      stripRanges(original.house.ir.automations),
    );
  });

  it("explores with seed 42 and the default budget and finds the same lux-loop counterexample", () => {
    const seed = HOLLOW_BUDGET.seed;
    console.info(`explorer seed ${String(seed)}, budget ${JSON.stringify(HOLLOW_BUDGET)} (Hauntproof output, not an HA result)`);
    expect(seed).toBe(42);

    const out = explore({
      ir: zeroIr,
      monitors: original.house.monitors,
      layout: original.house.layout,
      options: { budget: { ...HOLLOW_BUDGET } },
    });
    if (!out.ok) throw new Error(`explore failed on the for: 0 copy: ${JSON.stringify(out.error)}`);

    const before: Finding = requireFindingFor(LUX_LOOP_EXPECTED_ID, original.findings);
    const after: Finding = requireFindingFor(LUX_LOOP_EXPECTED_ID, out.result.findings);
    logFinding("lux loop, unmodified Hollow House", before);
    logFinding("lux loop, for: 0 copy", after);
    console.info(
      `lux-loop counterexample (${after.counterexample.commands.length} commands): ` +
        after.counterexample.commands.map(describeCommand).join(", "),
    );

    const msg = (field: string) => `explorer seed ${String(seed)}: lux-loop counterexample ${field} equals the unmodified house's`;
    expect(after.counterexample.commands, msg("commands")).toEqual(before.counterexample.commands);
    expect(JSON.stringify(after.counterexample.trace), msg("trace")).toBe(JSON.stringify(before.counterexample.trace));
  });
});

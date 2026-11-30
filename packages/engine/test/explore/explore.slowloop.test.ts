/**
 * The slowed lux loop (task 7.4). Property 3. Requirements 10.4, 10.6, 14.7 (MWP-10c groundwork).
 *
 * With `for: "00:02:00"` on the "too bright" trigger, the loop flips about once a minute.
 * Under "10 times in 1 minute" neither the FLIP rule nor the windowed oscillation monitor
 * (which skips entities that have a FLIP rule) reports it; the loop check does.
 *
 * Hauntproof output, not an HA result.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env";
import { describeCommand } from "../../src/explore/commands";
import { explore } from "../../src/explore/explore";
import { isLoopCheckViolation } from "../../src/explore/loopCheck";
import { replay } from "../../src/explore/replay";
import { runMonitors } from "../../src/spec";
import { isAutomationFlip } from "../../src/spec/timeline";
import { LIGHT, luxLoopLayout, monitorsFor, slowedLuxLoopIr, SLOWED_LUX_LOOP_YAML } from "./helpers/houses";

const FLIP_RULE = "THE HOUSE SHALL NOT light.living FLIP MORE THAN 10 TIMES IN 1 minute";

describe("Feature: explorer, Property 3: slowed loop caught only by the loop check (Req 10, 14.7)", () => {
  const ir = slowedLuxLoopIr();
  const layout = luxLoopLayout();
  const monitors = monitorsFor(FLIP_RULE, ir, layout);
  const out = explore({ ir, monitors, layout });
  if (!out.ok) throw new Error(`explore failed: ${JSON.stringify(out.error)}`);
  const result = out.result;

  it("has the for: 2 min trigger", () => {
    expect(SLOWED_LUX_LOOP_YAML).toContain('for: "00:02:00"');
    const bright = ir.automations.find((a) => a.id === "bright_light_off")!;
    expect(bright.triggers[0]).toMatchObject({ kind: "numeric_state", above: 300, for: 120_000 });
  });

  it("finds light.living through the loop check", () => {
    const finding = result.findings.find((f) => f.id.endsWith(`@${LIGHT}`));
    expect(finding).toBeDefined();
    const cex = finding!.counterexample;
    const flips = cex.trace.filter((s) => isAutomationFlip(s) && s.effect!.entityId === LIGHT).map((s) => `${s.time}:${s.effect!.new}`);
    console.info(
      `Property 3 (Hauntproof output, not an HA result): findings ${JSON.stringify(result.findings.map((f) => f.id))}; ` +
        `counterexample (${cex.commands.length} commands): ${cex.commands.map(describeCommand).join(", ")}; ` +
        `light.living flips at ${flips.join(", ")}; locallyMinimal ${String(cex.locallyMinimal)}; bound ${JSON.stringify(result.bound)}`,
    );
    expect(finding!.id).toBe(`poltergeist:loop@${LIGHT}`);
    expect(isLoopCheckViolation(finding!.violation)).toBe(true);
    expect(finding!.ghostClass).toBe("poltergeist");
    expect(finding!.involvedAutomationIds).toEqual(["dark_motion_light_on", "bright_light_off"]);
  });

  it("is not reported by the FLIP rule or the oscillation monitor on that trace", () => {
    const finding = result.findings.find((f) => f.id === `poltergeist:loop@${LIGHT}`)!;
    const cex = finding.counterexample;
    // Flip counting reads only the trace's effects, so no initial states are needed.
    const initial: Record<string, string> = {};
    const checked = runMonitors(monitors, cex.trace, initial);
    expect(checked.violations).toEqual([]);
    // The oscillation monitor also stays silent when it is not skipped for light.living.
    const withoutRule = runMonitors([], cex.trace, initial);
    expect(withoutRule.violations.filter((v) => v.monitor === "oscillation")).toEqual([]);
  });

  it("replays from its seed and path", () => {
    const finding = result.findings.find((f) => f.id === `poltergeist:loop@${LIGHT}`)!;
    const cex = finding.counterexample;
    const r = replay({ ir, monitors, layout, seed: cex.seed, path: cex.path });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.commands).toEqual(cex.commands);
  });

  it("uses the default assumptions", () => {
    expect(result.assumptions).toEqual(DEFAULT_ASSUMPTIONS);
  });
});

/// <reference types="node" />
/**
 * MWP-6 acceptance on the P0-11 sample houses (task 9.5). Requirement 14.6.
 *
 * Hollow House, seed 42, default budget: the lux loop (poltergeist on light.living_room)
 * and the `single`-mode premature-off ghost (phantom on light.hallway) are both found,
 * within 10 s of wall time measured here. Quiet House: 0 findings. For each P0 ghost the
 * counterexample's length, replay and local minimality are also checked (MWP-7).
 *
 * The wall time is measured in this test with performance.now (test code may read a clock;
 * the engine does not). It depends on the machine; the README number comes from the
 * benchmark script, not from this test.
 *
 * Hauntproof output, not an HA result.
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { describeCommand } from "../../src/explore/commands";
import { explore } from "../../src/explore/explore";
import { isLoopCheckViolation } from "../../src/explore/loopCheck";
import { replay } from "../../src/explore/replay";
import { parseAutomations } from "../../src/parse";
import { collectKnownEntities, parseHouseSpec } from "../../src/spec";
import type { Finding, InvestigationResult, IR, Layout, Monitor } from "../../src/types";

const SAMPLES = fileURLToPath(new URL("../../../../fixtures/samples/", import.meta.url));

interface Sample {
  ir: IR;
  layout: Layout;
  monitors: Monitor[];
}

function exists(house: string): boolean {
  return ["automations.yaml", "house.ears", "layout.json"].every((f) => fs.existsSync(`${SAMPLES}${house}/${f}`));
}

function load(house: string): Sample {
  const dir = `${SAMPLES}${house}/`;
  const ir = parseAutomations(fs.readFileSync(`${dir}automations.yaml`, "utf8"));
  const layout = JSON.parse(fs.readFileSync(`${dir}layout.json`, "utf8")) as Layout;
  const spec = parseHouseSpec(fs.readFileSync(`${dir}house.ears`, "utf8"), collectKnownEntities(ir, layout));
  const errors = [...ir.diagnostics, ...spec.diagnostics].filter((d) => d.severity === "error");
  if (errors.length > 0) throw new Error(`${house} has error diagnostics: ${errors.map((d) => d.message).join("; ")}`);
  return { ir, layout, monitors: spec.monitors };
}

function timedExplore(s: Sample): { result: InvestigationResult; wallMs: number } {
  const t0 = performance.now();
  const out = explore({ ir: s.ir, monitors: s.monitors, layout: s.layout, options: { budget: { seed: 42 } } });
  const wallMs = performance.now() - t0;
  if (!out.ok) throw new Error(`explore failed: ${JSON.stringify(out.error)}`);
  return { result: out.result, wallMs };
}

function describeFinding(f: Finding): string {
  const c = f.counterexample;
  return (
    `${f.ghostClass} on ${f.id.slice(f.id.lastIndexOf("@") + 1)} | sentence "${f.violation.sentence}" | ` +
    `${c.commands.length} commands: ${c.commands.map(describeCommand).join(", ")} | ` +
    `locallyMinimal ${String(c.locallyMinimal ?? "unset")} | involved ${JSON.stringify(f.involvedAutomationIds)}`
  );
}

const hollowPresent = exists("hollow-house");
const quietPresent = exists("quiet-house");

(hollowPresent ? describe : describe.skip)("MWP-6: Hollow House, seed 42, default budget (Hauntproof output, not an HA result)", () => {
  const sample = hollowPresent ? load("hollow-house") : undefined;
  const { result, wallMs } = sample !== undefined ? timedExplore(sample) : { result: undefined as unknown as InvestigationResult, wallMs: 0 };

  const luxLoop = (): Finding => {
    const f = result.findings.find((x) => x.ghostClass === "poltergeist" && x.id.endsWith("@light.living_room"));
    if (f === undefined) throw new Error("no poltergeist on light.living_room");
    return f;
  };
  const hallway = (): Finding => {
    const f = result.findings.find((x) => x.ghostClass === "phantom" && x.id.endsWith("@light.hallway"));
    if (f === undefined) throw new Error("no phantom on light.hallway");
    return f;
  };

  it("reports what it found and how long it took", () => {
    console.info(`MWP-6 Hollow House (Hauntproof output, not an HA result): wall time ${wallMs.toFixed(0)} ms; bound ${JSON.stringify(result.bound)}`);
    for (const f of result.findings) console.info(`MWP-6 Hollow House finding: ${describeFinding(f)}`);
    expect(result.bound.timedOut).toBe(false);
  });

  it("finds the lux loop: a poltergeist on light.living_room (MWP-6 i)", () => {
    const f = luxLoop();
    expect(isLoopCheckViolation(f.violation)).toBe(false);
    expect(f.involvedAutomationIds).toEqual(expect.arrayContaining(["dark-motion-light", "bright-light-off"]));
  });

  it("finds the single-mode premature-off ghost: a phantom on light.hallway (MWP-6 ii)", () => {
    const f = hallway();
    expect(f.violation.sentence).toBe(
      "WHILE binary_sensor.hallway_motion IS on THE HOUSE SHALL NOT light.hallway IS off FOR LONGER THAN 5 seconds",
    );
    expect(f.involvedAutomationIds).toEqual(["hallway-motion-light"]);
  });

  it("finishes within 10 s of measured wall time (MWP-6)", () => {
    expect(wallMs).toBeLessThanOrEqual(10_000);
  });

  it.each<[string, () => Finding]>([
    ["lux loop", luxLoop],
    ["hallway premature-off", hallway],
  ])("%s: at most 6 commands, replays from seed and path, locally minimal (MWP-7)", (_name, get) => {
    const f = get();
    const c = f.counterexample;
    expect(c.commands.length).toBeLessThanOrEqual(6);
    const r = replay({ ...sample!, seed: c.seed, path: c.path, options: { budget: { seed: 42 } } });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.commands).toEqual(c.commands);
      expect(r.trace).toEqual(c.trace);
      expect(r.violation).toEqual(c.violation);
    }
    expect(c.locallyMinimal).toBe(true);
  });
});

(quietPresent ? describe : describe.skip)(
  `MWP-6: Quiet House, seed 42, default budget${quietPresent ? "" : " (pending P0-11)"} (Hauntproof output, not an HA result)`,
  () => {
    it("finds 0 ghosts", () => {
      const { result, wallMs } = timedExplore(load("quiet-house"));
      console.info(
        `MWP-6 Quiet House (Hauntproof output, not an HA result): ${result.findings.length} findings; wall time ${wallMs.toFixed(0)} ms; bound ${JSON.stringify(result.bound)}`,
      );
      for (const f of result.findings) console.info(`MWP-6 Quiet House finding: ${describeFinding(f)}`);
      expect(result.findings).toEqual([]);
      expect(result.bound.sequences).toBe(300);
    });
  },
);

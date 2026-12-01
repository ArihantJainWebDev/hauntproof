/// <reference types="node" />
/**
 * Golden annotation of the two Hollow House P0 findings (task 3.1; Requirement 16).
 *
 * Hauntproof output, not an HA result.
 *
 * fixtures/golden/hollow-house.annotations.json is written only by this test, from real
 * engine output, when the update flag is set:
 *
 *   UPDATE_GOLDEN=1 pnpm -F engine exec vitest --run test/annotate/hollowHouse.golden.test.ts
 *
 * In PowerShell:
 *
 *   $env:UPDATE_GOLDEN='1'; pnpm -F engine exec vitest --run test/annotate/hollowHouse.golden.test.ts; Remove-Item env:UPDATE_GOLDEN
 *
 * Never hand-edit the file. Without the flag the test compares the current output with
 * the stored file, and a missing file fails the test instead of being written.
 *
 * Inputs: fixtures/samples/hollow-house/ (automations.yaml, house.ears, layout.json),
 * `explore` with the default budget (seed 42) and default assumptions, no initial-state
 * override (as the worker runs it). The file is pretty-printed at the top level and has
 * one compact JSON line per step annotation (design D-11).
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { annotateCounterexample, type StepAnnotation, type TraceAnnotation } from "../../src/annotate";
import { DEFAULT_BUDGET, explore } from "../../src/explore";
import { parseAutomations } from "../../src/parse";
import { collectKnownEntities, parseHouseSpec } from "../../src/spec";
import type { Finding, IR, Layout } from "../../src/types";

const LABEL = "Hauntproof output, not an HA result";
const UPDATE = process.env["UPDATE_GOLDEN"] === "1";
const FIXTURE = "hollow-house";
const GOLDEN = "hollow-house.annotations.json";

function readText(path: string): string {
  return fs.readFileSync(path, "utf8").replace(/\r\n/g, "\n");
}
const samplePath = (name: string) => fileURLToPath(new URL(`../../../../fixtures/samples/${FIXTURE}/${name}`, import.meta.url));
const goldenDir = () => fileURLToPath(new URL("../../../../fixtures/golden/", import.meta.url));
const goldenPath = () => `${goldenDir()}${GOLDEN}`;

interface Annotated {
  finding: Finding;
  annotation: TraceAnnotation;
}

function run(): { ir: IR; layout: Layout; annotated: Annotated[] } {
  const ir = parseAutomations(readText(samplePath("automations.yaml")));
  const layout = JSON.parse(readText(samplePath("layout.json"))) as Layout;
  const spec = parseHouseSpec(readText(samplePath("house.ears")), collectKnownEntities(ir, layout));
  const out = explore({ ir, monitors: spec.monitors, layout, options: { budget: { seed: 42 } } });
  if (!out.ok) throw new Error(`explore failed: ${JSON.stringify(out.error)}`);
  const pick = (cls: string, entity: string): Finding => {
    const f = out.result.findings.find((x) => x.ghostClass === cls && x.id.endsWith(`@${entity}`));
    if (f === undefined) throw new Error(`no ${cls} on ${entity} (seed 42)`);
    return f;
  };
  const findings = [pick("poltergeist", "light.living_room"), pick("phantom", "light.hallway")];
  const annotated = findings.map((finding) => {
    const r = annotateCounterexample({ ir, layout, counterexample: finding.counterexample });
    if (!r.ok) throw new Error(`annotate failed for ${finding.id}: ${JSON.stringify(r.error)}`);
    return { finding, annotation: r.annotation };
  });
  return { ir, layout, annotated };
}

/** Top level pretty-printed, one compact line per step (D-11). */
function render(annotated: readonly Annotated[]): string {
  const payload = {
    label: LABEL,
    fixture: FIXTURE,
    budget: { ...DEFAULT_BUDGET, seed: 42 },
    findings: annotated.map(({ finding, annotation }, k) => ({
      id: finding.id,
      involvedAutomationIds: finding.involvedAutomationIds,
      seed: finding.counterexample.seed,
      commands: finding.counterexample.commands,
      annotation: { ...annotation, steps: `@@STEPS_${k}@@` },
    })),
  };
  let text = JSON.stringify(payload, null, 2);
  annotated.forEach(({ annotation }, k) => {
    const indent = " ".repeat(8);
    const body = `[\n${annotation.steps.map((s) => `${indent}  ${JSON.stringify(s)}`).join(",\n")}\n${indent}]`;
    text = text.split(`"@@STEPS_${k}@@"`).join(body);
  });
  return `${text}\n`;
}

function firstDifferentStep(actual: string, stored: string): string {
  const a = JSON.parse(actual) as { findings: Array<{ id: string; annotation: { steps: StepAnnotation[] } }> };
  const b = JSON.parse(stored) as typeof a;
  for (let k = 0; k < a.findings.length; k += 1) {
    const sa = a.findings[k]?.annotation.steps ?? [];
    const sb = b.findings[k]?.annotation.steps ?? [];
    for (let i = 0; i < Math.max(sa.length, sb.length); i += 1) {
      if (JSON.stringify(sa[i]) !== JSON.stringify(sb[i])) return `finding ${a.findings[k]?.id}, step index ${i}`;
    }
  }
  return "outside the step annotations";
}

describe(`Hollow House P0 findings, seed 42, annotated (${LABEL})`, () => {
  const { annotated } = run();
  const [luxLoop, hallway] = annotated as [Annotated, Annotated];

  it(`${GOLDEN} matches the current engine output`, () => {
    const actual = render(annotated);
    if (UPDATE) {
      fs.mkdirSync(goldenDir(), { recursive: true });
      fs.writeFileSync(goldenPath(), actual, "utf8");
      return;
    }
    expect(fs.existsSync(goldenPath()), `${goldenPath()} is missing; regenerate with UPDATE_GOLDEN=1`).toBe(true);
    const stored = readText(goldenPath());
    expect((JSON.parse(stored) as { label: string }).label).toBe(LABEL);
    if (actual !== stored) expect.fail(`${GOLDEN} differs from engine output at ${firstDifferentStep(actual, stored)}`);
  });

  it("logs the violating lines and the first six lux-loop lines", () => {
    for (const { finding, annotation } of annotated) {
      console.info(`${LABEL}: ${finding.id} violating step ${finding.violation.stepIndex + 1}: ${annotation.steps[finding.violation.stepIndex]!.line}`);
    }
    luxLoop.annotation.steps.slice(0, 6).forEach((s) => console.info(`${LABEL}: lux loop step ${s.index + 1}: ${s.line}`));
  });

  describe("lux-loop poltergeist (Req 16.4)", () => {
    const { finding, annotation } = luxLoop;
    const steps = annotation.steps;

    it("explains the violation as flip 11 of 10 allowed in 1 minute", () => {
      expect(annotation.violation.why).toBe("flip 11 of 10 allowed in 1 minute");
      const v = steps[finding.violation.stepIndex]!;
      expect(v.violation).toEqual({ sentence: finding.violation.sentence, why: "flip 11 of 10 allowed in 1 minute" });
      expect(v.flips).toEqual({ source: "stability", entityId: "light.living_room", count: 11, limit: 10, windowMs: 60_000 });
      expect(v.line.endsWith(" Violates the rule: flip 11 of 10 allowed in 1 minute.")).toBe(true);
    });
    it("matches every sensor report to a modelled change 2 seconds earlier", () => {
      const reports = steps.filter((s) => s.report !== undefined).map((s) => s.report!);
      console.info(`${LABEL}: lux loop has ${reports.length} sensor reports`);
      for (const r of reports) {
        expect(r).toMatchObject({ sensorId: "sensor.living_room_lux", areaId: "living_room", matches: true, exact: true, delayMs: 2000 });
        expect(r.modelledLux).toBe(r.value);
      }
    });
    it("shows the first motion-triggered run failing on lux unknown", () => {
      const first = steps.find((s) => s.automation?.triggerEntityId === "binary_sensor.living_room_motion")!;
      expect(first.automation!.outcome).toBe("skipped_conditions_failed");
      expect(first.automation!.conditions).toContainEqual({
        path: "1",
        text: "sensor.living_room_lux is unknown, needs below 50: failed",
        evaluated: true,
        passed: false,
        observed: "unknown",
        recordedDescription: "numeric_state sensor.living_room_lux below 50",
      });
    });
    it("moves living_room lux between 5 and 355 on every light step", () => {
      const lights = steps.filter((s) => s.effect?.entityId === "light.living_room");
      for (const s of lights) {
        const entry = s.lux.find((l) => l.areaId === "living_room")!;
        expect(entry.after).toBe(s.effect!.new === "on" ? 355 : 5);
        expect(entry.before).toBe(s.effect!.new === "on" ? 5 : 355);
      }
    });
  });

  describe("hallway phantom (Req 16.5)", () => {
    const { finding, annotation } = hallway;
    const steps = annotation.steps;

    it("classifies the timer as the end of the hallway-motion-light delay", () => {
      const timer = steps.find((s) => s.what.kind === "timer")!;
      expect(timer.what.kind === "timer" && timer.what.timer).toMatchObject({ kind: "delay_end", automationId: "hallway-motion-light" });
    });
    it("explains the Invariant with the anchor, tolerance and deadline", () => {
      expect(annotation.violation).toMatchObject({ source: "invariant", entityId: "light.hallway", time: 65_000 });
      const anchor = annotation.violation.anchorStep!;
      expect(steps[anchor]!.effect).toMatchObject({ entityId: "light.hallway", new: "off" });
      expect(annotation.violation.why).toBe(
        `binary_sensor.hallway_motion is on and light.hallway has been off since step ${anchor + 1} (t = 60 s); the rule allows 5 seconds, and the deadline passed at t = 65 s`,
      );
      expect(steps[finding.violation.stepIndex]!.violation!.why).toBe(annotation.violation.why);
    });
    it("has null hallway lux, because the trace sets no ambient level there", () => {
      for (const s of steps) {
        expect(s.roomLux["hallway"]).toBeNull();
        for (const l of s.lux.filter((x) => x.areaId === "hallway")) expect([l.before, l.after]).toEqual([null, null]);
      }
    });
  });

  it("gives every step a line and every automation step exact conditions (Req 16.6)", () => {
    for (const { annotation } of annotated) {
      for (const s of annotation.steps) expect(s.line.length).toBeGreaterThan(0);
      for (const s of annotation.steps.filter((x) => x.automation !== undefined)) expect(s.automation!.conditionsExact).toBe(true);
      expect(annotation.notes).toEqual([]);
    }
  });
});

/**
 * Unit tests for the Replay_Check (task 7.5).
 * Requirements 9.3, 9.5, 9.6, 9.7, 16.6.
 *
 * Fixed examples:
 * - `replayDivergence` edge cases: equal traces give null, a strict prefix gives the shorter
 *   length, a differing step gives its index.
 * - Hollow House (seed 42, default budget, no clock), lux-loop finding:
 *   - on Original_IR the replay reproduces the stored trace (divergence null) and shows the
 *     original identity;
 *   - the `for_stabilisation` patch reports a non-null divergence and still shows the
 *     original identity (the slowed loop, 9.3 / 11.2), so `replayedOriginal` is
 *     `ghost_persists`;
 *   - the `hysteresis` patch shows no candidate with the original identity, so
 *     `replayedOriginal` is `no_violation_in_bound` (9.5).
 * - `replay_failed` carries the rejection code when the simulator rejects the IR under test
 *   (duplicate automation id, negative `for:`) or the environment model rejects the inputs
 *   (9.7).
 *
 * Hauntproof output, not an HA result.
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env/assumptions";
import { DEFAULT_BUDGET, explore } from "../../src/explore";
import { identityString } from "../../src/fix/identity";
import { proposeFixes } from "../../src/fix/propose";
import { replayDivergence, runReplayCheck, type ReplayCheckResult } from "../../src/fix/replayCheck";
import type { FixInput, FixProposal, TemplateName } from "../../src/fix/types";
import { combineVerdict, combineVerdictCore } from "../../src/fix/verdict";
import { parseAutomations } from "../../src/parse";
import { collectKnownEntities, parseHouseSpec } from "../../src/spec";
import type { IR, Layout, Monitor, TraceStep } from "../../src/types";

const sample = (name: string): string =>
  fs
    .readFileSync(fileURLToPath(new URL(`../../../../fixtures/samples/hollow-house/${name}`, import.meta.url)), "utf8")
    .replace(/\r\n/g, "\n");

const HOLLOW_YAML = sample("automations.yaml");
const HOLLOW_LAYOUT = JSON.parse(sample("layout.json")) as Layout;
const LUX_LOOP_ID = "poltergeist:spec:0@light.living_room";

function okResult(outcome: ReturnType<typeof runReplayCheck>): ReplayCheckResult {
  if (!outcome.ok) throw new Error(`expected a replay result, got ${JSON.stringify(outcome.error)}`);
  return outcome.result;
}

// ---------------------------------------------------------------------------
// replayDivergence edge cases (Req 9.6)
// ---------------------------------------------------------------------------

describe("replayDivergence (Req 9.6)", () => {
  const step = (time: number, entityId: string, state: string): TraceStep =>
    ({
      time,
      seq: time,
      channel: "state",
      event: { kind: "StateChanged", entityId, old: null, new: state },
    }) as unknown as TraceStep;
  const a = step(0, "light.a", "on");
  const b = step(1, "light.a", "off");
  const c = step(2, "light.a", "on");

  it("equal traces give null, including two empty traces", () => {
    expect(replayDivergence([a, b, c], [a, b, c])).toBeNull();
    expect(replayDivergence([], [])).toBeNull();
  });

  it("equal by structure, not by reference, gives null", () => {
    expect(replayDivergence([structuredClone(a), structuredClone(b)], [a, b])).toBeNull();
  });

  it("a strict prefix gives the shorter length, in either direction", () => {
    expect(replayDivergence([a, b], [a, b, c])).toBe(2);
    expect(replayDivergence([a, b, c], [a])).toBe(1);
    expect(replayDivergence([], [a])).toBe(0);
  });

  it("a differing step gives its index", () => {
    expect(replayDivergence([a, c, c], [a, b, c])).toBe(1);
    expect(replayDivergence([b, b], [a, b])).toBe(0);
    expect(replayDivergence([a, b, step(2, "light.a", "off")], [a, b, c])).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// Hollow House (seed 42, default budget, no clock)
// ---------------------------------------------------------------------------

describe("runReplayCheck on the Hollow House lux loop (seed 42, default budget, no clock)", () => {
  const ir = parseAutomations(HOLLOW_YAML);
  const spec = parseHouseSpec(sample("house.ears"), collectKnownEntities(ir, HOLLOW_LAYOUT));
  const monitors: Monitor[] = spec.monitors;
  const budget = { ...DEFAULT_BUDGET, seed: 42 };
  const out = explore({ ir, monitors, layout: HOLLOW_LAYOUT, options: { budget } });
  if (!out.ok) throw new Error(`explore failed: ${JSON.stringify(out.error)}`);
  const findings = out.result.findings;
  const finding = findings.find((f) => f.id === LUX_LOOP_ID);
  if (finding === undefined) {
    throw new Error(`no finding ${LUX_LOOP_ID} (seed 42); found ${findings.map((f) => f.id).join(", ")}`);
  }
  console.info(
    `replayCheck Hollow House ${finding.id}: seed ${String(finding.counterexample.seed)}, ` +
      `path ${finding.counterexample.path}, ${String(finding.counterexample.commands.length)} commands`,
  );

  const input: FixInput = {
    finding,
    findings,
    ir,
    yaml: HOLLOW_YAML,
    monitors,
    layout: HOLLOW_LAYOUT,
    budget,
    assumptions: { ...DEFAULT_ASSUMPTIONS },
  };

  function proposal(name: TemplateName): FixProposal {
    const result = proposeFixes(input);
    if (!result.ok) throw new Error(`proposeFixes failed: ${JSON.stringify(result.error)}`);
    const p = result.entries.find((e) => e.templateName === name);
    if (p === undefined || !p.applicable) throw new Error(`${name} is not applicable to ${LUX_LOOP_ID}`);
    console.info(`replayCheck ${name}: patched IR has ${String(p.patchedIr.automations.length)} automations`);
    return p;
  }

  function logResult(label: string, r: ReplayCheckResult): void {
    console.info(
      `replayCheck ${label}: seed ${String(finding!.counterexample.seed)}, path ${finding!.counterexample.path}, ` +
        `divergence ${String(r.replayDivergence)}, originalSeen ${String(r.originalSeen)}, ` +
        `keys [${r.keys.join(", ")}], stop ${r.stop}`,
    );
  }

  it("on Original_IR the replay reproduces the stored trace and shows the original identity", () => {
    const r = okResult(runReplayCheck(input, ir));
    logResult("original IR", r);
    expect(r.replayDivergence).toBeNull();
    expect(r.stop).toBe("open");
    expect(r.commands).toEqual(finding.counterexample.commands);
    expect(identityString(r.originalIdentity)).toBe(identityString({ ghostClass: "poltergeist", entity: "light.living_room" }));
    expect(r.originalSeen).toBe(true);
    expect(r.original?.keyString).toBe("spec:0@light.living_room");
  });

  it("the for_stabilisation patch reports a non-null divergence and still shows the ghost (Req 9.3, 9.6)", () => {
    const p = proposal("for_stabilisation");
    const r = okResult(runReplayCheck(input, p.patchedIr));
    logResult("for_stabilisation", r);
    expect(r.replayDivergence).not.toBeNull();
    expect(r.replayDivergence!).toBeGreaterThanOrEqual(0);
    expect(r.replayDivergence!).toBeLessThanOrEqual(Math.min(r.trace.length, finding.counterexample.trace.length));
    expect(r.stop).toBe("open");
    expect(r.commands).toEqual(finding.counterexample.commands);

    expect(r.originalSeen).toBe(true);
    const original = r.original!;
    expect(original.identity).toEqual(r.originalIdentity);
    expect(original.counterexample.seed).toBe(finding.counterexample.seed);
    expect(original.counterexample.commands).toEqual(r.commands);
    expect(original.counterexample.trace).toEqual(r.trace);
    expect(original.counterexample.violation).toEqual(original.violation);

    const combined = combineVerdictCore({
      originalIdentity: r.originalIdentity,
      replay: r,
      explorations: [],
      preExisting: new Set(),
    });
    expect(combined.replayedOriginal).toEqual({ kind: "ghost_persists", counterexample: original.counterexample });
  });

  it("the hysteresis patch: no matching identity gives replayedOriginal no_violation_in_bound (Req 9.5)", () => {
    const p = proposal("hysteresis");
    const r = okResult(runReplayCheck(input, p.patchedIr));
    logResult("hysteresis", r);
    expect(r.replayDivergence).not.toBeNull();
    expect(r.originalSeen).toBe(false);
    expect(r.original).toBeNull();
    expect(r.candidates).toEqual([]);
    expect(r.others).toEqual([]);

    const combined = combineVerdict(input, r, []);
    if (!combined.ok) throw new Error(`combineVerdict failed: ${JSON.stringify(combined.error)}`);
    expect(combined.result.replayedOriginal).toEqual({ kind: "no_violation_in_bound" });
    expect(combined.result.verdict).toEqual({ kind: "no_violation_in_bound" });
  });

  // -------------------------------------------------------------------------
  // replay_failed (Req 9.7)
  // -------------------------------------------------------------------------

  describe("replay_failed carries the rejection code (Req 9.7)", () => {
    function failed(outcome: ReturnType<typeof runReplayCheck>): string {
      if (outcome.ok) throw new Error("expected replay_failed, got a result");
      expect(outcome.error.code).toBe("replay_failed");
      return outcome.error.detail;
    }

    it("the simulator rejects an IR with a duplicate automation id", () => {
      const rejected: IR = { ...ir, automations: [...ir.automations, structuredClone(ir.automations[0]!)] };
      const detail = failed(runReplayCheck(input, rejected));
      expect(detail).toContain("simulator rejected the inputs");
      expect(detail).toContain("duplicate_automation_id");
    });

    it("the simulator rejects an IR with a negative trigger `for:`", () => {
      const rejected: IR = structuredClone(ir);
      const trigger = rejected.automations
        .flatMap((a) => a.triggers)
        .find((t) => t.kind === "state" || t.kind === "numeric_state");
      if (trigger === undefined) throw new Error("no state/numeric_state trigger");
      trigger.for = -1;
      const detail = failed(runReplayCheck(input, rejected));
      expect(detail).toContain("invalid_duration");
    });

    it("the environment model rejects invalid inputs", () => {
      const badInput: FixInput = { ...input, assumptions: { ...DEFAULT_ASSUMPTIONS, deadbandLux: -1 } };
      const detail = failed(runReplayCheck(badInput, ir));
      expect(detail).toContain("environment model rejected the inputs");
      expect(detail).toContain("invalid_parameter");
    });
  });
});

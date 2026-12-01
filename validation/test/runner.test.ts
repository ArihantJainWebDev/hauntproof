// Unit tests for the Hauntproof_Runner (task 6.2). Every assertion is about Hauntproof output
// only; nothing here claims anything about Home Assistant. Entity IDs and `endMs` are read from
// each Scenario_Definition by Helper role; the expected times come from the task text.
// Requirements: 6.12, 11.4.
import { describe, expect, it } from "vitest";
import { runHauntproof, type HauntproofTrace } from "../src/runner";
import { loadScenario } from "../src/scenario.mjs";
import type { Role, ScenarioDefinition } from "../src/scenario.mjs";
import { buildSimParams } from "../src/simParams";

const P0_IDS = ["s1", "s2-single", "s2-restart", "s3"] as const;
type P0Id = (typeof P0_IDS)[number];

function loadOk(id: string): ScenarioDefinition {
  const r = loadScenario(id);
  if (!r.ok) throw new Error(`loadScenario(${id}) failed: ${JSON.stringify(r.error)}`);
  return r.def;
}

function run(def: ScenarioDefinition): HauntproofTrace {
  const params = buildSimParams(def);
  if (!params.ok) throw new Error(`buildSimParams(${def.json.id}) failed: ${JSON.stringify(params.error)}`);
  const r = runHauntproof(params.hp);
  if (!r.ok) throw new Error(`runHauntproof(${def.json.id}) failed: ${JSON.stringify(r.error)}`);
  return r.run;
}

function entityOf(def: ScenarioDefinition, role: Role): string {
  const h = def.json.helpers.find((x) => x.role === role);
  if (h === undefined) throw new Error(`${def.json.id} has no ${role} Helper`);
  return h.entityId;
}

/** State-changing steps on one entity, as `{ time, old, new }`. */
function changesOf(out: HauntproofTrace, entityId: string): Array<{ time: number; old: string | null; new: string }> {
  return out.trace
    .filter((s) => s.effect !== undefined && s.effect.entityId === entityId)
    .map((s) => ({ time: s.time, old: s.effect!.old, new: s.effect!.new }));
}

/** Context printed on failure: the entity's steps and the run's warnings. */
function observed(out: HauntproofTrace, entityId: string): string {
  return JSON.stringify({ steps: changesOf(out, entityId), warnings: out.warnings });
}

const defs = Object.fromEntries(P0_IDS.map((id) => [id, loadOk(id)])) as Record<P0Id, ScenarioDefinition>;
const outs = Object.fromEntries(P0_IDS.map((id) => [id, run(defs[id])])) as Record<P0Id, HauntproofTrace>;

describe("Hauntproof_Runner: Hauntproof output", () => {
  it("S1 Hauntproof output has no input_number.living_lux step at 2000 ms with value \"10\" (OQ-12)", () => {
    const lux = entityOf(defs.s1, "lux");
    const out = outs.s1;
    const stale = changesOf(out, lux).filter((c) => c.time === 2000 && c.new === "10");
    expect(stale, observed(out, lux)).toEqual([]);
  });

  it("S2-single Hauntproof output turns the light off at 10000 ms", () => {
    const light = entityOf(defs["s2-single"], "light");
    const out = outs["s2-single"];
    const offTimes = changesOf(out, light)
      .filter((c) => c.new === "off")
      .map((c) => c.time);
    expect(offTimes, observed(out, light)).toEqual([10000]);
  });

  it("S2-restart Hauntproof output turns the light off at 17000 ms", () => {
    const light = entityOf(defs["s2-restart"], "light");
    const out = outs["s2-restart"];
    const offTimes = changesOf(out, light)
      .filter((c) => c.new === "off")
      .map((c) => c.time);
    expect(offTimes, observed(out, light)).toEqual([17000]);
  });

  it("S3 Hauntproof output sets the alarm on at 9000 ms", () => {
    const alarm = entityOf(defs.s3, "alarm");
    const out = outs.s3;
    const onTimes = changesOf(out, alarm)
      .filter((c) => c.new === "on")
      .map((c) => c.time);
    expect(onTimes, observed(out, alarm)).toEqual([9000]);
  });

  it.each(P0_IDS)("%s Hauntproof output advances virtual time to schedule.endMs", (id) => {
    const def = defs[id];
    const out = outs[id];
    const endMs = def.json.schedule.endMs;
    const context = JSON.stringify({ last: out.last, warnings: out.warnings });

    // The last command applied cleanly and the horizon did not clamp the clock.
    expect(out.last, context).toBeDefined();
    expect(out.last!.ok, context).toBe(true);
    if (out.last === undefined || !out.last.ok) return;
    expect(out.last.outcome.kind, context).toBe("quiescent");
    if (out.last.outcome.kind !== "quiescent") return;
    expect(out.last.outcome.horizonReached, context).toBe(false);

    // The final Advance step is emitted at its start instant; start + deltaMs is the clock after it.
    const advances = out.trace.filter(
      (s) => s.event.kind === "EnvCommand" && s.event.command.kind === "Advance",
    );
    const final = advances[advances.length - 1];
    expect(final, context).toBeDefined();
    if (final === undefined || final.event.kind !== "EnvCommand" || final.event.command.kind !== "Advance") return;
    const delta = final.event.command.deltaMs;
    expect(typeof delta).toBe("number");
    expect(final.time + (delta as number)).toBe(endMs);

    // Nothing in the trace runs past the window end.
    for (const s of out.trace) expect(s.time).toBeLessThanOrEqual(endMs);
  });
});

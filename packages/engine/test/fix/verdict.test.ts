/**
 * Unit tests for verdict precedence (task 7.11).
 * Requirements 11.4, 11.6, 11.7, 11.8, 16.6; F-17, F-18.
 *
 * Fixed examples on the pure `combineVerdictCore`, with hand-built findings in the
 * explorer's id format (`<ghostClass>:<monitorKey>@<entity>`):
 * - one example per F-18 combination: the original persists in the Replay_Check only, in
 *   a Fresh_Exploration only, or in both; the original persists alongside a New_Ghost; a
 *   New_Ghost with the original gone (fresh, replay, or both); only Pre_Existing_Ghosts;
 *   no findings;
 * - the carried counterexample is the Replay_Check's when it shows the ghost, otherwise
 *   the first fresh finding's with the original identity in Reverify_Seed order.
 *
 * Pre_Existing_Ghost classification on the Hollow House (`classifyPreExisting`,
 * `reproducesOnOriginal`): a ghost that is not among the Original_Findings but whose
 * counterexample reproduces on Original_IR is pre-existing; the same ghost with no
 * commands does not reproduce and is new.
 *
 * End to end on the Hollow House (seed 42, DEFAULT_BUDGET, no clock): `proposeFixes`,
 * `runReplayCheck`, `runFreshExplorations`, `combineVerdict` for restart_mode on the
 * hallway phantom, hysteresis on the lux loop and for_stabilisation on the lux loop.
 *
 * Hauntproof output, not an HA result.
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env/assumptions";
import { DEFAULT_BUDGET, explore } from "../../src/explore";
import { runFreshExplorations } from "../../src/fix/explorations";
import { identityString, sameIdentity, type GhostIdentity } from "../../src/fix/identity";
import { proposeFixes } from "../../src/fix/propose";
import { runReplayCheck } from "../../src/fix/replayCheck";
import type { FixInput, FixProposal, TemplateName } from "../../src/fix/types";
import {
  classifyPreExisting,
  combineVerdict,
  combineVerdictCore,
  reproducesOnOriginal,
  verdictIdentityOfFinding,
  type CombinedVerdict,
  type VerdictCoreInput,
  type VerdictFreshInput,
  type VerdictReplayInput,
} from "../../src/fix/verdict";
import { parseAutomations } from "../../src/parse";
import { collectKnownEntities, parseHouseSpec } from "../../src/spec";
import type { Counterexample, Finding, Layout, Monitor } from "../../src/types";

// ---------------------------------------------------------------------------
// Hand-built findings
// ---------------------------------------------------------------------------

/** A counterexample told apart by its `path` tag; the verdict never reads its contents. */
function cx(tag: string): Counterexample {
  const violation = { sentence: `sentence ${tag}`, monitor: "oscillation" as const, stepIndex: 0, time: 0 };
  return { seed: 42, path: tag, commands: [], trace: [], violation, assumptions: { ...DEFAULT_ASSUMPTIONS } };
}

/** A Finding with an explorer-format id; `tag` names its counterexample. */
function finding(id: string, tag: string): Finding {
  const ghostClass = id.slice(0, id.indexOf(":")) as Finding["ghostClass"];
  const counterexample = cx(tag);
  return {
    id,
    ghostClass,
    title: `finding ${tag}`,
    violation: counterexample.violation,
    involvedAutomationIds: [],
    counterexample,
  };
}

const ORIGINAL: GhostIdentity = { ghostClass: "poltergeist", entity: "light.living_room" };
const PRE: GhostIdentity = { ghostClass: "phantom", entity: "light.hallway" };
const NEW_B: GhostIdentity = { ghostClass: "phantom", entity: "light.porch" };

const ORIGINAL_SPEC_ID = "poltergeist:spec:0@light.living_room";
const ORIGINAL_LOOP_ID = "poltergeist:loop@light.living_room";
const PRE_ID = "phantom:spec:1@light.hallway";
const NEW_A_ID = "unmet_response:spec:2@lock.front_door";
const NEW_B_ID = "phantom:spec:3@light.porch";

const NO_REPLAY: VerdictReplayInput = { original: null, others: [] };

/** Four Fresh_Explorations with the given findings per Reverify_Seed index. */
function fresh(...perSeed: Finding[][]): VerdictFreshInput[] {
  return [0, 1, 2, 3].map((seedIndex) => ({ seedIndex, findings: perSeed[seedIndex] ?? [] }));
}

function core(partial: Partial<VerdictCoreInput>): CombinedVerdict {
  return combineVerdictCore({
    originalIdentity: ORIGINAL,
    replay: NO_REPLAY,
    explorations: fresh(),
    preExisting: new Set([identityString(PRE)]),
    ...partial,
  });
}

function carried(outcome: CombinedVerdict["verdict"]): Counterexample {
  if (outcome.kind !== "ghost_persists") throw new Error(`expected ghost_persists, got ${outcome.kind}`);
  return outcome.counterexample;
}

function carriedFinding(outcome: CombinedVerdict["verdict"]): Finding {
  if (outcome.kind !== "new_ghost_introduced") throw new Error(`expected new_ghost_introduced, got ${outcome.kind}`);
  return outcome.finding;
}

// ---------------------------------------------------------------------------
// F-18 combinations (Req 11.4, 11.6, 11.7, 11.8)
// ---------------------------------------------------------------------------

describe("combineVerdictCore: the original persists (Req 11.4, 11.6)", () => {
  it("in the Replay_Check only: ghost_persists carrying the replay's counterexample", () => {
    const replayCx = cx("replay");
    const r = core({ replay: { original: { counterexample: replayCx }, others: [] } });
    expect(carried(r.verdict)).toBe(replayCx);
    expect(carried(r.replayedOriginal)).toBe(replayCx);
    expect(r.freshOutcome).toEqual({ kind: "no_violation_in_bound" });
    expect(r.originalInReplay).toBe(true);
    expect(r.originalInFreshSeedIndexes).toEqual([]);
    expect(r.newGhosts).toEqual([]);
    expect(r.preExistingGhosts).toEqual([]);
  });

  it("in Fresh_Explorations only: carries the first fresh finding with the original identity in seed order", () => {
    // Seed 1 shows a slowed loop (same identity, 11.2); seed 2 the original spec key.
    // Within seed 3 a non-original finding comes first; the original one is still found.
    const loop1 = finding(ORIGINAL_LOOP_ID, "fresh-1-loop");
    const spec2 = finding(ORIGINAL_SPEC_ID, "fresh-2-spec");
    const pre3 = finding(PRE_ID, "fresh-3-pre");
    const spec3 = finding(ORIGINAL_SPEC_ID, "fresh-3-spec");
    const r = core({ explorations: fresh([], [loop1], [spec2], [pre3, spec3]) });
    expect(carried(r.verdict)).toBe(loop1.counterexample);
    expect(carried(r.freshOutcome)).toBe(loop1.counterexample);
    expect(r.replayedOriginal).toEqual({ kind: "no_violation_in_bound" });
    expect(r.originalInReplay).toBe(false);
    expect(r.originalInFreshSeedIndexes).toEqual([1, 2, 3]);
    expect(r.preExistingGhosts).toEqual([pre3]);
    expect(r.newGhosts).toEqual([]);
  });

  it("in both: the Verdict carries the replay's counterexample, the Fresh_Outcome the fresh one's", () => {
    const replayCx = cx("replay");
    const spec0 = finding(ORIGINAL_SPEC_ID, "fresh-0-spec");
    const r = core({
      replay: { original: { counterexample: replayCx }, others: [] },
      explorations: fresh([spec0]),
    });
    expect(carried(r.verdict)).toBe(replayCx);
    expect(carried(r.replayedOriginal)).toBe(replayCx);
    expect(carried(r.freshOutcome)).toBe(spec0.counterexample);
    expect(r.originalInReplay).toBe(true);
    expect(r.originalInFreshSeedIndexes).toEqual([0]);
  });

  it("alongside a New_Ghost: ghost_persists wins, and the New_Ghost is still listed", () => {
    const spec1 = finding(ORIGINAL_SPEC_ID, "fresh-1-spec");
    const newA0 = finding(NEW_A_ID, "fresh-0-new");
    const r = core({ explorations: fresh([newA0], [spec1]) });
    expect(carried(r.verdict)).toBe(spec1.counterexample);
    expect(carried(r.freshOutcome)).toBe(spec1.counterexample);
    expect(r.newGhosts).toEqual([newA0]);
  });
});

describe("combineVerdictCore: a New_Ghost with the original gone (Req 11.4, 11.7, 11.8)", () => {
  it("fresh New_Ghosts: carries the first in Reverify_Seed order and lists every one", () => {
    const pre0 = finding(PRE_ID, "fresh-0-pre");
    const newA1 = finding(NEW_A_ID, "fresh-1-newA");
    const newB2 = finding(NEW_B_ID, "fresh-2-newB");
    const newA3 = finding(NEW_A_ID, "fresh-3-newA-again");
    const r = core({ explorations: fresh([pre0], [newA1], [newB2], [newA3]) });
    expect(carriedFinding(r.verdict)).toBe(newA1);
    expect(carriedFinding(r.freshOutcome)).toBe(newA1);
    expect(r.replayedOriginal).toEqual({ kind: "no_violation_in_bound" });
    // Deduplicated by identity, first per identity kept.
    expect(r.newGhosts).toEqual([newA1, newB2]);
    expect(r.preExistingGhosts).toEqual([pre0]);
  });

  it("a New_Ghost only in the Replay_Check: carried by the Verdict and by replayedOriginal (9.4)", () => {
    const replayNew = finding(NEW_B_ID, "replay-newB");
    const r = core({ replay: { original: null, others: [{ identity: NEW_B, finding: replayNew }] } });
    expect(carriedFinding(r.verdict)).toBe(replayNew);
    expect(carriedFinding(r.replayedOriginal)).toBe(replayNew);
    expect(r.freshOutcome).toEqual({ kind: "no_violation_in_bound" });
    expect(r.newGhosts).toEqual([replayNew]);
  });

  it("New_Ghosts in both: the Verdict carries the first fresh one, replayedOriginal the replay's own", () => {
    const replayNew = finding(NEW_B_ID, "replay-newB");
    const newA2 = finding(NEW_A_ID, "fresh-2-newA");
    const r = core({
      replay: { original: null, others: [{ identity: NEW_B, finding: replayNew }] },
      explorations: fresh([], [], [newA2]),
    });
    expect(carriedFinding(r.verdict)).toBe(newA2);
    expect(carriedFinding(r.freshOutcome)).toBe(newA2);
    expect(carriedFinding(r.replayedOriginal)).toBe(replayNew);
    // Fresh ghosts first in seed order, then the replay's others.
    expect(r.newGhosts).toEqual([newA2, replayNew]);
  });
});

describe("combineVerdictCore: no New_Ghost and no original (Req 11.4, 11.8)", () => {
  it("only Pre_Existing_Ghosts: no_violation_in_bound, each listed once, fresh before replay", () => {
    const pre1 = finding(PRE_ID, "fresh-1-pre");
    const replayPre = finding(PRE_ID, "replay-pre");
    const r = core({
      replay: { original: null, others: [{ identity: PRE, finding: replayPre }] },
      explorations: fresh([], [pre1]),
    });
    expect(r.verdict).toEqual({ kind: "no_violation_in_bound" });
    expect(r.freshOutcome).toEqual({ kind: "no_violation_in_bound" });
    expect(r.replayedOriginal).toEqual({ kind: "no_violation_in_bound" });
    expect(r.preExistingGhosts).toEqual([pre1]);
    expect(r.newGhosts).toEqual([]);
    expect(r.ghosts.map((g) => [g.finding, g.origin, g.preExisting])).toEqual([[pre1, { kind: "fresh", seedIndex: 1 }, true]]);
  });

  it("a pre-existing ghost seen only in the Replay_Check is listed and does not make the replay new", () => {
    const replayPre = finding(PRE_ID, "replay-pre");
    const r = core({ replay: { original: null, others: [{ identity: PRE, finding: replayPre }] } });
    expect(r.verdict).toEqual({ kind: "no_violation_in_bound" });
    expect(r.replayedOriginal).toEqual({ kind: "no_violation_in_bound" });
    expect(r.preExistingGhosts).toEqual([replayPre]);
  });

  it("no findings: no_violation_in_bound everywhere and empty lists", () => {
    const r = core({});
    expect(r).toEqual({
      verdict: { kind: "no_violation_in_bound" },
      freshOutcome: { kind: "no_violation_in_bound" },
      replayedOriginal: { kind: "no_violation_in_bound" },
      preExistingGhosts: [],
      newGhosts: [],
      ghosts: [],
      originalInReplay: false,
      originalInFreshSeedIndexes: [],
    });
  });
});

// ---------------------------------------------------------------------------
// Hollow House
// ---------------------------------------------------------------------------

const sample = (name: string): string =>
  fs
    .readFileSync(fileURLToPath(new URL(`../../../../fixtures/samples/hollow-house/${name}`, import.meta.url)), "utf8")
    .replace(/\r\n/g, "\n");

const HOLLOW_YAML = sample("automations.yaml");
const HOLLOW_LAYOUT = JSON.parse(sample("layout.json")) as Layout;
const HOLLOW_IR = parseAutomations(HOLLOW_YAML);
const HOLLOW_MONITORS: Monitor[] = parseHouseSpec(
  sample("house.ears"),
  collectKnownEntities(HOLLOW_IR, HOLLOW_LAYOUT),
).monitors;
const BUDGET = { ...DEFAULT_BUDGET, seed: 42 };

const LUX_LOOP_ID = "poltergeist:spec:0@light.living_room";
const HALLWAY_ID = "phantom:spec:1@light.hallway";

function hollowFindings(): Finding[] {
  const out = explore({ ir: HOLLOW_IR, monitors: HOLLOW_MONITORS, layout: HOLLOW_LAYOUT, options: { budget: BUDGET } });
  if (!out.ok) throw new Error(`explore failed: ${JSON.stringify(out.error)}`);
  return out.result.findings;
}

function pick(findings: readonly Finding[], id: string): Finding {
  const f = findings.find((x) => x.id === id);
  if (f === undefined) throw new Error(`no finding ${id} (seed 42); found ${findings.map((x) => x.id).join(", ")}`);
  return f;
}

function hollowInput(finding: Finding, findings: Finding[]): FixInput {
  return {
    finding,
    findings,
    ir: HOLLOW_IR,
    yaml: HOLLOW_YAML,
    monitors: HOLLOW_MONITORS,
    layout: HOLLOW_LAYOUT,
    budget: BUDGET,
    assumptions: { ...DEFAULT_ASSUMPTIONS },
  };
}

const HOLLOW_FINDINGS = hollowFindings();

describe("Pre_Existing_Ghost classification on the Hollow House (Req 11.3, 11.8)", () => {
  const findings = HOLLOW_FINDINGS;
  const luxLoop = pick(findings, LUX_LOOP_ID);
  const hallway = pick(findings, HALLWAY_ID);
  // The hallway phantom is deliberately left out of the Original_Findings, so only its
  // reproduction on Original_IR can make it pre-existing.
  const input = hollowInput(luxLoop, [luxLoop]);

  it("the hallway phantom's counterexample reproduces on Original_IR", () => {
    expect(reproducesOnOriginal(input, hallway)).toEqual({ ok: true, reproduces: true });
  });

  it("the same ghost with no commands does not reproduce", () => {
    const empty: Finding = { ...hallway, counterexample: { ...hallway.counterexample, commands: [], trace: [] } };
    expect(reproducesOnOriginal(input, empty)).toEqual({ ok: true, reproduces: false });
  });

  it("classifyPreExisting marks the reproducible ghost pre-existing and the non-reproducible one new", () => {
    const reproducible = classifyPreExisting(input, NO_REPLAY, fresh([], [hallway]), { ghostClass: "poltergeist", entity: "light.living_room" });
    expect(reproducible).toEqual({ ok: true, preExisting: new Set(["phantom@light.hallway"]) });

    const empty: Finding = { ...hallway, counterexample: { ...hallway.counterexample, commands: [], trace: [] } };
    const notReproducible = classifyPreExisting(input, NO_REPLAY, fresh([empty]), { ghostClass: "poltergeist", entity: "light.living_room" });
    expect(notReproducible).toEqual({ ok: true, preExisting: new Set() });
  });

  it("an identity among the Original_Findings is pre-existing without reproduction", () => {
    const empty: Finding = { ...hallway, counterexample: { ...hallway.counterexample, commands: [], trace: [] } };
    const r = classifyPreExisting(hollowInput(luxLoop, findings), NO_REPLAY, fresh([empty]), {
      ghostClass: "poltergeist",
      entity: "light.living_room",
    });
    expect(r).toEqual({ ok: true, preExisting: new Set(["phantom@light.hallway"]) });
  });
});

describe("combineVerdict end to end on the Hollow House (seed 42, DEFAULT_BUDGET, no clock)", () => {
  const findings = HOLLOW_FINDINGS;

  function run(findingId: string, templateName: TemplateName): { combined: CombinedVerdict; replayCx: Counterexample | null; firstFresh: Counterexample | null } {
    const started = performance.now();
    const finding = pick(findings, findingId);
    const input = hollowInput(finding, findings);
    const proposed = proposeFixes(input);
    if (!proposed.ok) throw new Error(`proposeFixes failed: ${JSON.stringify(proposed.error)}`);
    const proposal = proposed.entries.find((e): e is FixProposal => e.templateName === templateName && e.applicable);
    if (proposal === undefined) throw new Error(`${templateName} not applicable to ${findingId}`);
    const replay = runReplayCheck(input, proposal.patchedIr);
    if (!replay.ok) throw new Error(`replay failed: ${JSON.stringify(replay.error)}`);
    const explorations = runFreshExplorations(input, proposal.patchedIr);
    if (!explorations.ok) throw new Error(`explorations failed: ${JSON.stringify(explorations.error)}`);
    const combined = combineVerdict(input, replay.result, explorations.explorations);
    if (!combined.ok) throw new Error(`combineVerdict failed: ${JSON.stringify(combined.error)}`);
    const r = combined.result;
    const firstFresh =
      explorations.explorations
        .flatMap((e) => e.findings)
        .find((f) => sameIdentity(verdictIdentityOfFinding(f), replay.result.originalIdentity))?.counterexample ?? null;
    console.info(
      `${templateName} on ${findingId}: verdict ${r.verdict.kind}, fresh ${r.freshOutcome.kind}, replayedOriginal ${r.replayedOriginal.kind}, ` +
        `originalInReplay ${String(r.originalInReplay)}, originalInFresh ${JSON.stringify(r.originalInFreshSeedIndexes)}, ` +
        `preExisting ${JSON.stringify(r.preExistingGhosts.map((g) => g.id))}, new ${JSON.stringify(r.newGhosts.map((g) => g.id))}, ` +
        `seeds ${JSON.stringify(explorations.seeds)}, original cx seed ${String(finding.counterexample.seed)} path ${finding.counterexample.path}, ` +
        `${(performance.now() - started).toFixed(0)} ms (Hauntproof output, not an HA result)`,
    );
    return { combined: r, replayCx: replay.result.original?.counterexample ?? null, firstFresh };
  }

  /** 11.6: the replay's counterexample when it showed the ghost, else the first fresh one's. */
  function expectCarried({ combined, replayCx, firstFresh }: ReturnType<typeof run>): void {
    const expected = combined.originalInReplay ? replayCx : firstFresh;
    expect(expected).not.toBeNull();
    expect(carried(combined.verdict)).toBe(expected);
  }

  it("restart_mode on the hallway phantom: ghost_persists, the lux loop pre-existing", { timeout: 300_000 }, () => {
    const r = run(HALLWAY_ID, "restart_mode");
    expect(r.combined.verdict.kind).toBe("ghost_persists");
    expectCarried(r);
    expect(r.combined.preExistingGhosts.map((g) => g.id)).toContain(LUX_LOOP_ID);
    expect(r.combined.newGhosts).toEqual([]);
  });

  it("hysteresis on the lux loop: no_violation_in_bound, the hallway phantom pre-existing", { timeout: 300_000 }, () => {
    const r = run(LUX_LOOP_ID, "hysteresis");
    expect(r.combined.verdict).toEqual({ kind: "no_violation_in_bound" });
    expect(r.combined.replayedOriginal).toEqual({ kind: "no_violation_in_bound" });
    expect(r.combined.preExistingGhosts.map((g) => g.id)).toContain(HALLWAY_ID);
    expect(r.combined.newGhosts).toEqual([]);
  });

  it("for_stabilisation on the lux loop: ghost_persists (MWP-10c)", { timeout: 300_000 }, () => {
    const r = run(LUX_LOOP_ID, "for_stabilisation");
    expect(r.combined.verdict.kind).toBe("ghost_persists");
    expectCarried(r);
  });
});

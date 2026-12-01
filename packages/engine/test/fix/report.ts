/**
 * Deterministic Hollow House fix report (task 10). Requirements 7.1, 8.1, 8.2, 12.1, 12.2,
 * 12.4, 13.3, 14.1, 14.4, 15.5.
 *
 * `buildFixReport(exploration)` runs the real `proposeFixes` and `reverifyFix` for each
 * entry of `REPORT_FIXES` (seed 42, the default budget, no clock, all set by the task 9.1
 * helper) and returns a plain-data `FixReportDocument`: one structured block per fix plus
 * the rendered text. Every printed value comes from those runs; nothing is typed in.
 *
 * Extra sections are chosen per entry through `extras`:
 * - `"replayFlips"`: every state change of the Oscillating_Entity in the Replay_Check
 *   trace, from `runReplayCheck(input, proposal.patchedIr)` (the frozen `FixResult` only
 *   carries a trace when the replay showed the ghost, so the replay is run directly). Each
 *   row is marked as a Flip (`flipOf`) and as an Automation_Flip (`isAutomationFlip`), so
 *   both readings of "every flip" are visible.
 * - `"diffAndText"`: the full `FixResult.diff`, `rationale` ("Why this might work") and
 *   `assumes` ("What it assumes").
 *
 * To add a fix, append one entry to `REPORT_FIXES`. Task 12.7 appended the hallway
 * phantom + `motion_clear_off` block (Requirements 12.1, 12.2, 12.4, 14.4, 18.1).
 *
 * Hauntproof output, not an HA result.
 */
import { explore } from "../../src";
import type { Finding, FixReport, ReverifyOutcome, TemplateName, TraceStep } from "../../src";
import { reverifyFix, proposeFixes } from "../../src";
import { runReplayCheck } from "../../src/fix/replayCheck";
import { flipOf, isAutomationFlip } from "../../src/spec/timeline";
import {
  HALLWAY_PHANTOM_EXPECTED_ID,
  HOLLOW_BUDGET,
  LUX_LOOP_EXPECTED_ID,
  fixInputFor,
  loadHollowHouse,
  requireFindingFor,
  type HollowExploration,
} from "./hollowHouse.helpers";

// ---------------------------------------------------------------------------
// Which fixes the report covers
// ---------------------------------------------------------------------------

export type ReportExtra = "replayFlips" | "diffAndText";

export interface ReportFixSpec {
  /** `fixtures/samples/expected.json` ghost id of the Original_Finding. */
  expectedId: string;
  templateName: TemplateName;
  /** Entity whose state changes are listed by `"replayFlips"`. */
  flipEntity?: string;
  extras: readonly ReportExtra[];
}

/** The three core fixes, then the motion_clear_off fix (task 12.7), in report order. */
export const REPORT_FIXES: readonly ReportFixSpec[] = [
  { expectedId: LUX_LOOP_EXPECTED_ID, templateName: "for_stabilisation", flipEntity: "light.living_room", extras: ["replayFlips"] },
  { expectedId: LUX_LOOP_EXPECTED_ID, templateName: "hysteresis", extras: ["diffAndText"] },
  { expectedId: HALLWAY_PHANTOM_EXPECTED_ID, templateName: "restart_mode", extras: [] },
  { expectedId: HALLWAY_PHANTOM_EXPECTED_ID, templateName: "motion_clear_off", extras: [] },
];

// ---------------------------------------------------------------------------
// Report data
// ---------------------------------------------------------------------------

export interface OutcomeSummary {
  kind: ReverifyOutcome["kind"];
  /** Carried counterexample (ghost_persists) or New_Ghost counterexample (new_ghost_introduced). */
  seed: number | null;
  path: string | null;
  findingId: string | null;
}

export interface FlipRow {
  stepIndex: number;
  timeMs: number;
  old: string | null;
  new: string;
  /** `flipOf`: `old` not null and different from `new`. */
  flip: boolean;
  /** `isAutomationFlip`: a Flip that carries a `cause`. */
  automationFlip: boolean;
  /** `automationId#triggerIndex` of the cause, when present. */
  cause: string | null;
}

export interface ReplayFlipsSection {
  entityId: string;
  stop: string;
  replayDivergence: number | null;
  traceLength: number;
  rows: FlipRow[];
}

export interface DiffAndTextSection {
  diff: string;
  rationale: string;
  assumes: string[];
}

export interface FixReportBlock {
  label: string;
  findingId: string;
  templateName: TemplateName;
  originalSeed: number;
  originalPath: string;
  reverifySeeds: number[];
  verdict: OutcomeSummary;
  verdictText: string;
  replayedOriginal: OutcomeSummary;
  bound: { sequences: number; maxCommands: number; timedOut: boolean };
  preExistingGhosts: string[];
  newGhosts: string[];
  replayFlips?: ReplayFlipsSection;
  diffAndText?: DiffAndTextSection;
}

export interface FixReportDocument {
  blocks: FixReportBlock[];
  text: string;
}

// ---------------------------------------------------------------------------
// Building
// ---------------------------------------------------------------------------

/**
 * A fresh, unmemoised exploration of the Hollow House (seed 42, default budget, no clock),
 * equal in shape to `exploreHollowHouse()`. Used so a second report build re-explores too.
 */
export function exploreHollowHouseFresh(): HollowExploration {
  const house = loadHollowHouse();
  const budget = { ...HOLLOW_BUDGET };
  const out = explore({ ir: house.ir, monitors: house.monitors, layout: house.layout, options: { budget } });
  if (!out.ok) throw new Error(`explore failed on the Hollow House: ${JSON.stringify(out.error)}`);
  return { house, budget, findings: out.result.findings };
}

function summarise(o: ReverifyOutcome): OutcomeSummary {
  switch (o.kind) {
    case "no_violation_in_bound":
      return { kind: o.kind, seed: null, path: null, findingId: null };
    case "ghost_persists":
      return { kind: o.kind, seed: o.counterexample.seed, path: o.counterexample.path, findingId: null };
    case "new_ghost_introduced":
      return { kind: o.kind, seed: o.finding.counterexample.seed, path: o.finding.counterexample.path, findingId: o.finding.id };
  }
}

function flipRows(trace: readonly TraceStep[], entityId: string): FlipRow[] {
  const rows: FlipRow[] = [];
  for (const step of trace) {
    const e = step.effect;
    if (e === undefined || e.entityId !== entityId || e.new === e.old) continue;
    rows.push({
      stepIndex: step.index,
      timeMs: step.time,
      old: e.old,
      new: e.new,
      flip: flipOf(step, entityId),
      automationFlip: isAutomationFlip(step),
      cause: step.cause === undefined ? null : `${step.cause.automationId}#${String(step.cause.triggerIndex)}`,
    });
  }
  return rows;
}

function buildBlock(exploration: HollowExploration, spec: ReportFixSpec): FixReportBlock {
  const { house, findings } = exploration;
  const finding: Finding = requireFindingFor(spec.expectedId, findings);
  // Every field is passed explicitly, so the given exploration (not the memoised one) is used.
  const input = fixInputFor(finding, {
    findings,
    ir: house.ir,
    yaml: house.yaml,
    monitors: house.monitors,
    layout: house.layout,
    budget: { ...exploration.budget },
  });

  const proposed = proposeFixes(input);
  if (!proposed.ok) throw new Error(`proposeFixes failed for ${finding.id}: ${JSON.stringify(proposed.error)}`);
  const entry = proposed.entries.find((e) => e.templateName === spec.templateName);
  if (entry === undefined) throw new Error(`no ${spec.templateName} entry for ${finding.id}`);
  if (!entry.applicable) throw new Error(`${spec.templateName} is not applicable to ${finding.id}: ${entry.reason}`);

  const reverified = reverifyFix(input, entry);
  if (!reverified.ok) throw new Error(`reverifyFix ${spec.templateName} failed for ${finding.id}: ${JSON.stringify(reverified.error)}`);
  const report: FixReport = reverified.report;
  const r = report.fixResult;

  const block: FixReportBlock = {
    label: `${spec.expectedId} + ${spec.templateName}`,
    findingId: finding.id,
    templateName: report.templateName,
    originalSeed: report.originalSeed,
    originalPath: report.originalPath,
    reverifySeeds: [...report.reverifySeeds],
    verdict: summarise(r.outcome),
    verdictText: report.verdictText,
    replayedOriginal: summarise(r.replayedOriginal),
    bound: { sequences: r.bound.sequences, maxCommands: r.bound.maxCommands, timedOut: r.bound.timedOut },
    preExistingGhosts: report.preExistingGhosts.map((f) => f.id),
    newGhosts: report.newGhosts.map((f) => f.id),
  };

  if (spec.extras.includes("replayFlips")) {
    const entityId = spec.flipEntity;
    if (entityId === undefined) throw new Error(`${block.label}: "replayFlips" needs flipEntity`);
    const replay = runReplayCheck(input, entry.patchedIr);
    if (!replay.ok) throw new Error(`runReplayCheck failed for ${block.label}: ${replay.error.detail}`);
    block.replayFlips = {
      entityId,
      stop: replay.result.stop,
      replayDivergence: replay.result.replayDivergence,
      traceLength: replay.result.trace.length,
      rows: flipRows(replay.result.trace, entityId),
    };
  }

  if (spec.extras.includes("diffAndText")) {
    block.diffAndText = { diff: r.diff, rationale: r.rationale, assumes: [...r.assumes] };
  }

  return block;
}

/** Runs every `REPORT_FIXES` entry on `exploration` and renders the report. */
export function buildFixReport(exploration: HollowExploration, fixes: readonly ReportFixSpec[] = REPORT_FIXES): FixReportDocument {
  const blocks = fixes.map((spec) => buildBlock(exploration, spec));
  return { blocks, text: renderFixReport(blocks) };
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/** `m:ss`, with `.mmm` appended when the time is not a whole second. */
export function formatMinSec(ms: number): string {
  const whole = Math.floor(ms / 1000);
  const rest = ms - whole * 1000;
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  const base = `${String(m)}:${String(s).padStart(2, "0")}`;
  return rest === 0 ? base : `${base}.${String(rest).padStart(3, "0")}`;
}

function outcomeLine(o: OutcomeSummary): string {
  if (o.kind === "no_violation_in_bound") return o.kind;
  const ghost = o.findingId === null ? "" : `${o.findingId}, `;
  return `${o.kind} (${ghost}seed ${String(o.seed)}, path ${String(o.path)})`;
}

function renderBlock(b: FixReportBlock): string[] {
  const lines = [
    `=== ${b.label} ===`,
    `finding: ${b.findingId}`,
    `template: ${b.templateName}`,
    `original counterexample: seed ${String(b.originalSeed)}, path ${b.originalPath}`,
    `reverify seeds: ${JSON.stringify(b.reverifySeeds)}`,
    `verdict: ${outcomeLine(b.verdict)}`,
    `verdict text: ${b.verdictText}`,
    `replayedOriginal: ${outcomeLine(b.replayedOriginal)}`,
    `bound: sequences ${String(b.bound.sequences)}, maxCommands ${String(b.bound.maxCommands)}, timedOut ${String(b.bound.timedOut)}`,
    `pre-existing ghosts: ${JSON.stringify(b.preExistingGhosts)}`,
    `new ghosts: ${JSON.stringify(b.newGhosts)}`,
  ];
  if (b.replayFlips !== undefined) {
    const f = b.replayFlips;
    lines.push(
      `replay-check state changes of ${f.entityId} (stop ${f.stop}, trace length ${String(f.traceLength)}, replay divergence ${String(f.replayDivergence)}):`,
      `  step | time ms | m:ss | old -> new | flip | automation flip | cause`,
    );
    for (const r of f.rows) {
      lines.push(
        `  ${String(r.stepIndex)} | ${String(r.timeMs)} | ${formatMinSec(r.timeMs)} | ${String(r.old)} -> ${r.new} | ` +
          `${r.flip ? "yes" : "no"} | ${r.automationFlip ? "yes" : "no"} | ${r.cause ?? "-"}`,
      );
    }
    lines.push(
      `  state changes: ${String(f.rows.length)}, flips: ${String(f.rows.filter((r) => r.flip).length)}, ` +
        `automation flips: ${String(f.rows.filter((r) => r.automationFlip).length)}`,
    );
  }
  if (b.diffAndText !== undefined) {
    const d = b.diffAndText;
    lines.push("diff:", ...d.diff.replace(/\n$/, "").split("\n").map((l) => `  ${l}`));
    lines.push("Why this might work:", `  ${d.rationale}`);
    lines.push("What it assumes:", ...d.assumes.map((a) => `  - ${a}`));
  }
  return lines;
}

/** Plain-text report of the blocks, newline-terminated. */
export function renderFixReport(blocks: readonly FixReportBlock[]): string {
  const header = [
    "Hollow House fix report (seed 42, default budget, no clock)",
    "Hauntproof output, not an HA result.",
    "",
  ];
  return [...header, ...blocks.flatMap((b) => [...renderBlock(b), ""])].join("\n");
}

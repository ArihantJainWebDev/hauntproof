/**
 * Property test for the "Why this might work" and "What it assumes" text (task 5.8).
 *
 * Feature: fix-and-reverify, Property 10: Rationale and assumes content.
 * For any generated applicable proposal, FixResult.rationale contains the id and alias of
 * every edited automation, the edited key, and the old and new values of each change
 * rendered verbatim; FixResult.assumes contains the template's fixed caveat and every
 * computed value the template used; and all entity ids, automation ids, and HA keys
 * appear verbatim.
 *
 * **Validates: Requirements 8.1, 8.2, 8.3, 8.4**
 *
 * The edited automations and their changes are found independently of the template, by
 * comparing Original_IR with Patched_IR automation by automation. Each change is then
 * checked against the proposal's text through a per-template expectation table, keyed by
 * template name, so task 12.4 adds `motion_clear_off` by adding one table entry; a
 * template in TEMPLATE_ORDER without an entry fails the test. Each template runs on its
 * own through `proposeFixes(input, [template])`.
 *
 * The banned-word check (Requirement 13.7) runs on every line, with the user-supplied
 * values of the scenario (automation ids, aliases, entity ids, area names) masked, as
 * `checkBannedWords` documents.
 *
 * Applicability and change counts are logged for information only and never asserted
 * (Requirement 16.7). Applicable `hysteresis` scenarios are rare in `fixScenarioArb`
 * (a few percent of houses), so the property runs 500 cases per template; the Hollow
 * House hysteresis text is also pinned by fixed examples in `hysteresis.test.ts`.
 */
import fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { fmtDuration } from "../../src/annotate/text";
import { DEFAULT_BUDGET } from "../../src/explore/defaults";
import { FOR_STABILISATION_MS, HYSTERESIS_MARGIN_LUX } from "../../src/fix/constants";
import { proposeFixes } from "../../src/fix/propose";
import { FOR_STABILISATION_SETTING } from "../../src/fix/templates/forStabilisation";
import { TEMPLATE_ORDER } from "../../src/fix/templates/registry";
import {
  FOR_STABILISATION_CAVEAT,
  HYSTERESIS_CAVEAT,
  RESTART_MODE_CAVEAT,
  checkBannedWords,
  haKey,
  haSetting,
} from "../../src/fix/text";
import type { FixInput, FixProposal, TemplateName } from "../../src/fix/types";
import { parseAutomations } from "../../src/parse";
import type { Automation, IR, NumericStateTrigger, StateTrigger } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { fixScenarioArb, hysteresisValueOf, logCounts, tally } from "./arbitraries";
import type { FixScenario } from "./arbitraries";

const TAG =
  "Feature: fix-and-reverify, Property 10: Rationale and assumes content " +
  "(the rationale names every edited automation by id and alias, the edited key and the old and new values; " +
  "the assumes list holds the template's caveat and every computed value; ids and HA keys appear verbatim)";

// ---------------------------------------------------------------------------
// Changes, found by comparing Original_IR with Patched_IR
// ---------------------------------------------------------------------------

type StabTrigger = StateTrigger | NumericStateTrigger;

type Change =
  | { kind: "mode"; automation: Automation; oldMode: string; newMode: string }
  | { kind: "above"; automation: Automation; triggerIndex: number; trigger: NumericStateTrigger; oldAbove: number | undefined; newAbove: number | undefined }
  | { kind: "for"; automation: Automation; triggerIndex: number; trigger: StabTrigger; oldFor: number | undefined; newFor: number | undefined }
  /** An automation only in Patched_IR (motion_clear_off appends; every other template treats it as unexpected). */
  | { kind: "added"; automation: Automation }
  /** Only the action list changed (alias and conditions equal). */
  | { kind: "actions"; automation: Automation; after: Automation }
  | { kind: "other"; automationId: string; detail: string };

function stripRanges<T>(value: T): T {
  if (Array.isArray(value)) return value.map(stripRanges) as T;
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) if (k !== "range") out[k] = stripRanges(v);
    return out as T;
  }
  return value;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(stripRanges(a)) === JSON.stringify(stripRanges(b));
}

/** Every change from `before` to `after`, in automation then trigger order. */
function changesOf(before: IR, after: IR): Change[] {
  const out: Change[] = [];
  const afterById = new Map(after.automations.map((a) => [a.id, a]));
  const beforeIds = new Set(before.automations.map((a) => a.id));
  for (const a of after.automations) {
    if (!beforeIds.has(a.id)) out.push({ kind: "added", automation: a });
  }
  for (const a of before.automations) {
    const b = afterById.get(a.id);
    if (b === undefined) {
      out.push({ kind: "other", automationId: a.id, detail: "automation removed" });
      continue;
    }
    if (a.mode !== b.mode) out.push({ kind: "mode", automation: a, oldMode: a.mode, newMode: b.mode });
    if (a.alias !== b.alias || !same(a.conditions, b.conditions)) {
      out.push({ kind: "other", automationId: a.id, detail: "alias or conditions changed" });
    } else if (!same(a.actions, b.actions)) {
      out.push({ kind: "actions", automation: a, after: b });
    }
    if (a.triggers.length !== b.triggers.length) {
      out.push({ kind: "other", automationId: a.id, detail: "trigger count changed" });
      continue;
    }
    a.triggers.forEach((t, i) => {
      const u = b.triggers[i]!;
      if (same(t, u)) return;
      if (t.kind !== u.kind || t.kind === "opaque" || u.kind === "opaque") {
        out.push({ kind: "other", automationId: a.id, detail: `trigger ${i} changed kind or is opaque` });
        return;
      }
      const tt = t as StabTrigger;
      const uu = u as StabTrigger;
      if (tt.for !== uu.for) {
        out.push({ kind: "for", automation: a, triggerIndex: i, trigger: tt, oldFor: tt.for, newFor: uu.for });
      }
      if (tt.kind === "numeric_state" && uu.kind === "numeric_state" && tt.above !== uu.above) {
        out.push({ kind: "above", automation: a, triggerIndex: i, trigger: tt, oldAbove: tt.above, newAbove: uu.above });
      }
      const rest = (x: StabTrigger): unknown => ({ ...x, for: undefined, above: undefined });
      if (!same(rest(tt), rest(uu))) {
        out.push({ kind: "other", automationId: a.id, detail: `trigger ${i} changed outside for:/above` });
      }
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Verbatim token search
// ---------------------------------------------------------------------------

const WORD = /[A-Za-z0-9_-]/;

/**
 * True when `token` occurs in `text` as a whole token: the neighbours are not word
 * characters or `-`, and a following `.` ends a sentence (is not followed by a word
 * character). So `lux-off-1` does not match inside `lux-off-11`, `300` not inside `1300`.
 */
function hasToken(text: string, token: string): boolean {
  let from = 0;
  for (;;) {
    const i = text.indexOf(token, from);
    if (i < 0) return false;
    const prev = text[i - 1];
    const next = text[i + token.length];
    const after = text[i + token.length + 1];
    const prevOk = prev === undefined || !WORD.test(prev);
    const nextOk = next === undefined || (next === "." ? after === undefined || !WORD.test(after) : !WORD.test(next));
    if (prevOk && nextOk) return true;
    from = i + 1;
  }
}

function expectToken(text: string, token: string, what: string): void {
  expect(hasToken(text, token), `${what}: expected ${JSON.stringify(token)} in:\n${text}`).toBe(true);
}

function expectIncludes(text: string, part: string, what: string): void {
  expect(text.includes(part), `${what}: expected ${JSON.stringify(part)} in:\n${text}`).toBe(true);
}

/** Rationale requirement 8.1: the edited automation by id and, when it has one, its alias. */
function expectAutomationNamed(rationale: string, automation: Automation): void {
  expectToken(rationale, automation.id, "rationale names the edited automation id");
  if (automation.alias !== undefined && automation.alias !== "") {
    expectIncludes(rationale, `"${automation.alias}"`, "rationale names the edited automation alias");
  }
}

// ---------------------------------------------------------------------------
// Per-template expectations
// ---------------------------------------------------------------------------

interface CheckCtx {
  proposal: FixProposal;
  scenario: FixScenario;
  ir: IR;
  /** Every change of the proposal. */
  changes: readonly Change[];
  rationale: string;
  /** `assumes` joined by newlines. */
  assumes: string;
}

interface TemplateExpectation {
  /** The 03 §3.6 caveat that must appear verbatim in "What it assumes" (Requirement 8.3). */
  caveat: string;
  /** Checks one change against the rationale and assumes (Requirements 8.1, 8.2, 8.4). */
  checkChange(change: Change, ctx: CheckCtx): void;
  /** Checks the template's computed values in assumes that are not tied to one change. */
  checkAssumes(ctx: CheckCtx): void;
}

/**
 * `"HH:MM:SS"`, or `"HH:MM:SS.mmm"` with milliseconds, for a whole non-negative number of
 * milliseconds; null otherwise. Written here from the F-06 form, not imported.
 */
function hmsOf(ms: number): string | null {
  if (!Number.isSafeInteger(ms) || ms < 0) return null;
  const two = (n: number): string => String(n).padStart(2, "0");
  const base = `${two(Math.floor(ms / 3_600_000))}:${two(Math.floor(ms / 60_000) % 60)}:${two(Math.floor(ms / 1000) % 60)}`;
  return ms % 1000 === 0 ? base : `${base}.${String(ms % 1000).padStart(3, "0")}`;
}

/** Motion sensors of the `to: "on"` state triggers of `a`, in trigger order, each once. */
function motionSensorsOf(a: Automation, s: FixScenario): string[] {
  const motion = new Set(s.genLayout.areas.flatMap((area) => area.motionSensors));
  const out: string[] = [];
  for (const t of a.triggers) {
    if (t.kind !== "state" || t.to === undefined || t.to.length !== 1 || t.to[0] !== "on") continue;
    for (const e of t.entityIds) if (motion.has(e) && !out.includes(e)) out.push(e);
  }
  return out;
}

function unexpected(template: TemplateName, change: Change): never {
  const detail = change.kind === "other" ? change.detail : `${change.kind} change`;
  const id = change.kind === "other" ? change.automationId : change.automation.id;
  return expect.fail(`${template} made an unexpected change on ${id}: ${detail}`);
}

const EXPECTATIONS: Partial<Record<TemplateName, TemplateExpectation>> = {
  restart_mode: {
    caveat: RESTART_MODE_CAVEAT,
    checkChange(change, ctx) {
      if (change.kind !== "mode") unexpected("restart_mode", change);
      const a = change.automation;
      expectAutomationNamed(ctx.rationale, a);
      expectToken(ctx.rationale, haKey("mode"), "rationale names the edited key");
      expectToken(ctx.rationale, change.oldMode, "rationale gives the old mode");
      expect(change.newMode).toBe("restart");
      expectToken(ctx.rationale, change.newMode, "rationale gives the new mode");
      // Computed values used: the automation's delay durations.
      expectToken(ctx.assumes, a.id, "assumes names the patched automation");
      expectIncludes(ctx.assumes, haSetting("mode", "restart"), "assumes gives the new setting");
      for (const action of a.actions) {
        if (action.kind !== "delay") continue;
        expectIncludes(ctx.rationale, fmtDuration(action.duration), "rationale gives the delay");
        expectIncludes(ctx.assumes, fmtDuration(action.duration), "assumes gives the delay");
      }
    },
    checkAssumes() {},
  },

  hysteresis: {
    caveat: HYSTERESIS_CAVEAT,
    checkChange(change, ctx) {
      if (change.kind !== "above") unexpected("hysteresis", change);
      const a = change.automation;
      expect(change.oldAbove).toBeDefined();
      expect(change.newAbove).toBeDefined();
      const oldAbove = String(change.oldAbove);
      const newAbove = change.newAbove!;
      expectAutomationNamed(ctx.rationale, a);
      expectToken(ctx.rationale, haKey("above"), "rationale names the edited key");
      expectToken(ctx.rationale, oldAbove, "rationale gives the old above");
      expectToken(ctx.rationale, String(newAbove), "rationale gives the new above");
      expectIncludes(ctx.assumes, haSetting("above", newAbove), "assumes gives the new above");

      // The Area the new value was computed for: an Area with one of the trigger's lux
      // sensors, a light the automation turns off, and a hysteresis value equal to the
      // new `above`. Its sensor is named verbatim in the rationale; each of its lights
      // and contributions, and its name, appear in assumes.
      const offLights = new Set(
        a.actions.flatMap((x) => (x.kind === "service" && x.service === "light.turn_off" ? x.entityIds : [])),
      );
      const areas = ctx.scenario.genLayout.areas.filter(
        (area) =>
          change.trigger.entityIds.some((id) => area.luxSensors.includes(id)) &&
          area.lights.some((l) => offLights.has(l.entityId)) &&
          hysteresisValueOf(area, ctx.scenario.assumptions).value === newAbove,
      );
      expect(areas.length, `no Area of ${a.id} trigger ${change.triggerIndex} computes ${newAbove}`).toBeGreaterThan(0);
      const lines = ctx.proposal.assumes;
      const described = areas.filter((area) => {
        const value = hysteresisValueOf(area, ctx.scenario.assumptions);
        const sensor = change.trigger.entityIds.find((id) => area.luxSensors.includes(id))!;
        return (
          hasToken(ctx.rationale, sensor) &&
          ctx.assumes.includes(area.name) &&
          value.contributions.every((c) =>
            lines.some((line) => hasToken(line, c.entityId) && line.includes(`${String(c.lux)} lx`)),
          )
        );
      });
      expect(
        described.length,
        `assumes/rationale do not name the sensor, Area and every light contribution for ${a.id} ` +
          `trigger ${change.triggerIndex}:\n${ctx.rationale}\n${ctx.assumes}`,
      ).toBeGreaterThan(0);
    },
    checkAssumes(ctx) {
      const assumptions = ctx.scenario.assumptions;
      const highest = Math.max(assumptions.ambientLux.dark, assumptions.ambientLux.dusk, assumptions.ambientLux.day);
      expectIncludes(ctx.assumes, `${String(HYSTERESIS_MARGIN_LUX)} lx`, "assumes gives the margin");
      expectIncludes(ctx.assumes, `${String(highest)} lx`, "assumes gives the highest ambient lux");
      for (const level of ["dark", "dusk", "day"] as const) {
        if (assumptions.ambientLux[level] === highest) {
          expectToken(ctx.assumes, level, "assumes names the highest ambient level");
        }
      }
    },
  },

  for_stabilisation: {
    caveat: FOR_STABILISATION_CAVEAT,
    checkChange(change, ctx) {
      if (change.kind !== "for") unexpected("for_stabilisation", change);
      const a = change.automation;
      expect(change.oldFor).toBeUndefined();
      expect(change.newFor).toBe(FOR_STABILISATION_MS);
      expectAutomationNamed(ctx.rationale, a);
      expectIncludes(ctx.rationale, haKey("for"), "rationale names the edited key");
      expectIncludes(ctx.rationale, `no ${haKey("for")}`, "rationale gives the old value (no for:)");
      expectIncludes(ctx.rationale, FOR_STABILISATION_SETTING, "rationale gives the new value");
      for (const id of change.trigger.entityIds) expectToken(ctx.rationale, id, "rationale names the trigger entity");
      expectToken(ctx.assumes, a.id, "assumes names the patched automation");
    },
    checkAssumes(ctx) {
      expectToken(ctx.rationale, ctx.scenario.entityId, "rationale names the flapping entity");
      expectToken(ctx.assumes, ctx.scenario.entityId, "assumes names the flapping entity");
      expectIncludes(ctx.assumes, FOR_STABILISATION_SETTING, "assumes gives the hold period setting");
      expectIncludes(ctx.assumes, fmtDuration(FOR_STABILISATION_MS), "assumes gives the hold period");
    },
  },

  // Requirements 17.2, 17.6, 8.1, 8.2. The patched automations lose their final delay and
  // turn_off (an "actions" change each); one automation per patched automation is
  // appended ("added" changes), paired with its source in checkAssumes.
  motion_clear_off: {
    // Requirement 17.6 (no 03 §3.6 caveat exists for this template): the motion sensor
    // reports "off" when the area is empty. The full sentence per sensor is checked below.
    caveat: `reports "off" when`,
    checkChange(change, ctx) {
      if (change.kind === "added") return;
      if (change.kind !== "actions") unexpected("motion_clear_off", change);
      const a = change.automation;
      const n = a.actions.length;
      const delay = a.actions[n - 2];
      const turnOff = a.actions[n - 1];
      expect(delay?.kind, `${a.id} ended with a delay`).toBe("delay");
      expect(turnOff?.kind, `${a.id} ended with a turn_off`).toBe("service");
      if (delay?.kind !== "delay" || turnOff?.kind !== "service") return;
      expect(same(change.after.actions, a.actions.slice(0, n - 2)), `${a.id} lost exactly its final delay and turn_off`).toBe(
        true,
      );
      // Old values: the removed delay and turn_off.
      expectAutomationNamed(ctx.rationale, a);
      expectToken(ctx.rationale, haKey("delay"), "rationale names the removed key");
      expectIncludes(ctx.rationale, fmtDuration(delay.duration), "rationale gives the removed delay");
      expectToken(ctx.rationale, turnOff.service, "rationale names the removed turn_off service");
      for (const id of turnOff.entityIds) {
        expectToken(ctx.rationale, id, "rationale names the turn_off entity");
        expectToken(ctx.assumes, id, "assumes names the turn_off entity");
      }
      expectToken(ctx.assumes, a.id, "assumes names the patched automation");
    },
    checkAssumes(ctx) {
      // Pair each patched automation (involvedAutomationIds order, F-10) with its appended
      // automation by the id rule of Requirement 17.3.
      const changedById = new Map(
        ctx.changes.flatMap((c) => (c.kind === "actions" ? [[c.automation.id, c] as const] : [])),
      );
      const sources = [...new Set(ctx.scenario.finding.involvedAutomationIds)].filter((id) => changedById.has(id));
      const taken = new Set(ctx.ir.automations.map((a) => a.id));
      const expectedIds = sources.map((id) => {
        const base = `${id}-motion-clear-off`;
        let candidate = base;
        for (let k = 2; taken.has(candidate); k += 1) candidate = `${base}-${String(k)}`;
        taken.add(candidate);
        return candidate;
      });
      const added = ctx.changes.flatMap((c) => (c.kind === "added" ? [c.automation] : []));
      expect(added.map((a) => a.id), "one appended automation per patched automation, in edit order").toEqual(expectedIds);

      sources.forEach((sourceId, i) => {
        const source = changedById.get(sourceId)!.automation;
        const appended = added[i]!;
        const newId = appended.id;
        const n = source.actions.length;
        const delay = source.actions[n - 2];
        if (delay?.kind !== "delay") return expect.fail(`${sourceId} ended with a delay`);
        const ms = delay.duration;
        const sensors = motionSensorsOf(source, ctx.scenario);
        expect(sensors.length, `${sourceId} has a to: "on" trigger on a motion sensor`).toBeGreaterThan(0);
        const trigger = appended.triggers[0];
        expect(trigger?.kind === "state" ? trigger.for : undefined, `${newId} for: equals the removed delay`).toBe(ms);

        // New values in the rationale: id, mode, to and for:, on the motion sensors.
        expectToken(ctx.rationale, newId, "rationale names the new automation id");
        expectIncludes(ctx.rationale, haSetting("id", newId), "rationale gives the new id setting");
        expectIncludes(ctx.rationale, haSetting("mode", "single"), "rationale gives the new mode");
        expectIncludes(ctx.rationale, haSetting("to", `"off"`), "rationale gives the new to:");
        const hms = hmsOf(ms);
        if (hms !== null) {
          expectIncludes(ctx.rationale, haSetting("for", `"${hms}"`), "rationale gives the new for:");
          expectIncludes(ctx.assumes, haSetting("for", `"${hms}"`), "assumes gives the hold setting");
        } else {
          expectIncludes(ctx.rationale, haKey("for"), "rationale names for:");
        }
        for (const sensor of sensors) expectToken(ctx.rationale, sensor, "rationale names the motion sensor");

        // Requirement 17.6: the sensor reports "off" when the area is empty, and the hold
        // duration equals the removed delay.
        const lines = ctx.proposal.assumes;
        for (const sensor of sensors) {
          expect(
            lines.some((l) => hasToken(l, sensor) && l.includes(`reports "off" when`) && l.includes("is empty")),
            `assumes states that ${sensor} reports "off" when the area is empty:\n${ctx.assumes}`,
          ).toBe(true);
          for (const area of ctx.scenario.genLayout.areas) {
            if (area.motionSensors.includes(sensor)) expectIncludes(ctx.assumes, area.name, "assumes names the area");
          }
        }
        expect(
          lines.some(
            (l) =>
              l.includes("hold duration") &&
              l.includes(haKey("for")) &&
              l.includes(haKey("delay")) &&
              l.includes(fmtDuration(ms)) &&
              hasToken(l, sourceId),
          ),
          `assumes states that the hold duration of ${newId} equals the removed delay of ${sourceId}:\n${ctx.assumes}`,
        ).toBe(true);
        expectToken(ctx.assumes, newId, "assumes names the new automation");
      });
    },
  },
};

// ---------------------------------------------------------------------------
// The property
// ---------------------------------------------------------------------------

function inputOf(s: FixScenario): FixInput {
  return {
    finding: s.finding,
    findings: s.findings,
    ir: parseAutomations(s.yaml),
    yaml: s.yaml,
    monitors: s.monitors,
    layout: s.layout,
    budget: { ...DEFAULT_BUDGET },
    assumptions: s.assumptions,
  };
}

/** User-supplied values the banned-word guard masks (Requirement 8.4 renders them verbatim). */
function verbatimValues(s: FixScenario, ir: IR): string[] {
  const out: string[] = [];
  for (const a of ir.automations) {
    out.push(a.id);
    if (a.alias !== undefined) out.push(a.alias);
  }
  for (const area of s.genLayout.areas) {
    out.push(area.id, area.name, ...area.luxSensors, ...area.motionSensors, ...area.doors);
    out.push(...area.lights.map((l) => l.entityId));
  }
  out.push(s.finding.ghostClass, s.entityId);
  return out;
}

const counts: Record<string, number> = {};

afterAll(() => {
  logCounts("Property 10 outcomes", counts);
});

describe(TAG, () => {
  for (const template of TEMPLATE_ORDER) {
    it(`${template.name}: rationale and assumes name every change, the caveat and the computed values`, () => {
      const expectation = EXPECTATIONS[template.name];
      expect(expectation, `no Property 10 expectation for template ${template.name}`).toBeDefined();
      if (expectation === undefined) return;

      fc.assert(
        fc.property(fixScenarioArb(), (s) => {
          const input = inputOf(s);
          const result = proposeFixes(input, [template]);
          expect(result).toMatchObject({ ok: true });
          if (!result.ok) return;
          const entry = result.entries[0]!;
          if (!entry.applicable) {
            tally(counts, `${template.name}: not_applicable`);
            return;
          }
          tally(counts, `${template.name}: applicable`);

          const changes = changesOf(input.ir, entry.patchedIr);
          tally(counts, `${template.name}: ${changes.length === 1 ? "1 change" : "several changes"}`);
          expect(changes.length, "an applicable proposal changes the IR").toBeGreaterThan(0);

          const ctx: CheckCtx = {
            proposal: entry,
            scenario: s,
            ir: input.ir,
            changes,
            rationale: entry.rationale,
            assumes: entry.assumes.join("\n"),
          };
          for (const change of changes) expectation.checkChange(change, ctx);
          expectation.checkAssumes(ctx);
          expectIncludes(ctx.assumes, expectation.caveat, "assumes holds the template caveat (8.3)");

          // Requirement 13.7 on every line, user values masked.
          const masked = verbatimValues(s, input.ir);
          for (const text of [entry.rationale, ...entry.assumes]) {
            expect(checkBannedWords(text, masked), `banned word in: ${text}`).toBeNull();
          }
        }),
        // 500 runs: applicable hysteresis scenarios are a few percent of generated houses.
        // The Hollow House hysteresis text is also covered by fixed examples in hysteresis.test.ts.
        { ...fcConfig, numRuns: 500 },
      );
    });
  }
});

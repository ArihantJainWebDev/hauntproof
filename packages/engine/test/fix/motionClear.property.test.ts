/**
 * Property test for `motion_clear_off` applicability (task 12.3).
 *
 * Feature: fix-and-reverify, Property 9: Motion-clear applicability.
 * For any generated document and involved automations, an involved automation matches
 * exactly when it has a `state` trigger `to: "on"` on an Area motion sensor and an action
 * list ending in a fixed `delay` then a `turn_off` on entities an earlier same-domain
 * `turn_on` enabled, and that `delay` is its only `delay`; the template is applicable
 * exactly when a match exists and the document is not a single mapping, and then patches
 * exactly the matching involved automations in `involvedAutomationIds` order. Otherwise the
 * reason is single mapping (a match exists), else multiple delays (first involved automation
 * failing only the only-delay check), else no match.
 *
 * **Validates: Requirements 17.1**
 *
 * The expected outcome comes from a reference model written here over the syntax-neutral
 * generated automations (`GenAutomation`), not over the template's `matchMotionClear`. A
 * precondition checks that each generated automation parses to the IR it describes, so the
 * reference and the template read the same automation.
 *
 * Inputs: `fixScenarioArb` houses (motion lights with the no-delay, other-light and
 * trailing-action variants), with the motion lights sometimes all added to the involved
 * list, plus local motion-clear variants generated in this file: switch domain, several
 * `delay` actions, `turn_off` before the final `delay`, `to: "off"` / `from`-only /
 * non-motion / `numeric_state` triggers, and turn_on actions on other entities.
 *
 * Case counts are logged for information only and never asserted (Requirement 16.7).
 */
import fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { DEFAULT_BUDGET } from "../../src/explore/defaults";
import { motionClearOff } from "../../src/fix/templates/motionClearOff";
import { createTemplateCtx, isNotApplicable, isTemplateFailure } from "../../src/fix/templates/base";
import {
  automationRef,
  motionClearMultipleDelaysReason,
  motionClearNoMatchReason,
  motionClearSingleMappingReason,
} from "../../src/fix/text";
import type { FixInput } from "../../src/fix/types";
import { parseAutomations } from "../../src/parse";
import type { Assumptions, IR, Layout } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import {
  assumptionsArb,
  expectedAutomation,
  fixScenarioArb,
  layoutArb,
  logCounts,
  makeDocument,
  stripRanges,
  syntheticFinding,
  tally,
} from "./arbitraries";
import type {
  DocShape,
  GenAction,
  GenArea,
  GenAutomation,
  GenDocument,
  GenDuration,
  GenTrace,
  GenTrigger,
  Syntax,
} from "./arbitraries";

const TAG =
  "Feature: fix-and-reverify, Property 9: Motion-clear applicability " +
  "(applicable exactly when an involved automation has a state trigger to: \"on\" on an Area motion sensor and " +
  "ends with its only fixed delay then a turn_off on entities an earlier turn_on enabled, in a document that is " +
  "not a single mapping; it patches exactly those automations)";

/** What the template is given, in the form the reference model reads. */
interface Case {
  source: "scenario" | "local";
  shape: DocShape;
  automations: readonly GenAutomation[];
  involved: string[];
  layout: Layout;
  assumptions: Assumptions;
  input: FixInput;
}

// ---------------------------------------------------------------------------
// Reference model (Requirement 17.1 as amended: only delay)
// ---------------------------------------------------------------------------

const TURN_OFF = new Set(["light.turn_off", "switch.turn_off"]);

interface RefMatch {
  automation: GenAutomation;
  delays: number;
  delayMs: number;
  offEntity: string;
  offService: string;
}

/** The rule without the only-delay condition; null when it does not match. */
function refMatch(a: GenAutomation, layout: Layout): RefMatch | null {
  const motion = new Set(layout.areas.flatMap((area) => area.motionSensors));
  const onTrigger = a.triggers.some((t) => t.kind === "state" && t.to === "on" && motion.has(t.entityId));
  if (!onTrigger) return null;
  const n = a.actions.length;
  const last = a.actions[n - 1];
  const prev = a.actions[n - 2];
  if (last === undefined || prev === undefined) return null;
  if (last.kind !== "service" || !TURN_OFF.has(last.service)) return null;
  if (prev.kind !== "delay") return null;
  const turnOn = `${last.service.split(".")[0]!}.turn_on`;
  const covered = a.actions
    .slice(0, n - 2)
    .some((x) => x.kind === "service" && x.service === turnOn && x.entityId === last.entityId);
  if (!covered) return null;
  return {
    automation: a,
    delays: a.actions.filter((x) => x.kind === "delay").length,
    delayMs: prev.duration.ms,
    offEntity: last.entityId,
    offService: last.service,
  };
}

type RefOutcome =
  | { kind: "applicable"; matches: RefMatch[] }
  | { kind: "single_mapping"; first: RefMatch }
  | { kind: "multiple_delays"; first: RefMatch }
  | { kind: "no_match" };

function referenceOutcome(c: Case): RefOutcome {
  const byId = new Map(c.automations.map((a) => [a.id, a]));
  const seen = new Set<string>();
  const matches: RefMatch[] = [];
  let multiple: RefMatch | null = null;
  for (const id of c.involved) {
    if (seen.has(id)) continue;
    seen.add(id);
    const a = byId.get(id);
    if (a === undefined) continue;
    const m = refMatch(a, c.layout);
    if (m === null) continue;
    if (m.delays === 1) matches.push(m);
    else if (multiple === null) multiple = m;
  }
  const first = matches[0];
  if (first === undefined) return multiple !== null ? { kind: "multiple_delays", first: multiple } : { kind: "no_match" };
  if (c.shape === "single-mapping") return { kind: "single_mapping", first };
  return { kind: "applicable", matches };
}

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

const EMPTY_TRACE: GenTrace = { trace: [], commands: [], flipCounts: {}, flipIndexes: [] };

function buildInput(
  doc: GenDocument,
  layout: Layout,
  assumptions: Assumptions,
  involved: string[],
  entityId: string,
): FixInput {
  const { finding, monitor } = syntheticFinding({
    ghostClass: "phantom",
    entityId,
    involvedAutomationIds: involved,
    genTrace: EMPTY_TRACE,
    assumptions,
  });
  return {
    finding,
    findings: [finding],
    ir: parseAutomations(doc.text),
    yaml: doc.text,
    monitors: [monitor],
    layout,
    budget: { ...DEFAULT_BUDGET },
    assumptions,
  };
}

/**
 * A `fixScenarioArb` house; half the time every `motion_light` automation is added to the
 * involved list, so more cases reach the action checks. This changes only the distribution.
 */
function scenarioCaseArb(): fc.Arbitrary<Case> {
  return fc.tuple(fixScenarioArb(), fc.boolean()).chain(([s, widen]) => {
    const motionIds = s.doc.automations
      .filter((a) => a.role === "motion_light" || a.role === "motion_clear")
      .map((a) => a.id);
    const pool = widen ? [...new Set([...s.finding.involvedAutomationIds, ...motionIds])] : s.finding.involvedAutomationIds;
    return fc.shuffledSubarray(pool, { minLength: pool.length, maxLength: pool.length }).map((involved): Case => {
      const finding = { ...s.finding, involvedAutomationIds: involved };
      return {
        source: "scenario",
        shape: s.doc.shape,
        automations: s.doc.automations,
        involved,
        layout: s.layout,
        assumptions: s.assumptions,
        input: {
          finding,
          findings: [finding],
          ir: parseAutomations(s.yaml),
          yaml: s.yaml,
          monitors: s.monitors,
          layout: s.layout,
          budget: { ...DEFAULT_BUDGET },
          assumptions: s.assumptions,
        },
      };
    });
  });
}

const localDurationArb: fc.Arbitrary<GenDuration> = fc.oneof(
  fc.integer({ min: 1, max: 900 }).map((s) => ({ yaml: String(s), ms: s * 1000 })),
  fc
    .tuple(fc.integer({ min: 0, max: 1 }), fc.integer({ min: 0, max: 59 }), fc.integer({ min: 1, max: 59 }))
    .map(([h, m, s]) => ({
      yaml: JSON.stringify([h, m, s].map((x) => String(x).padStart(2, "0")).join(":")),
      ms: ((h * 60 + m) * 60 + s) * 1000,
    })),
);

type TriggerVariant = "motion_on" | "motion_on_from" | "motion_off" | "motion_from_only" | "not_motion_on" | "numeric";
type Tail = "delay_off" | "off_only" | "delay_off_trailing" | "off_delay";

function action(service: string, entityId: string, target: boolean): GenAction {
  return { kind: "service", service, entityId, target };
}

/** One motion-clear variant for an area. Some variants match the rule; most break one condition. */
function localAutomationArb(area: GenArea, allLights: readonly string[], i: number): fc.Arbitrary<GenAutomation> {
  const motion = area.motionSensors[0];
  const lux = area.luxSensors[0];
  const switches = [`switch.${area.id}_plug_0`, `switch.${area.id}_plug_1`];
  return fc
    .record({
      trigger: fc.constantFrom<TriggerVariant>(
        "motion_on",
        "motion_on",
        "motion_on",
        "motion_on_from",
        "motion_off",
        "motion_from_only",
        "not_motion_on",
        "numeric",
      ),
      extraTriggerFirst: fc.constantFrom(false, false, true),
      domain: fc.constantFrom("light", "light", "switch"),
      onPicks: fc.array(fc.nat({ max: 7 }), { maxLength: 3 }),
      offPick: fc.nat({ max: 7 }),
      // Weighting only: a turn_on on the turn_off entity, and no extra delay, are common so
      // that more cases reach the later checks. Nothing is asserted on the distribution.
      coverOff: fc.constantFrom(true, true, false),
      extraDelays: fc.oneof(
        { weight: 2, arbitrary: fc.constant<GenDuration[]>([]) },
        { weight: 1, arbitrary: fc.array(localDurationArb, { minLength: 1, maxLength: 2 }) },
      ),
      helper: fc.boolean(),
      delay: localDurationArb,
      tail: fc.constantFrom<Tail>("delay_off", "delay_off", "delay_off", "off_only", "delay_off_trailing", "off_delay"),
      order: fc.array(fc.nat(), { minLength: 8, maxLength: 8 }),
      target: fc.boolean(),
      syntax: fc.constantFrom<Syntax>("legacy", "modern"),
      mode: fc.constantFrom<GenAutomation["mode"]>(undefined, "single", "restart", "queued"),
    })
    .map((p) => {
      const pool = p.domain === "light" ? [...area.lights.map((l) => l.entityId), ...allLights] : switches;
      const pick = (k: number): string => pool[k % pool.length]!;
      const offEntity = pick(p.offPick);
      const triggers: GenTrigger[] = [];
      if (p.extraTriggerFirst) triggers.push({ kind: "state", entityId: `input_boolean.${area.id}_away`, to: "on" });
      const sensor = motion ?? `binary_sensor.${area.id}_not_motion`;
      switch (p.trigger) {
        case "motion_on":
          triggers.push({ kind: "state", entityId: sensor, to: "on" });
          break;
        case "motion_on_from":
          triggers.push({ kind: "state", entityId: sensor, from: "off", to: "on" });
          break;
        case "motion_off":
          triggers.push({ kind: "state", entityId: sensor, to: "off" });
          break;
        case "motion_from_only":
          triggers.push({ kind: "state", entityId: sensor, from: "off" });
          break;
        case "not_motion_on":
          triggers.push({ kind: "state", entityId: `binary_sensor.${area.id}_window`, to: "on" });
          break;
        case "numeric":
          triggers.push({ kind: "numeric_state", entityId: lux ?? `sensor.${area.id}_lux_other`, above: 100 });
          break;
      }
      // Actions before the tail: turn_on actions, extra delays and a helper, in a generated order.
      const pre: GenAction[] = [
        ...p.onPicks.map((k) => action(`${p.domain}.turn_on`, pick(k), p.target)),
        ...(p.coverOff ? [action(`${p.domain}.turn_on`, offEntity, p.target)] : []),
        ...p.extraDelays.map((duration): GenAction => ({ kind: "delay", duration })),
      ];
      if (p.helper) pre.push(action("input_boolean.turn_on", `input_boolean.${area.id}_busy`, p.target));
      const ordered = pre
        .map((a, k) => ({ a, key: p.order[k % p.order.length]! * 8 + k }))
        .sort((x, y) => x.key - y.key)
        .map((x) => x.a);
      const off = action(`${p.domain}.turn_off`, offEntity, p.target);
      const delay: GenAction = { kind: "delay", duration: p.delay };
      const tail: GenAction[] =
        p.tail === "delay_off"
          ? [delay, off]
          : p.tail === "off_only"
            ? [off]
            : p.tail === "delay_off_trailing"
              ? [delay, off, action("input_boolean.turn_off", `input_boolean.${area.id}_busy`, p.target)]
              : [off, delay];
      const a: GenAutomation = {
        role: "motion_light",
        areaId: area.id,
        triggers,
        conditions: [],
        actions: [...ordered, ...tail],
        id: `mc-${i}`,
        syntax: p.syntax,
        comments: {},
      };
      if (p.mode !== undefined) a.mode = p.mode;
      return a;
    });
}

/** A layout plus 1 to 4 local motion-clear variants, in any of the three document shapes. */
function localCaseArb(): fc.Arbitrary<Case> {
  return fc.tuple(layoutArb(), assumptionsArb()).chain(([genLayout, assumptions]) => {
    const areas = genLayout.areas;
    const allLights = areas.flatMap((a) => a.lights.map((l) => l.entityId));
    return fc
      .array(fc.nat({ max: areas.length - 1 }), { minLength: 1, maxLength: 4 })
      .chain((areaIdx) => fc.tuple(...areaIdx.map((k, i) => localAutomationArb(areas[k]!, allLights, i))))
      .chain((automations) =>
        fc.record({
          shape: fc.constantFrom<DocShape>("list", "list", "automation-key", "single-mapping"),
          header: fc.boolean(),
          involved: fc.shuffledSubarray(
            automations.map((a) => a.id),
            { minLength: 1 },
          ),
        }).map(({ shape, header, involved }): Case => {
          const doc = makeDocument(shape, automations, header ? "# motion-clear variants" : undefined);
          const kept = new Set(doc.automations.map((a) => a.id));
          const inDoc = involved.filter((id) => kept.has(id));
          const ids = inDoc.length > 0 ? inDoc : [doc.automations[0]!.id];
          return {
            source: "local",
            shape,
            automations: doc.automations,
            involved: ids,
            layout: genLayout.layout,
            assumptions,
            input: buildInput(doc, genLayout.layout, assumptions, ids, allLights[0]!),
          };
        }),
      );
  });
}

// ---------------------------------------------------------------------------
// Property
// ---------------------------------------------------------------------------

function refOf(ir: IR, id: string): string {
  const a = ir.automations.find((x) => x.id === id);
  if (a === undefined) throw new Error(`automation ${id} missing from the IR`);
  return automationRef(a);
}

const counts: Record<string, number> = {};

afterAll(() => {
  logCounts("motion_clear_off Property 9 outcomes", counts);
});

describe(TAG, () => {
  it("applicability, Not_Applicable reason and edited automations match the reference model", () => {
    fc.assert(
      fc.property(fc.oneof(scenarioCaseArb(), localCaseArb()), (c) => {
        const ir = c.input.ir;
        // Precondition: the reference reads the same automations the template reads.
        for (const a of c.automations) {
          const parsed = ir.automations.find((x) => x.id === a.id);
          expect(parsed === undefined ? undefined : stripRanges(parsed)).toEqual(expectedAutomation(a));
        }

        const expected = referenceOutcome(c);
        tally(counts, `${c.source}:${expected.kind}`);
        if (expected.kind === "applicable" && expected.matches.length > 1) tally(counts, "several_edits");
        if (expected.kind === "applicable" && expected.matches.some((m) => m.offService === "switch.turn_off")) {
          tally(counts, "switch_edit");
        }

        const plan = motionClearOff.propose(createTemplateCtx(c.input));
        expect(isTemplateFailure(plan)).toBe(false);
        if (isTemplateFailure(plan)) return;

        if (expected.kind === "no_match") {
          expect(plan).toEqual({ templateName: "motion_clear_off", applicable: false, reason: motionClearNoMatchReason() });
          return;
        }
        if (expected.kind === "multiple_delays") {
          const reason = motionClearMultipleDelaysReason(refOf(ir, expected.first.automation.id), expected.first.delays);
          expect(plan).toEqual({ templateName: "motion_clear_off", applicable: false, reason });
          return;
        }
        if (expected.kind === "single_mapping") {
          const reason = motionClearSingleMappingReason(refOf(ir, expected.first.automation.id));
          expect(plan).toEqual({ templateName: "motion_clear_off", applicable: false, reason });
          return;
        }

        if (isNotApplicable(plan)) throw new Error(`expected a proposal, got Not_Applicable: ${plan.reason}`);
        const edits = expected.matches.map((m) => ({ automationId: m.automation.id, triggerIndexes: [] }));
        expect(plan.edits).toEqual(edits);
        expect(plan.target).toEqual(edits[0]);
        expect(
          plan.params.edits.map((e) => ({
            automationId: e.automationId,
            delayMs: e.delayMs,
            service: e.turnOff.service,
            entityIds: e.turnOff.entityIds,
          })),
        ).toEqual(
          expected.matches.map((m) => ({
            automationId: m.automation.id,
            delayMs: m.delayMs,
            service: m.offService,
            entityIds: [m.offEntity],
          })),
        );
      }),
      { ...fcConfig, numRuns: 300 },
    );
  });
});
